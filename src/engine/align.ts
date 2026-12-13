// Crowd-robust integer-translation handheld alignment (PLAN.md §4.1).
// Uses 3-level luma gradient pyramids, 8x6 grid block matching, L-inf consensus voting,
// and 3x3 trimmed-mean refinement. Pure TypeScript, zero DOM dependencies.

import type { Shift2D } from './maps.ts';

export interface LumaLevel {
  w: number;
  h: number;
  y: Uint8Array;
  gx: Int16Array;
  gy: Int16Array;
}

export interface LumaPyramid {
  levels: [LumaLevel, LumaLevel, LumaLevel]; // [full, half, quarter]
}

export interface RefBlock {
  cellX: number;
  cellY: number;
  quadrant: number; // 0..3
  cxQ: number; // center in quarter-scale
  cyQ: number;
}

export interface FrameAlignmentResult {
  dx: number;
  dy: number;
  quality: number;
  inliers: number;
  qualified: number;
  quadrants: number;
  meanCost: number;
  accepted: boolean;
}

export interface SequenceAlignmentResult {
  shifts: Shift2D[];
  diagnostics: FrameAlignmentResult[];
  acceptedIndices: number[];
  unreliable: boolean;
  reason: string | null;
}

const MAX_SHIFT = 16;
const COST_CAP = 48;

export function rgbaToLuma(rgba: Uint8ClampedArray, w: number, h: number, out?: Uint8Array): Uint8Array {
  const len = w * h;
  const y = out && out.length === len ? out : new Uint8Array(len);
  for (let p = 0, o = 0; p < len; p++, o += 4) {
    y[p] = (77 * rgba[o] + 150 * rgba[o + 1] + 29 * rgba[o + 2] + 128) >> 8;
  }
  return y;
}

function downsample2x(src: Uint8Array, w: number, h: number, out?: Uint8Array): { w: number; h: number; y: Uint8Array } {
  const nw = Math.max(1, Math.ceil(w / 2));
  const nh = Math.max(1, Math.ceil(h / 2));
  const dst = out && out.length === nw * nh ? out : new Uint8Array(nw * nh);
  for (let dy = 0; dy < nh; dy++) {
    const sy0 = dy * 2;
    const sy1 = Math.min(h - 1, sy0 + 1);
    const row0 = sy0 * w;
    const row1 = sy1 * w;
    const dstRow = dy * nw;
    for (let dx = 0; dx < nw; dx++) {
      const sx0 = dx * 2;
      const sx1 = Math.min(w - 1, sx0 + 1);
      dst[dstRow + dx] = (src[row0 + sx0] + src[row0 + sx1] + src[row1 + sx0] + src[row1 + sx1] + 2) >> 2;
    }
  }
  return { w: nw, h: nh, y: dst };
}

function computeGradients(y: Uint8Array, w: number, h: number, gxOut?: Int16Array, gyOut?: Int16Array): { gx: Int16Array; gy: Int16Array } {
  const len = w * h;
  const gx = gxOut && gxOut.length === len ? gxOut : new Int16Array(len);
  const gy = gyOut && gyOut.length === len ? gyOut : new Int16Array(len);

  for (let row = 0; row < h; row++) {
    const r = row * w;
    const rUp = Math.max(0, row - 1) * w;
    const rDn = Math.min(h - 1, row + 1) * w;
    for (let col = 0; col < w; col++) {
      const cL = Math.max(0, col - 1);
      const cR = Math.min(w - 1, col + 1);
      gx[r + col] = y[r + cR] - y[r + cL];
      gy[r + col] = y[rDn + col] - y[rUp + col];
    }
  }
  return { gx, gy };
}

export function buildLumaPyramid(rgba: Uint8ClampedArray, w: number, h: number, reuse?: LumaPyramid): LumaPyramid {
  const l0y = rgbaToLuma(rgba, w, h, reuse?.levels[0].y);
  const l0g = computeGradients(l0y, w, h, reuse?.levels[0].gx, reuse?.levels[0].gy);

  const l1d = downsample2x(l0y, w, h, reuse?.levels[1].y);
  const l1g = computeGradients(l1d.y, l1d.w, l1d.h, reuse?.levels[1].gx, reuse?.levels[1].gy);

  const l2d = downsample2x(l1d.y, l1d.w, l1d.h, reuse?.levels[2].y);
  const l2g = computeGradients(l2d.y, l2d.w, l2d.h, reuse?.levels[2].gx, reuse?.levels[2].gy);

  return {
    levels: [
      { w, h, y: l0y, gx: l0g.gx, gy: l0g.gy },
      { w: l1d.w, h: l1d.h, y: l1d.y, gx: l1g.gx, gy: l1g.gy },
      { w: l2d.w, h: l2d.h, y: l2d.y, gx: l2g.gx, gy: l2g.gy },
    ],
  };
}

