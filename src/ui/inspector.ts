// Pixel Provenance Inspector: full unaligned source frame, 25x25 targeting reticle,
// 1:1 nearest-neighbor loupe, and "Same spot over time" 20-frame patch strip (PLAN.md §5.1).

import { formatTimecodeMs, INVALID_LABEL } from '../engine/maps.ts';
import type { TimeBrushSession } from '../session.ts';

export class InspectorController {
  private readonly session: TimeBrushSession;
  private readonly lockBadge: HTMLElement;
  private readonly sourceCanvas: HTMLCanvasElement;
  private readonly sourceCtx: CanvasRenderingContext2D;
  private readonly reticleMetaEl: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly framePillEl: HTMLElement;
  private readonly metaEl: HTMLElement;
  private readonly zoomCanvas: HTMLCanvasElement;
  private readonly zoomCtx: CanvasRenderingContext2D;
  private readonly statSupportEl: HTMLElement;
  private readonly statOriginEl: HTMLElement;
  private readonly statRgbEl: HTMLElement;
  private readonly statShiftEl: HTMLElement;
  private readonly coverageCardEl: HTMLElement;
  private readonly coverageCardTitleEl: HTMLElement;
  private readonly patchStripEl: HTMLElement;

  private fullSourceScratch: HTMLCanvasElement;
  private fullSourceCtx: CanvasRenderingContext2D;
  private lastSourceFrameId = -1;
  private lastSourceJob = -1;

  constructor(session: TimeBrushSession) {
    this.session = session;
    this.lockBadge = document.getElementById('inspect-lock-badge')!;
    this.sourceCanvas = document.getElementById('source-frame-canvas') as HTMLCanvasElement;
    this.sourceCtx = this.sourceCanvas.getContext('2d', { colorSpace: 'srgb' })!;
    this.reticleMetaEl = document.getElementById('source-reticle')!;
    this.timeEl = document.getElementById('source-time')!;
    this.framePillEl = document.getElementById('source-frame-pill')!;
    this.metaEl = document.getElementById('source-meta')!;
    this.zoomCanvas = document.getElementById('source-zoom-canvas') as HTMLCanvasElement;
    this.zoomCtx = this.zoomCanvas.getContext('2d', { colorSpace: 'srgb' })!;
    this.statSupportEl = document.getElementById('stat-support')!;
    this.statOriginEl = document.getElementById('stat-origin')!;
    this.statRgbEl = document.getElementById('stat-rgb')!;
    this.statShiftEl = document.getElementById('stat-shift')!;
    this.coverageCardEl = document.getElementById('coverage-card')!;
    this.coverageCardTitleEl = document.getElementById('coverage-card-title')!;
    this.patchStripEl = document.getElementById('patch-strip')!;

    this.fullSourceScratch = document.createElement('canvas');
    this.fullSourceCtx = this.fullSourceScratch.getContext('2d', { colorSpace: 'srgb' })!;
  }

