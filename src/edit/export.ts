// Pure-pixel PNG export (Working & HD resolutions) for both Photo and Source Time Map (PLAN.md §5.3).

import {
  INVALID_LABEL,
  sampleTimeRampRgb,
  type CropRect,
  type Shift2D,
} from '../engine/maps.ts';

export interface HdCropPlan {
  hdWidth: number;
  hdHeight: number;
  crop: CropRect;
  outWidth: number;
  outHeight: number;
  hdShifts: Shift2D[];
  usedFrameIds: number[];
}

/**
 * Pure computation of HD crop rectangle and integer-rounded HD shifts, guaranteeing
 * every pixel inside the returned HD crop maps in-bounds in its assigned source frame.
 */
export function computeHdExportPlan(
  effectiveMap: Uint8Array,
  workW: number,
  workH: number,
  workCrop: CropRect,
  workShifts: readonly Shift2D[],
  hdW: number,
  hdH: number
): HdCropPlan {
  const sx = hdW / workW;
  const sy = hdH / workH;

  // Collect all actually used frame IDs within workCrop
  const usedSet = new Set<number>();
  for (let y = workCrop.T; y < workCrop.B; y++) {
    const row = y * workW;
    for (let x = workCrop.L; x < workCrop.R; x++) {
      const lbl = effectiveMap[row + x];
      if (lbl !== INVALID_LABEL) usedSet.add(lbl);
    }
  }
  const usedFrameIds = Array.from(usedSet).sort((a, b) => a - b);

  const hdShifts: Shift2D[] = workShifts.map((s) => ({
    dx: Math.round(s.dx * sx),
    dy: Math.round(s.dy * sy),
  }));

  let L = Math.ceil(workCrop.L * sx);
  let T = Math.ceil(workCrop.T * sy);
  let R = Math.floor(workCrop.R * sx);
  let B = Math.floor(workCrop.B * sy);

  // Intersect with all actually used HD frame boundaries
  for (const id of usedFrameIds) {
    const sh = hdShifts[id];
    if (!sh) continue;
    if (sh.dx > L) L = sh.dx;
    if (sh.dy > T) T = sh.dy;
    if (hdW + sh.dx < R) R = hdW + sh.dx;
    if (hdH + sh.dy < B) B = hdH + sh.dy;
  }

  L = Math.max(0, Math.min(hdW, L));
  T = Math.max(0, Math.min(hdH, T));
  R = Math.max(L, Math.min(hdW, R));
  B = Math.max(T, Math.min(hdH, B));

  return {
    hdWidth: hdW,
    hdHeight: hdH,
    crop: { L, T, R, B },
    outWidth: R - L,
    outHeight: B - T,
    hdShifts,
    usedFrameIds,
  };
}

/**
 * Renders an HD output buffer from an async per-frame decoder, writing pixels verbatim
 * from each HD source frame and verifying 100% pixel coverage (zero holes).
 */
