// Pure-pixel temporal consensus compositor & spatial label smoothing (PLAN.md §4.2–4.3).
// Every output pixel comes verbatim from ONE real source frame index — zero color synthesis.

import {
  INVALID_LABEL,
  computeValidCrop,
  renderPhotoFromMap,
  type CropRect,
  type Shift2D,
} from './maps.ts';

export const CONSENSUS_TOLERANCE = 16;

export interface ConsensusInput {
  frames: readonly Uint8ClampedArray[];
  frameTimes: readonly number[];
  duration: number;
  shifts: readonly Shift2D[];
  acceptedIndices: readonly number[];
  w: number;
  h: number;
  refIndex: number;
  onProgress?: (rowsDone: number, totalRows: number) => void;
}

export interface ConsensusOutput {
  baseSourceFrameMap: Uint8Array;
  confidenceMap: Uint8Array;
  uncoveredMask: Uint8Array;
  photoRgba: Uint8ClampedArray;
  crop: CropRect;
  stableEvidenceRatio: number;
  uncertainPixelCount: number;
  validPixelCount: number;
}

export interface PixelSupportDetail {
  supportCount: number;
  totalAccepted: number;
  quartiles: number;
  meanDist: number;
  confidence: number;
  uncertain: boolean;
}

function lInfDist(r0: number, g0: number, b0: number, r1: number, g1: number, b1: number): number {
  const dr = r0 > r1 ? r0 - r1 : r1 - r0;
  const dg = g0 > g1 ? g0 - g1 : g1 - g0;
  const db = b0 > b1 ? b0 - b1 : b1 - b0;
  return dr >= dg ? (dr >= db ? dr : db) : (dg >= db ? dg : db);
}

function countBits4(mask: number): number {
  return ((mask & 1) ? 1 : 0) + ((mask & 2) ? 1 : 0) + ((mask & 4) ? 1 : 0) + ((mask & 8) ? 1 : 0);
}