export function selectReferenceBlocks(refPyr: LumaPyramid): RefBlock[] {
  const q = refPyr.levels[2];
  const margin = 8;
  if (q.w < margin * 2 + 8 || q.h < margin * 2 + 8) {
    return [];
  }

  const cols = 8;
  const rows = 6;
  const usableW = q.w - margin * 2;
  const usableH = q.h - margin * 2;
  const blocks: RefBlock[] = [];

  for (let cy = 0; cy < rows; cy++) {
    const yStart = margin + Math.floor((cy * usableH) / rows);
    const yEnd = margin + Math.floor(((cy + 1) * usableH) / rows);
    for (let cx = 0; cx < cols; cx++) {
      const xStart = margin + Math.floor((cx * usableW) / cols);
      const xEnd = margin + Math.floor(((cx + 1) * usableW) / cols);

      let bestEnergy = -1;
      let bestX = -1;
      let bestY = -1;

      const step = usableW > 120 ? 2 : 1;
      for (let py = yStart; py < yEnd; py += step) {
        if (py < margin || py >= q.h - margin) continue;
        for (let px = xStart; px < xEnd; px += step) {
          if (px < margin || px >= q.w - margin) continue;
          let sum = 0;
          for (let oy = -3; oy <= 3; oy++) {
            const rowOff = (py + oy) * q.w + px;
            for (let ox = -3; ox <= 3; ox++) {
              const idx = rowOff + ox;
              sum += Math.abs(q.gx[idx]) + Math.abs(q.gy[idx]);
            }
          }
          const meanEnergy = sum / 49;
          if (meanEnergy > bestEnergy) {
            bestEnergy = meanEnergy;
            bestX = px;
            bestY = py;
          }
        }
      }

      if (bestX >= 0 && bestEnergy >= 12) {
        const quadX = cx < cols / 2 ? 0 : 1;
        const quadY = cy < rows / 2 ? 0 : 2;
        blocks.push({
          cellX: cx,
          cellY: cy,
          quadrant: quadX + quadY,
          cxQ: bestX,
          cyQ: bestY,
        });
      }
    }
  }

  return blocks;
}

function blockGradientCost(
  refLvl: LumaLevel,
  srcLvl: LumaLevel,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  stride = 1
): number {
  const rad = 3 * stride;
  const scx = cx - dx;
  const scy = cy - dy;
  if (
    cx < rad || cx >= refLvl.w - rad || cy < rad || cy >= refLvl.h - rad ||
    scx < rad || scx >= srcLvl.w - rad || scy < rad || scy >= srcLvl.h - rad
  ) {
    return Number.POSITIVE_INFINITY;
  }

  let sum = 0;
  const rw = refLvl.w;
  const sw = srcLvl.w;
  const rgx = refLvl.gx;
  const rgy = refLvl.gy;
  const sgx = srcLvl.gx;
  const sgy = srcLvl.gy;

  for (let oy = -rad; oy <= rad; oy += stride) {
    const rRow = (cy + oy) * rw + cx;
    const sRow = (scy + oy) * sw + scx;
    for (let ox = -rad; ox <= rad; ox += stride) {
      const rIdx = rRow + ox;
      const sIdx = sRow + ox;
      const diff = Math.abs(rgx[rIdx] - sgx[sIdx]) + Math.abs(rgy[rIdx] - sgy[sIdx]);
      sum += diff > COST_CAP ? COST_CAP : diff;
    }
  }
  return sum / 49;
}

function isBetterShift(
  costA: number,
  dxA: number,
  dyA: number,
  costB: number,
  dxB: number,
  dyB: number,
  predDx: number,
  predDy: number
): boolean {
  if (costA !== costB) return costA < costB;
  const dPredA = Math.abs(dxA - predDx) + Math.abs(dyA - predDy);
  const dPredB = Math.abs(dxB - predDx) + Math.abs(dyB - predDy);
  if (dPredA !== dPredB) return dPredA < dPredB;
  const normA = Math.abs(dxA) + Math.abs(dyA);
  const normB = Math.abs(dxB) + Math.abs(dyB);
  if (normA !== normB) return normA < normB;
  if (dyA !== dyB) return dyA < dyB;
  return dxA < dxB;
}

interface BlockVote {
  block: RefBlock;
  dx: number;
  dy: number;
  cost: number;
}

