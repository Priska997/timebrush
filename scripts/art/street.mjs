// Busy Street (10s / 240 frames @ 24fps): "CAFFÈ 08" sunlit European street with staggered
// pedestrians and cyclists. Guaranteed non-empty every frame and high clean coverage across 20 samples.

import { createRng, DEMO_SEED, streetJitterWorkPx } from './rng.mjs';
import { drawVectorText } from './glyphs.mjs';
import { drawPedestrian, drawCyclist } from './figures.mjs';

export const STREET_CONFIG = {
  id: 'crowd-street',
  title: 'Busy Street',
  fps: 24,
  frameCount: 240,
  workWidth: 960,
  workHeight: 540,
  overscanWork: 24,
};

const COAT_PALETTE = [
  ['#2A3B4C', '#1D2936'], // navy trench
  ['#8F4332', '#6C3023'], // rust wool
  ['#4A5D4E', '#354539'], // olive parka
  ['#B8925A', '#8F6F42'], // camel coat
  ['#3B353E', '#28242B'], // charcoal blazer
  ['#6D4C5E', '#4F3644'], // plum jacket
  ['#4C6B7C', '#364F5D'], // slate denim
  ['#A6633C', '#7F492B'], // ochre overshirt
];

const BIKE_COLORS = ['#2A5D54', '#A83F2D', '#2D4663', '#B87C2D', '#43484E'];
const SKIN_TONES = ['#E2B998', '#CFA07D', '#B68360', '#8C5E42', '#ECC7AA'];
const HAIR_TONES = ['#241D1B', '#4B3526', '#6E4C32', '#2E2A29', '#8A6642'];
const SCARF_TONES = ['#D2A24C', '#B84B3C', '#4E7A74', '#DDD2BE', '#7E5746'];

export function buildStreetActors() {
  const rng = createRng(DEMO_SEED + 17);

  const makePedSpec = () => {
    const [coat, coatDark] = COAT_PALETTE[Math.floor(rng() * COAT_PALETTE.length)];
    return {
      coat,
      coatDark,
      pants: rng() > 0.5 ? '#262A30' : '#3B3632',
      skin: SKIN_TONES[Math.floor(rng() * SKIN_TONES.length)],
      hair: HAIR_TONES[Math.floor(rng() * HAIR_TONES.length)],
      scarf: SCARF_TONES[Math.floor(rng() * SCARF_TONES.length)],
      bag: rng() > 0.5 ? '#6B442A' : '#2C2A29',
      shoe: rng() > 0.5 ? '#24201E' : '#D9D1C3',
      longCoat: rng() > 0.45,
      hasBag: rng() > 0.35,
      hasScarf: rng() > 0.4,
      hasHat: rng() > 0.72,
      hatColor: '#3C3632',
      phaseOffset: rng() * Math.PI * 2,
      jitter: (rng() * 2 - 1) * 12,
    };
  };

  const makeCyclistSpec = () => {
    const [coat, coatDark] = COAT_PALETTE[Math.floor(rng() * COAT_PALETTE.length)];
    return {
      coat,
      coatDark,
      pants: '#252930',
      skin: SKIN_TONES[Math.floor(rng() * SKIN_TONES.length)],
      hair: HAIR_TONES[Math.floor(rng() * HAIR_TONES.length)],
      bag: rng() > 0.5 ? '#594233' : '#2F3A40',
      bikeColor: BIKE_COLORS[Math.floor(rng() * BIKE_COLORS.length)],
      jitter: (rng() * 2 - 1) * 10,
    };
  };

  // Three lanes matching PLAN.md specifications, wrapped seamlessly far outside viewport
  const lanes = [
    {
      name: 'far',
      footY: 310,
      height: 73,
      speed: 95,
      spacing: 225,
      offset: 0,
      spanCount: 9,
      kind: 'ped',
      specs: Array.from({ length: 9 }, () => makePedSpec()),
    },
    {
      name: 'mid',
      footY: 392,
      height: 116,
      speed: -143,
      spacing: 310,
      offset: 91,
      spanCount: 7,
      kind: 'ped',
      specs: Array.from({ length: 7 }, () => makePedSpec()),
    },
    {
      name: 'front',
      footY: 478,
      height: 148,
      speed: 232,
      spacing: 480,
      offset: 162, // tuned so cyclist wheel crosses zebra crosswalk cleanly on crowded poster frame
      spanCount: 6,
      kind: 'cyclist',
      specs: Array.from({ length: 6 }, () => makeCyclistSpec()),
    },
  ];

  return lanes;
}

