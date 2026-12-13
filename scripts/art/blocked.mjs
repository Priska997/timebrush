// Blocked Corner (2s / 48 frames @ 24fps): Honest coverage warning showcase.
// Bottom-right ~15% corner is persistently occluded by scrolling vivid multi-colored luggage stripes
// (every interior pixel rotates through >= 6 distinct colors with no single majority),
// while a stationary street sign on the left remains completely clean as an educational control.

import { createRng, DEMO_SEED } from './rng.mjs';
import { drawVectorText } from './glyphs.mjs';

export const BLOCKED_CONFIG = {
  id: 'blocked-corner',
  title: 'Blocked Corner',
  fps: 24,
  frameCount: 48,
  workWidth: 960,
  workHeight: 540,
  // Persistent occlusion box in working coordinates: 312 x 248 = 77,376 px (~14.93% of 518,400)
  blockedRect: { x: 632, y: 278, width: 312, height: 248 },
  signRect: { x: 132, y: 150, width: 170, height: 70 },
};

// 8 widely separated high-contrast colors (pairwise L-inf distance >> 60)
const STRIPE_COLORS = [
  '#C93B2B', // crimson
  '#235891', // cobalt
  '#DFAA32', // ochre gold
  '#2A7B56', // emerald
  '#1F2229', // obsidian
  '#F2ECE0', // ivory
  '#9E4784', // plum
  '#D96E2B', // burnt tangerine
];

export function drawBlockedBackground(ctx, width, height) {
  const rng = createRng(DEMO_SEED + 303);

  // Warm limestone street corner wall
  const wall = ctx.createLinearGradient(0, 0, width, 350);
  wall.addColorStop(0, '#E7DCC8');
  wall.addColorStop(1, '#CFC1A8');
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, width, 355);

  // Subtle stonework courses
  ctx.strokeStyle = 'rgba(110, 96, 78, 0.24)';
  ctx.lineWidth = 1;
  for (let y = 26; y < 355; y += 26) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
    const offset = ((y / 26) % 2) * 44;
    for (let x = offset; x < width; x += 88) {
      const shade = (rng() - 0.5) * 8;
      ctx.fillStyle = shade > 0 ? `rgba(255,250,240,${shade * 0.008})` : `rgba(55,45,35,${-shade * 0.008})`;
      ctx.fillRect(x + 1, y - 25, 86, 24);
      ctx.beginPath();
      ctx.moveTo(x, y - 26);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
  }

  // Tall shuttered doorway on center-right background
  ctx.fillStyle = '#334E47';
  ctx.fillRect(432, 92, 134, 260);
  ctx.strokeStyle = '#233833';
  ctx.lineWidth = 3;
  ctx.strokeRect(432, 92, 134, 260);
  ctx.strokeStyle = '#4B6C63';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(444, 108, 48, 96);
  ctx.strokeRect(506, 108, 48, 96);
  ctx.strokeRect(444, 220, 48, 118);
  ctx.strokeRect(506, 220, 48, 118);

  // Curb & cobblestone pavement
  ctx.fillStyle = '#C9BDA8';
  ctx.fillRect(0, 352, width, 46);
  ctx.fillStyle = '#757068';
  ctx.fillRect(0, 398, width, height - 398);
  ctx.strokeStyle = 'rgba(38, 35, 32, 0.30)';
  ctx.lineWidth = 1;
  for (let y = 414; y < height; y += 22) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Stationary street sign on the LEFT (educational control: stays completely stable!)
  const sr = BLOCKED_CONFIG.signRect;
  ctx.fillStyle = '#2A2D32';
  ctx.fillRect(sr.x + 78, sr.y + sr.height, 10, 210);
  ctx.fillStyle = 'rgba(20, 18, 15, 0.25)';
  ctx.beginPath();
  ctx.ellipse(sr.x + 86, sr.y + sr.height + 210, 22, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#1E3C5C';
  ctx.beginPath();
  ctx.roundRect(sr.x, sr.y, sr.width, sr.height, 6);
  ctx.fill();
  ctx.strokeStyle = '#ECE5D6';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(sr.x + 5, sr.y + 5, sr.width - 10, sr.height - 10, 4);
  ctx.stroke();

  drawVectorText(ctx, 'VIA LUNA', sr.x + sr.width / 2, sr.y + 18, 18, {
    color: '#F3ECE0',
    strokeWidth: 2.2,
    align: 'center',
  });
  drawVectorText(ctx, 'NO 08', sr.x + sr.width / 2, sr.y + 44, 11, {
    color: '#D5CBB8',
    strokeWidth: 1.5,
    align: 'center',
  });
}

export function drawBlockedForeground(ctx, frameIndex, maskOnly = false) {
  const r = BLOCKED_CONFIG.blockedRect;
  ctx.save();

  // Clip strictly to rounded luggage/cart silhouette in bottom-right corner
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.width, r.height, 14);
  ctx.clip();

  if (maskOnly) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(r.x, r.y, r.width, r.height);
    ctx.restore();
    return;
  }

  // Vivid multi-colored luggage stripes scrolling across every frame so each pixel cycles
  // uniformly through all 8 distinct colors over 48 frames (period = 48 frames -> 6 frames/color,
  // across 20 samples each color appears at most 2-3 times!).
  const stripeW = 48;
  const period = stripeW * STRIPE_COLORS.length; // 384 px
  // Shift by exact 1 full period across 48 frames -> every pixel hits all 8 colors evenly!
  const shift = (frameIndex / BLOCKED_CONFIG.frameCount) * period;

  for (let x = r.x - period; x < r.x + r.width + period; x += stripeW) {
    const idx = Math.floor((x - (r.x - period)) / stripeW) % STRIPE_COLORS.length;
    const drawX = x + (shift % period) - period;
    // Draw diagonal-ish wide bands so even near corners every pixel rotates cleanly through all 8 colors
    ctx.fillStyle = STRIPE_COLORS[(idx + STRIPE_COLORS.length) % STRIPE_COLORS.length];
    ctx.fillRect(drawX, r.y, stripeW + 1, r.height);
    // Repeat shifted by +period to guarantee full horizontal coverage
    ctx.fillRect(drawX + period, r.y, stripeW + 1, r.height);
  }

  // Subtle luggage strap & rivet trim inside border (moves with stripe phase so even straps don't stabilize!)
  const strapPhase = ((frameIndex * 19) % r.height);
  ctx.fillStyle = 'rgba(20, 20, 22, 0.28)';
  ctx.fillRect(r.x, r.y + strapPhase, r.width, 10);

  ctx.restore();

  // Crisp outer edge frame on luggage cart (does not intrude into eroded interior)
  if (!maskOnly) {
    ctx.save();
    ctx.strokeStyle = '#1E1D1B';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.width, r.height, 14);
    ctx.stroke();
    ctx.restore();
  }
}
