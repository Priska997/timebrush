import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { computeSampleIndices, streetJitterWorkPx } from './art/rng.mjs';
import { STREET_CONFIG } from './art/street.mjs';
import { STRIDE_CONFIG } from './art/stride.mjs';
import { BLOCKED_CONFIG } from './art/blocked.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC_DEMOS = path.join(ROOT, 'public', 'demos');
const TRUTH_DIR = path.join(ROOT, '.artifacts', 'truth');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
};

function startArtServer() {
  const artDir = path.join(ROOT, 'scripts', 'art');
  const server = http.createServer(async (req, res) => {
    try {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/' || urlPath === '/index.html') {
        res.writeHead(200, { 'Content-Type': MIME['.html'] });
        res.end(`<!doctype html>
<html>
<head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 1920px; height: 1080px; overflow: hidden; background: #000; }
canvas { display: block; width: 1920px; height: 1080px; }
</style></head>
<body>
<canvas id="out" width="1920" height="1080"></canvas>
</body>
</html>`);
        return;
      }
      const rel = urlPath.replace(/^\/+/, '');
      if (rel.includes('..')) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const full = path.join(artDir, rel);
      const data = await fs.readFile(full);
      const ext = path.extname(full);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function spawnFfmpegEncoder(outPath, codec, fps, extraArgs) {
  const args = [
    '-y',
    '-loglevel', 'error',
    '-f', 'image2pipe',
    '-framerate', String(fps),
    '-vcodec', 'png',
    '-i', 'pipe:0',
    '-an',
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
    '-colorspace', 'bt709',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    ...extraArgs,
    outPath,
  ];
  const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  const done = new Promise((resolve, reject) => {
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg (${codec} -> ${outPath}) exited ${code}: ${stderr}`));
    });
  });
  return { proc, done };
}

async function writeWithBackpressure(stream, buf) {
  if (!stream.write(buf)) {
    await once(stream, 'drain');
  }
}

async function sha256File(filePath) {
  const data = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(data).digest('hex');
}

async function extractPosterFromMp4(mp4Path, frameIndex, fps, outJpgPath) {
  const timestamp = ((frameIndex + 0.5) / fps).toFixed(6);
  const args = [
    '-y',
    '-loglevel', 'error',
    '-ss', timestamp,
    '-i', mp4Path,
    '-frames:v', '1',
    '-vf', 'scale=960:540:flags=lanczos',
    '-q:v', '5',
    outJpgPath,
  ];
  await new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (c) => (err += c.toString()));
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err))));
  });
}

function dilateBinaryMask(mask, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(w - 1, x + 1);
      let hit = 0;
      for (let yy = y0; yy <= y1 && !hit; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          if (mask[row + xx]) {
            hit = 1;
            break;
          }
        }
      }
      out[y * w + x] = hit;
    }
  }
  return out;
}

async function generateBusyStreet(page) {
  console.log('[demos] Generating crowd-street (10s / 240 frames @ 24fps)...');
  const { fps, frameCount, workWidth: w, workHeight: h, overscanWork } = STREET_CONFIG;
  const sampleIndices = computeSampleIndices(frameCount, 20);
  const sampleSet = new Set(sampleIndices);
  const refSampleIdx = Math.floor(sampleIndices.length / 2); // 10
  const refFrame = sampleIndices[refSampleIdx]; // 126
  const refJitter = streetJitterWorkPx(refFrame);

  // Initialize street scene inside page
  await page.evaluate(async ({ w, h, overscanWork }) => {
    const street = await import('/street.mjs');
    const osW = (w + overscanWork * 2) * 2;
    const osH = (h + overscanWork * 2) * 2;
    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = osW;
    bgCanvas.height = osH;
    const bgCtx = bgCanvas.getContext('2d', { colorSpace: 'srgb' });
    bgCtx.scale(2, 2);
    street.drawStreetBackground(bgCtx, w, h, overscanWork);

    const frameOsCanvas = document.createElement('canvas');
    frameOsCanvas.width = osW;
    frameOsCanvas.height = osH;

    const maskOsCanvas = document.createElement('canvas');
    maskOsCanvas.width = w + overscanWork * 2;
    maskOsCanvas.height = h + overscanWork * 2;

    const maskWorkCanvas = document.createElement('canvas');
    maskWorkCanvas.width = w;
    maskWorkCanvas.height = h;

    window.__STREET__ = {
      street,
      lanes: street.buildStreetActors(),
      bgCanvas,
      frameOsCanvas,
      maskOsCanvas,
      maskWorkCanvas,
      w,
      h,
      overscanWork,
    };
  }, { w, h, overscanWork });

  // Render and save ground-truth reference background (at refFrame camera shift)
  const refBgWorkDataUrl = await page.evaluate(({ jx, jy }) => {
    const st = window.__STREET__;
    const sx = (st.overscanWork - jx) * 2;
    const sy = (st.overscanWork - jy) * 2;
    const out = document.getElementById('out');
    const outCtx = out.getContext('2d', { colorSpace: 'srgb' });
    outCtx.clearRect(0, 0, 1920, 1080);
    outCtx.drawImage(st.bgCanvas, sx, sy, 1920, 1080, 0, 0, 1920, 1080);

    const workCanvas = document.createElement('canvas');
    workCanvas.width = st.w;
    workCanvas.height = st.h;
    const wCtx = workCanvas.getContext('2d', { colorSpace: 'srgb' });
    wCtx.drawImage(out, 0, 0, st.w, st.h);
    return workCanvas.toDataURL('image/png');
  }, { jx: refJitter.x, jy: refJitter.y });

  const refBgFullPng = await page.screenshot({ type: 'png' });
  await fs.writeFile(path.join(TRUTH_DIR, 'crowd-street-bg-1920x1080.png'), refBgFullPng);
  await fs.writeFile(
    path.join(TRUTH_DIR, 'crowd-street-bg-960x540.png'),
    Buffer.from(refBgWorkDataUrl.split(',')[1], 'base64')
  );

  // Start dual FFmpeg encoders (MP4 + WebM), tuned to stay well under 2.5 MiB budget
  const mp4Path = path.join(PUBLIC_DEMOS, 'crowd-street.mp4');
  const webmPath = path.join(PUBLIC_DEMOS, 'crowd-street.webm');
  const mp4 = spawnFfmpegEncoder(mp4Path, 'libx264', fps, [
    '-c:v', 'libx264',
    '-preset', 'slow',
    '-crf', '28',
    '-g', '12',
    '-keyint_min', '12',
    '-sc_threshold', '0',
    '-movflags', '+faststart',
    '-threads', '1',
  ]);
  const webm = spawnFfmpegEncoder(webmPath, 'libvpx-vp9', fps, [
    '-c:v', 'libvpx-vp9',
    '-b:v', '0',
    '-crf', '39',
    '-g', '12',
    '-row-mt', '0',
    '-threads', '1',
  ]);

  const sampleMasks = new Map(); // sampleSlot -> Uint8Array(w*h)
  const sampleStats = [];
  let minActorsOnScreen = Infinity;
  let minFgRatio = Infinity;

  for (let k = 0; k < frameCount; k++) {
    const isSample = sampleSet.has(k);
    const meta = await page.evaluate(({ k, isSample }) => {
      const st = window.__STREET__;
      const j = st.street.getStreetFrameShift(k);
      const sx2 = (st.overscanWork - j.x) * 2;
      const sy2 = (st.overscanWork - j.y) * 2;

      // Full-res frame
      const fCtx = st.frameOsCanvas.getContext('2d', { colorSpace: 'srgb' });
      fCtx.clearRect(0, 0, st.frameOsCanvas.width, st.frameOsCanvas.height);
      fCtx.drawImage(st.bgCanvas, 0, 0);
      fCtx.save();
      fCtx.scale(2, 2);
      const actors = st.street.drawStreetForeground(fCtx, st.lanes, k, st.overscanWork, false);
      fCtx.restore();

      const out = document.getElementById('out');
      const outCtx = out.getContext('2d', { colorSpace: 'srgb' });
      outCtx.clearRect(0, 0, 1920, 1080);
      outCtx.drawImage(st.frameOsCanvas, sx2, sy2, 1920, 1080, 0, 0, 1920, 1080);

      // Work-res foreground mask for coverage verification
      const mOsCtx = st.maskOsCanvas.getContext('2d', { colorSpace: 'srgb' });
      mOsCtx.fillStyle = '#000000';
      mOsCtx.fillRect(0, 0, st.maskOsCanvas.width, st.maskOsCanvas.height);
      st.street.drawStreetForeground(mOsCtx, st.lanes, k, st.overscanWork, true);

      const mwCtx = st.maskWorkCanvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      mwCtx.clearRect(0, 0, st.w, st.h);
      mwCtx.drawImage(
        st.maskOsCanvas,
        st.overscanWork - j.x,
        st.overscanWork - j.y,
        st.w,
        st.h,
        0,
        0,
        st.w,
        st.h
      );
      const img = mwCtx.getImageData(0, 0, st.w, st.h).data;
      let fgCount = 0;
      let maskB64 = null;
      if (isSample) {
        const bin = new Uint8Array(st.w * st.h);
        for (let p = 0; p < bin.length; p++) {
          if (img[p * 4] > 16) {
            bin[p] = 1;
            fgCount++;
          }
        }
        // Fast base64 encode in chunks
        let str = '';
        const chunk = 0x8000;
        for (let i = 0; i < bin.length; i += chunk) {
          str += String.fromCharCode(...bin.subarray(i, i + chunk));
        }
        maskB64 = btoa(str);
      } else {
        for (let p = 0; p < st.w * st.h; p++) {
          if (img[p * 4] > 16) fgCount++;
        }
      }

      const onScreenActors = actors.filter((a) => a.onScreen);
      const cyclists = onScreenActors
        .filter((a) => a.kind === 'cyclist')
        .map((a) => ({ x: a.x, footY: a.footY, height: a.height, dir: a.dir }));

      return {
        jx: j.x,
        jy: j.y,
        actorCount: onScreenActors.length,
        fgRatio: fgCount / (st.w * st.h),
        cyclists,
        maskB64,
      };
    }, { k, isSample });

    minActorsOnScreen = Math.min(minActorsOnScreen, meta.actorCount);
    minFgRatio = Math.min(minFgRatio, meta.fgRatio);

    if (isSample && meta.maskB64) {
      const slot = sampleIndices.indexOf(k);
      const rawMask = Uint8Array.from(Buffer.from(meta.maskB64, 'base64'));
      sampleMasks.set(slot, rawMask);
      sampleStats.push({
        slot,
        frame: k,
        time: k / fps,
        shiftToRef: { dx: refJitter.x - meta.jx, dy: refJitter.y - meta.jy },
        actorCount: meta.actorCount,
        fgRatio: meta.fgRatio,
        cyclists: meta.cyclists,
      });
    }

    const pngBuf = await page.screenshot({ type: 'png' });
    await Promise.all([
      writeWithBackpressure(mp4.proc.stdin, pngBuf),
      writeWithBackpressure(webm.proc.stdin, pngBuf),
    ]);
  }

  mp4.proc.stdin.end();
  webm.proc.stdin.end();
  await Promise.all([mp4.done, webm.done]);

  // Verify coverage invariants across all 20 samples mapped into reference frame with 1px dilated mask
  let L = 0, T = 0, R = w, B = h;
  for (const s of sampleStats) {
    L = Math.max(L, s.shiftToRef.dx);
    T = Math.max(T, s.shiftToRef.dy);
    R = Math.min(R, w + s.shiftToRef.dx);
    B = Math.min(B, h + s.shiftToRef.dy);
  }

  const dilatedMasks = new Map();
  for (const [slot, m] of sampleMasks.entries()) {
    dilatedMasks.set(slot, dilateBinaryMask(m, w, h));
  }

  let minUncoveredCount = 20;
  let minQuartileCount = 4;
  let worstPos = { x: L, y: T };
  for (let y = T; y < B; y++) {
    for (let x = L; x < R; x++) {
      let clearCount = 0;
      let qMask = 0;
      for (const s of sampleStats) {
        const qx = x - s.shiftToRef.dx;
        const qy = y - s.shiftToRef.dy;
        const dm = dilatedMasks.get(s.slot);
        if (dm[qy * w + qx] === 0) {
          clearCount++;
          const quartile = Math.min(3, Math.floor((s.slot * 4) / sampleStats.length));
          qMask |= 1 << quartile;
        }
      }
      const qCount = ((qMask & 1) ? 1 : 0) + ((qMask & 2) ? 1 : 0) + ((qMask & 4) ? 1 : 0) + ((qMask & 8) ? 1 : 0);
      if (clearCount < minUncoveredCount) {
        minUncoveredCount = clearCount;
        worstPos = { x, y };
      }
      if (qCount < minQuartileCount) {
        minQuartileCount = qCount;
      }
    }
  }

  console.log(
    `[demos] crowd-street coverage: minActors=${minActorsOnScreen}, minFgRatio=${(minFgRatio * 100).toFixed(2)}%, ` +
    `minUncovered=${minUncoveredCount}/20 at (${worstPos.x},${worstPos.y}), minQuartiles=${minQuartileCount}/4, crop=[${L},${T},${R},${B})`
  );

  // Pick posterFrame: sample where a cyclist's wheel overlaps the zebra crosswalk stripe (x in [450, 680], y in [456, 484])
  // with highest actorCount (tie-break earliest).
  let bestPoster = null;
  for (const s of sampleStats) {
    const rawMask = sampleMasks.get(s.slot);
    // Check if any cyclist wheel sits over the crosswalk band y in [456, 484], x in [445, 675]
    let wheelHitPoint = null;
    for (const c of s.cyclists) {
      const wheelY = Math.round(c.footY - 14); // near bottom rim of wheel on stripe y=456..484
      for (const wx of [Math.round(c.x + 38), Math.round(c.x - 36)]) {
        if (wx >= 445 && wx <= 670 && wheelY >= 458 && wheelY <= 482) {
          // Verify pixel in reference coordinates is actually occluded in this sample!
          const rx = wx + s.shiftToRef.dx;
          const ry = wheelY + s.shiftToRef.dy;
          const qx = rx - s.shiftToRef.dx;
          const qy = ry - s.shiftToRef.dy;
          if (rx >= L + 16 && rx < R - 16 && ry >= T + 16 && ry < B - 16 && rawMask[qy * w + qx] === 1) {
            wheelHitPoint = { x: rx, y: ry };
            break;
          }
        }
      }
      if (wheelHitPoint) break;
    }
    if (wheelHitPoint) {
      if (!bestPoster || s.actorCount > bestPoster.actorCount) {
        bestPoster = { ...s, wheelHitPoint };
      }
    }
  }

  if (!bestPoster) {
    // Fallback: find any crosswalk stripe pixel (y=466, x=450..660) occluded on a high-actor sample
    for (const s of sampleStats) {
      const rawMask = sampleMasks.get(s.slot);
      for (let x = 450; x <= 660; x += 6) {
        const y = 468;
        const qx = x - s.shiftToRef.dx;
        const qy = y - s.shiftToRef.dy;
        if (qx >= 0 && qx < w && qy >= 0 && qy < h && rawMask[qy * w + qx] === 1) {
          if (!bestPoster || s.actorCount > bestPoster.actorCount) {
            bestPoster = { ...s, wheelHitPoint: { x, y } };
          }
          break;
        }
      }
    }
  }

  // Pick a second distinct inspect point on the mid-walkway occluded in posterFrame
  const posterMask = sampleMasks.get(bestPoster.slot);
  let secondPoint = { x: 312, y: 344 };
  for (let x = 180; x <= 800; x += 12) {
    for (let y = 320; y <= 388; y += 8) {
      if (Math.hypot(x - bestPoster.wheelHitPoint.x, y - bestPoster.wheelHitPoint.y) < 120) continue;
      const qx = x - bestPoster.shiftToRef.dx;
      const qy = y - bestPoster.shiftToRef.dy;
      if (qx >= 0 && qx < w && qy >= 0 && qy < h && posterMask[qy * w + qx] === 1) {
        secondPoint = { x, y };
        break;
      }
    }
    if (secondPoint.x !== 312 || secondPoint.y !== 344) break;
  }

  const posterPath = path.join(PUBLIC_DEMOS, 'crowd-street-poster.jpg');
  await extractPosterFromMp4(mp4Path, bestPoster.frame, fps, posterPath);

  // Save compact binary truth masks (20 * w * h bytes)
  const packedMasks = new Uint8Array(sampleIndices.length * w * h);
  for (let i = 0; i < sampleIndices.length; i++) {
    packedMasks.set(sampleMasks.get(i), i * w * h);
  }
  await fs.writeFile(path.join(TRUTH_DIR, 'crowd-street-sample-masks.bin'), packedMasks);

  return {
    manifestEntry: {
      id: 'crowd-street',
      title: 'Busy Street',
      subtitle: 'Handheld street · never empty in any frame',
      fps,
      frameCount,
      duration: frameCount / fps,
      width: 1920,
      height: 1080,
      workWidth: w,
      workHeight: h,
      mp4: 'demos/crowd-street.mp4',
      webm: 'demos/crowd-street.webm',
      poster: 'demos/crowd-street-poster.jpg',
      sampleIndices,
      posterSampleIndex: bestPoster.slot,
      posterFrame: bestPoster.frame,
      inspectPoints: [
        {
          id: 'crosswalk-wheel',
          label: 'Crosswalk beneath wheel',
          x: bestPoster.wheelHitPoint.x,
          y: bestPoster.wheelHitPoint.y,
        },
        {
          id: 'mid-walkway',
          label: 'Walkway behind pedestrian',
          x: secondPoint.x,
          y: secondPoint.y,
        },
      ],
      sha256: {
        mp4: await sha256File(mp4Path),
        webm: await sha256File(webmPath),
        poster: await sha256File(posterPath),
      },
    },
    truthEntry: {
      id: 'crowd-street',
      refSampleIdx,
      refFrame,
      crop: { L, T, R, B },
      minActorsOnScreen,
      minFgRatio,
      minUncoveredCount,
      minQuartileCount,
      worstPos,
      posterSampleIndex: bestPoster.slot,
      posterFrame: bestPoster.frame,
      samples: sampleStats.map(({ cyclists: _c, ...rest }) => rest),
    },
  };
}

async function generateStrideClone(page) {
  console.log('[demos] Generating stride-clone (8s / 192 frames @ 24fps)...');
  const { fps, frameCount, workWidth: w, workHeight: h, recommendedSampleIndices } = STRIDE_CONFIG;
  const sampleIndices = computeSampleIndices(frameCount, 20);
  const sampleSet = new Set(sampleIndices);

  await page.evaluate(async ({ w, h }) => {
    const stride = await import('/stride.mjs');
    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = w * 2;
    bgCanvas.height = h * 2;
    const bgCtx = bgCanvas.getContext('2d', { colorSpace: 'srgb' });
    bgCtx.scale(2, 2);
    stride.drawStrideBackground(bgCtx, w, h);

    const maskWorkCanvas = document.createElement('canvas');
    maskWorkCanvas.width = w;
    maskWorkCanvas.height = h;

    window.__STRIDE__ = { stride, bgCanvas, maskWorkCanvas, w, h };
  }, { w, h });

  // Save clean bridge background truth
  const refBgWorkDataUrl = await page.evaluate(() => {
    const st = window.__STRIDE__;
    const out = document.getElementById('out');
    const outCtx = out.getContext('2d', { colorSpace: 'srgb' });
    outCtx.clearRect(0, 0, 1920, 1080);
    outCtx.drawImage(st.bgCanvas, 0, 0);
    const workCanvas = document.createElement('canvas');
    workCanvas.width = st.w;
    workCanvas.height = st.h;
    workCanvas.getContext('2d', { colorSpace: 'srgb' }).drawImage(out, 0, 0, st.w, st.h);
    return workCanvas.toDataURL('image/png');
  });
  await fs.writeFile(
    path.join(TRUTH_DIR, 'stride-clone-bg-960x540.png'),
    Buffer.from(refBgWorkDataUrl.split(',')[1], 'base64')
  );

  const mp4Path = path.join(PUBLIC_DEMOS, 'stride-clone.mp4');
  const webmPath = path.join(PUBLIC_DEMOS, 'stride-clone.webm');
  const mp4 = spawnFfmpegEncoder(mp4Path, 'libx264', fps, [
    '-c:v', 'libx264',
    '-preset', 'slow',
    '-crf', '20',
    '-g', '12',
    '-keyint_min', '12',
    '-sc_threshold', '0',
    '-movflags', '+faststart',
    '-threads', '1',
  ]);
  const webm = spawnFfmpegEncoder(webmPath, 'libvpx-vp9', fps, [
    '-c:v', 'libvpx-vp9',
    '-b:v', '0',
    '-crf', '27',
    '-g', '12',
    '-row-mt', '0',
    '-threads', '1',
  ]);

  const sampleBboxes = [];
  const sampleMasks = new Map();

  for (let k = 0; k < frameCount; k++) {
    const isSample = sampleSet.has(k);
    const info = await page.evaluate(({ k, isSample }) => {
      const st = window.__STRIDE__;
      const out = document.getElementById('out');
      const outCtx = out.getContext('2d', { colorSpace: 'srgb' });
      outCtx.clearRect(0, 0, 1920, 1080);
      outCtx.drawImage(st.bgCanvas, 0, 0);
      outCtx.save();
      outCtx.scale(2, 2);
      const res = st.stride.drawStrideForeground(outCtx, k, false);
      outCtx.restore();

      let maskB64 = null;
      if (isSample) {
        const mCtx = st.maskWorkCanvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
        mCtx.fillStyle = '#000000';
        mCtx.fillRect(0, 0, st.w, st.h);
        st.stride.drawStrideForeground(mCtx, k, true);
        const data = mCtx.getImageData(0, 0, st.w, st.h).data;
        const bin = new Uint8Array(st.w * st.h);
        for (let p = 0; p < bin.length; p++) {
          if (data[p * 4] > 16) bin[p] = 1;
        }
        let str = '';
        const chunk = 0x8000;
        for (let i = 0; i < bin.length; i += chunk) {
          str += String.fromCharCode(...bin.subarray(i, i + chunk));
        }
        maskB64 = btoa(str);
      }
      return { hipX: res.hipX, footY: res.footY, bbox: res.bbox, maskB64 };
    }, { k, isSample });

    if (isSample) {
      const slot = sampleIndices.indexOf(k);
      sampleMasks.set(slot, Uint8Array.from(Buffer.from(info.maskB64, 'base64')));
      sampleBboxes.push({ slot, frame: k, time: k / fps, hipX: info.hipX, bbox: info.bbox });
    }

    const pngBuf = await page.screenshot({ type: 'png' });
    await Promise.all([
      writeWithBackpressure(mp4.proc.stdin, pngBuf),
      writeWithBackpressure(webm.proc.stdin, pngBuf),
    ]);
  }

  mp4.proc.stdin.end();
  webm.proc.stdin.end();
  await Promise.all([mp4.done, webm.done]);

  const posterSampleIndex = 7; // mid-left iconic stride
  const posterFrame = sampleIndices[posterSampleIndex];
  const posterPath = path.join(PUBLIC_DEMOS, 'stride-clone-poster.jpg');
  await extractPosterFromMp4(mp4Path, posterFrame, fps, posterPath);

  // Recommended Time Brush strokes for the 4 distinct runner poses
  const recommendedStrokes = recommendedSampleIndices.map((slot) => {
    const entry = sampleBboxes.find((b) => b.slot === slot);
    const cx = Math.round(entry.bbox.x + entry.bbox.width / 2);
    const topY = Math.max(20, Math.round(entry.bbox.y + 24));
    const botY = Math.min(h - 20, Math.round(entry.bbox.y + entry.bbox.height - 16));
    return {
      sampleIndex: slot,
      frame: entry.frame,
      time: entry.time,
      brushDiameter: 150,
      bbox: entry.bbox,
      points: [
        { x: cx, y: topY },
        { x: cx, y: Math.round((topY + botY) / 2) },
        { x: cx, y: botY },
      ],
    };
  });

  const packedMasks = new Uint8Array(sampleIndices.length * w * h);
  for (let i = 0; i < sampleIndices.length; i++) {
    packedMasks.set(sampleMasks.get(i), i * w * h);
  }
  await fs.writeFile(path.join(TRUTH_DIR, 'stride-clone-sample-masks.bin'), packedMasks);

  return {
    manifestEntry: {
      id: 'stride-clone',
      title: 'Stride Clone',
      subtitle: 'Fixed bridge · paint 4 poses into one frame',
      fps,
      frameCount,
      duration: frameCount / fps,
      width: 1920,
      height: 1080,
      workWidth: w,
      workHeight: h,
      mp4: 'demos/stride-clone.mp4',
      webm: 'demos/stride-clone.webm',
      poster: 'demos/stride-clone-poster.jpg',
      sampleIndices,
      posterSampleIndex,
      posterFrame,
      recommendedStrokes,
      sha256: {
        mp4: await sha256File(mp4Path),
        webm: await sha256File(webmPath),
        poster: await sha256File(posterPath),
      },
    },
    truthEntry: {
      id: 'stride-clone',
      sampleBboxes,
      recommendedStrokes,
    },
  };
}

async function generateBlockedCorner(page) {
  console.log('[demos] Generating blocked-corner (2s / 48 frames @ 24fps)...');
  const { fps, frameCount, workWidth: w, workHeight: h, blockedRect, signRect } = BLOCKED_CONFIG;
  const sampleIndices = computeSampleIndices(frameCount, 20);

  await page.evaluate(async ({ w, h }) => {
    const blocked = await import('/blocked.mjs');
    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = w * 2;
    bgCanvas.height = h * 2;
    const bgCtx = bgCanvas.getContext('2d', { colorSpace: 'srgb' });
    bgCtx.scale(2, 2);
    blocked.drawBlockedBackground(bgCtx, w, h);
    window.__BLOCKED__ = { blocked, bgCanvas, w, h };
  }, { w, h });

  const mp4Path = path.join(PUBLIC_DEMOS, 'blocked-corner.mp4');
  const webmPath = path.join(PUBLIC_DEMOS, 'blocked-corner.webm');
  const mp4 = spawnFfmpegEncoder(mp4Path, 'libx264', fps, [
    '-c:v', 'libx264',
    '-preset', 'slow',
    '-crf', '20',
    '-g', '12',
    '-keyint_min', '12',
    '-sc_threshold', '0',
    '-movflags', '+faststart',
    '-threads', '1',
  ]);
  const webm = spawnFfmpegEncoder(webmPath, 'libvpx-vp9', fps, [
    '-c:v', 'libvpx-vp9',
    '-b:v', '0',
    '-crf', '27',
    '-g', '12',
    '-row-mt', '0',
    '-threads', '1',
  ]);

  for (let k = 0; k < frameCount; k++) {
    await page.evaluate(({ k }) => {
      const st = window.__BLOCKED__;
      const out = document.getElementById('out');
      const outCtx = out.getContext('2d', { colorSpace: 'srgb' });
      outCtx.clearRect(0, 0, 1920, 1080);
      outCtx.drawImage(st.bgCanvas, 0, 0);
      outCtx.save();
      outCtx.scale(2, 2);
      st.blocked.drawBlockedForeground(outCtx, k, false);
      outCtx.restore();
    }, { k });

    const pngBuf = await page.screenshot({ type: 'png' });
    await Promise.all([
      writeWithBackpressure(mp4.proc.stdin, pngBuf),
      writeWithBackpressure(webm.proc.stdin, pngBuf),
    ]);
  }

  mp4.proc.stdin.end();
  webm.proc.stdin.end();
  await Promise.all([mp4.done, webm.done]);

  return {
    manifestEntry: {
      id: 'blocked-corner',
      title: 'Blocked Corner',
      subtitle: 'Coverage warning example · persistent moving occlusion',
      hiddenFromTopBar: true,
      fps,
      frameCount,
      duration: frameCount / fps,
      width: 1920,
      height: 1080,
      workWidth: w,
      workHeight: h,
      mp4: 'demos/blocked-corner.mp4',
      webm: 'demos/blocked-corner.webm',
      sampleIndices,
      posterSampleIndex: 0,
      posterFrame: sampleIndices[0],
      sha256: {
        mp4: await sha256File(mp4Path),
        webm: await sha256File(webmPath),
      },
    },
    truthEntry: {
      id: 'blocked-corner',
      blockedRect,
      signRect,
    },
  };
}

async function generateCfrSeekCheckClip(page) {
  // Small 320x180 24fps 24-frame CFR clip encoding exact frame number k in distinct RGB bands
  // Stored only in .artifacts/truth/ for E2E frame-seek accuracy verification.
  console.log('[demos] Generating CFR seek-accuracy verification fixture...');
  await page.setViewportSize({ width: 320, height: 180 });
  await page.evaluate(() => {
    const out = document.getElementById('out');
    out.width = 320;
    out.height = 180;
    out.style.width = '320px';
    out.style.height = '180px';
    document.body.style.width = '320px';
    document.body.style.height = '180px';
  });

  const mp4Path = path.join(TRUTH_DIR, 'cfr-framecheck.mp4');
  const webmPath = path.join(TRUTH_DIR, 'cfr-framecheck.webm');
  const mp4 = spawnFfmpegEncoder(mp4Path, 'libx264', 24, [
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-g', '1', '-movflags', '+faststart', '-threads', '1',
  ]);
  const webm = spawnFfmpegEncoder(webmPath, 'libvpx-vp9', 24, [
    '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '22', '-g', '1', '-row-mt', '0', '-threads', '1',
  ]);

  const expectedColors = [];
  for (let k = 0; k < 24; k++) {
    // 5-bit binary bar encoding of k in 5 large vertical bands (0 -> 30, 1 -> 225) — survives YUV420p easily!
    const bits = [(k >> 4) & 1, (k >> 3) & 1, (k >> 2) & 1, (k >> 1) & 1, k & 1];
    expectedColors.push({ k, bits });
    await page.evaluate(({ bits }) => {
      const out = document.getElementById('out');
      const ctx = out.getContext('2d', { colorSpace: 'srgb' });
      const bw = 320 / 5;
      for (let i = 0; i < 5; i++) {
        const v = bits[i] ? 225 : 30;
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(i * bw, 0, bw, 180);
      }
    }, { bits });
    const pngBuf = await page.screenshot({ type: 'png' });
    await Promise.all([
      writeWithBackpressure(mp4.proc.stdin, pngBuf),
      writeWithBackpressure(webm.proc.stdin, pngBuf),
    ]);
  }
  mp4.proc.stdin.end();
  webm.proc.stdin.end();
  await Promise.all([mp4.done, webm.done]);
  return expectedColors;
}

async function main() {
  await fs.mkdir(PUBLIC_DEMOS, { recursive: true });
  await fs.mkdir(TRUTH_DIR, { recursive: true });

  const { server, url } = await startArtServer();
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load' });

    const street = await generateBusyStreet(page);
    const stride = await generateStrideClone(page);
    const blocked = await generateBlockedCorner(page);
    const cfrColors = await generateCfrSeekCheckClip(page);

    const manifest = {
      version: 1,
      seed: '0x54425231',
      demos: [street.manifestEntry, stride.manifestEntry, blocked.manifestEntry],
    };

    await fs.writeFile(
      path.join(PUBLIC_DEMOS, 'manifest.json'),
      JSON.stringify(manifest, null, 2) + '\n'
    );

    const truth = {
      version: 1,
      chromiumVersion: browser.version(),
      street: street.truthEntry,
      stride: stride.truthEntry,
      blocked: blocked.truthEntry,
      cfrColors,
    };
    await fs.writeFile(
      path.join(TRUTH_DIR, 'truth.json'),
      JSON.stringify(truth, null, 2) + '\n'
    );

    console.log('[demos] Done! Wrote manifest.json and truth.json.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
