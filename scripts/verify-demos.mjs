import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC_DEMOS = path.join(ROOT, 'public', 'demos');
const TRUTH_DIR = path.join(ROOT, '.artifacts', 'truth');

const SIZE_BUDGETS = {
  'crowd-street.mp4': 2.5 * 1024 * 1024,
  'crowd-street.webm': 2.5 * 1024 * 1024,
  'crowd-street-poster.jpg': 85 * 1024,
  'stride-clone.mp4': 1.8 * 1024 * 1024,
  'stride-clone.webm': 1.8 * 1024 * 1024,
  'stride-clone-poster.jpg': 85 * 1024,
  'blocked-corner.mp4': 600 * 1024,
  'blocked-corner.webm': 600 * 1024,
};

async function ffprobeJson(filePath) {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-print_format', 'json',
    '-show_streams',
    '-show_format',
    '-count_frames',
    filePath,
  ]);
  return JSON.parse(stdout);
}

async function generateContactSheet(mp4Path, outPngPath, cols = 5, rows = 4) {
  await execFileAsync('ffmpeg', [
    '-y',
    '-loglevel', 'error',
    '-i', mp4Path,
    '-vf', `fps=2,scale=320:180,tile=${cols}x${rows}`,
    '-frames:v', '1',
    outPngPath,
  ]);
}

function assert(cond, msg) {
  if (!cond) throw new Error(`VERIFY FAILED: ${msg}`);
}

async function main() {
  const manifest = JSON.parse(await fs.readFile(path.join(PUBLIC_DEMOS, 'manifest.json'), 'utf8'));
  const truth = JSON.parse(await fs.readFile(path.join(TRUTH_DIR, 'truth.json'), 'utf8'));

  // 1. File size budgets & ffprobe stream metadata
  for (const demo of manifest.demos) {
    for (const fmt of ['mp4', 'webm']) {
      const rel = demo[fmt];
      const full = path.join(ROOT, 'public', rel);
      const stat = await fs.stat(full);
      const fileName = path.basename(full);
      const budget = SIZE_BUDGETS[fileName];
      console.log(
        `[verify] ${fileName}: ${(stat.size / 1024).toFixed(1)} KiB (budget ${(budget / 1024).toFixed(0)} KiB)`
      );
      assert(stat.size <= budget, `${fileName} exceeds size budget (${stat.size} > ${budget})`);

      const probe = await ffprobeJson(full);
      const videoStreams = probe.streams.filter((s) => s.codec_type === 'video');
      const audioStreams = probe.streams.filter((s) => s.codec_type === 'audio');
      assert(videoStreams.length === 1, `${fileName} expected 1 video stream, got ${videoStreams.length}`);
      assert(audioStreams.length === 0, `${fileName} must have 0 audio streams, got ${audioStreams.length}`);
      const vs = videoStreams[0];
      assert(vs.width === 1920 && vs.height === 1080, `${fileName} expected 1920x1080, got ${vs.width}x${vs.height}`);
      const readFrames = Number(vs.nb_read_frames || vs.nb_frames);
      assert(readFrames === demo.frameCount, `${fileName} expected ${demo.frameCount} frames, got ${readFrames}`);
    }

    if (demo.poster) {
      const full = path.join(ROOT, 'public', demo.poster);
      const stat = await fs.stat(full);
      const fileName = path.basename(full);
      const budget = SIZE_BUDGETS[fileName];
      console.log(`[verify] ${fileName}: ${(stat.size / 1024).toFixed(1)} KiB (budget ${(budget / 1024).toFixed(0)} KiB)`);
      assert(stat.size <= budget, `${fileName} exceeds poster budget (${stat.size} > ${budget})`);
    }
  }

  // 2. Busy Street occlusion & coverage truth gates
  const st = truth.street;
  assert(st.minActorsOnScreen >= 4, `crowd-street minActorsOnScreen=${st.minActorsOnScreen} < 4`);
  assert(st.minFgRatio >= 0.03, `crowd-street minFgRatio=${st.minFgRatio} < 0.03`);
  assert(
    st.minUncoveredCount >= 12,
    `crowd-street minUncoveredCount=${st.minUncoveredCount} < 12 at (${st.worstPos.x},${st.worstPos.y})`
  );
  assert(st.minQuartileCount >= 3, `crowd-street minQuartileCount=${st.minQuartileCount} < 3`);

  // 3. Stride Clone pose separation & margin gates
  const strokes = truth.stride.recommendedStrokes;
  assert(strokes.length === 4, `stride-clone expected 4 recommended strokes, got ${strokes.length}`);
  for (let i = 0; i < strokes.length; i++) {
    const b = strokes[i].bbox;
    assert(b.x >= 16 && b.y >= 16 && b.x + b.width <= 960 - 16 && b.y + b.height <= 540 - 16,
      `stride-clone stroke ${i} bbox too close to edge: ${JSON.stringify(b)}`);
    for (let j = i + 1; j < strokes.length; j++) {
      const o = strokes[j].bbox;
      const overlapX = Math.max(0, Math.min(b.x + b.width, o.x + o.width) - Math.max(b.x, o.x));
      const overlapY = Math.max(0, Math.min(b.y + b.height, o.y + o.height) - Math.max(b.y, o.y));
      assert(overlapX === 0 || overlapY === 0, `stride-clone poses ${i} and ${j} overlap`);
    }
  }

  // 4. Generate contact sheets for visual inspection
  await generateContactSheet(
    path.join(PUBLIC_DEMOS, 'crowd-street.mp4'),
    path.join(TRUTH_DIR, 'contact-crowd-street.png'),
    5,
    4
  );
  await generateContactSheet(
    path.join(PUBLIC_DEMOS, 'stride-clone.mp4'),
    path.join(TRUTH_DIR, 'contact-stride-clone.png'),
    4,
    4
  );

  console.log('[verify] ALL DEMO QUALITY & COVERAGE GATES PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