  render(): void {
    const s = this.session;

    // Lock status badge
    this.lockBadge.textContent = s.inspectLocked ? '● Locked (Esc)' : 'Live hover';
    this.lockBadge.classList.toggle('is-locked', s.inspectLocked);

    // Coverage card when Coverage overlay is active
    this.coverageCardEl.hidden = !s.coverageOverlay;
    if (s.coverageOverlay) {
      const pct = (s.stableEvidenceRatio * 100).toFixed(1);
      this.coverageCardTitleEl.textContent = `Stable evidence ${pct}% · ${s.uncertainPixelCount.toLocaleString()} uncertain px`;
    }

    if (!s.inspectPoint || !s.effectiveSourceFrameMap || !s.slots.length) {
      this.timeEl.textContent = '--:--.---';
      this.framePillEl.textContent = '#--';
      this.metaEl.textContent = 'Click any pixel on the photo to verify its exact original frame.';
      this.patchStripEl.innerHTML = '';
      return;
    }

    const probe = s.probePixel(s.inspectPoint.x, s.inspectPoint.y);
    if (!probe || probe.effectiveFrameId === INVALID_LABEL) return;

    const slot = s.slots[probe.effectiveFrameId];
    if (!slot?.rgba) return;

    // 1. Draw full unaligned cached source frame onto sourceCanvas + crisp 25x25 reticle box
    const w = s.workWidth;
    const h = s.workHeight;
    if (this.sourceCanvas.width !== w || this.sourceCanvas.height !== h) {
      this.sourceCanvas.width = w;
      this.sourceCanvas.height = h;
    }
    if (
      this.lastSourceJob !== s.job ||
      this.lastSourceFrameId !== slot.id ||
      this.fullSourceScratch.width !== w ||
      this.fullSourceScratch.height !== h
    ) {
      this.fullSourceScratch.width = w;
      this.fullSourceScratch.height = h;
      this.fullSourceCtx.putImageData(
        new ImageData(new Uint8ClampedArray(slot.rgba), w, h),
        0,
        0
      );
      this.lastSourceJob = s.job;
      this.lastSourceFrameId = slot.id;
    }

    this.sourceCtx.clearRect(0, 0, w, h);
    this.sourceCtx.drawImage(this.fullSourceScratch, 0, 0);

    // Draw 25x25 source-pixel highlight box & crosshair centered at (qx + 0.5, qy + 0.5)
    const cx = probe.qx + 0.5;
    const cy = probe.qy + 0.5;
    const half = 12.5;
    const boxW = 25;
    const boxH = 25;

    this.sourceCtx.save();
    // Subtle dark halo for crisp contrast on bright crosswalk/sky
    this.sourceCtx.strokeStyle = 'rgba(16, 17, 18, 0.9)';
    this.sourceCtx.lineWidth = Math.max(4, w * 0.006);
    this.sourceCtx.strokeRect(cx - half, cy - half, boxW, boxH);

    this.sourceCtx.strokeStyle = '#E9AA53';
    this.sourceCtx.lineWidth = Math.max(2, w * 0.003);
    this.sourceCtx.strokeRect(cx - half, cy - half, boxW, boxH);

    // Center crosshair ticks
    const tick = Math.max(6, w * 0.014);
    this.sourceCtx.beginPath();
    this.sourceCtx.moveTo(cx - half - tick, cy);
    this.sourceCtx.lineTo(cx - half, cy);
    this.sourceCtx.moveTo(cx + half, cy);
    this.sourceCtx.lineTo(cx + half + tick, cy);
    this.sourceCtx.moveTo(cx, cy - half - tick);
    this.sourceCtx.lineTo(cx, cy - half);
    this.sourceCtx.moveTo(cx, cy + half);
    this.sourceCtx.lineTo(cx, cy + half + tick);
    this.sourceCtx.stroke();
    this.sourceCtx.restore();

    // Store normalized reticle geometry as data attributes for E2E center verification
    this.reticleMetaEl.dataset.qx = String(probe.qx);
    this.reticleMetaEl.dataset.qy = String(probe.qy);
    this.reticleMetaEl.dataset.w = String(w);
    this.reticleMetaEl.dataset.h = String(h);
    this.reticleMetaEl.dataset.frameId = String(slot.id);

    // 2. Timecode & Provenance metadata
    const tc = formatTimecodeMs(probe.time);
    this.timeEl.textContent = tc;
    this.framePillEl.textContent = `#${String(slot.id + 1).padStart(2, '0')} / ${s.slots.length}`;
    const timeLabel = probe.timeKind === 'pts' ? 'Exact frame PTS' : 'Seek time';
    this.metaEl.textContent = `${timeLabel} · Source pixel (${probe.qx}, ${probe.qy}) → photo (${probe.x}, ${probe.y})`;

    // 3. 1:1 Nearest-Neighbor Pixel Loupe (17x17 pixels scaled 5x -> 85x85)
    this.drawLoupe(slot.rgba, w, h, probe.qx, probe.qy);

    this.statSupportEl.textContent = `${probe.support.supportCount}/${probe.support.totalAccepted} frames`;
    this.statOriginEl.textContent = probe.fromBrush ? 'Time Brush' : 'Clean plate';
    this.statRgbEl.textContent = `${probe.sourceRgba[0]},${probe.sourceRgba[1]},${probe.sourceRgba[2]}`;
    this.statShiftEl.textContent = `${slot.shift.dx >= 0 ? '+' : ''}${slot.shift.dx}, ${slot.shift.dy >= 0 ? '+' : ''}${slot.shift.dy} px`;

    // 4. Same spot over time patch strip (sorted chronologically)
    this.renderPatchStrip(probe.x, probe.y, probe.effectiveFrameId, probe.rgba);
  }

