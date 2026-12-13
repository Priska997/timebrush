// Main Stage Canvas, Coordinate Mapping, Before/After Split Comparison,
// Onion-Skin Ghost, Coverage Hatch Overlay, and Pointer Interaction (PLAN.md §5–6).

import type { DirtyRect } from '../engine/maps.ts';
import type { TimeBrushSession } from '../session.ts';

export class StageController {
  private readonly session: TimeBrushSession;
  private readonly viewportEl: HTMLElement;
  private readonly posterEl: HTMLImageElement;
  private readonly photoCanvas: HTMLCanvasElement;
  private readonly photoCtx: CanvasRenderingContext2D;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly overlayCtx: CanvasRenderingContext2D;
  private readonly compareLayer: HTMLElement;
  private readonly splitHandle: HTMLElement;
  private readonly coverageFlagEl: HTMLElement;

  // Offscreen full-size working buffers for fast crop blitting
  private fullPhotoCanvas: HTMLCanvasElement;
  private fullPhotoCtx: CanvasRenderingContext2D;
  private beforeCanvas: HTMLCanvasElement;
  private beforeCtx: CanvasRenderingContext2D;
  private ghostCanvas: HTMLCanvasElement;
  private ghostCtx: CanvasRenderingContext2D;

  private lastBeforeKey = '';
  private lastGhostKey = '';
  private pointerWorkPos: { x: number; y: number } | null = null;
  private pendingHoverPos: { x: number; y: number } | null = null;
  private hoverRafId: number | null = null;
  private draggingSplit = false;
  private activePointerId: number | null = null;
  private sweepRafId: number | null = null;
  private sweepRatio: number | null = null;

  constructor(session: TimeBrushSession) {
    this.session = session;
    this.viewportEl = document.getElementById('stage-viewport')!;
    this.posterEl = document.getElementById('stage-poster') as HTMLImageElement;
    this.photoCanvas = document.getElementById('stage-photo') as HTMLCanvasElement;
    this.overlayCanvas = document.getElementById('stage-overlay') as HTMLCanvasElement;
    this.compareLayer = document.getElementById('compare-layer')!;
    this.splitHandle = document.getElementById('split-handle')!;
    this.coverageFlagEl = document.getElementById('coverage-overlay-flag')!;

    this.photoCtx = this.photoCanvas.getContext('2d', { colorSpace: 'srgb' })!;
    this.overlayCtx = this.overlayCanvas.getContext('2d', { colorSpace: 'srgb' })!;

    this.fullPhotoCanvas = document.createElement('canvas');
    this.fullPhotoCtx = this.fullPhotoCanvas.getContext('2d', { colorSpace: 'srgb' })!;
    this.beforeCanvas = document.createElement('canvas');
    this.beforeCtx = this.beforeCanvas.getContext('2d', { colorSpace: 'srgb' })!;
    this.ghostCanvas = document.createElement('canvas');
    this.ghostCtx = this.ghostCanvas.getContext('2d', { colorSpace: 'srgb' })!;

    this.bindEvents();
    new ResizeObserver(() => this.syncOverlayGeometry()).observe(this.viewportEl);
  }