export function alignPyramidToRef(
  refPyr: LumaPyramid,
  refBlocks: readonly RefBlock[],
  srcPyr: LumaPyramid
): FrameAlignmentResult {
  if (refBlocks.length < 8) {
    return {
      dx: 0,
      dy: 0,
      quality: 0,
      inliers: 0,
      qualified: refBlocks.length,
      quadrants: 0,
      meanCost: COST_CAP,
      accepted: false,
    };
  }

  const votes: BlockVote[] = [];
  const qRef = refPyr.levels[2];
  const qSrc = srcPyr.levels[2];
  const hRef = refPyr.levels[1];
  const hSrc = srcPyr.levels[1];
  const fRef = refPyr.levels[0];
  const fSrc = srcPyr.levels[0];

  for (const blk of refBlocks) {
    // Coarse level (1/4): search +-4
    let bestQCost = Number.POSITIVE_INFINITY;
    let bestQDx = 0;
    let bestQDy = 0;
    const coarseCosts: { dx: number; dy: number; cost: number }[] = [];

    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const c = blockGradientCost(qRef, qSrc, blk.cxQ, blk.cyQ, dx, dy);
        if (!Number.isFinite(c)) continue;
        coarseCosts.push({ dx, dy, cost: c });
        if (isBetterShift(c, dx, dy, bestQCost, bestQDx, bestQDy, 0, 0)) {
          bestQCost = c;
          bestQDx = dx;
          bestQDy = dy;
        }
      }
    }

    if (!Number.isFinite(bestQCost) || bestQCost > 36) continue;

    // Distinctiveness check: runner-up at L-inf >= 2 must be >= best + 2
    let runnerUp = Number.POSITIVE_INFINITY;
    for (const item of coarseCosts) {
      if (Math.max(Math.abs(item.dx - bestQDx), Math.abs(item.dy - bestQDy)) >= 2) {
        if (item.cost < runnerUp) runnerUp = item.cost;
      }
    }
    if (!Number.isFinite(runnerUp) || runnerUp - bestQCost < 2) continue;

    // Half level (1/2): search +-2 around 2 * coarse (exact box center 2*cxQ + 1)
    const hPredDx = bestQDx * 2;
    const hPredDy = bestQDy * 2;
    const cxH = Math.min(hRef.w - 7, Math.max(6, blk.cxQ * 2 + 1));
    const cyH = Math.min(hRef.h - 7, Math.max(6, blk.cyQ * 2 + 1));
    let bestHCost = Number.POSITIVE_INFINITY;
    let bestHDx = hPredDx;
    let bestHDy = hPredDy;

    for (let oy = -2; oy <= 2; oy++) {
      for (let ox = -2; ox <= 2; ox++) {
        const dx = hPredDx + ox;
        const dy = hPredDy + oy;
        if (Math.abs(dx) > 8 || Math.abs(dy) > 8) continue;
        const c = blockGradientCost(hRef, hSrc, cxH, cyH, dx, dy, 2);
        if (!Number.isFinite(c)) continue;
        if (isBetterShift(c, dx, dy, bestHCost, bestHDx, bestHDy, hPredDx, hPredDy)) {
          bestHCost = c;
          bestHDx = dx;
          bestHDy = dy;
        }
      }
    }
    if (!Number.isFinite(bestHCost)) continue;

    // Full level (1): search +-2 around 2 * half, clamped +-16, strided 7x7 covering 19x19 window
    const fPredDx = bestHDx * 2;
    const fPredDy = bestHDy * 2;
    const cxF = Math.min(fRef.w - 10, Math.max(9, blk.cxQ * 4 + 2));
    const cyF = Math.min(fRef.h - 10, Math.max(9, blk.cyQ * 4 + 2));
    let bestFCost = Number.POSITIVE_INFINITY;
    let bestFDx = fPredDx;
    let bestFDy = fPredDy;

    for (let oy = -2; oy <= 2; oy++) {
      for (let ox = -2; ox <= 2; ox++) {
        const dx = fPredDx + ox;
        const dy = fPredDy + oy;
        if (Math.abs(dx) > MAX_SHIFT || Math.abs(dy) > MAX_SHIFT) continue;
        const c = blockGradientCost(fRef, fSrc, cxF, cyF, dx, dy, 3);
        if (!Number.isFinite(c)) continue;
        if (isBetterShift(c, dx, dy, bestFCost, bestFDx, bestFDy, fPredDx, fPredDy)) {
          bestFCost = c;
          bestFDx = dx;
          bestFDy = dy;
        }
      }
    }
    if (!Number.isFinite(bestFCost) || bestFCost > 24) continue;

    votes.push({ block: blk, dx: bestFDx, dy: bestFDy, cost: bestFCost });
  }

  const b = votes.length;
  if (b < 8) {
    return {
      dx: 0,
      dy: 0,
      quality: 0,
      inliers: 0,
      qualified: b,
      quadrants: 0,
      meanCost: COST_CAP,
      accepted: false,
    };
  }

  // Consensus voting: each vote as hypothesis, inliers within L-inf <= 1
  let bestInliers: BlockVote[] = [];
  let bestQuadCount = 0;
  let bestResidualSum = Number.POSITIVE_INFINITY;
  let bestNorm = Number.POSITIVE_INFINITY;

  for (let i = 0; i < b; i++) {
    const hyp = votes[i];
    const inliers: BlockVote[] = [];
    let qMask = 0;
    let resSum = 0;
    for (let j = 0; j < b; j++) {
      const v = votes[j];
      if (Math.abs(v.dx - hyp.dx) <= 1 && Math.abs(v.dy - hyp.dy) <= 1) {
        inliers.push(v);
        qMask |= 1 << v.block.quadrant;
        resSum += v.cost;
      }
    }
    const qCount = ((qMask & 1) ? 1 : 0) + ((qMask & 2) ? 1 : 0) + ((qMask & 4) ? 1 : 0) + ((qMask & 8) ? 1 : 0);
    const norm = Math.abs(hyp.dx) + Math.abs(hyp.dy);

    const better =
      inliers.length > bestInliers.length ||
      (inliers.length === bestInliers.length && qCount > bestQuadCount) ||
      (inliers.length === bestInliers.length && qCount === bestQuadCount && resSum < bestResidualSum) ||
      (inliers.length === bestInliers.length && qCount === bestQuadCount && resSum === bestResidualSum && norm < bestNorm);

    if (better) {
      bestInliers = inliers;
      bestQuadCount = qCount;
      bestResidualSum = resSum;
      bestNorm = norm;
    }
  }

  // Componentwise median of winning inliers
  const xs = bestInliers.map((v) => v.dx).sort((x, y) => x - y);
  const ys = bestInliers.map((v) => v.dy).sort((x, y) => x - y);
  const mid = bestInliers.length >> 1;
  const medDx = bestInliers.length % 2 === 1 ? xs[mid] : Math.round((xs[mid - 1] + xs[mid]) / 2);
  const medDy = bestInliers.length % 2 === 1 ? ys[mid] : Math.round((ys[mid - 1] + ys[mid]) / 2);

  // 3x3 trimmed-mean refinement (drop highest 25% of inlier block costs)
  let refinedDx = medDx;
  let refinedDy = medDy;
  let refinedCost = Number.POSITIVE_INFINITY;
  const keepCount = Math.max(1, bestInliers.length - Math.floor(bestInliers.length * 0.25));

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const dx = medDx + ox;
      const dy = medDy + oy;
      if (Math.abs(dx) > MAX_SHIFT || Math.abs(dy) > MAX_SHIFT) continue;
      const costs: number[] = [];
      for (const v of bestInliers) {
        const cxF = Math.min(fRef.w - 10, Math.max(9, v.block.cxQ * 4 + 2));
        const cyF = Math.min(fRef.h - 10, Math.max(9, v.block.cyQ * 4 + 2));
        const c = blockGradientCost(fRef, fSrc, cxF, cyF, dx, dy, 3);
        if (Number.isFinite(c)) costs.push(c);
      }
      if (costs.length < keepCount) continue;
      costs.sort((u, v) => u - v);
      let sum = 0;
      for (let k = 0; k < keepCount; k++) sum += costs[k];
      const trimMean = sum / keepCount;
      if (isBetterShift(trimMean, dx, dy, refinedCost, refinedDx, refinedDy, medDx, medDy)) {
        refinedCost = trimMean;
        refinedDx = dx;
        refinedDy = dy;
      }
    }
  }

  // Re-evaluate final inlier metrics around refined shift
  let finalInliers = 0;
  let finalQMask = 0;
  let finalCostSum = 0;
  for (const v of votes) {
    if (Math.abs(v.dx - refinedDx) <= 1 && Math.abs(v.dy - refinedDy) <= 1) {
      const cxF = Math.min(fRef.w - 10, Math.max(9, v.block.cxQ * 4 + 2));
      const cyF = Math.min(fRef.h - 10, Math.max(9, v.block.cyQ * 4 + 2));
      const c = blockGradientCost(fRef, fSrc, cxF, cyF, refinedDx, refinedDy, 3);
      if (Number.isFinite(c)) {
        finalInliers++;
        finalQMask |= 1 << v.block.quadrant;
        finalCostSum += c;
      }
    }
  }

  const m = finalInliers;
  const a = ((finalQMask & 1) ? 1 : 0) + ((finalQMask & 2) ? 1 : 0) + ((finalQMask & 4) ? 1 : 0) + ((finalQMask & 8) ? 1 : 0);
  const e = m > 0 ? finalCostSum / m : COST_CAP;
  const quality = (m / Math.max(1, b)) * (a / 4) * Math.max(0, 1 - e / COST_CAP);
  const accepted = m >= 8 && m / b >= 0.5 && a >= 3 && quality >= 0.35;

  return {
    dx: accepted ? refinedDx : 0,
    dy: accepted ? refinedDy : 0,
    quality,
    inliers: m,
    qualified: b,
    quadrants: a,
    meanCost: e,
    accepted,
  };
}

