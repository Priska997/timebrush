// From the project root, after npm run capture: node scripts/launch-video/render.mjs
// --proof draws sample frames only. --gif re-encodes just the README animation.
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { streetJitterWorkPx } from '../art/rng.mjs';

process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const dir = '.artifacts/launch-video';
const capture = '.artifacts/capture';
const mp4 = 'demo/launch.mp4';
const gif = 'demo/launch.gif';
const fps = 30;
const frames = 19 * fps;
const review = [54, 135, 178, 236, 282, 391, 461, 535];
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const url = file => pathToFileURL(resolve(file)).href;
const [street, bridge] = read('public/demos/manifest.json').demos;
const { provenance, streetTimings, viewport } = read(capture + '/capture-manifest.json');
if (viewport.width !== 1920 || viewport.height !== 1080 || provenance.length !== 3)
  throw Error('Expected the 1920×1080 capture suite with three inspection points.');
for (const path of ['demo', dir + '/review', dir + '/street']) mkdirSync(path, {recursive: true});

const common = ['-v', 'error', '-y'];
function ffmpeg(...args) {
  execFileSync('ffmpeg', [...common, ...args], {stdio: 'inherit'});
}

async function render(proof) {
  // Decode by frame number, preserving the exact sample at the poster cut.
  const last = street.sampleIndices.at(-1);
  const source = Array.from({length: 102}, (_, i) => Math.round(i * last / 101));
  ffmpeg('-i', 'public/' + street.mp4, '-frames:v', String(last+1), '-start_number', '0',
    '-compression_level', '1', dir + '/street/%03d.png');
  const still = k => url(dir + '/street/' + String(k).padStart(3,'0') + '.png');
  ffmpeg('-i', 'public/' + bridge.mp4, '-vf', 'select=eq(n\\,' + bridge.recommendedStrokes.at(-1).frame + ')',
    '-frames:v', '1', dir + '/last.png');
  const shots = ['02-street-empty-hd', '03-provenance-1-crosswalk-wheel', '03-provenance-2-mid-walkway',
    '03-provenance-3-cafe-awning', '06-stride-empty-bridge-ui', ...[1,2,3,4].map(i => '06-stride-pose-'+i+'-ui'),
    '07-stride-4clones-hd', '07-stride-4clones-timemap-hd'];
  const browser = await chromium.launch({args: ['--disable-gpu','--allow-file-access-from-files']});
  try {
    const page = await browser.newPage({viewport});
    await page.goto(url('scripts/launch-video/stage.html'));
    await page.evaluate(data => setup(data), {
      images: [...shots.map(name => url(capture + '/' + name + '.png')), url(dir + '/last.png'), still(street.posterFrame)],
      clip: source.map(k => ({url:still(k), k, ...streetJitterWorkPx(k)})),
      provenance, strokes:bridge.recommendedStrokes, ms:Math.round(streetTimings.plateReadyMs),
      street, posterShift:streetJitterWorkPx(street.posterFrame),
    });
    const draw = async i => Buffer.from(await page.evaluate(t => renderFrame(t), i/fps), 'base64');
    if (proof) {
      for (const i of [...review, 0, 103, 215, 322, 349, 432, 481])
        writeFileSync(dir + '/proof-'+i+'.png', await draw(i));
      return;
    }
    const encoder = spawn('ffmpeg', [...common, '-f', 'image2pipe', '-framerate', String(fps),
      '-c:v', 'png', '-i', 'pipe:0', '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', '-an', mp4], {stdio:['pipe','inherit','inherit']});
    const done = once(encoder, 'close');
    try {
      for (let i=0; i<frames; i++) {
        if (!encoder.stdin.write(await draw(i))) await once(encoder.stdin, 'drain');
        if (i % 90 === 0) console.log('Rendered', i, '/', frames);
      }
    } finally {
      encoder.stdin.end();
    }
    if ((await done)[0] !== 0) throw Error('H.264 encoding failed');
  } finally {
    await browser.close();
  }
  for (const frame of review)
    ffmpeg('-ss', (frame/fps).toFixed(6), '-i', mp4, '-frames:v', '1', dir+'/review/frame-'+String(frame).padStart(3,'0')+'.png');
}

function makeGif() {
  // Tiny H.264 variations in stationary areas cause expensive GIF dither
  // changes. Hold near-identical colors, preserving fades into near-black.
  const stride = 800*450*3;
  const pixels = execFileSync('ffmpeg', [...common, '-i', mp4, '-vf', 'fps=12,scale=800:-1:flags=lanczos',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], {maxBuffer:stride*12*20});
  for (let i=stride; i<pixels.length; i+=3) {
    const j=i-stride;
    const r=pixels[i]-pixels[j], g=pixels[i+1]-pixels[j+1], b=pixels[i+2]-pixels[j+2];
    if (r*r+g*g+b*b < 64 && pixels[i]+pixels[i+1]+pixels[i+2] > 84) {
      pixels[i]=pixels[j];
      pixels[i+1]=pixels[j+1];
      pixels[i+2]=pixels[j+2];
    }
  }
  const palette = dir + '/palette.png';
  const input = ['-f','rawvideo','-s','800x450','-pix_fmt','rgb24','-r','12','-i','pipe:0'];
  const pass = (...args) => execFileSync('ffmpeg', [...common,...input,...args], {input:pixels});
  pass('-vf', 'palettegen=stats_mode=diff', '-frames:v', '1', palette);
  pass('-i', palette, '-lavfi', 'paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle', '-loop', '0', gif);
  for (const file of [mp4,gif]) console.log(file, statSync(file).size, 'bytes');
}

if (!process.argv.includes('--gif')) await render(process.argv.includes('--proof'));
if (!process.argv.includes('--proof')) makeGif();
