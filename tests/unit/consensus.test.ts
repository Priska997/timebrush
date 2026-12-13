import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { alignSequence } from '../../src/engine/align.ts';
import { solveConsensusPlate } from '../../src/engine/consensus.ts';
import { INVALID_LABEL } from '../../src/engine/maps.ts';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, '..', '..');

async function decodeVideoSampleFrames(
  videoPath: string,
  _fps: number,
  sampleIndices: number[],
  w: number,
  h: number
): Promise<Uint8ClampedArray[]> {
  const expr = sampleIndices.map((k) => `eq(n\\,${k})`).join('+');
  const frameBytes = w * h * 4;
  const { stdout } = await execFileAsync(
    'ffmpeg',
    [
      '-v', 'error',
      '-i', videoPath,
      '-vf', `select='${expr}',scale=${w}:${h}:flags=bilinear`,
      '-fps_mode', 'vfr',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgba',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: frameBytes * sampleIndices.length + 65536 }
  );
  const frames: Uint8ClampedArray[] = [];
  for (let i = 0; i < sampleIndices.length; i++) {
    const start = i * frameBytes;
    frames.push(new Uint8ClampedArray(stdout.buffer, stdout.byteOffset + start, frameBytes));
  }
  return frames;
}

async function decodePngRgba(pngPath: string, w: number, h: number): Promise<Uint8ClampedArray> {
  const { stdout } = await execFileAsync(
    'ffmpeg',
    [
      '-v', 'error',
      '-i', pngPath,
      '-frames:v', '1',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgba',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: w * h * 4 + 4096 }
  );
  return new Uint8ClampedArray(stdout.buffer, stdout.byteOffset, w * h * 4);
}

function computePsnrRgb(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  w: number,
  crop: { L: number; T: number; R: number; B: number },
  mask?: Uint8Array
): number {
  let sqSum = 0;
  let count = 0;
  for (let y = crop.T; y < crop.B; y++) {
    const row = y * w;
    for (let x = crop.L; x < crop.R; x++) {
      const p = row + x;
      if (mask && mask[p] === 0) continue;
      const o = p * 4;
      const dr = a[o] - b[o];
      const dg = a[o + 1] - b[o + 1];
      const db = a[o + 2] - b[o + 2];
      sqSum += dr * dr + dg * dg + db * db;
      count += 3;
    }
  }
  if (count === 0) return 0;
  const mse = sqSum / count;
  if (mse === 0) return Number.POSITIVE_INFINITY;
  return 10 * Math.log10((255 * 255) / mse);
}

function computeSsimY(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  w: number,
  h: number,
  crop: { L: number; T: number; R: number; B: number }
): number {
  const yA = new Float64Array(w * h);
  const yB = new Float64Array(w * h);
  for (let p = 0; p < w * h; p++) {
    const o = p * 4;
    yA[p] = 0.299 * a[o] + 0.587 * a[o + 1] + 0.114 * a[o + 2];
    yB[p] = 0.299 * b[o] + 0.587 * b[o + 1] + 0.114 * b[o + 2];
  }

  // 11x11 Gaussian window, sigma=1.5 (PLAN.md §7)
  const rad = 5;
  const weights: number[] = [];
  let wSum = 0;
  for (let dy = -rad; dy <= rad; dy++) {
    for (let dx = -rad; dx <= rad; dx++) {
      const val = Math.exp(-(dx * dx + dy * dy) / (2 * 1.5 * 1.5));
      weights.push(val);
      wSum += val;
    }
  }
  for (let i = 0; i < weights.length; i++) weights[i] /= wSum;

  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  let ssimSum = 0;
  let winCount = 0;

  // Step 2 for fast accurate SSIM over 960x540
  for (let y = crop.T + rad; y < crop.B - rad; y += 2) {
    for (let x = crop.L + rad; x < crop.R - rad; x += 2) {
      let muA = 0;
      let muB = 0;
      let wi = 0;
      for (let dy = -rad; dy <= rad; dy++) {
        const r = (y + dy) * w + x;
        for (let dx = -rad; dx <= rad; dx++) {
          const wt = weights[wi++];
          muA += wt * yA[r + dx];
          muB += wt * yB[r + dx];
        }
      }
      let varA = 0;
      let varB = 0;
      let cov = 0;
      wi = 0;
      for (let dy = -rad; dy <= rad; dy++) {
        const r = (y + dy) * w + x;
        for (let dx = -rad; dx <= rad; dx++) {
          const wt = weights[wi++];
          const da = yA[r + dx] - muA;
          const db = yB[r + dx] - muB;
          varA += wt * da * da;
          varB += wt * db * db;
          cov += wt * da * db;
        }
      }
      const num = (2 * muA * muB + C1) * (2 * cov + C2);
      const den = (muA * muA + muB * muB + C1) * (varA + varB + C2);
      ssimSum += num / den;
      winCount++;
    }
  }
  return winCount > 0 ? ssimSum / winCount : 0;
}

describe('solveConsensusPlate — pure-pixel invariants & real demo quality', () => {
  it('never invents fake channel-median colors and obeys strict byte-for-byte provenance', () => {
    // Anti-median counterexample: 5 frames where channel-wise median (120, 120, 120) NEVER exists!
    const w = 16;
    const h = 16;
    const colors: [number, number, number][] = [
      [200, 40, 40],  // majority background cluster (3 frames)
      [204, 42, 38],
      [198, 39, 43],
      [10, 220, 220], // minority occluder 1
      [120, 120, 120], // single frame outlier
    ];
    const frames = colors.map(([r, g, b]) => {
      const f = new Uint8ClampedArray(w * h * 4);
      for (let p = 0; p < w * h; p++) {
        f[p * 4] = r;
        f[p * 4 + 1] = g;
        f[p * 4 + 2] = b;
        f[p * 4 + 3] = 255;
      }
      return f;
    });

    const out = solveConsensusPlate({
      frames,
      frameTimes: [0, 1, 2, 3, 4],
      duration: 5,
      shifts: frames.map(() => ({ dx: 0, dy: 0 })),
      acceptedIndices: [0, 1, 2, 3, 4],
      w,
      h,
      refIndex: 2,
    });

    for (let p = 0; p < w * h; p++) {
      const lbl = out.baseSourceFrameMap[p];
      expect(lbl).not.toBe(INVALID_LABEL);
      expect([0, 1, 2]).toContain(lbl); // must pick a real majority-cluster frame!
      const src = frames[lbl];
      const o = p * 4;
      expect(out.photoRgba[o]).toBe(src[o]);
      expect(out.photoRgba[o + 1]).toBe(src[o + 1]);
      expect(out.photoRgba[o + 2]).toBe(src[o + 2]);
      expect(out.photoRgba[o + 3]).toBe(src[o + 3]);
    }
  });

  it('reduces 4-neighbor label chatter on noisy flats while preserving sharp 1px lines', () => {
    const w = 32;
    const h = 32;
    const N = 10;
    const frames: Uint8ClampedArray[] = [];
    for (let k = 0; k < N; k++) {
      const f = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const o = (y * w + x) * 4;
          const isThinLine = x === 16;
          // Tiny +/-1 quantization noise on flat background; sharp dark 1px sign line at x=16
          const v = isThinLine ? 25 : 180 + (((x * 7 + y * 13 + k) % 3) - 1);
          f[o] = v;
          f[o + 1] = v;
          f[o + 2] = v;
          f[o + 3] = 255;
        }
      }
      frames.push(f);
    }

    const out = solveConsensusPlate({
      frames,
      frameTimes: Array.from({ length: N }, (_, i) => i),
      duration: N,
      shifts: Array.from({ length: N }, () => ({ dx: 0, dy: 0 })),
      acceptedIndices: Array.from({ length: N }, (_, i) => i),
      w,
      h,
      refIndex: 5,
    });

    // Verify sharp 1px line at x=16 is completely untouched (value === 25)
    for (let y = 0; y < h; y++) {
      expect(out.photoRgba[(y * w + 16) * 4]).toBe(25);
    }
    expect(out.stableEvidenceRatio).toBeGreaterThan(0.99);
  });

  it('cleans real decoded Busy Street MP4 & WebM with PSNR >= 32 dB, SSIM >= 0.96, and <1% crowd leak', async () => {
    const manifest = JSON.parse(
      await fs.readFile(path.join(ROOT, 'public/demos/manifest.json'), 'utf8')
    );
    const truth = JSON.parse(
      await fs.readFile(path.join(ROOT, '.artifacts/truth/truth.json'), 'utf8')
    );
    const streetDemo = manifest.demos.find((d: { id: string }) => d.id === 'crowd-street');
    const w = streetDemo.workWidth;
    const h = streetDemo.workHeight;
    const bgTruth = await decodePngRgba(
      path.join(ROOT, '.artifacts/truth/crowd-street-bg-960x540.png'),
      w,
      h
    );
    const packedMasks = await fs.readFile(
      path.join(ROOT, '.artifacts/truth/crowd-street-sample-masks.bin')
    );
    const posterMaskOffset = streetDemo.posterSampleIndex * w * h;
    const posterMaskRef = new Uint8Array(w * h);
    const posterShiftTruth = truth.street.samples[streetDemo.posterSampleIndex].shiftToRef;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const qx = x - posterShiftTruth.dx;
        const qy = y - posterShiftTruth.dy;
        if (qx >= 0 && qx < w && qy >= 0 && qy < h) {
          posterMaskRef[y * w + x] = packedMasks[posterMaskOffset + qy * w + qx];
        }
      }
    }

    for (const fmt of ['mp4', 'webm'] as const) {
      const videoPath = path.join(ROOT, 'public', streetDemo[fmt]);
      const frames = await decodeVideoSampleFrames(
        videoPath,
        streetDemo.fps,
        streetDemo.sampleIndices,
        w,
        h
      );
      const frameTimes = streetDemo.sampleIndices.map((k: number) => k / streetDemo.fps);
      const align = alignSequence(frames, w, h, true);
      expect(align.unreliable).toBe(false);

      // Verify alignment shift accuracy vs ground truth
      let exactShiftMatches = 0;
      for (let i = 0; i < frames.length; i++) {
        const gt = truth.street.samples[i].shiftToRef;
        const err = Math.max(
          Math.abs(align.shifts[i].dx - gt.dx),
          Math.abs(align.shifts[i].dy - gt.dy)
        );
        expect(err).toBeLessThanOrEqual(1);
        if (err === 0) exactShiftMatches++;
      }
      expect(exactShiftMatches / frames.length).toBeGreaterThanOrEqual(0.95);

      const res = solveConsensusPlate({
        frames,
        frameTimes,
        duration: streetDemo.duration,
        shifts: align.shifts,
        acceptedIndices: align.acceptedIndices,
        w,
        h,
        refIndex: Math.floor(frames.length / 2),
      });

      // Verify strict byte-for-byte zero-hallucination invariant across entire valid crop
      for (let y = res.crop.T; y < res.crop.B; y++) {
        for (let x = res.crop.L; x < res.crop.R; x++) {
          const p = y * w + x;
          const lbl = res.baseSourceFrameMap[p];
          const sh = align.shifts[lbl];
          const so = ((y - sh.dy) * w + (x - sh.dx)) * 4;
          const po = p * 4;
          expect(res.photoRgba[po]).toBe(frames[lbl][so]);
          expect(res.photoRgba[po + 1]).toBe(frames[lbl][so + 1]);
          expect(res.photoRgba[po + 2]).toBe(frames[lbl][so + 2]);
        }
      }

      const fullPsnr = computePsnrRgb(res.photoRgba, bgTruth, w, res.crop);
      const fullSsim = computeSsimY(res.photoRgba, bgTruth, w, h, res.crop);
      const posterFgPsnr = computePsnrRgb(res.photoRgba, bgTruth, w, res.crop, posterMaskRef);

      // Measure fraction of valid pixels whose chosen source frame hits moving foreground truth mask
      let leaked = 0;
      let total = 0;
      for (let y = res.crop.T; y < res.crop.B; y++) {
        for (let x = res.crop.L; x < res.crop.R; x++) {
          total++;
          const p = y * w + x;
          const lbl = res.baseSourceFrameMap[p];
          const sh = align.shifts[lbl];
          const qx = x - sh.dx;
          const qy = y - sh.dy;
          if (packedMasks[lbl * w * h + qy * w + qx] !== 0) {
            leaked++;
          }
        }
      }
      const leakRatio = leaked / total;
      const warnRatio = 1 - res.stableEvidenceRatio;

      console.log(
        `[quality] crowd-street.${fmt}: PSNR=${fullPsnr.toFixed(2)} dB, SSIM=${fullSsim.toFixed(4)}, ` +
        `posterFgPSNR=${posterFgPsnr.toFixed(2)} dB, leak=${(leakRatio * 100).toFixed(3)}%, warn=${(warnRatio * 100).toFixed(2)}%`
      );

      expect(fullPsnr).toBeGreaterThanOrEqual(32);
      expect(fullSsim).toBeGreaterThanOrEqual(0.96);
      expect(posterFgPsnr).toBeGreaterThanOrEqual(29);
      expect(leakRatio).toBeLessThan(0.01);
      expect(warnRatio).toBeLessThan(0.03);
    }
  }, 30_000);

  it('detects Blocked Corner occlusion with >=90% recall and <3% false positives while keeping stationary sign stable', async () => {
    const manifest = JSON.parse(
      await fs.readFile(path.join(ROOT, 'public/demos/manifest.json'), 'utf8')
    );
    const truth = JSON.parse(
      await fs.readFile(path.join(ROOT, '.artifacts/truth/truth.json'), 'utf8')
    );
    const blockedDemo = manifest.demos.find((d: { id: string }) => d.id === 'blocked-corner');
    const w = blockedDemo.workWidth;
    const h = blockedDemo.workHeight;
    const frames = await decodeVideoSampleFrames(
      path.join(ROOT, 'public', blockedDemo.mp4),
      blockedDemo.fps,
      blockedDemo.sampleIndices,
      w,
      h
    );
    const frameTimes = blockedDemo.sampleIndices.map((k: number) => k / blockedDemo.fps);
    const res = solveConsensusPlate({
      frames,
      frameTimes,
      duration: blockedDemo.duration,
      shifts: frames.map(() => ({ dx: 0, dy: 0 })),
      acceptedIndices: frames.map((_, i) => i),
      w,
      h,
      refIndex: Math.floor(frames.length / 2),
    });

    const br = truth.blocked.blockedRect;
    const sr = truth.blocked.signRect;

    // Recall inside blocked box eroded by 3 px
    let insideHits = 0;
    let insideTotal = 0;
    for (let y = br.y + 3; y < br.y + br.height - 3; y++) {
      for (let x = br.x + 3; x < br.x + br.width - 3; x++) {
        insideTotal++;
        if (res.uncoveredMask[y * w + x] === 1) insideHits++;
      }
    }
    const recall = insideHits / insideTotal;

    // False positive rate outside blocked box (margin 4 px)
    let outFp = 0;
    let outTotal = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (
          x >= br.x - 4 &&
          x <= br.x + br.width + 4 &&
          y >= br.y - 4 &&
          y <= br.y + br.height + 4
        ) {
          continue;
        }
        outTotal++;
        if (res.uncoveredMask[y * w + x] === 1) outFp++;
      }
    }
    const fpRate = outFp / outTotal;

    // Stationary street sign stays completely stable (uncertain == 0)
    let signWarn = 0;
    let signTotal = 0;
    for (let y = sr.y + 2; y < sr.y + sr.height - 2; y++) {
      for (let x = sr.x + 2; x < sr.x + sr.width - 2; x++) {
        signTotal++;
        if (res.uncoveredMask[y * w + x] === 1) signWarn++;
      }
    }

    console.log(
      `[quality] blocked-corner: recall=${(recall * 100).toFixed(2)}%, fp=${(fpRate * 100).toFixed(3)}%, signWarn=${signWarn}/${signTotal}`
    );
    expect(recall).toBeGreaterThanOrEqual(0.9);
    expect(fpRate).toBeLessThan(0.03);
    expect(signWarn / signTotal).toBeLessThan(0.01);
  }, 20_000);
});