export function alignSequence(
  frames: readonly Uint8ClampedArray[],
  w: number,
  h: number,
  enabled: boolean,
  onProgress?: (done: number, total: number) => void
): SequenceAlignmentResult {
  const n = frames.length;
  const refIdx = Math.floor(n / 2);

  if (!enabled || n <= 1) {
    return {
      shifts: Array.from({ length: n }, () => ({ dx: 0, dy: 0 })),
      diagnostics: Array.from({ length: n }, () => ({
        dx: 0,
        dy: 0,
        quality: 1,
        inliers: 0,
        qualified: 0,
        quadrants: 4,
        meanCost: 0,
        accepted: true,
      })),
      acceptedIndices: Array.from({ length: n }, (_, i) => i),
      unreliable: false,
      reason: null,
    };
  }

  const refPyr = buildLumaPyramid(frames[refIdx], w, h);
  const refBlocks = selectReferenceBlocks(refPyr);

  if (refBlocks.length < 8) {
    return {
      shifts: Array.from({ length: n }, () => ({ dx: 0, dy: 0 })),
      diagnostics: Array.from({ length: n }, (_, i) => ({
        dx: 0,
        dy: 0,
        quality: i === refIdx ? 1 : 0,
        inliers: 0,
        qualified: refBlocks.length,
        quadrants: 0,
        meanCost: COST_CAP,
        accepted: true,
      })),
      acceptedIndices: Array.from({ length: n }, (_, i) => i),
      unreliable: true,
      reason: 'Not enough textured blocks for alignment · using original frames',
    };
  }

  const shifts: Shift2D[] = new Array(n);
  const diagnostics: FrameAlignmentResult[] = new Array(n);
  const acceptedIndices: number[] = [];
  let scratchPyr: LumaPyramid | undefined;

  for (let i = 0; i < n; i++) {
    if (i === refIdx) {
      shifts[i] = { dx: 0, dy: 0 };
      diagnostics[i] = {
        dx: 0,
        dy: 0,
        quality: 1,
        inliers: refBlocks.length,
        qualified: refBlocks.length,
        quadrants: 4,
        meanCost: 0,
        accepted: true,
      };
      acceptedIndices.push(i);
    } else {
      scratchPyr = buildLumaPyramid(frames[i], w, h, scratchPyr);
      const res = alignPyramidToRef(refPyr, refBlocks, scratchPyr);
      diagnostics[i] = res;
      shifts[i] = { dx: res.dx, dy: res.dy };
      if (res.accepted) {
        acceptedIndices.push(i);
      }
    }
    onProgress?.(i + 1, n);
  }

  const minAccepted = Math.max(4, Math.ceil(0.6 * n));
  if (acceptedIndices.length < minAccepted) {
    return {
      shifts: Array.from({ length: n }, () => ({ dx: 0, dy: 0 })),
      diagnostics,
      acceptedIndices: Array.from({ length: n }, (_, i) => i),
      unreliable: true,
      reason: 'Alignment unreliable · using original frames',
    };
  }

  return {
    shifts,
    diagnostics,
    acceptedIndices,
    unreliable: false,
    reason: null,
  };
}

export function alignExtraFrame(
  refFrame: Uint8ClampedArray,
  extraFrame: Uint8ClampedArray,
  w: number,
  h: number
): FrameAlignmentResult {
  const refPyr = buildLumaPyramid(refFrame, w, h);
  const refBlocks = selectReferenceBlocks(refPyr);
  const srcPyr = buildLumaPyramid(extraFrame, w, h);
  return alignPyramidToRef(refPyr, refBlocks, srcPyr);
}