export function drawStreetBackground(ctx, width, height, overscan) {
  const rng = createRng(DEMO_SEED);

  ctx.save();
  ctx.translate(overscan, overscan);

  // Sky strip at very top (warm afternoon golden haze)
  const skyGrad = ctx.createLinearGradient(0, -overscan, 0, 50);
  skyGrad.addColorStop(0, '#D9CFC0');
  skyGrad.addColorStop(1, '#EBE2D2');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-overscan, -overscan, width + overscan * 2, 74);

  // Upper architectural limestone building facade (y: -24..245)
  const stoneGrad = ctx.createLinearGradient(0, 0, width, 245);
  stoneGrad.addColorStop(0, '#ECE1CE');
  stoneGrad.addColorStop(0.55, '#E2D4BD');
  stoneGrad.addColorStop(1, '#D3C2A8');
  ctx.fillStyle = stoneGrad;
  ctx.fillRect(-overscan, 0, width + overscan * 2, 248);

  // Subtle ashlar stone masonry blocks (static deterministic variation)
  ctx.lineWidth = 0.85;
  for (let row = 0; row < 12; row++) {
    const ry = 8 + row * 20;
    ctx.strokeStyle = 'rgba(130, 114, 92, 0.22)';
    ctx.beginPath();
    ctx.moveTo(-overscan, ry);
    ctx.lineTo(width + overscan, ry);
    ctx.stroke();

    const offset = (row % 2) * 38;
    for (let bx = -overscan + offset; bx < width + overscan; bx += 76) {
      const shade = (rng() - 0.5) * 9;
      ctx.fillStyle = shade > 0 ? `rgba(255,250,240,${shade * 0.008})` : `rgba(80,65,48,${-shade * 0.008})`;
      ctx.fillRect(bx + 1, ry + 1, 74, 18);
      ctx.strokeStyle = 'rgba(130, 114, 92, 0.16)';
      ctx.beginPath();
      ctx.moveTo(bx, ry);
      ctx.lineTo(bx, ry + 20);
      ctx.stroke();
    }
  }

  // Molded limestone cornice bands
  const drawCornice = (cy, h) => {
    ctx.fillStyle = '#F2E9D8';
    ctx.fillRect(-overscan, cy, width + overscan * 2, h * 0.45);
    ctx.fillStyle = '#C9B99F';
    ctx.fillRect(-overscan, cy + h * 0.45, width + overscan * 2, h * 0.55);
    ctx.fillStyle = 'rgba(42, 34, 24, 0.16)';
    ctx.fillRect(-overscan, cy + h, width + overscan * 2, 4);
  };
  drawCornice(10, 9);
  drawCornice(122, 8);

  // Upper floor arched windows with louvered verdigris shutters & wrought-iron balconies
  const windowXs = [72, 214, 356, 512, 654, 796];
  for (const wx of windowXs) {
    const wy = 28;
    const ww = 64;
    const wh = 82;

    // Shutters (left and right)
    const drawShutter = (sx) => {
      ctx.fillStyle = '#536B5F';
      ctx.fillRect(sx, wy + 16, 22, wh - 16);
      ctx.strokeStyle = '#384B41';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, wy + 16.5, 21, wh - 17);
      for (let ly = wy + 22; ly < wy + wh - 4; ly += 5.5) {
        ctx.beginPath();
        ctx.moveTo(sx + 3, ly);
        ctx.lineTo(sx + 19, ly);
        ctx.stroke();
      }
    };
    drawShutter(wx - 24);
    drawShutter(wx + ww + 2);

    // Stone surround + arch
    ctx.fillStyle = '#F3EAD9';
    ctx.beginPath();
    ctx.arc(wx + ww / 2, wy + 24, ww / 2 + 5, Math.PI, Math.PI * 2);
    ctx.lineTo(wx + ww + 5, wy + wh + 3);
    ctx.lineTo(wx - 5, wy + wh + 3);
    ctx.closePath();
    ctx.fill();

    // Recessed dark glass pane
    ctx.fillStyle = '#1E2A30';
    ctx.beginPath();
    ctx.arc(wx + ww / 2, wy + 24, ww / 2, Math.PI, Math.PI * 2);
    ctx.lineTo(wx + ww, wy + wh);
    ctx.lineTo(wx, wy + wh);
    ctx.closePath();
    ctx.fill();

    // Diagonal afternoon window glass reflection
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(235, 221, 198, 0.14)';
    ctx.beginPath();
    ctx.moveTo(wx - 8, wy + 40);
    ctx.lineTo(wx + 48, wy - 6);
    ctx.lineTo(wx + 66, wy + 12);
    ctx.lineTo(wx + 12, wy + 66);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(235, 221, 198, 0.08)';
    ctx.beginPath();
    ctx.moveTo(wx + 10, wy + 78);
    ctx.lineTo(wx + 68, wy + 28);
    ctx.lineTo(wx + 76, wy + 40);
    ctx.lineTo(wx + 24, wy + 90);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Crisp ivory window mullions (awesome alignment verification targets!)
    ctx.strokeStyle = '#ECE4D5';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(wx + ww / 2, wy + 2);
    ctx.lineTo(wx + ww / 2, wy + wh);
    ctx.moveTo(wx, wy + 26);
    ctx.lineTo(wx + ww, wy + 26);
    ctx.moveTo(wx, wy + 54);
    ctx.lineTo(wx + ww, wy + 54);
    ctx.stroke();

    // Wrought-iron Juliette balcony railing
    const by = wy + wh - 18;
    ctx.strokeStyle = '#222426';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(wx - 8, by);
    ctx.lineTo(wx + ww + 8, by);
    ctx.moveTo(wx - 8, wy + wh + 2);
    ctx.lineTo(wx + ww + 8, wy + wh + 2);
    ctx.stroke();
    ctx.lineWidth = 1.2;
    for (let rx = wx - 5; rx <= wx + ww + 5; rx += 7.5) {
      ctx.beginPath();
      ctx.moveTo(rx, by);
      ctx.lineTo(rx, wy + wh + 2);
      ctx.stroke();
    }
  }

  // Ground-floor oxidized verdigris café storefront (y: 132..308)
  ctx.fillStyle = '#2B4C44';
  ctx.fillRect(-overscan, 132, width + overscan * 2, 176);

  // Subtle wooden storefront panelling pilasters
  const pilasterXs = [18, 286, 650, 922];
  for (const px of pilasterXs) {
    ctx.fillStyle = '#233E37';
    ctx.fillRect(px, 134, 24, 174);
    ctx.strokeStyle = '#40665C';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(px + 4, 146, 16, 152);
  }

  // Fascia signboard ("CAFFÈ 08") — crisp alignment landmark
  ctx.fillStyle = '#1E2523';
  ctx.fillRect(286, 138, 388, 44);
  ctx.strokeStyle = '#C99E56';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(290, 142, 380, 36);

  drawVectorText(ctx, 'CAFFÈ 08', 480, 149, 20, {
    color: '#F5EBD6',
    shadowColor: '#0E1211',
    shadowOffset: 1.5,
    strokeWidth: 2.5,
    letterSpacing: 0.32,
    align: 'center',
  });

  // Left storefront sign ("ESPRESSO · BAKERY")
  ctx.fillStyle = '#1E2523';
  ctx.fillRect(48, 142, 232, 32);
  ctx.strokeStyle = '#8FA69A';
  ctx.lineWidth = 1;
  ctx.strokeRect(52, 146, 224, 24);
  drawVectorText(ctx, 'ESPRESSO · BAKERY', 164, 152, 11, {
    color: '#E6DCC8',
    strokeWidth: 1.4,
    letterSpacing: 0.22,
    align: 'center',
  });

  // Right bookshop/gallery fascia ("ATELIER 14")
  ctx.fillStyle = '#1E2523';
  ctx.fillRect(682, 142, 234, 32);
  ctx.strokeStyle = '#8FA69A';
  ctx.lineWidth = 1;
  ctx.strokeRect(686, 146, 226, 24);
  drawVectorText(ctx, 'ATELIER 14', 799, 152, 11, {
    color: '#E6DCC8',
    strokeWidth: 1.4,
    letterSpacing: 0.28,
    align: 'center',
  });

  // Warm backlit shop windows & wooden entrance door
  const drawShopWindow = (sx, sy, sw, sh, warmGlow) => {
    const wg = ctx.createLinearGradient(sx, sy, sx, sy + sh);
    wg.addColorStop(0, warmGlow ? '#332A22' : '#242C30');
    wg.addColorStop(1, warmGlow ? '#59422B' : '#354147');
    ctx.fillStyle = wg;
    ctx.fillRect(sx, sy, sw, sh);

    if (warmGlow) {
      // Warm amber café pendant lights inside window
      for (const lx of [sx + sw * 0.28, sx + sw * 0.72]) {
        ctx.strokeStyle = '#1C1814';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(lx, sy);
        ctx.lineTo(lx, sy + 26);
        ctx.stroke();

        const glow = ctx.createRadialGradient(lx, sy + 30, 2, lx, sy + 30, 32);
        glow.addColorStop(0, 'rgba(255, 214, 142, 0.85)');
        glow.addColorStop(0.5, 'rgba(232, 165, 76, 0.28)');
        glow.addColorStop(1, 'rgba(232, 165, 76, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(lx, sy + 30, 32, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#F7D79E';
        ctx.beginPath();
        ctx.arc(lx, sy + 28, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      // Counter silhouette inside café
      ctx.fillStyle = '#251D17';
      ctx.fillRect(sx + 6, sy + sh - 26, sw - 12, 26);
    }

    // Crisp brass/wood muntin frames
    ctx.strokeStyle = '#3C6258';
    ctx.lineWidth = 2.4;
    ctx.strokeRect(sx, sy, sw, sh);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(sx + sw / 2, sy);
    ctx.lineTo(sx + sw / 2, sy + sh);
    ctx.moveTo(sx, sy + sh * 0.56);
    ctx.lineTo(sx + sw, sy + sh * 0.56);
    ctx.stroke();

    // Diagonal specular window sheen
    ctx.fillStyle = 'rgba(250, 245, 232, 0.08)';
    ctx.beginPath();
    ctx.moveTo(sx + 14, sy + sh);
    ctx.lineTo(sx + 74, sy);
    ctx.lineTo(sx + 94, sy);
    ctx.lineTo(sx + 34, sy + sh);
    ctx.closePath();
    ctx.fill();
  };

  drawShopWindow(56, 198, 214, 96, true);
  drawShopWindow(316, 202, 152, 92, true);
  drawShopWindow(542, 202, 100, 92, true);
  drawShopWindow(690, 198, 218, 96, false);

  // Café wooden double entrance door (x: 478..532)
  ctx.fillStyle = '#3A281E';
  ctx.fillRect(478, 202, 54, 106);
  ctx.fillStyle = '#4B3A28';
  ctx.fillRect(485, 210, 16, 48);
  ctx.fillRect(509, 210, 16, 48);
  ctx.fillStyle = '#D5A956'; // brass handles
  ctx.fillRect(502, 256, 2.5, 11);
  ctx.fillRect(506, 256, 2.5, 11);

  // Brick-red & cream striped canvas awning over CAFFÈ 08
  const drawAwning = (ax, ay, aw, ah) => {
    // Cast shadow beneath awning
    ctx.fillStyle = 'rgba(18, 16, 14, 0.34)';
    ctx.beginPath();
    ctx.moveTo(ax, ay + ah);
    ctx.lineTo(ax + aw, ay + ah);
    ctx.lineTo(ax + aw + 12, ay + ah + 20);
    ctx.lineTo(ax + 12, ay + ah + 20);
    ctx.closePath();
    ctx.fill();

    const stripes = Math.max(8, Math.round(aw / 18));
    const sw = aw / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#A54132' : '#EFE3CE';
      ctx.beginPath();
      ctx.moveTo(ax + i * sw, ay);
      ctx.lineTo(ax + (i + 1) * sw, ay);
      ctx.lineTo(ax + (i + 1) * sw + 4, ay + ah);
      ctx.lineTo(ax + i * sw + 4, ay + ah);
      ctx.closePath();
      ctx.fill();

      // Scalloped valance hem
      ctx.fillStyle = i % 2 === 0 ? '#8E3629' : '#DFD1B9';
      ctx.beginPath();
      ctx.arc(ax + (i + 0.5) * sw + 4, ay + ah, sw * 0.5, 0, Math.PI);
      ctx.fill();
    }
  };
  drawAwning(302, 184, 344, 24);
  drawAwning(48, 180, 228, 20);

  // Sidewalk sandstone slabs (y: 306..356)
  const swGrad = ctx.createLinearGradient(0, 306, 0, 356);
  swGrad.addColorStop(0, '#D4C8B4');
  swGrad.addColorStop(1, '#BFB19B');
  ctx.fillStyle = swGrad;
  ctx.fillRect(-overscan, 306, width + overscan * 2, 50);

  // Sidewalk joint lines receding toward upper-right vanishing point
  ctx.strokeStyle = 'rgba(92, 82, 68, 0.28)';
  ctx.lineWidth = 1;
  for (let x = -overscan; x < width + overscan; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 306);
    ctx.lineTo(x - 14, 354);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(-overscan, 330);
  ctx.lineTo(width + overscan, 330);
  ctx.stroke();

  // Bistro tables, chairs & olive planter boxes on sidewalk
  const drawBistroSet = (bx, by) => {
    // Contact shadow
    ctx.fillStyle = 'rgba(26, 22, 18, 0.22)';
    ctx.beginPath();
    ctx.ellipse(bx + 4, by + 3, 24, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Chairs
    ctx.strokeStyle = '#232629';
    ctx.lineWidth = 1.8;
    for (const side of [-1, 1]) {
      const cx = bx + side * 20;
      ctx.beginPath();
      ctx.moveTo(cx - 5, by);
      ctx.lineTo(cx - 4, by - 16);
      ctx.lineTo(cx + 5, by - 16);
      ctx.lineTo(cx + 5, by);
      ctx.moveTo(cx + side * 5, by - 16);
      ctx.lineTo(cx + side * 6, by - 31);
      ctx.stroke();
    }
    // Table pedestal & marble top
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx, by - 22);
    ctx.moveTo(bx - 7, by);
    ctx.lineTo(bx + 7, by);
    ctx.stroke();
    ctx.fillStyle = '#EFE9DD';
    ctx.beginPath();
    ctx.ellipse(bx, by - 22, 16, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#B8AD99';
    ctx.lineWidth = 1;
    ctx.stroke();
  };
  drawBistroSet(124, 326);
  drawBistroSet(218, 326);
  drawBistroSet(388, 326);

  // Planter boxes with olive bushes
  const drawPlanter = (px, py) => {
    ctx.fillStyle = 'rgba(26, 22, 18, 0.22)';
    ctx.fillRect(px + 3, py - 2, 34, 6);
    ctx.fillStyle = '#9D573E';
    ctx.fillRect(px, py - 18, 32, 18);
    ctx.fillStyle = '#B4694D';
    ctx.fillRect(px - 2, py - 21, 36, 4);
    ctx.fillStyle = '#4B664C';
    ctx.beginPath();
    ctx.arc(px + 9, py - 27, 10, 0, Math.PI * 2);
    ctx.arc(px + 22, py - 28, 11, 0, Math.PI * 2);
    ctx.arc(px + 16, py - 35, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#628061';
    ctx.beginPath();
    ctx.arc(px + 14, py - 34, 6, 0, Math.PI * 2);
    ctx.fill();
  };
  drawPlanter(272, 324);
  drawPlanter(584, 324);
  drawPlanter(854, 324);

  // Bicycle rack on right sidewalk
  ctx.strokeStyle = '#2A2E33';
  ctx.lineWidth = 2.4;
  for (const rx of [728, 756, 784]) {
    ctx.beginPath();
    ctx.moveTo(rx, 336);
    ctx.lineTo(rx, 314);
    ctx.arc(rx + 8, 314, 8, Math.PI, Math.PI * 2);
    ctx.lineTo(rx + 16, 336);
    ctx.stroke();
  }

  // Stone curb + gutter line (y: 350..366)
  ctx.fillStyle = '#E0D5C2';
  ctx.fillRect(-overscan, 350, width + overscan * 2, 6);
  ctx.fillStyle = '#9C9181';
  ctx.fillRect(-overscan, 356, width + overscan * 2, 6);
  ctx.fillStyle = '#625D56';
  ctx.fillRect(-overscan, 362, width + overscan * 2, 4);

  // Roadway perspective cobblestone / granite paving (y: 366..564)
  const roadGrad = ctx.createLinearGradient(0, 366, 0, height + overscan);
  roadGrad.addColorStop(0, '#7B766E');
  roadGrad.addColorStop(0.5, '#6B6761');
  roadGrad.addColorStop(1, '#585550');
  ctx.fillStyle = roadGrad;
  ctx.fillRect(-overscan, 366, width + overscan * 2, height - 366 + overscan * 2);

  // Perspective horizontal paving courses (non-linear spacing for depth!)
  const courseYs = [366, 378, 392, 408, 426, 446, 469, 495, 524, 558];
  const vpX = 1140;
  const vpY = 185;
  ctx.strokeStyle = 'rgba(42, 39, 36, 0.34)';
  ctx.lineWidth = 1.1;
  for (let r = 0; r < courseYs.length - 1; r++) {
    const y0 = courseYs[r];
    const y1 = courseYs[r + 1];
    ctx.beginPath();
    ctx.moveTo(-overscan, y0);
    ctx.lineTo(width + overscan, y0);
    ctx.stroke();

    // Subtle stone tone variations along course
    const tileW = 36 + r * 7;
    const shift = (r % 2) * (tileW * 0.5);
    for (let x = -overscan - 80 + shift; x < width + overscan + 80; x += tileW) {
      const kTop = (y0 - vpY) / (y1 - vpY);
      const xTop = vpX + (x - vpX) * kTop;
      const shade = (rng() - 0.5) * 16;
      if (Math.abs(shade) > 2) {
        ctx.fillStyle = shade > 0 ? `rgba(235, 226, 210, ${shade * 0.0055})` : `rgba(25, 24, 22, ${-shade * 0.006})`;
        ctx.beginPath();
        ctx.moveTo(xTop, y0);
        ctx.lineTo(xTop + tileW * kTop, y0);
        ctx.lineTo(x + tileW, y1);
        ctx.lineTo(x, y1);
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(38, 36, 33, 0.32)';
      ctx.beginPath();
      ctx.moveTo(xTop, y0);
      ctx.lineTo(x, y1);
      ctx.stroke();
    }
  }

  // High-contrast weathered white zebra crosswalk stripes (foreground center-right: x ~ 410..700, y: 374..528)
  // Key provenance inspection & alignment landmark!
  const stripeRows = [
    { y0: 382, y1: 400 },
    { y0: 416, y1: 438 },
    { y0: 456, y1: 484 },
    { y0: 502, y1: 534 },
  ];
  for (const st of stripeRows) {
    const k0 = (st.y0 - vpY) / (500 - vpY);
    const k1 = (st.y1 - vpY) / (500 - vpY);
    const leftBase = 415;
    const rightBase = 675;
    const x0L = vpX + (leftBase - vpX) * k0;
    const x0R = vpX + (rightBase - vpX) * k0;
    const x1L = vpX + (leftBase - vpX) * k1;
    const x1R = vpX + (rightBase - vpX) * k1;

    ctx.fillStyle = '#EAE4D8';
    ctx.beginPath();
    ctx.moveTo(x0L, st.y0);
    ctx.lineTo(x0R, st.y0);
    ctx.lineTo(x1R, st.y1);
    ctx.lineTo(x1L, st.y1);
    ctx.closePath();
    ctx.fill();

    // Subtle stone-joint wear lines across stripe for photographic authenticity
    ctx.strokeStyle = 'rgba(84, 79, 73, 0.25)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // Warm diagonal afternoon sunlight shaft from upper-left
  const sunGrad = ctx.createLinearGradient(0, 0, width * 0.72, height * 0.85);
  sunGrad.addColorStop(0, 'rgba(255, 232, 185, 0.14)');
  sunGrad.addColorStop(0.55, 'rgba(255, 224, 170, 0.04)');
  sunGrad.addColorStop(1, 'rgba(20, 24, 34, 0.08)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(-overscan, -overscan, width + overscan * 2, height + overscan * 2);

  ctx.restore();
}

export function getStreetFrameActors(lanes, frameIndex) {
  const t = frameIndex / STREET_CONFIG.fps;
  const visible = [];
  const w = STREET_CONFIG.workWidth;

  for (const lane of lanes) {
    const cycleLen = lane.spacing * lane.spanCount;
    const dir = lane.speed >= 0 ? 1 : -1;
    const minX = -160;
    const maxX = w + 160;

    for (let idx = 0; idx < lane.spanCount; idx++) {
      const spec = lane.specs[idx];
      const basePos = lane.offset + idx * lane.spacing + spec.jitter + lane.speed * t;
      // Wrap into [minX, minX + cycleLen)
      const wrapped = ((((basePos - minX) % cycleLen) + cycleLen) % cycleLen) + minX;
      if (wrapped < minX - 40 || wrapped > maxX + 40) continue;

      const onScreen = wrapped > -35 && wrapped < w + 35;
      const distance = Math.abs(lane.speed * t) + idx * 97;
      const phase = distance * 0.075 + (spec.phaseOffset ?? 0);

      visible.push({
        lane: lane.name,
        kind: lane.kind,
        spec,
        x: wrapped,
        footY: lane.footY,
        height: lane.height,
        dir,
        phase,
        distance,
        onScreen,
      });
    }
  }

  return visible;
}

export function drawStreetForeground(ctx, lanes, frameIndex, overscan, maskOnly = false) {
  const actors = getStreetFrameActors(lanes, frameIndex);
  ctx.save();
  ctx.translate(overscan, overscan);
  for (const actor of actors) {
    if (actor.kind === 'cyclist') {
      drawCyclist(ctx, actor.spec, actor.x, actor.footY, actor.height, actor.distance, actor.dir, maskOnly);
    } else {
      drawPedestrian(ctx, actor.spec, actor.x, actor.footY, actor.height, actor.phase, actor.dir, maskOnly);
    }
  }
  ctx.restore();
  return actors;
}

export function getStreetFrameShift(frameIndex) {
  return streetJitterWorkPx(frameIndex);
}