export function solveConsensusPlate(input: ConsensusInput): ConsensusOutput {
  const { frames, frameTimes, duration, shifts, acceptedIndices, w, h, refIndex, onProgress } = input;
  const K = acceptedIndices.length;
  const P = w * h;
  const tau = CONSENSUS_TOLERANCE;
  const crop = computeValidCrop(w, h, shifts, acceptedIndices);

  const baseSourceFrameMap = new Uint8Array(P);
  baseSourceFrameMap.fill(INVALID_LABEL);
  const confidenceMap = new Uint8Array(P);
  const uncoveredMask = new Uint8Array(P);
  const photoRgba = new Uint8ClampedArray(P * 4);

  if (K === 0) {
    return {
      baseSourceFrameMap,
      confidenceMap,
      uncoveredMask,
      photoRgba,
      crop,
      stableEvidenceRatio: 0,
      uncertainPixelCount: 0,
      validPixelCount: 0,
    };
  }

  // Precompute per-accepted-frame metadata for tight zero-allocation loops
  const accFrames = new Array<Uint8ClampedArray>(K);
  const accDx = new Int32Array(K);
  const accDy = new Int32Array(K);
  const accIds = new Uint8Array(K);
  const accRefDt = new Float64Array(K);
  const accQuartileBit = new Uint8Array(K);
  const tRef = frameTimes[refIndex] ?? 0;
  const safeDur = duration > 0 ? duration : Math.max(0.001, frameTimes[frameTimes.length - 1] || 1);

  for (let k = 0; k < K; k++) {
    const id = acceptedIndices[k];
    accFrames[k] = frames[id];
    accDx[k] = shifts[id].dx;
    accDy[k] = shifts[id].dy;
    accIds[k] = id;
    accRefDt[k] = Math.abs((frameTimes[id] ?? 0) - tRef);
    const q = Math.min(3, Math.max(0, Math.floor(((frameTimes[id] ?? 0) * 4) / safeDur)));
    accQuartileBit[k] = 1 << q;
  }

  const refAcceptedSlot = acceptedIndices.indexOf(refIndex);
  const minSupportThreshold = Math.max(3, Math.ceil(0.55 * K));

  // Temporary buffers: tempLabel(P), muR/G/B(3P), dmin(P) -> exactly 5P bytes matching PLAN.md budget!
  const tempLabel = new Uint8Array(P);
  tempLabel.fill(INVALID_LABEL);
  const muR = new Uint8Array(P);
  const muG = new Uint8Array(P);
  const muB = new Uint8Array(P);
  const dminBuf = new Uint8Array(P);

  // Per-row precomputed base byte offsets per accepted frame
  const rowBaseOffsets = new Int32Array(K);

  // Fixed-size candidate scratch arrays (max 3 candidates: slot0, slot1, ref fallback)
  const candR = new Int32Array(3);
  const candG = new Int32Array(3);
  const candB = new Int32Array(3);
  const candId = new Int32Array(3);
  const candRefDt = new Float64Array(3);

  // Also cache pixel samples across K frames for the current pixel in fixed arrays (K <= 32)
  const pixR = new Uint8Array(K);
  const pixG = new Uint8Array(K);
  const pixB = new Uint8Array(K);

  const validW = crop.R - crop.L;
  const validH = crop.B - crop.T;
  const validPixelCount = Math.max(0, validW * validH);
  let uncertainPixelCount = 0;

  // Pass 1: Temporal candidate nomination + verification + medoid selection (32 rows per chunk)
  for (let y = crop.T; y < crop.B; y++) {
    for (let k = 0; k < K; k++) {
      rowBaseOffsets[k] = ((y - accDy[k]) * w - accDx[k]) * 4;
    }
    const rowOff = y * w;

    for (let x = crop.L; x < crop.R; x++) {
      const p = rowOff + x;
      const x4 = x * 4;

      // Read all K samples for pixel p
      for (let k = 0; k < K; k++) {
        const f = accFrames[k];
        const o = rowBaseOffsets[k] + x4;
        pixR[k] = f[o];
        pixG[k] = f[o + 1];
        pixB[k] = f[o + 2];
      }

      // Step 1: 2-slot Boyer-Moore-style temporal representative nomination
      let s0Count = 0;
      let s0R = 0;
      let s0G = 0;
      let s0B = 0;
      let s0Idx = 0;

      let s1Count = 0;
      let s1R = 0;
      let s1G = 0;
      let s1B = 0;
      let s1Idx = 0;

      for (let k = 0; k < K; k++) {
        const r = pixR[k];
        const g = pixG[k];
        const b = pixB[k];

        const d0 = s0Count > 0 ? lInfDist(r, g, b, s0R, s0G, s0B) : 256;
        const d1 = s1Count > 0 ? lInfDist(r, g, b, s1R, s1G, s1B) : 256;

        if (d0 <= tau && (d0 <= d1 || d1 > tau)) {
          s0Count++;
        } else if (d1 <= tau) {
          s1Count++;
        } else if (s0Count === 0) {
          s0R = r;
          s0G = g;
          s0B = b;
          s0Idx = k;
          s0Count = 1;
        } else if (s1Count === 0) {
          s1R = r;
          s1G = g;
          s1B = b;
          s1Idx = k;
          s1Count = 1;
        } else {
          s0Count--;
          s1Count--;
        }
      }

      // Collect up to 3 candidates (surviving slots + reference fallback)
      let candCount = 0;
      if (s0Count > 0) {
        candR[candCount] = s0R;
        candG[candCount] = s0G;
        candB[candCount] = s0B;
        candId[candCount] = accIds[s0Idx];
        candRefDt[candCount] = accRefDt[s0Idx];
        candCount++;
      }
      if (s1Count > 0) {
        candR[candCount] = s1R;
        candG[candCount] = s1G;
        candB[candCount] = s1B;
        candId[candCount] = accIds[s1Idx];
        candRefDt[candCount] = accRefDt[s1Idx];
        candCount++;
      }
      const fallbackSlot = refAcceptedSlot >= 0 ? refAcceptedSlot : 0;
      candR[candCount] = pixR[fallbackSlot];
      candG[candCount] = pixG[fallbackSlot];
      candB[candCount] = pixB[fallbackSlot];
      candId[candCount] = accIds[fallbackSlot];
      candRefDt[candCount] = accRefDt[fallbackSlot];
      candCount++;

      // Step 2: Verify each candidate's exact support across all K frames
      let winSupport = -1;
      let winDistSum = 0x7fffffff;
      let winRefDt = Number.POSITIVE_INFINITY;
      let winCandId = 255;
      let winSumR = 0;
      let winSumG = 0;
      let winSumB = 0;
      let winIdx = 0;

      for (let c = 0; c < candCount; c++) {
        const cr = candR[c];
        const cg = candG[c];
        const cb = candB[c];
        let sup = 0;
        let dSum = 0;
        let sr = 0;
        let sg = 0;
        let sb = 0;

        for (let k = 0; k < K; k++) {
          const dist = lInfDist(pixR[k], pixG[k], pixB[k], cr, cg, cb);
          if (dist <= tau) {
            sup++;
            dSum += dist;
            sr += pixR[k];
            sg += pixG[k];
            sb += pixB[k];
          }
        }

        const better =
          sup > winSupport ||
          (sup === winSupport && dSum < winDistSum) ||
          (sup === winSupport && dSum === winDistSum && candRefDt[c] < winRefDt) ||
          (sup === winSupport && dSum === winDistSum && candRefDt[c] === winRefDt && candId[c] < winCandId);

        if (better) {
          winSupport = sup;
          winDistSum = dSum;
          winRefDt = candRefDt[c];
          winCandId = candId[c];
          winSumR = sr;
          winSumG = sg;
          winSumB = sb;
          winIdx = c;
        }
      }

      // Compute support-set mean mu (ONLY as distance center, never written to output!)
      const mr = winSupport > 0 ? Math.round(winSumR / winSupport) : candR[winIdx];
      const mg = winSupport > 0 ? Math.round(winSumG / winSupport) : candG[winIdx];
      const mb = winSupport > 0 ? Math.round(winSumB / winSupport) : candB[winIdx];

      // Step 3: Select medoid real frame j minimizing ||C_i - mu||^2 within D(C_i, mu) <= tau
      let bestJ = winCandId;
      let bestSqDist = 0x7fffffff;
      let bestJRefDt = Number.POSITIVE_INFINITY;
      let supCount = 0;
      let qMask = 0;
      let distSumMu = 0;
      let dmin = 255;

      for (let k = 0; k < K; k++) {
        const dr = pixR[k] - mr;
        const dg = pixG[k] - mg;
        const db = pixB[k] - mb;
        const adr = dr < 0 ? -dr : dr;
        const adg = dg < 0 ? -dg : dg;
        const adb = db < 0 ? -db : db;
        const linf = adr >= adg ? (adr >= adb ? adr : adb) : (adg >= adb ? adg : adb);

        if (linf <= tau) {
          supCount++;
          qMask |= accQuartileBit[k];
          distSumMu += linf;
          if (linf < dmin) dmin = linf;

          const sq = dr * dr + dg * dg + db * db;
          const id = accIds[k];
          const dt = accRefDt[k];
          if (
            sq < bestSqDist ||
            (sq === bestSqDist && dt < bestJRefDt) ||
            (sq === bestSqDist && dt === bestJRefDt && id < bestJ)
          ) {
            bestSqDist = sq;
            bestJRefDt = dt;
            bestJ = id;
          }
        }
      }

      if (supCount === 0) {
        dmin = tau;
      }

      // Confidence & uncovered warning (PLAN.md §4.3)
      const fRatio = supCount / K;
      const quartiles = countBits4(qMask);
      const meanDist = supCount > 0 ? distSumMu / supCount : tau;
      const conf = fRatio * Math.min(1, quartiles / 3) * Math.max(0, 1 - meanDist / 32);
      const confByte = Math.max(0, Math.min(255, Math.round(255 * conf)));
      const uncertain = supCount < minSupportThreshold || quartiles < 2 || conf < 0.4 ? 1 : 0;

      tempLabel[p] = bestJ;
      muR[p] = mr;
      muG[p] = mg;
      muB[p] = mb;
      dminBuf[p] = dmin;
      confidenceMap[p] = confByte;
      uncoveredMask[p] = uncertain;
      uncertainPixelCount += uncertain;
    }

    if (onProgress && ((y - crop.T + 1) % 32 === 0 || y === crop.B - 1)) {
      onProgress(y - crop.T + 1, validH);
    }
  }

  // Pass 2: Spatial coherence (fixed 8x8 block champions + 3x3 label mode with color guard)
  const blocksX = Math.ceil(w / 8);
  const blocksY = Math.ceil(h / 8);
  const blockChampion = new Uint8Array(blocksX * blocksY);
  const blockChampionVotes = new Uint8Array(blocksX * blocksY);
  blockChampion.fill(INVALID_LABEL);

  // Reusable histogram for up to 32 frame labels (IDs < 32 for base stack)
  const hist = new Uint16Array(256);
  const usedLabels = new Uint8Array(64);

  // Precompute frameRefDt by frame ID for tie-breaking
  const idRefDt = new Float64Array(256);
  for (let i = 0; i < frameTimes.length && i < 255; i++) {
    idRefDt[i] = Math.abs(frameTimes[i] - tRef);
  }

  for (let by = 0; by < blocksY; by++) {
    const py0 = Math.max(crop.T, by * 8);
    const py1 = Math.min(crop.B, by * 8 + 8);
    if (py0 >= py1) continue;
    for (let bx = 0; bx < blocksX; bx++) {
      const px0 = Math.max(crop.L, bx * 8);
      const px1 = Math.min(crop.R, bx * 8 + 8);
      if (px0 >= px1) continue;

      let usedCount = 0;
      for (let y = py0; y < py1; y++) {
        const rOff = y * w;
        for (let x = px0; x < px1; x++) {
          const p = rOff + x;
          if (uncoveredMask[p] !== 0) continue;
          const lbl = tempLabel[p];
          if (lbl === INVALID_LABEL) continue;
          if (hist[lbl] === 0) {
            usedLabels[usedCount++] = lbl;
          }
          hist[lbl]++;
        }
      }

      let bestLbl = INVALID_LABEL;
      let bestVotes = 0;
      let bestDt = Number.POSITIVE_INFINITY;
      for (let u = 0; u < usedCount; u++) {
        const lbl = usedLabels[u];
        const v = hist[lbl];
        hist[lbl] = 0;
        const dt = idRefDt[lbl];
        if (
          v > bestVotes ||
          (v === bestVotes && dt < bestDt) ||
          (v === bestVotes && dt === bestDt && lbl < bestLbl)
        ) {
          bestVotes = v;
          bestDt = dt;
          bestLbl = lbl;
        }
      }

      const bIdx = by * blocksX + bx;
      blockChampion[bIdx] = bestLbl;
      blockChampionVotes[bIdx] = bestVotes;
    }
  }

  // Per-pixel read-only smoothing pass
  const nUsed = new Uint8Array(9);
  for (let y = crop.T; y < crop.B; y++) {
    const rowOff = y * w;
    const by = y >> 3;
    const ny0 = y > crop.T ? y - 1 : y;
    const ny1 = y + 1 < crop.B ? y + 1 : y;

    for (let x = crop.L; x < crop.R; x++) {
      const p = rowOff + x;
      const origLbl = tempLabel[p];
      if (uncoveredMask[p] !== 0) {
        baseSourceFrameMap[p] = origLbl;
        continue;
      }

      const maxGuard = Math.min(tau, dminBuf[p] + 3);
      const mr = muR[p];
      const mg = muG[p];
      const mb = muB[p];

      // 3x3 neighborhood mode from original tempLabel
      const nx0 = x > crop.L ? x - 1 : x;
      const nx1 = x + 1 < crop.R ? x + 1 : x;
      let nu = 0;
      for (let ny = ny0; ny <= ny1; ny++) {
        const nr = ny * w;
        for (let nx = nx0; nx <= nx1; nx++) {
          const lbl = tempLabel[nr + nx];
          if (lbl === INVALID_LABEL) continue;
          if (hist[lbl] === 0) nUsed[nu++] = lbl;
          hist[lbl]++;
        }
      }

      let modeLbl = INVALID_LABEL;
      let modeVotes = 0;
      let modeDt = Number.POSITIVE_INFINITY;
      for (let u = 0; u < nu; u++) {
        const lbl = nUsed[u];
        const v = hist[lbl];
        hist[lbl] = 0;
        const dt = idRefDt[lbl];
        if (
          v > modeVotes ||
          (v === modeVotes && dt < modeDt) ||
          (v === modeVotes && dt === modeDt && lbl < modeLbl)
        ) {
          modeVotes = v;
          modeDt = dt;
          modeLbl = lbl;
        }
      }

      let finalLbl = origLbl;
      let adopted = false;

      // Priority 1: local 3x3 mode (>= 4 votes)
      if (modeVotes >= 4 && modeLbl !== INVALID_LABEL && modeLbl !== origLbl) {
        const sh = shifts[modeLbl];
        const f = frames[modeLbl];
        const o = ((y - sh.dy) * w + (x - sh.dx)) * 4;
        if (lInfDist(f[o], f[o + 1], f[o + 2], mr, mg, mb) <= maxGuard) {
          finalLbl = modeLbl;
          adopted = true;
        }
      }

      // Priority 2: 8x8 block champion (>= 4 votes)
      if (!adopted) {
        const bIdx = by * blocksX + (x >> 3);
        const bLbl = blockChampion[bIdx];
        if (blockChampionVotes[bIdx] >= 4 && bLbl !== INVALID_LABEL && bLbl !== origLbl) {
          const sh = shifts[bLbl];
          const f = frames[bLbl];
          const o = ((y - sh.dy) * w + (x - sh.dx)) * 4;
          if (lInfDist(f[o], f[o + 1], f[o + 2], mr, mg, mb) <= maxGuard) {
            finalLbl = bLbl;
          }
        }
      }

      baseSourceFrameMap[p] = finalLbl;
    }
  }

  // Pass 3: Pure-pixel copy from source frames using baseSourceFrameMap
  renderPhotoFromMap(frames, shifts, baseSourceFrameMap, w, h, photoRgba);

  const stableEvidenceRatio =
    validPixelCount > 0 ? 1 - uncertainPixelCount / validPixelCount : 0;

  return {
    baseSourceFrameMap,
    confidenceMap,
    uncoveredMask,
    photoRgba,
    crop,
    stableEvidenceRatio,
    uncertainPixelCount,
    validPixelCount,
  };
}