  private bindEvents(): void {
    this.photoCanvas.addEventListener('pointerdown', (ev) => this.onPointerDown(ev));
    this.photoCanvas.addEventListener('pointermove', (ev) => this.onPointerMove(ev));
    this.photoCanvas.addEventListener('pointerup', (ev) => this.onPointerUp(ev));
    this.photoCanvas.addEventListener('pointercancel', (ev) => this.onPointerCancel(ev));
    this.photoCanvas.addEventListener('pointerleave', () => this.onPointerLeave());

    this.splitHandle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.stopRevealSweep();
      this.session.markUserInteracted();
      this.draggingSplit = true;
      this.splitHandle.setPointerCapture(ev.pointerId);
    });
    this.splitHandle.addEventListener('pointermove', (ev) => {
      if (!this.draggingSplit) return;
      const rect = this.photoCanvas.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      this.session.setSplitRatio(ratio);
      this.renderOverlay();
    });
    const endSplitDrag = (ev: PointerEvent) => {
      if (!this.draggingSplit) return;
      this.draggingSplit = false;
      try {
        this.splitHandle.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
    };
    this.splitHandle.addEventListener('pointerup', endSplitDrag);
    this.splitHandle.addEventListener('pointercancel', endSplitDrag);
    this.splitHandle.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        this.session.setSplitRatio(this.session.splitRatio - 0.05);
      } else if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        this.session.setSplitRatio(this.session.splitRatio + 0.05);
      }
    });

    window.addEventListener('blur', () => {
      if (this.session.isStrokeInProgress()) {
        this.session.cancelDraftStroke();
        this.renderOverlay();
      }
    });
  }

  clientToWork(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.photoCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const { L, T, R, B } = this.session.crop;
    const cropW = R - L;
    const cropH = B - T;
    if (cropW <= 0 || cropH <= 0) return null;

    if (
      clientX < rect.left ||
      clientX >= rect.right ||
      clientY < rect.top ||
      clientY >= rect.bottom
    ) {
      return null;
    }

    const x = L + Math.floor(((clientX - rect.left) * cropW) / rect.width);
    const y = T + Math.floor(((clientY - rect.top) * cropH) / rect.height);
    if (x < L || x >= R || y < T || y >= B) return null;
    return { x, y };
  }

  imageToClient(x: number, y: number): { clientX: number; clientY: number } | null {
    const rect = this.photoCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const { L, T, R, B } = this.session.crop;
    const cropW = R - L;
    const cropH = B - T;
    if (cropW <= 0 || cropH <= 0) return null;
    return {
      clientX: rect.left + ((x + 0.5 - L) * rect.width) / cropW,
      clientY: rect.top + ((y + 0.5 - T) * rect.height) / cropH,
    };
  }

  private onPointerDown(ev: PointerEvent): void {
    if (ev.button !== 0 || this.session.phase !== 'ready') return;
    this.stopRevealSweep();

    const pt = this.clientToWork(ev.clientX, ev.clientY);
    if (!pt) return;
    this.pointerWorkPos = pt;

    if (this.session.tool === 'inspect' || this.session.viewMode === 'time-map' || this.session.compareEnabled) {
      // In compare mode, Inspect only samples from the After side (right of split)
      if (this.session.compareEnabled) {
        const splitX = this.session.crop.L + (this.session.crop.R - this.session.crop.L) * this.session.splitRatio;
        if (pt.x < splitX) return;
      }
      this.session.setInspectPoint(pt.x, pt.y, true);
      this.renderOverlay();
      return;
    }

    if (this.session.tool === 'brush' || this.session.tool === 'erase') {
      ev.preventDefault();
      if (this.session.beginStroke(pt.x, pt.y)) {
        this.activePointerId = ev.pointerId;
        this.photoCanvas.setPointerCapture(ev.pointerId);
        this.renderOverlay();
      }
    }
  }

  private onPointerMove(ev: PointerEvent): void {
    const pt = this.clientToWork(ev.clientX, ev.clientY);
    this.pointerWorkPos = pt;

    if (this.session.isStrokeInProgress() && ev.pointerId === this.activePointerId) {
      if (pt) {
        this.session.extendStroke(pt.x, pt.y);
      }
      this.renderOverlay();
      return;
    }

    if (this.session.tool === 'inspect' && !this.session.inspectLocked && pt) {
      if (this.session.compareEnabled) {
        const splitX = this.session.crop.L + (this.session.crop.R - this.session.crop.L) * this.session.splitRatio;
        if (pt.x < splitX) {
          this.renderOverlay();
          return;
        }
      }
      this.pendingHoverPos = pt;
      if (this.hoverRafId === null) {
        this.hoverRafId = requestAnimationFrame(() => {
          this.hoverRafId = null;
          if (this.pendingHoverPos && this.session.phase === 'ready') {
            this.session.setInspectPoint(this.pendingHoverPos.x, this.pendingHoverPos.y, false);
          }
        });
      }
    }

    this.renderOverlay();
  }

  private onPointerUp(ev: PointerEvent): void {
    if (this.session.isStrokeInProgress() && ev.pointerId === this.activePointerId) {
      this.activePointerId = null;
      try {
        this.photoCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.session.commitStroke();
      this.renderOverlay();
    }
  }

  private onPointerCancel(ev: PointerEvent): void {
    if (this.session.isStrokeInProgress() && ev.pointerId === this.activePointerId) {
      this.activePointerId = null;
      this.session.cancelDraftStroke();
      this.renderOverlay();
    }
  }

  private onPointerLeave(): void {
    this.pointerWorkPos = null;
    this.renderOverlay();
  }

  updatePosterForDemo(posterRelUrl: string | undefined): void {
    if (posterRelUrl) {
      this.posterEl.src = `./${posterRelUrl.replace(/^\/+/, '')}`;
    }
  }

  startRevealSweep(): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (this.session.hasUserInteracted()) return;
    this.stopRevealSweep();

    const start = performance.now();
    const durationMs = 400;
    const step = (now: number) => {
      if (this.session.hasUserInteracted() || this.session.phase !== 'ready') {
        this.sweepRatio = null;
        this.sweepRafId = null;
        this.renderOverlay();
        return;
      }
      const u = Math.min(1, (now - start) / durationMs);
      // Ease-out cubic from 1.0 (full Before) down to 0.0 (full After)
      const eased = 1 - Math.pow(1 - u, 3);
      this.sweepRatio = 1 - eased;
      this.renderOverlay();
      if (u < 1) {
        this.sweepRafId = requestAnimationFrame(step);
      } else {
        this.sweepRatio = null;
        this.sweepRafId = null;
        this.renderOverlay();
      }
    };
    this.sweepRafId = requestAnimationFrame(step);
  }

  stopRevealSweep(): void {
    if (this.sweepRafId !== null) {
      cancelAnimationFrame(this.sweepRafId);
      this.sweepRafId = null;
    }
    this.sweepRatio = null;
  }

  renderPhoto(dirty?: DirtyRect): void {
    const s = this.session;
    const hasPlate = s.photoRgba !== null && s.workWidth > 0 && s.workHeight > 0;
    this.posterEl.hidden = hasPlate;
    this.photoCanvas.hidden = !hasPlate;
    this.overlayCanvas.hidden = !hasPlate;
    if (!hasPlate) {
      this.compareLayer.hidden = true;
      return;
    }

    const { L, T, R, B } = s.crop;
    const cropW = Math.max(1, R - L);
    const cropH = Math.max(1, B - T);

    if (this.fullPhotoCanvas.width !== s.workWidth || this.fullPhotoCanvas.height !== s.workHeight) {
      this.fullPhotoCanvas.width = s.workWidth;
      this.fullPhotoCanvas.height = s.workHeight;
      dirty = undefined;
    }
    if (this.photoCanvas.width !== cropW || this.photoCanvas.height !== cropH) {
      this.photoCanvas.width = cropW;
      this.photoCanvas.height = cropH;
      this.overlayCanvas.width = cropW;
      this.overlayCanvas.height = cropH;
      dirty = undefined;
    }

    const srcRgba = s.viewMode === 'time-map' && s.timeMapRgba ? s.timeMapRgba : s.photoRgba!;
    const imgData = new ImageData(
      new Uint8ClampedArray(srcRgba.buffer as ArrayBuffer, srcRgba.byteOffset, srcRgba.byteLength),
      s.workWidth,
      s.workHeight
    );

    if (dirty && s.viewMode === 'photo') {
      const dx = Math.max(0, dirty.x0);
      const dy = Math.max(0, dirty.y0);
      const dw = Math.min(s.workWidth, dirty.x1) - dx;
      const dh = Math.min(s.workHeight, dirty.y1) - dy;
      if (dw > 0 && dh > 0) {
        this.fullPhotoCtx.putImageData(imgData, 0, 0, dx, dy, dw, dh);
      }
    } else {
      this.fullPhotoCtx.putImageData(imgData, 0, 0);
    }

    this.photoCtx.drawImage(this.fullPhotoCanvas, L, T, cropW, cropH, 0, 0, cropW, cropH);
    this.syncOverlayGeometry();
    this.renderOverlay();
  }

  syncOverlayGeometry(): void {
    if (this.photoCanvas.hidden) return;
    const vpRect = this.viewportEl.getBoundingClientRect();
    const cropW = this.photoCanvas.width;
    const cropH = this.photoCanvas.height;
    if (vpRect.width > 0 && vpRect.height > 0 && cropW > 0 && cropH > 0) {
      const pad = 16;
      const availW = Math.max(64, vpRect.width - pad * 2);
      const availH = Math.max(64, vpRect.height - pad * 2);
      const scale = Math.min(availW / cropW, availH / cropH);
      const fitW = Math.floor(cropW * scale);
      const fitH = Math.floor(cropH * scale);
      this.photoCanvas.style.width = `${fitW}px`;
      this.photoCanvas.style.height = `${fitH}px`;
      this.posterEl.style.width = `${fitW}px`;
      this.posterEl.style.height = `${fitH}px`;
    }

    const phRect = this.photoCanvas.getBoundingClientRect();
    const left = phRect.left - vpRect.left;
    const top = phRect.top - vpRect.top;

    this.overlayCanvas.style.left = `${left}px`;
    this.overlayCanvas.style.top = `${top}px`;
    this.overlayCanvas.style.width = `${phRect.width}px`;
    this.overlayCanvas.style.height = `${phRect.height}px`;

    this.compareLayer.style.left = `${left}px`;
    this.compareLayer.style.top = `${top}px`;
    this.compareLayer.style.width = `${phRect.width}px`;
    this.compareLayer.style.height = `${phRect.height}px`;
  }

  private ensureBeforeCanvas(): boolean {
    const s = this.session;
    const slot = s.slots[s.beforeFrameId];
    if (!slot?.rgba) return false;
    const key = `${s.job}:${slot.id}:${slot.shift.dx}:${slot.shift.dy}:${s.crop.L},${s.crop.T},${s.crop.R},${s.crop.B}`;
    if (this.lastBeforeKey === key) return true;

    const { L, T, R, B } = s.crop;
    const cropW = R - L;
    const cropH = B - T;
    this.beforeCanvas.width = cropW;
    this.beforeCanvas.height = cropH;

    const tmp = document.createElement('canvas');
    tmp.width = s.workWidth;
    tmp.height = s.workHeight;
    const tCtx = tmp.getContext('2d', { colorSpace: 'srgb' })!;
    tCtx.putImageData(new ImageData(new Uint8ClampedArray(slot.rgba), s.workWidth, s.workHeight), 0, 0);

    // Map before frame into reference coordinate space via integer shift (sx = L - dx, sy = T - dy)
    this.beforeCtx.clearRect(0, 0, cropW, cropH);
    this.beforeCtx.drawImage(tmp, L - slot.shift.dx, T - slot.shift.dy, cropW, cropH, 0, 0, cropW, cropH);
    this.lastBeforeKey = key;
    return true;
  }

  private ensureGhostCanvas(): boolean {
    const s = this.session;
    const slot = s.slots[s.brushFrameId];
    if (!slot?.rgba) return false;
    const key = `${s.job}:${slot.id}:${slot.shift.dx}:${slot.shift.dy}:${s.crop.L},${s.crop.T},${s.crop.R},${s.crop.B}`;
    if (this.lastGhostKey === key) return true;

    const { L, T, R, B } = s.crop;
    const cropW = R - L;
    const cropH = B - T;
    this.ghostCanvas.width = cropW;
    this.ghostCanvas.height = cropH;

    const tmp = document.createElement('canvas');
    tmp.width = s.workWidth;
    tmp.height = s.workHeight;
    const tCtx = tmp.getContext('2d', { colorSpace: 'srgb' })!;
    tCtx.putImageData(new ImageData(new Uint8ClampedArray(slot.rgba), s.workWidth, s.workHeight), 0, 0);

    this.ghostCtx.clearRect(0, 0, cropW, cropH);
    this.ghostCtx.drawImage(tmp, L - slot.shift.dx, T - slot.shift.dy, cropW, cropH, 0, 0, cropW, cropH);
    this.lastGhostKey = key;
    return true;
  }

  renderOverlay(): void {
    const s = this.session;
    if (this.photoCanvas.hidden || !s.photoRgba) return;

    const { L, T, R, B } = s.crop;
    const cropW = R - L;
    const cropH = B - T;
    const ctx = this.overlayCtx;
    ctx.clearRect(0, 0, cropW, cropH);

    // Cursor class
    const isBrush = (s.tool === 'brush' || s.tool === 'erase') && s.viewMode === 'photo' && !s.compareEnabled;
    this.photoCanvas.classList.toggle('is-brush-cursor', isBrush);

    // 1. Spacebar hold Before OR Compare Split OR First-Run Sweep Reveal
    if (s.spaceHoldBefore && this.ensureBeforeCanvas()) {
      ctx.drawImage(this.beforeCanvas, 0, 0);
      this.compareLayer.hidden = true;
      return;
    }

    if (this.sweepRatio !== null && this.ensureBeforeCanvas()) {
      const splitPx = Math.round(cropW * this.sweepRatio);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitPx, cropH);
      ctx.clip();
      ctx.drawImage(this.beforeCanvas, 0, 0);
      ctx.restore();

      ctx.strokeStyle = '#E9AA53';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(splitPx + 0.5, 0);
      ctx.lineTo(splitPx + 0.5, cropH);
      ctx.stroke();
      this.compareLayer.hidden = true;
      return;
    }

    if (s.compareEnabled && s.viewMode === 'photo' && this.ensureBeforeCanvas()) {
      const splitPx = Math.round(cropW * s.splitRatio);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitPx, cropH);
      ctx.clip();
      ctx.drawImage(this.beforeCanvas, 0, 0);
      ctx.restore();

      this.compareLayer.hidden = false;
      this.splitHandle.style.left = `${(s.splitRatio * 100).toFixed(2)}%`;
      this.splitHandle.setAttribute('aria-valuenow', String(Math.round(s.splitRatio * 100)));
    } else {
      this.compareLayer.hidden = true;
    }

    // 2. Coverage Warning Overlay (sparse amber diagonal hatch + contour, parted 12px around pointer)
    const showCoverage = s.coverageOverlay && !s.compareEnabled && s.viewMode === 'photo' && !!s.uncoveredMask;
    this.coverageFlagEl.hidden = !showCoverage;
    if (showCoverage && s.uncoveredMask) {
      this.drawCoverageOverlay(ctx, s.uncoveredMask, s.workWidth, L, T, cropW, cropH);
    }

    // 3. Time Brush Onion-Skin Ghost (40% alpha, clipped outside brush tip while painting)
    if (
      s.tool === 'brush' &&
      s.ghostEnabled &&
      !s.compareEnabled &&
      s.viewMode === 'photo' &&
      this.ensureGhostCanvas()
    ) {
      ctx.save();
      if (s.isStrokeInProgress() && this.pointerWorkPos) {
        const cx = this.pointerWorkPos.x - L + 0.5;
        const cy = this.pointerWorkPos.y - T + 0.5;
        ctx.beginPath();
        ctx.rect(0, 0, cropW, cropH);
        ctx.arc(cx, cy, s.brushDiameter / 2, 0, Math.PI * 2, true);
        ctx.clip('evenodd');
      }
      ctx.globalAlpha = 0.4;
      ctx.drawImage(this.ghostCanvas, 0, 0);
      ctx.restore();
    }

    // 4. Inspect Crosshair / Locked Marker
    if (s.inspectPoint && (s.tool === 'inspect' || s.inspectLocked)) {
      const ix = s.inspectPoint.x - L + 0.5;
      const iy = s.inspectPoint.y - T + 0.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(16, 17, 18, 0.85)';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(ix, iy, 10, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = s.inspectLocked ? '#E9AA53' : '#F0ECE5';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(ix, iy, 10, 0, Math.PI * 2);
      ctx.moveTo(ix - 16, iy);
      ctx.lineTo(ix - 5, iy);
      ctx.moveTo(ix + 5, iy);
      ctx.lineTo(ix + 16, iy);
      ctx.moveTo(ix, iy - 16);
      ctx.lineTo(ix, iy - 5);
      ctx.moveTo(ix, iy + 5);
      ctx.lineTo(ix, iy + 16);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Brush Dual-Ring Cursor (inner hard core + outer feathered radius)
    if (isBrush && this.pointerWorkPos) {
      const cx = this.pointerWorkPos.x - L + 0.5;
      const cy = this.pointerWorkPos.y - T + 0.5;
      const rOuter = s.brushDiameter / 2;
      const rInner = rOuter * (1 - s.brushFeather);

      ctx.save();
      ctx.strokeStyle = 'rgba(16, 17, 18, 0.8)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = s.tool === 'erase' ? '#F0ECE5' : '#E9AA53';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
      ctx.stroke();

      if (s.brushFeather > 0 && rInner > 1.5) {
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = 'rgba(240, 236, 229, 0.72)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, rInner, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawCoverageOverlay(
    ctx: CanvasRenderingContext2D,
    mask: Uint8Array,
    fullW: number,
    L: number,
    T: number,
    cropW: number,
    cropH: number
  ): void {
    const img = ctx.createImageData(cropW, cropH);
    const out = img.data;
    const ptr = this.pointerWorkPos;
    const clearRadSq = 12 * 12;

    for (let cy = 0; cy < cropH; cy++) {
      const wy = T + cy;
      const rowOff = wy * fullW;
      const dyPtr = ptr ? wy - ptr.y : 9999;
      for (let cx = 0; cx < cropW; cx++) {
        const wx = L + cx;
        if (mask[rowOff + wx] === 0) continue;

        if (ptr) {
          const dxPtr = wx - ptr.x;
          if (dxPtr * dxPtr + dyPtr * dyPtr <= clearRadSq) continue;
        }

        // Contour edge if any 4-neighbor is clear
        const isEdge =
          cx === 0 ||
          cy === 0 ||
          cx === cropW - 1 ||
          cy === cropH - 1 ||
          mask[rowOff + wx - 1] === 0 ||
          mask[rowOff + wx + 1] === 0 ||
          mask[(wy - 1) * fullW + wx] === 0 ||
          mask[(wy + 1) * fullW + wx] === 0;

        const onHatch = ((cx + cy) & 7) === 0 || ((cx + cy) & 7) === 1;
        const o = (cy * cropW + cx) * 4;
        if (isEdge) {
          out[o] = 233;
          out[o + 1] = 170;
          out[o + 2] = 83;
          out[o + 3] = 225;
        } else if (onHatch) {
          out[o] = 233;
          out[o + 1] = 160;
          out[o + 2] = 66;
          out[o + 3] = 135;
        } else {
          out[o] = 220;
          out[o + 1] = 120;
          out[o + 2] = 42;
          out[o + 3] = 36;
        }
      }
    }

    const tmp = document.createElement('canvas');
    tmp.width = cropW;
    tmp.height = cropH;
    tmp.getContext('2d', { colorSpace: 'srgb' })!.putImageData(img, 0, 0);
    ctx.drawImage(tmp, 0, 0);
  }
}
