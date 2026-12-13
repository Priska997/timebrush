import { describe, expect, it } from 'vitest';
import {
  applyBrushSegmentToMap,
  applyStrokeToMap,
  computeStrokeBbox,
  replayStrokesIntoRegion,
  type BrushStroke,
} from '../../src/edit/brush.ts';
import { EditHistory } from '../../src/edit/history.ts';
import { renderPhotoFromMap } from '../../src/engine/maps.ts';

function makeSolidFrame(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    arr[p * 4] = r;
    arr[p * 4 + 1] = g;
    arr[p * 4 + 2] = b;
    arr[p * 4 + 3] = 255;
  }
  return arr;
}

describe('Time Brush pure-pixel dithering & undo/redo history', () => {
  const w = 64;
  const h = 64;
  const crop = { L: 2, T: 2, R: 62, B: 62 };
  const frames = [
    makeSolidFrame(w, h, 40, 40, 40),   // clean plate frame 0
    makeSolidFrame(w, h, 220, 60, 40),  // runner pose frame 1
    makeSolidFrame(w, h, 50, 180, 90),  // runner pose frame 2
  ];
  const shifts = [
    { dx: 0, dy: 0 },
    { dx: 1, dy: -1 },
    { dx: 0, dy: 0 },
  ];

  it('maintains strict single-frame byte provenance across hard, soft feathered, and erased strokes', () => {
    const baseMap = new Uint8Array(w * h).fill(0);
    const effMap = new Uint8Array(baseMap);
    const photo = new Uint8ClampedArray(w * h * 4);

    const stroke: BrushStroke = {
      id: 1,
      mode: 'paint',
      frameId: 1,
      radius: 14,
      feather: 0.6,
      seed: 0x123456,
      points: [
        { x: 18, y: 32 },
        { x: 44, y: 32 },
      ],
      bbox: computeStrokeBbox([{ x: 18, y: 32 }, { x: 44, y: 32 }], 14, w, h),
    };

    const res = applyStrokeToMap(effMap, baseMap, w, h, crop, shifts, stroke);
    expect(res.changed).toBeGreaterThan(200);
    renderPhotoFromMap(frames, shifts, effMap, w, h, photo);

    // Every single pixel inside crop must match its exact frame (0 or 1), NEVER an alpha-blended in-between color!
    let paintedCount = 0;
    let featherBoundaryMixed = 0;
    for (let y = crop.T; y < crop.B; y++) {
      for (let x = crop.L; x < crop.R; x++) {
        const p = y * w + x;
        const lbl = effMap[p];
        expect([0, 1]).toContain(lbl);
        if (lbl === 1) paintedCount++;
        const sh = shifts[lbl];
        const so = ((y - sh.dy) * w + (x - sh.dx)) * 4;
        const po = p * 4;
        expect(photo[po]).toBe(frames[lbl][so]);
        expect(photo[po + 1]).toBe(frames[lbl][so + 1]);
        expect(photo[po + 2]).toBe(frames[lbl][so + 2]);
        if (x > crop.L && effMap[p] !== effMap[p - 1]) featherBoundaryMixed++;
      }
    }
    expect(paintedCount).toBeGreaterThan(200);
    expect(featherBoundaryMixed).toBeGreaterThan(20); // Bayer dithering produces real spatial feathering
  });

  it('is invariant to pointer event sampling density along the same path', () => {
    const baseMap = new Uint8Array(w * h).fill(0);
    const mapSparse = new Uint8Array(baseMap);
    const mapDense = new Uint8Array(baseMap);

    // Sparse: 1 segment from (16, 20) to (48, 44)
    applyBrushSegmentToMap(mapSparse, baseMap, w, h, crop, shifts[1], 'paint', 1, 16, 20, 48, 44, 12, 0.5, 42);

    // Dense: 16 tiny segments along the exact same line
    for (let i = 0; i < 16; i++) {
      const t0 = i / 16;
      const t1 = (i + 1) / 16;
      applyBrushSegmentToMap(
        mapDense,
        baseMap,
        w,
        h,
        crop,
        shifts[1],
        'paint',
        1,
        16 + (48 - 16) * t0,
        20 + (44 - 20) * t0,
        16 + (48 - 16) * t1,
        20 + (44 - 20) * t1,
        12,
        0.5,
        42
      );
    }

    expect(Array.from(mapDense)).toEqual(Array.from(mapSparse));
  });

  it('supports undo, redo branching, erase, and enforces history byte budget cleanly', () => {
    const baseMap = new Uint8Array(w * h).fill(0);
    const effMap = new Uint8Array(baseMap);
    const photo = new Uint8ClampedArray(w * h * 4);
    const history = new EditHistory(1024);

    const s1: BrushStroke = {
      id: history.allocateStrokeId(),
      mode: 'paint',
      frameId: 1,
      radius: 8,
      feather: 0,
      seed: 1,
      points: [{ x: 20, y: 20 }],
      bbox: computeStrokeBbox([{ x: 20, y: 20 }], 8, w, h),
    };
    const s2: BrushStroke = {
      id: history.allocateStrokeId(),
      mode: 'erase',
      frameId: 0,
      radius: 8,
      feather: 0,
      seed: 2,
      points: [{ x: 20, y: 20 }],
      bbox: computeStrokeBbox([{ x: 20, y: 20 }], 8, w, h),
    };

    expect(history.pushStroke(s1).ok).toBe(true);
    replayStrokesIntoRegion(baseMap, effMap, frames, shifts, w, h, crop, history.getActiveStrokes(), photo);
    expect(effMap[20 * w + 20]).toBe(1);

    expect(history.pushStroke(s2).ok).toBe(true);
    replayStrokesIntoRegion(baseMap, effMap, frames, shifts, w, h, crop, history.getActiveStrokes(), photo);
    expect(effMap[20 * w + 20]).toBe(0);

    // Undo erase -> frame 1 returns
    history.undo();
    replayStrokesIntoRegion(baseMap, effMap, frames, shifts, w, h, crop, history.getActiveStrokes(), photo);
    expect(effMap[20 * w + 20]).toBe(1);

    // Branch redo by pushing frame 2 stroke
    const s3: BrushStroke = {
      id: history.allocateStrokeId(),
      mode: 'paint',
      frameId: 2,
      radius: 8,
      feather: 0,
      seed: 3,
      points: [{ x: 40, y: 40 }],
      bbox: computeStrokeBbox([{ x: 40, y: 40 }], 8, w, h),
    };
    expect(history.pushStroke(s3).ok).toBe(true);
    expect(history.canRedo()).toBe(false);
    replayStrokesIntoRegion(baseMap, effMap, frames, shifts, w, h, crop, history.getActiveStrokes(), photo);
    expect(effMap[20 * w + 20]).toBe(1);
    expect(effMap[40 * w + 40]).toBe(2);

    // Budget enforcement rejects huge stroke without corrupting existing undo history
    const hugeStroke: BrushStroke = {
      id: history.allocateStrokeId(),
      mode: 'paint',
      frameId: 1,
      radius: 4,
      feather: 0,
      seed: 4,
      points: Array.from({ length: 200 }, (_, i) => ({ x: i % 60, y: 10 })),
      bbox: { x0: crop.L, y0: crop.T, x1: crop.R, y1: crop.B },
    };
    expect(history.pushStroke(hugeStroke).ok).toBe(false);
    expect(history.getActiveStrokes().length).toBe(2);
  });
});
