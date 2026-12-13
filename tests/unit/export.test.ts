import { describe, expect, it } from 'vitest';
import { composeHdPhotoAndTimeMap, computeHdExportPlan } from '../../src/edit/export.ts';
import { sampleTimeRampRgb } from '../../src/engine/maps.ts';

describe('HD export & Source Time Map pure-pixel pipeline', () => {
  it('maps HD pixels directly from HD source frames with exact crop alignment and matching time map', async () => {
    const workW = 16;
    const workH = 10;
    const hdW = 32;
    const hdH = 20;
    const workCrop = { L: 1, T: 1, R: 15, B: 9 };
    const workShifts = [
      { dx: 1, dy: 0 },
      { dx: -1, dy: 1 },
    ];
    const effectiveMap = new Uint8Array(workW * workH);
    for (let y = 0; y < workH; y++) {
      for (let x = 0; x < workW; x++) {
        effectiveMap[y * workW + x] = x < 8 ? 0 : 1;
      }
    }

    // HD frames encode (frameId, qx, qy) directly into RGB channels!
    const hdFrames = [0, 1].map((fid) => {
      const buf = new Uint8ClampedArray(hdW * hdH * 4);
      for (let qy = 0; qy < hdH; qy++) {
        for (let qx = 0; qx < hdW; qx++) {
          const o = (qy * hdW + qx) * 4;
          buf[o] = fid === 0 ? 50 : 200;
          buf[o + 1] = qx * 4;
          buf[o + 2] = qy * 8;
          buf[o + 3] = 255;
        }
      }
      return buf;
    });

    const plan = computeHdExportPlan(effectiveMap, workW, workH, workCrop, workShifts, hdW, hdH);
    expect(plan.outWidth).toBeGreaterThan(0);
    expect(plan.outHeight).toBeGreaterThan(0);

    const photoRes = await composeHdPhotoAndTimeMap({
      effectiveMap,
      workW,
      workH,
      workCrop,
      workShifts,
      frameTimes: [0, 10],
      duration: 10,
      hdW,
      hdH,
      kind: 'photo',
      decodeHdFrame: async (frameId) => hdFrames[frameId],
    });

    const timeRes = await composeHdPhotoAndTimeMap({
      effectiveMap,
      workW,
      workH,
      workCrop,
      workShifts,
      frameTimes: [0, 10],
      duration: 10,
      hdW,
      hdH,
      kind: 'time-map',
    });

    expect(photoRes).not.toBeNull();
    expect(timeRes).not.toBeNull();
    if (!photoRes || !timeRes) return;

    // Photo & Time Map have identical HD cropped dimensions
    expect(photoRes.width).toBe(timeRes.width);
    expect(photoRes.height).toBe(timeRes.height);

    // Check pixel-by-pixel HD origin & exact time ramp endpoints (#241B18 for t=0, #FFF2D1 for t=10)
    const [r0, g0, b0] = sampleTimeRampRgb(0);
    const [r1, g1, b1] = sampleTimeRampRgb(1);
    expect([r0, g0, b0]).toEqual([0x24, 0x1b, 0x18]);
    expect([r1, g1, b1]).toEqual([0xff, 0xf2, 0xd1]);

    const { L, T, R, B } = photoRes.plan.crop;
    const sx = hdW / workW;
    const sy = hdH / workH;
    for (let Y = T; Y < B; Y++) {
      for (let X = L; X < R; X++) {
        const wx = Math.floor((X + 0.5) / sx);
        const wy = Math.floor((Y + 0.5) / sy);
        const fid = effectiveMap[wy * workW + wx];
        const sh = photoRes.plan.hdShifts[fid];
        const qx = X - sh.dx;
        const qy = Y - sh.dy;
        const o = ((Y - T) * photoRes.width + (X - L)) * 4;

        expect(photoRes.rgba[o]).toBe(fid === 0 ? 50 : 200);
        expect(photoRes.rgba[o + 1]).toBe(qx * 4);
        expect(photoRes.rgba[o + 2]).toBe(qy * 8);

        if (fid === 0) {
          expect([timeRes.rgba[o], timeRes.rgba[o + 1], timeRes.rgba[o + 2]]).toEqual([r0, g0, b0]);
        } else {
          expect([timeRes.rgba[o], timeRes.rgba[o + 1], timeRes.rgba[o + 2]]).toEqual([r1, g1, b1]);
        }
      }
    }
  });

  it('aborts cleanly when cancelled mid-export', async () => {
    const effectiveMap = new Uint8Array(16).fill(0);
    const res = await composeHdPhotoAndTimeMap({
      effectiveMap,
      workW: 4,
      workH: 4,
      workCrop: { L: 0, T: 0, R: 4, B: 4 },
      workShifts: [{ dx: 0, dy: 0 }],
      frameTimes: [0],
      duration: 1,
      hdW: 8,
      hdH: 8,
      kind: 'photo',
      isCancelled: () => true,
      decodeHdFrame: async () => new Uint8ClampedArray(8 * 8 * 4),
    });
    expect(res).toBeNull();
  });
});
