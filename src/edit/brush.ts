// Pure-pixel Time Brush stroke engine (PLAN.md §5.2).
// Feathering uses deterministic 8x8 Bayer ordered dithering over source frame labels so
// EVERY painted pixel still originates verbatim from a single real video frame.

import {
  BAYER_8X8,
  INVALID_LABEL,
  renderPhotoFromMap,
  type CropRect,
  type DirtyRect,
  type Shift2D,
} from '../engine/maps.ts';

export type BrushMode = 'paint' | 'erase';

export interface BrushPoint {
  x: number;
  y: number;
}

export interface BrushStroke {
  id: number;
  mode: BrushMode;
  /** Target frame slot index for 'paint' (ignored for 'erase'). */
  frameId: number;
  /** Radius in working pixels (diameter / 2). */
  radius: number;
  /** Feather softness 0..1 (0 = hard edge, 1 = full gradient to edge). */
  feather: number;
  /** Deterministic seed shifting the 8x8 Bayer pattern origin. */
  seed: number;
  /** Reference-space polyline points (compressed Int16/Float32-friendly). */
  points: BrushPoint[];
  /** Inclusive-exclusive bounding box in working coordinates. */
  bbox: DirtyRect;
}

export function computeStrokeBbox(points: readonly BrushPoint[], radius: number, w: number, h: number): DirtyRect {
  if (points.length === 0) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const pad = Math.ceil(radius) + 1;
  return {
    x0: Math.max(0, Math.floor(minX - pad)),
    y0: Math.max(0, Math.floor(minY - pad)),
    x1: Math.min(w, Math.ceil(maxX + pad)),
    y1: Math.min(h, Math.ceil(maxY + pad)),
  };
}

export function unionRect(a: DirtyRect | null, b: DirtyRect): DirtyRect {
  if (!a) return { ...b };
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

export function rectsIntersect(a: DirtyRect, b: DirtyRect): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

export function distToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-8) {
    return wx * wx + wy * wy;
  }
  let t = (wx * vx + wy * vy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const dx = ax + t * vx - px;
  const dy = ay + t * vy - py;
  return dx * dx + dy * dy;
}

export function brushFalloffAlpha(dist: number, radius: number, feather: number): number {
  if (radius <= 0 || dist >= radius) return 0;
  const u = Math.max(0, Math.min(1, feather));
  const inner = radius * (1 - u);
  if (u === 0 || dist <= inner) return 1;
  const z = (radius - dist) / (radius * u);
  return z * z * (3 - 2 * z);
}

/**
 * Applies a single segment (or single point when ax===bx && ay===by) onto effectiveMap
 * using deterministic Bayer 8x8 selection. Because the same pixel always tests against
 * the same Bayer rank and higher-alpha passes only widen selection, repeated dense pointer
 * events along the same path are idempotent and never darken/corrupt pixels.
 */
export function applyBrushSegmentToMap(
  effectiveMap: Uint8Array,
  baseMap: Uint8Array,
  w: number,
  h: number,
  crop: CropRect,
  shiftForTarget: Shift2D | null,
  mode: BrushMode,
  frameId: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
  feather: number,
  seed: number
): { dirty: DirtyRect; changed: number; skippedOutOfBounds: number } {
  const pad = Math.ceil(radius) + 1;
  const x0 = Math.max(crop.L, Math.floor(Math.min(ax, bx) - pad));
  const y0 = Math.max(crop.T, Math.floor(Math.min(ay, by) - pad));
  const x1 = Math.min(crop.R, Math.ceil(Math.max(ax, bx) + pad));
  const y1 = Math.min(crop.B, Math.ceil(Math.max(ay, by) + pad));

  const rSq = radius * radius;
  const ox = seed & 7;
  const oy = (seed >>> 3) & 7;
  let changed = 0;
  let skippedOutOfBounds = 0;

  for (let y = y0; y < y1; y++) {
    const py = y + 0.5;
    const rowOff = y * w;
    const byRow = ((y + oy) & 7) << 3;

    for (let x = x0; x < x1; x++) {
      const px = x + 0.5;
      const dSq = distToSegmentSq(px, py, ax, ay, bx, by);
      if (dSq >= rSq) continue;

      const d = Math.sqrt(dSq);
      const alpha = brushFalloffAlpha(d, radius, feather);
      if (alpha <= 0) continue;

      const rank = BAYER_8X8[byRow + ((x + ox) & 7)];
      if (alpha <= (rank + 0.5) / 64) continue;

      const p = rowOff + x;
      if (mode === 'erase') {
        const target = baseMap[p];
        if (effectiveMap[p] !== target) {
          effectiveMap[p] = target;
          changed++;
        }
      } else {
        if (!shiftForTarget) continue;
        const qx = x - shiftForTarget.dx;
        const qy = y - shiftForTarget.dy;
        if (qx < 0 || qx >= w || qy < 0 || qy >= h) {
          skippedOutOfBounds++;
          continue;
        }
        if (effectiveMap[p] !== frameId) {
          effectiveMap[p] = frameId;
          changed++;
        }
      }
    }
  }

  return { dirty: { x0, y0, x1, y1 }, changed, skippedOutOfBounds };
}

/**
 * Replays an entire BrushStroke cleanly onto effectiveMap (computing exact minimum distance
 * to the entire polyline for every pixel in bbox).
 */