export async function composeHdPhotoAndTimeMap(params: {
  effectiveMap: Uint8Array;
  workW: number;
  workH: number;
  workCrop: CropRect;
  workShifts: readonly Shift2D[];
  frameTimes: readonly number[];
  duration: number;
  hdW: number;
  hdH: number;
  kind: 'photo' | 'time-map';
  decodeHdFrame?: (frameId: number, hdW: number, hdH: number) => Promise<Uint8ClampedArray | null>;
  isCancelled?: () => boolean;
  onProgress?: (done: number, total: number) => void;
}): Promise<{ rgba: Uint8ClampedArray; width: number; height: number; plan: HdCropPlan } | null> {
  const {
    effectiveMap,
    workW,
    workH,
    workCrop,
    workShifts,
    frameTimes,
    duration,
    hdW,
    hdH,
    kind,
    decodeHdFrame,
    isCancelled,
    onProgress,
  } = params;

  const plan = computeHdExportPlan(effectiveMap, workW, workH, workCrop, workShifts, hdW, hdH);
  const { L, T, R, B } = plan.crop;
  const outW = plan.outWidth;
  const outH = plan.outHeight;
  if (outW <= 0 || outH <= 0) return null;

  const sx = hdW / workW;
  const sy = hdH / workH;
  const outRgba = new Uint8ClampedArray(outW * outH * 4);

  if (kind === 'time-map') {
    const safeDur = duration > 0 ? duration : 1;
    const lutR = new Uint8Array(256);
    const lutG = new Uint8Array(256);
    const lutB = new Uint8Array(256);
    for (let i = 0; i < frameTimes.length && i < 255; i++) {
      const [r, g, b] = sampleTimeRampRgb(frameTimes[i] / safeDur);
      lutR[i] = r;
      lutG[i] = g;
      lutB[i] = b;
    }
    for (let Y = T; Y < B; Y++) {
      const wy = Math.min(workH - 1, Math.floor((Y + 0.5) / sy));
      const wRow = wy * workW;
      const oRow = (Y - T) * outW;
      for (let X = L; X < R; X++) {
        const wx = Math.min(workW - 1, Math.floor((X + 0.5) / sx));
        const lbl = effectiveMap[wRow + wx];
        const o = (oRow + (X - L)) * 4;
        outRgba[o] = lutR[lbl];
        outRgba[o + 1] = lutG[lbl];
        outRgba[o + 2] = lutB[lbl];
        outRgba[o + 3] = 255;
      }
    }
    onProgress?.(1, 1);
    return { rgba: outRgba, width: outW, height: outH, plan };
  }

  if (!decodeHdFrame) return null;

  const out32 = new Uint32Array(outRgba.buffer, outRgba.byteOffset, outRgba.byteLength >>> 2);
  let writtenPixels = 0;
  const expectedPixels = outW * outH;
  const totalFrames = plan.usedFrameIds.length;

  for (let fi = 0; fi < totalFrames; fi++) {
    if (isCancelled?.()) return null;
    const frameId = plan.usedFrameIds[fi];
    const hdFrame = await decodeHdFrame(frameId, hdW, hdH);
    if (isCancelled?.() || !hdFrame) return null;

    const src32 = new Uint32Array(hdFrame.buffer, hdFrame.byteOffset, hdFrame.byteLength >>> 2);
    const sh = plan.hdShifts[frameId];

    for (let Y = T; Y < B; Y++) {
      const wy = Math.min(workH - 1, Math.floor((Y + 0.5) / sy));
      const wRow = wy * workW;
      const oRow = (Y - T) * outW;
      const qy = Y - sh.dy;
      if (qy < 0 || qy >= hdH) continue;
      const sRow = qy * hdW;
      for (let X = L; X < R; X++) {
        const wx = Math.min(workW - 1, Math.floor((X + 0.5) / sx));
        if (effectiveMap[wRow + wx] !== frameId) continue;
        const qx = X - sh.dx;
        if (qx < 0 || qx >= hdW) continue;
        out32[oRow + (X - L)] = src32[sRow + qx];
        writtenPixels++;
      }
    }

    onProgress?.(fi + 1, totalFrames);
  }

  if (writtenPixels !== expectedPixels) {
    return null;
  }

  return { rgba: outRgba, width: outW, height: outH, plan };
}

/**
 * Slices a working-resolution RGBA image strictly to crop [L, R) x [T, B).
 */
export function sliceRgbaToCrop(
  fullRgba: Uint8ClampedArray,
  w: number,
  crop: CropRect
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const outW = crop.R - crop.L;
  const outH = crop.B - crop.T;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const src32 = new Uint32Array(fullRgba.buffer, fullRgba.byteOffset, fullRgba.byteLength >>> 2);
  const dst32 = new Uint32Array(out.buffer, out.byteOffset, out.byteLength >>> 2);
  for (let y = 0; y < outH; y++) {
    const sRow = (crop.T + y) * w + crop.L;
    const dRow = y * outW;
    dst32.set(src32.subarray(sRow, sRow + outW), dRow);
  }
  return { rgba: out, width: outW, height: outH };
}

/**
 * Encodes an RGBA buffer to PNG Blob via an offscreen 2D canvas.
 */
export async function rgbaToPngBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) throw new Error('Could not acquire 2D canvas context for PNG export.');
  const img = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(img, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Browser PNG encoding returned empty blob.');
  return blob;
}
