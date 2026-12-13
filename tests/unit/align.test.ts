import { describe, expect, it } from 'vitest';
import {
  alignPyramidToRef,
  alignSequence,
  buildLumaPyramid,
  selectReferenceBlocks,
} from '../../src/engine/align.ts';
import { computeValidCrop } from '../../src/engine/maps.ts';

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s ^= (s << 13) >>> 0;
    s ^= s >>> 17;
    s ^= (s << 5) >>> 0;
    return (s >>> 0) / 4294967296;
  };
}

function makeRichWorld(W: number, H: number, seed = 42): Uint8ClampedArray {
  const rng = makeRng(seed);
  const rgba = new Uint8ClampedArray(W * H * 4);
  // Paint varied non-repetitive architectural features & fine textures across all 4 quadrants
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const base =
        110 +
        Math.sin(x * 0.047 + y * 0.013) * 30 +
        Math.cos(y * 0.061 - x * 0.019) * 28 +
        Math.sin((x * x + y * y) * 0.00018) * 24;
      rgba[o] = Math.max(0, Math.min(255, Math.round(base + 10)));
      rgba[o + 1] = Math.max(0, Math.min(255, Math.round(base)));
      rgba[o + 2] = Math.max(0, Math.min(255, Math.round(base - 12)));
      rgba[o + 3] = 255;
    }
  }
  // Add crisp geometric rectangles, circles & diagonal bars of varied sizes across the whole image
  for (let k = 0; k < 140; k++) {
    const rx = Math.floor(rng() * (W - 30));
    const ry = Math.floor(rng() * (H - 30));
    const rw = 8 + Math.floor(rng() * 34);
    const rh = 8 + Math.floor(rng() * 30);
    const r = Math.floor(rng() * 230);
    const g = Math.floor(rng() * 230);
    const b = Math.floor(rng() * 230);
    for (let y = ry; y < Math.min(H, ry + rh); y++) {
      for (let x = rx; x < Math.min(W, rx + rw); x++) {
        const o = (y * W + x) * 4;
        rgba[o] = r;
        rgba[o + 1] = g;
        rgba[o + 2] = b;
      }
    }
  }
  return rgba;
}

function cropFromWorld(
  world: Uint8ClampedArray,
  worldW: number,
  w: number,
  h: number,
  originX: number,
  originY: number,
  shiftToRefDx: number,
  shiftToRefDy: number,
  occludeFraction = 0,
  occSeed = 1
): Uint8ClampedArray {
  // World point (wx, wy) sits at ref (wx - originX, wy - originY).
  // For source frame with shift s=(dx, dy), q = p - s reads world (originX + x - dx, originY + y - dy)
  // Wait: if p in ref maps to q = p - s in source, then source pixel q=(qx, qy) represents ref pixel p = q + s,
  // which corresponds to world (originX + qx + dx, originY + qy + dy)!
  const out = new Uint8ClampedArray(w * h * 4);
  for (let qy = 0; qy < h; qy++) {
    const wy = originY + qy + shiftToRefDy;
    for (let qx = 0; qx < w; qx++) {
      const wx = originX + qx + shiftToRefDx;
      const so = (wy * worldW + wx) * 4;
      const doff = (qy * w + qx) * 4;
      out[doff] = world[so];
      out[doff + 1] = world[so + 1];
      out[doff + 2] = world[so + 2];
      out[doff + 3] = 255;
    }
  }

  if (occludeFraction > 0) {
    // Stamp moving pedestrians occupying ~occludeFraction of the image
    const rng = makeRng(occSeed);
    const targetPixels = Math.floor(w * h * occludeFraction);
    let covered = 0;
    while (covered < targetPixels) {
      const rw = 24 + Math.floor(rng() * 44);
      const rh = 40 + Math.floor(rng() * 70);
      const rx = Math.floor(rng() * (w - rw));
      const ry = Math.floor(rng() * (h - rh));
      const cr = Math.floor(rng() * 255);
      const cg = Math.floor(rng() * 255);
      const cb = Math.floor(rng() * 255);
      for (let y = ry; y < ry + rh; y++) {
        for (let x = rx; x < rx + rw; x++) {
          const o = (y * w + x) * 4;
          out[o] = cr;
          out[o + 1] = cg;
          out[o + 2] = cb;
        }
      }
      covered += rw * rh;
    }
  }
  return out;
}