export function applyStrokeToMap(
  effectiveMap: Uint8Array,
  baseMap: Uint8Array,
  w: number,
  h: number,
  crop: CropRect,
  shifts: readonly Shift2D[],
  stroke: BrushStroke,
  clipRect?: DirtyRect
): { changed: number; skippedOutOfBounds: number } {
  if (stroke.points.length === 0) return { changed: 0, skippedOutOfBounds: 0 };

  const x0 = Math.max(crop.L, stroke.bbox.x0, clipRect ? clipRect.x0 : 0);
  const y0 = Math.max(crop.T, stroke.bbox.y0, clipRect ? clipRect.y0 : 0);
  const x1 = Math.min(crop.R, stroke.bbox.x1, clipRect ? clipRect.x1 : w);
  const y1 = Math.min(crop.B, stroke.bbox.y1, clipRect ? clipRect.y1 : h);
  if (x0 >= x1 || y0 >= y1) return { changed: 0, skippedOutOfBounds: 0 };

  const shift = stroke.mode === 'paint' ? shifts[stroke.frameId] ?? null : null;
  if (stroke.mode === 'paint' && !shift) return { changed: 0, skippedOutOfBounds: 0 };

  const rSq = stroke.radius * stroke.radius;
  const pts = stroke.points;
  const segCount = Math.max(1, pts.length - 1);
  const ox = stroke.seed & 7;
  const oy = (stroke.seed >>> 3) & 7;

  let changed = 0;
  let skippedOutOfBounds = 0;

  for (let y = y0; y < y1; y++) {
    const py = y + 0.5;
    const rowOff = y * w;
    const byRow = ((y + oy) & 7) << 3;

    for (let x = x0; x < x1; x++) {
      const px = x + 0.5;
      let minDistSq = Number.POSITIVE_INFINITY;
      if (pts.length === 1) {
        const dx = px - pts[0].x;
        const dy = py - pts[0].y;
        minDistSq = dx * dx + dy * dy;
      } else {
        for (let s = 0; s < segCount; s++) {
          const a = pts[s];
          const b = pts[s + 1];
          const dSq = distToSegmentSq(px, py, a.x, a.y, b.x, b.y);
          if (dSq < minDistSq) minDistSq = dSq;
        }
      }
      if (minDistSq >= rSq) continue;

      const alpha = brushFalloffAlpha(Math.sqrt(minDistSq), stroke.radius, stroke.feather);
      if (alpha <= 0) continue;

      const rank = BAYER_8X8[byRow + ((x + ox) & 7)];
      if (alpha <= (rank + 0.5) / 64) continue;

      const p = rowOff + x;
      if (stroke.mode === 'erase') {
        const target = baseMap[p];
        if (effectiveMap[p] !== target) {
          effectiveMap[p] = target;
          changed++;
        }
      } else if (shift) {
        const qx = x - shift.dx;
        const qy = y - shift.dy;
        if (qx < 0 || qx >= w || qy < 0 || qy >= h) {
          skippedOutOfBounds++;
          continue;
        }
        if (effectiveMap[p] !== stroke.frameId) {
          effectiveMap[p] = stroke.frameId;
          changed++;
        }
      }
    }
  }

  return { changed, skippedOutOfBounds };
}

/**
 * Compresses raw pointer points: keeps first, last, corners, and removes near-collinear/tiny jitter points.
 */
export function compressPolyline(points: readonly BrushPoint[], minStep = 1.5): BrushPoint[] {
  if (points.length <= 2) return points.map((p) => ({ x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 }));
  const out: BrushPoint[] = [{ x: Math.round(points[0].x * 2) / 2, y: Math.round(points[0].y * 2) / 2 }];
  const minSq = minStep * minStep;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1];
    const cur = points[i];
    const dx = cur.x - prev.x;
    const dy = cur.y - prev.y;
    if (dx * dx + dy * dy >= minSq) {
      out.push({ x: Math.round(cur.x * 2) / 2, y: Math.round(cur.y * 2) / 2 });
    }
  }
  const last = points[points.length - 1];
  const lastRounded = { x: Math.round(last.x * 2) / 2, y: Math.round(last.y * 2) / 2 };
  const prev = out[out.length - 1];
  if (prev.x !== lastRounded.x || prev.y !== lastRounded.y) {
    out.push(lastRounded);
  }
  return out;
}

/**
 * Recomputes effectiveMap & photoRgba inside dirtyRect (or full crop) by restoring baseMap
 * and replaying all active strokes intersecting dirtyRect.
 */
export function replayStrokesIntoRegion(
  baseMap: Uint8Array,
  effectiveMap: Uint8Array,
  frames: readonly (Uint8ClampedArray | null)[],
  shifts: readonly Shift2D[],
  w: number,
  h: number,
  crop: CropRect,
  activeStrokes: readonly BrushStroke[],
  photoRgba: Uint8ClampedArray,
  region?: DirtyRect
): { skippedOutOfBounds: number } {
  const rect: DirtyRect = region
    ? {
        x0: Math.max(0, region.x0),
        y0: Math.max(0, region.y0),
        x1: Math.min(w, region.x1),
        y1: Math.min(h, region.y1),
      }
    : { x0: 0, y0: 0, x1: w, y1: h };

  // Reset effectiveMap inside rect from baseMap
  for (let y = rect.y0; y < rect.y1; y++) {
    const row = y * w;
    for (let x = rect.x0; x < rect.x1; x++) {
      const p = row + x;
      const inCrop = x >= crop.L && x < crop.R && y >= crop.T && y < crop.B;
      effectiveMap[p] = inCrop ? baseMap[p] : INVALID_LABEL;
    }
  }

  let skippedOutOfBounds = 0;
  for (const stroke of activeStrokes) {
    if (!rectsIntersect(stroke.bbox, rect)) continue;
    const res = applyStrokeToMap(effectiveMap, baseMap, w, h, crop, shifts, stroke, rect);
    skippedOutOfBounds += res.skippedOutOfBounds;
  }

  renderPhotoFromMap(frames, shifts, effectiveMap, w, h, photoRgba, rect);
  return { skippedOutOfBounds };
}