/**
 * Single-pixel support detail recomputation for Inspect & debug probe(x, y).
 */
export function computePixelSupportDetail(
  frames: readonly (Uint8ClampedArray | null)[],
  frameTimes: readonly number[],
  duration: number,
  shifts: readonly Shift2D[],
  acceptedIndices: readonly number[],
  w: number,
  h: number,
  x: number,
  y: number,
  selectedLabel: number
): PixelSupportDetail {
  const K = acceptedIndices.length;
  if (K === 0 || selectedLabel === INVALID_LABEL) {
    return { supportCount: 0, totalAccepted: K, quartiles: 0, meanDist: 255, confidence: 0, uncertain: true };
  }
  const selFrame = frames[selectedLabel];
  const selShift = shifts[selectedLabel];
  if (!selFrame || !selShift) {
    return { supportCount: 0, totalAccepted: K, quartiles: 0, meanDist: 255, confidence: 0, uncertain: true };
  }
  const sqx = x - selShift.dx;
  const sqy = y - selShift.dy;
  if (sqx < 0 || sqx >= w || sqy < 0 || sqy >= h) {
    return { supportCount: 0, totalAccepted: K, quartiles: 0, meanDist: 255, confidence: 0, uncertain: true };
  }
  const so = (sqy * w + sqx) * 4;
  const sr = selFrame[so];
  const sg = selFrame[so + 1];
  const sb = selFrame[so + 2];

  const safeDur = duration > 0 ? duration : 1;
  let supportCount = 0;
  let qMask = 0;
  let distSum = 0;

  for (let k = 0; k < K; k++) {
    const id = acceptedIndices[k];
    const f = frames[id];
    const sh = shifts[id];
    if (!f || !sh) continue;
    const qx = x - sh.dx;
    const qy = y - sh.dy;
    if (qx < 0 || qx >= w || qy < 0 || qy >= h) continue;
    const o = (qy * w + qx) * 4;
    const d = lInfDist(f[o], f[o + 1], f[o + 2], sr, sg, sb);
    if (d <= CONSENSUS_TOLERANCE) {
      supportCount++;
      distSum += d;
      const q = Math.min(3, Math.max(0, Math.floor(((frameTimes[id] ?? 0) * 4) / safeDur)));
      qMask |= 1 << q;
    }
  }

  const quartiles = countBits4(qMask);
  const meanDist = supportCount > 0 ? distSum / supportCount : CONSENSUS_TOLERANCE;
  const confidence = (supportCount / K) * Math.min(1, quartiles / 3) * Math.max(0, 1 - meanDist / 32);
  const minSup = Math.max(3, Math.ceil(0.55 * K));
  const uncertain = supportCount < minSup || quartiles < 2 || confidence < 0.4;

  return {
    supportCount,
    totalAccepted: K,
    quartiles,
    meanDist,
    confidence,
    uncertain,
  };
}