describe('alignSequence & alignPyramidToRef', () => {
  it('recovers >=95% of 100 known shifts with 20-35% occlusion and p95 L-inf error <= 1px', () => {
    const w = 320;
    const h = 200;
    const pad = 24;
    const worldW = w + pad * 2;
    const worldH = h + pad * 2;
    const world = makeRichWorld(worldW, worldH, 12345);
    const refFrame = cropFromWorld(world, worldW, w, h, pad, pad, 0, 0, 0);
    const refPyr = buildLumaPyramid(refFrame, w, h);
    const refBlocks = selectReferenceBlocks(refPyr);
    expect(refBlocks.length).toBeGreaterThanOrEqual(20);

    const rng = makeRng(999);
    const testShifts: [number, number][] = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [4, -2], [-4, 3], [8, -5], [-8, 6],
      [16, 0], [-16, 0], [0, 16], [0, -16],
      [12, -12], [-14, 11],
    ];
    while (testShifts.length < 100) {
      const dx = Math.floor(rng() * 33) - 16;
      const dy = Math.floor(rng() * 33) - 16;
      testShifts.push([dx, dy]);
    }

    let acceptedCount = 0;
    const errors: number[] = [];

    for (let i = 0; i < testShifts.length; i++) {
      const [trueDx, trueDy] = testShifts[i];
      const occ = 0.20 + (i % 4) * 0.05; // 20% .. 35% moving occlusion
      const srcFrame = cropFromWorld(world, worldW, w, h, pad, pad, trueDx, trueDy, occ, 700 + i);
      const srcPyr = buildLumaPyramid(srcFrame, w, h);
      const res = alignPyramidToRef(refPyr, refBlocks, srcPyr);
      if (res.accepted) {
        acceptedCount++;
        const err = Math.max(Math.abs(res.dx - trueDx), Math.abs(res.dy - trueDy));
        errors.push(err);
      }
    }

    expect(acceptedCount / testShifts.length).toBeGreaterThanOrEqual(0.95);
    errors.sort((a, b) => a - b);
    const p95 = errors[Math.min(errors.length - 1, Math.floor(errors.length * 0.95))];
    expect(p95).toBeLessThanOrEqual(1);
  });

  it('rejects flat walls and unrelated scene cuts cleanly without crashing', () => {
    const w = 240;
    const h = 160;
    const flat1 = new Uint8ClampedArray(w * h * 4).fill(128);
    const flat2 = new Uint8ClampedArray(w * h * 4).fill(130);
    const flatSeq = alignSequence([flat1, flat2, flat1, flat2], w, h, true);
    expect(flatSeq.unreliable).toBe(true);
    expect(flatSeq.shifts.every((s) => s.dx === 0 && s.dy === 0)).toBe(true);

    // Scene cut between two totally unrelated scenes
    const worldA = makeRichWorld(w, h, 111);
    const worldB = makeRichWorld(w, h, 222);
    const refPyr = buildLumaPyramid(worldA, w, h);
    const refBlocks = selectReferenceBlocks(refPyr);
    const cutRes = alignPyramidToRef(refPyr, refBlocks, buildLumaPyramid(worldB, w, h));
    expect(cutRes.accepted).toBe(false);
  });

  it('guarantees zero shifts when Off and valid inverse-mapped crop bounds when On', () => {
    const w = 240;
    const h = 160;
    const pad = 20;
    const world = makeRichWorld(w + pad * 2, h + pad * 2, 77);
    const shiftsIn = [
      { dx: -5, dy: 3 },
      { dx: 0, dy: 0 },
      { dx: 6, dy: -4 },
      { dx: -2, dy: 2 },
    ];
    const frames = shiftsIn.map((s) =>
      cropFromWorld(world, w + pad * 2, w, h, pad, pad, s.dx, s.dy, 0)
    );

    const off = alignSequence(frames, w, h, false);
    expect(off.shifts.every((s) => s.dx === 0 && s.dy === 0)).toBe(true);

    const on = alignSequence(frames, w, h, true);
    expect(on.unreliable).toBe(false);
    const crop = computeValidCrop(w, h, on.shifts, on.acceptedIndices);
    for (const idx of on.acceptedIndices) {
      const s = on.shifts[idx];
      expect(crop.L - s.dx).toBeGreaterThanOrEqual(0);
      expect(crop.R - 1 - s.dx).toBeLessThan(w);
      expect(crop.T - s.dy).toBeGreaterThanOrEqual(0);
      expect(crop.B - 1 - s.dy).toBeLessThan(h);
    }
  });
});
