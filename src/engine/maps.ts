export const INVALID_LABEL = 255;

export interface Shift2D {
  dx: number;
  dy: number;
}

export interface CropRect {
  /** Left inclusive */
  L: number;
  /** Top inclusive */
  T: number;
  /** Right exclusive */
  R: number;
  /** Bottom exclusive */
  B: number;
}

export interface DirtyRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Shared coordinate transform: reference-frame pixel p=(x,y) -> source-frame pixel q=p-shift.
 */
export function refToSourceX(x: number, shift: Shift2D): number {
  return x - shift.dx;
}

export function refToSourceY(y: number, shift: Shift2D): number {
  return y - shift.dy;
}

export function isValidSourceCoord(qx: number, qy: number, w: number, h: number): boolean {
  return qx >= 0 && qx < w && qy >= 0 && qy < h;
}

/**
 * Common valid intersection [L, R) x [T, B) across all accepted frames.
 */
export function computeValidCrop(
  w: number,
  h: number,
  shifts: readonly Shift2D[],
  acceptedIndices: readonly number[]
): CropRect {
  let L = 0;
  let T = 0;
  let R = w;
  let B = h;
  for (const idx of acceptedIndices) {
    const s = shifts[idx];
    if (!s) continue;
    if (s.dx > L) L = s.dx;
    if (s.dy > T) T = s.dy;
    const r = w + s.dx;
    if (r < R) R = r;
    const b = h + s.dy;
    if (b < B) B = b;
  }
  if (R <= L) {
    L = 0;
    R = w;
  }
  if (B <= T) {
    T = 0;
    B = h;
  }
  return { L, T, R, B };
}

/**
 * Recursive 8x8 Bayer ordered dithering rank matrix (values 0..63).
 * Used for Time Brush soft edges so every pixel comes verbatim from ONE real frame.
 */
export const BAYER_8X8: Uint8Array = (() => {
  let mat = [[0]];
  for (let size = 1; size < 8; size *= 2) {
    const next = Array.from({ length: size * 2 }, () => new Array<number>(size * 2));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = 4 * mat[y][x];
        next[y][x] = v;
        next[y][x + size] = v + 2;
        next[y + size][x] = v + 3;
        next[y + size][x + size] = v + 1;
      }
    }
    mat = next;
  }
  const flat = new Uint8Array(64);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      flat[y * 8 + x] = mat[y][x];
    }
  }
  return flat;
})();

/**
 * Pure-pixel photo renderer: copies 4 RGBA bytes verbatim from frames[map[p]] at q = p - shift.
 * Zero interpolation, zero color blending, zero hallucination.
 */
export function renderPhotoFromMap(
  frames: readonly (Uint8ClampedArray | null)[],
  shifts: readonly Shift2D[],
  map: Uint8Array,
  w: number,
  h: number,
  outRgba: Uint8ClampedArray,
  rect?: DirtyRect
): void {
  const x0 = rect ? Math.max(0, rect.x0) : 0;
  const y0 = rect ? Math.max(0, rect.y0) : 0;
  const x1 = rect ? Math.min(w, rect.x1) : w;
  const y1 = rect ? Math.min(h, rect.y1) : h;

  const out32 = new Uint32Array(outRgba.buffer, outRgba.byteOffset, outRgba.byteLength >>> 2);
  const frames32: (Uint32Array | null)[] = frames.map((f) =>
    f ? new Uint32Array(f.buffer, f.byteOffset, f.byteLength >>> 2) : null
  );

  for (let y = y0; y < y1; y++) {
    const rowOff = y * w;
    for (let x = x0; x < x1; x++) {
      const p = rowOff + x;
      const label = map[p];
      if (label === INVALID_LABEL) {
        out32[p] = 0xff121110; // dark matte outside valid crop
        continue;
      }
      const f32 = frames32[label];
      const sh = shifts[label];
      if (!f32 || !sh) {
        out32[p] = 0xff121110;
        continue;
      }
      const qx = x - sh.dx;
      const qy = y - sh.dy;
      if (qx < 0 || qx >= w || qy < 0 || qy >= h) {
        out32[p] = 0xff121110;
        continue;
      }
      out32[p] = f32[qy * w + qx];
    }
  }
}

/**
 * Source Time Map color ramp from PLAN.md:
 * #241B18 (0.0) -> #9B4F2B (0.333) -> #E6A447 (0.667) -> #FFF2D1 (1.0)
 */
const TIME_RAMP_STOPS: readonly [number, number, number][] = [
  [0x24, 0x1b, 0x18],
  [0x9b, 0x4f, 0x2b],
  [0xe6, 0xa4, 0x47],
  [0xff, 0xf2, 0xd1],
];

export function sampleTimeRampRgb(norm: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, Number.isFinite(norm) ? norm : 0));
  const segs = TIME_RAMP_STOPS.length - 1;
  const scaled = t * segs;
  const i = Math.min(segs - 1, Math.floor(scaled));
  const f = scaled - i;
  const c0 = TIME_RAMP_STOPS[i];
  const c1 = TIME_RAMP_STOPS[i + 1];
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * f),
    Math.round(c0[1] + (c1[1] - c0[1]) * f),
    Math.round(c0[2] + (c1[2] - c0[2]) * f),
  ];
}

export function renderTimeMapRgba(
  map: Uint8Array,
  frameTimes: readonly number[],
  duration: number,
  w: number,
  h: number,
  crop: CropRect,
  outRgba: Uint8ClampedArray
): void {
  const denom = duration > 0 ? duration : 1;
  const lutR = new Uint8Array(256);
  const lutG = new Uint8Array(256);
  const lutB = new Uint8Array(256);
  for (let i = 0; i < frameTimes.length && i < 255; i++) {
    const [r, g, b] = sampleTimeRampRgb(frameTimes[i] / denom);
    lutR[i] = r;
    lutG[i] = g;
    lutB[i] = b;
  }
  lutR[INVALID_LABEL] = 16;
  lutG[INVALID_LABEL] = 17;
  lutB[INVALID_LABEL] = 18;

  for (let y = 0; y < h; y++) {
    const inY = y >= crop.T && y < crop.B;
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const p = rowOff + x;
      const o = p * 4;
      const label = inY && x >= crop.L && x < crop.R ? map[p] : INVALID_LABEL;
      outRgba[o] = lutR[label];
      outRgba[o + 1] = lutG[label];
      outRgba[o + 2] = lutB[label];
      outRgba[o + 3] = 255;
    }
  }
}

export function formatTimecodeMs(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(clamped * 1000);
  const mins = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}