  private drawLoupe(rgba: Uint8ClampedArray, w: number, h: number, qx: number, qy: number): void {
    const N = 17;
    const half = 8;
    const scale = 5; // 17 * 5 = 85
    const ctx = this.zoomCtx;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0B0C0D';
    ctx.fillRect(0, 0, N * scale, N * scale);

    for (let dy = -half; dy <= half; dy++) {
      const sy = qy + dy;
      for (let dx = -half; dx <= half; dx++) {
        const sx = qx + dx;
        if (sx < 0 || sx >= w || sy < 0 || sy >= h) continue;
        const o = (sy * w + sx) * 4;
        ctx.fillStyle = `rgb(${rgba[o]},${rgba[o + 1]},${rgba[o + 2]})`;
        ctx.fillRect((dx + half) * scale, (dy + half) * scale, scale, scale);
      }
    }

    // Center pixel crisp highlight box
    ctx.strokeStyle = '#101112';
    ctx.lineWidth = 2;
    ctx.strokeRect(half * scale - 0.5, half * scale - 0.5, scale + 1, scale + 1);
    ctx.strokeStyle = '#E9AA53';
    ctx.lineWidth = 1;
    ctx.strokeRect(half * scale + 0.5, half * scale + 0.5, scale - 1, scale - 1);
  }

  private renderPatchStrip(
    refX: number,
    refY: number,
    activeFrameId: number,
    _plateRgba: [number, number, number, number]
  ): void {
    const s = this.session;
    const w = s.workWidth;
    const h = s.workHeight;
    const patchSize = 25;
    const half = 12;

    const sortedSlots = [...s.slots].sort((a, b) => a.time - b.time);

    // Ensure matching count of tiles in DOM
    if (this.patchStripEl.childElementCount !== sortedSlots.length) {
      this.patchStripEl.innerHTML = '';
      for (const slot of sortedSlots) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'patch-tile';
        btn.dataset.testid = `patch-${slot.id}`;
        btn.dataset.slotId = String(slot.id);

        const c = document.createElement('canvas');
        c.width = patchSize;
        c.height = patchSize;
        btn.appendChild(c);

        const meta = document.createElement('div');
        meta.className = 'patch-tile-meta';
        meta.innerHTML = `<span class="patch-t"></span><span class="patch-dot"></span>`;
        btn.appendChild(meta);

        btn.addEventListener('click', () => {
          const id = Number(btn.dataset.slotId);
          this.session.selectBrushFrameById(id);
        });

        this.patchStripEl.appendChild(btn);
      }
    }

    const photo = s.photoRgba;

    for (let i = 0; i < sortedSlots.length; i++) {
      const slot = sortedSlots[i];
      const tile = this.patchStripEl.children[i] as HTMLButtonElement;
      tile.dataset.slotId = String(slot.id);
      tile.dataset.testid = `patch-${slot.id}`;
      tile.classList.toggle('is-source', slot.id === activeFrameId);
      tile.classList.toggle('is-brush-selected', slot.id === s.brushFrameId);

      const canvas = tile.querySelector('canvas') as HTMLCanvasElement;
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb' })!;
      const img = ctx.createImageData(patchSize, patchSize);
      const out = img.data;

      let totalInside = 0;
      let matchCount = 0;
      const rgba = slot.rgba;
      const dxShift = slot.shift.dx;
      const dyShift = slot.shift.dy;

      for (let py = 0; py < patchSize; py++) {
        const wy = refY - half + py;
        const qy = wy - dyShift;
        for (let px = 0; px < patchSize; px++) {
          const wx = refX - half + px;
          const qx = wx - dxShift;
          const o = (py * patchSize + px) * 4;
          if (!rgba || qx < 0 || qx >= w || qy < 0 || qy >= h) {
            // Diagonal stripe for out-of-bounds
            const stripe = ((px + py) & 3) === 0 ? 48 : 22;
            out[o] = stripe;
            out[o + 1] = stripe;
            out[o + 2] = stripe;
            out[o + 3] = 255;
            continue;
          }
          const so = (qy * w + qx) * 4;
          const r = rgba[so];
          const g = rgba[so + 1];
          const b = rgba[so + 2];
          out[o] = r;
          out[o + 1] = g;
          out[o + 2] = b;
          out[o + 3] = 255;

          if (photo && wx >= 0 && wx < w && wy >= 0 && wy < h) {
            totalInside++;
            const po = (wy * w + wx) * 4;
            const d = Math.max(
              Math.abs(r - photo[po]),
              Math.abs(g - photo[po + 1]),
              Math.abs(b - photo[po + 2])
            );
            if (d <= 16) matchCount++;
          }
        }
      }

      ctx.putImageData(img, 0, 0);

      const matchesPlate = totalInside > 0 && matchCount / totalInside >= 0.8;
      const tEl = tile.querySelector('.patch-t') as HTMLElement;
      const dotEl = tile.querySelector('.patch-dot') as HTMLElement;
      tEl.textContent = `${slot.time.toFixed(1)}s`;
      dotEl.className = `patch-dot ${matchesPlate ? 'matches' : 'different'}`;
      tile.title = `${formatTimecodeMs(slot.time)} · ${matchesPlate ? 'Matches plate' : 'Different'} (click to paint from this moment)`;
    }
  }
}
