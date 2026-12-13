// Stride Clone (8s / 192 frames @ 24fps): Fixed-camera sunlit urban river bridge with
// a high-contrast vermilion-singlet runner striding across for multi-exposure Time Brush cloning.

import { createRng, DEMO_SEED } from './rng.mjs';
import { drawVectorText } from './glyphs.mjs';
import { drawRunner } from './figures.mjs';

export const STRIDE_CONFIG = {
  id: 'stride-clone',
  title: 'Stride Clone',
  fps: 24,
  frameCount: 192,
  workWidth: 960,
  workHeight: 540,
  recommendedSampleIndices: [3, 7, 12, 16],
};

export function getRunnerState(frameIndex) {
  const t = frameIndex / STRIDE_CONFIG.fps;
  const hipX = -70 + 137.5 * t;
  const footY = 413;
  const height = 176;
  // 1.13 complete gait cycles/sec -> phase in radians (offset tuned for dramatic 4-pose silhouettes)
  const phase = t * 1.13 * Math.PI * 2 + 1.25;
  return { t, hipX, footY, height, phase };
}

export function drawStrideBackground(ctx, width, height) {
  const rng = createRng(DEMO_SEED + 101);

  // Warm late-afternoon sky with soft horizon haze
  const sky = ctx.createLinearGradient(0, 0, 0, 290);
  sky.addColorStop(0, '#6B8094');
  sky.addColorStop(0.45, '#A3B0B8');
  sky.addColorStop(0.82, '#DDD2BE');
  sky.addColorStop(1, '#EAD9BC');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, 310);

  // Soft golden afternoon sun glow on upper-left
  const sun = ctx.createRadialGradient(145, 92, 10, 145, 92, 220);
  sun.addColorStop(0, 'rgba(255, 244, 214, 0.62)');
  sun.addColorStop(0.4, 'rgba(255, 226, 174, 0.22)');
  sun.addColorStop(1, 'rgba(255, 226, 174, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, 420, 300);

  // Distant atmospheric city skyline silhouette
  ctx.fillStyle = '#9BA4AA';
  let bx = 0;
  while (bx < width) {
    const bw = 28 + Math.floor(rng() * 54);
    const bh = 38 + Math.floor(rng() * 88);
    ctx.fillRect(bx, 275 - bh, bw - 3, bh);
    bx += bw;
  }

  // Mid-distance warm hazy buildings
  ctx.fillStyle = '#848E96';
  bx = -10;
  while (bx < width) {
    const bw = 36 + Math.floor(rng() * 68);
    const bh = 22 + Math.floor(rng() * 54);
    ctx.fillRect(bx, 286 - bh, bw - 4, bh);
    bx += bw;
  }

  // River water shimmer strip visible through railing
  const water = ctx.createLinearGradient(0, 278, 0, 344);
  water.addColorStop(0, '#72838E');
  water.addColorStop(1, '#586772');
  ctx.fillStyle = water;
  ctx.fillRect(0, 278, width, 68);

  // Subtle horizontal river reflections
  ctx.fillStyle = 'rgba(244, 226, 192, 0.16)';
  for (let i = 0; i < 24; i++) {
    const rx = rng() * width;
    const ry = 284 + rng() * 44;
    const rw = 26 + rng() * 75;
    ctx.fillRect(rx, ry, rw, 1.8);
  }

  // Creamy-white stone bridge arch pylons rising on left, center, and right
  const drawPylon = (px) => {
    ctx.fillStyle = '#DFD5C3';
    ctx.fillRect(px, 214, 34, 134);
    ctx.fillStyle = '#C9BFA9';
    ctx.fillRect(px + 24, 214, 10, 134);
    ctx.fillStyle = '#EAE2D2';
    ctx.fillRect(px - 4, 208, 42, 8);
    // Warm architectural lamp globe atop pylon
    ctx.strokeStyle = '#2B3036';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(px + 17, 208);
    ctx.lineTo(px + 17, 152);
    ctx.stroke();
    ctx.fillStyle = '#F7EFE0';
    ctx.beginPath();
    ctx.arc(px + 17, 146, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3B4046';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  };
  drawPylon(12);
  drawPylon(462);
  drawPylon(914);

  // Crisp structural cream bridge arches springing cleanly from pylon to pylon
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, 336);
  ctx.clip();
  ctx.strokeStyle = '#DDD3C0';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(254, 344, 214, Math.PI, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(704, 344, 214, Math.PI, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Deep graphite architectural steel bridge railing (y: 244..342)
  ctx.fillStyle = '#2A2F35';
  ctx.fillRect(0, 242, width, 6); // top handrail
  ctx.fillRect(0, 256, width, 2.5);
  ctx.fillRect(0, 332, width, 6); // bottom rail

  ctx.strokeStyle = '#30363D';
  ctx.lineWidth = 2.2;
  for (let x = 22; x < width; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 246);
    ctx.lineTo(x, 336);
    ctx.stroke();
  }
  // Structural heavier posts
  ctx.fillStyle = '#22272D';
  for (let x = 110; x < width; x += 110) {
    ctx.fillRect(x - 3, 240, 6, 98);
  }

  // Stone parapet plinth at base of railing (y: 336..358)
  ctx.fillStyle = '#CFC5B2';
  ctx.fillRect(0, 336, width, 16);
  ctx.fillStyle = '#A79D8C';
  ctx.fillRect(0, 352, width, 8);

  // Sunlit concrete bridge promenade deck (y: 360..540)
  const deck = ctx.createLinearGradient(0, 360, 0, height);
  deck.addColorStop(0, '#C7BFA9');
  deck.addColorStop(0.55, '#B7AF9C');
  deck.addColorStop(1, '#9E9787');
  ctx.fillStyle = deck;
  ctx.fillRect(0, 360, width, height - 360);

  // Subtle concrete paving texture blocks
  for (let row = 0; row < 6; row++) {
    const ry = 364 + row * 30;
    ctx.strokeStyle = 'rgba(72, 68, 60, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, ry);
    ctx.lineTo(width, ry);
    ctx.stroke();
    for (let x = 0; x < width; x += 80) {
      const shade = (rng() - 0.5) * 10;
      ctx.fillStyle = shade > 0 ? `rgba(255,250,240,${shade * 0.005})` : `rgba(40,36,32,${-shade * 0.005})`;
      ctx.fillRect(x + 1, ry + 1, 78, 28);
    }
  }

  // Oblique diagonal railing sunlight shadows across deck
  ctx.fillStyle = 'rgba(40, 44, 52, 0.14)';
  ctx.fillRect(0, 360, width, 24);
  for (let x = -40; x < width + 60; x += 44) {
    ctx.beginPath();
    ctx.moveTo(x, 360);
    ctx.lineTo(x + 7, 360);
    ctx.lineTo(x + 48, 438);
    ctx.lineTo(x + 41, 438);
    ctx.closePath();
    ctx.fill();
  }

  // Numbered steel expansion joints ("01", "02", "03", "04") — crisp spatial landmarks for clones!
  const joints = [
    { x: 185, label: '01' },
    { x: 425, label: '02' },
    { x: 665, label: '03' },
    { x: 885, label: '04' },
  ];
  for (const j of joints) {
    ctx.fillStyle = '#53585E';
    ctx.beginPath();
    ctx.moveTo(j.x, 360);
    ctx.lineTo(j.x + 7, 360);
    ctx.lineTo(j.x + 28, height);
    ctx.lineTo(j.x + 19, height);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#383D42';
    ctx.fillRect(j.x - 24, 468, 32, 22);
    drawVectorText(ctx, j.label, j.x - 8, 473, 12, {
      color: '#E5DCC9',
      strokeWidth: 1.5,
      align: 'center',
    });
  }

  // Crisp subtle running lane painted stripe along lower deck
  ctx.fillStyle = 'rgba(240, 232, 214, 0.72)';
  ctx.fillRect(0, 446, width, 3.5);
  ctx.fillRect(0, 454, width, 1.5);
}

export function drawStrideForeground(ctx, frameIndex, maskOnly = false) {
  const st = getRunnerState(frameIndex);
  const bbox = drawRunner(ctx, st.hipX, st.footY, st.height, st.phase, maskOnly);
  return { ...st, bbox };
}
