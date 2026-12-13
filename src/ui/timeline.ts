// Bottom Filmstrip Timeline, Arbitrary-Time Scrubbing, and Time Brush Controls (PLAN.md §5.2 & §6).

import { formatTimecodeMs, INVALID_LABEL } from '../engine/maps.ts';
import type { TimeBrushSession } from '../session.ts';

export class TimelineController {
  private readonly session: TimeBrushSession;
  private readonly stripArea: HTMLElement;
  private readonly thumbsEl: HTMLElement;
  private readonly brushPlayhead: HTMLElement;
  private readonly inspectPlayhead: HTMLElement;
  private readonly startEl: HTMLElement;
  private readonly endEl: HTMLElement;
  private readonly brushTimeEl: HTMLElement;
  private readonly unalignedPillEl: HTMLElement;
  private readonly dockModeLabelEl: HTMLElement;
  private readonly brushParamsEl: HTMLElement;
  private readonly timemapLegendEl: HTMLElement;
  private readonly legendStartEl: HTMLElement;
  private readonly legendEndEl: HTMLElement;
  private readonly ghostBtn: HTMLButtonElement;
  private readonly sizeInput: HTMLInputElement;
  private readonly sizeValEl: HTMLElement;
  private readonly featherInput: HTMLInputElement;
  private readonly featherValEl: HTMLElement;

  private lastJob = -1;
  private lastSlotCount = -1;
  private scrubbing = false;
  private scrubStartX = 0;
  private scrubDragged = false;
  private scrubDebounce: number | null = null;
  private pendingScrubTime: number | null = null;

  constructor(session: TimeBrushSession) {
    this.session = session;
    this.stripArea = document.getElementById('timeline-strip-area')!;
    this.thumbsEl = document.getElementById('timeline-thumbs')!;
    this.brushPlayhead = document.getElementById('playhead-brush')!;
    this.inspectPlayhead = document.getElementById('playhead-inspect')!;
    this.startEl = document.getElementById('timeline-start')!;
    this.endEl = document.getElementById('timeline-end')!;
    this.brushTimeEl = document.getElementById('brush-time')!;
    this.unalignedPillEl = document.getElementById('unaligned-pill')!;
    this.dockModeLabelEl = document.getElementById('dock-mode-label')!;
    this.brushParamsEl = document.getElementById('brush-params')!;
    this.timemapLegendEl = document.getElementById('timemap-legend')!;
    this.legendStartEl = document.getElementById('legend-start')!;
    this.legendEndEl = document.getElementById('legend-end')!;
    this.ghostBtn = document.getElementById('btn-ghost') as HTMLButtonElement;
    this.sizeInput = document.getElementById('input-brush-size') as HTMLInputElement;
    this.sizeValEl = document.getElementById('brush-size-val')!;
    this.featherInput = document.getElementById('input-feather') as HTMLInputElement;
    this.featherValEl = document.getElementById('feather-val')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.ghostBtn.addEventListener('click', () => {
      this.session.setGhostEnabled(!this.session.ghostEnabled);
    });

    this.sizeInput.addEventListener('input', () => {
      this.session.setBrushDiameter(Number(this.sizeInput.value));
    });

    this.featherInput.addEventListener('input', () => {
      this.session.setBrushFeather(Number(this.featherInput.value) / 100);
    });

    // Continuous pointer scrubbing across the filmstrip to select ANY arbitrary timestamp,
    // while simple clicks on a sample thumbnail snap cleanly to that sample.
    this.stripArea.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || this.session.phase !== 'ready' || this.session.duration <= 0) return;
      this.scrubbing = true;
      this.scrubStartX = ev.clientX;
      this.scrubDragged = false;
    });

    this.stripArea.addEventListener('pointermove', (ev) => {
      if (!this.scrubbing) return;
      if (!this.scrubDragged && Math.abs(ev.clientX - this.scrubStartX) >= 4) {
        this.scrubDragged = true;
        try {
          this.stripArea.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
      }
      if (this.scrubDragged) {
        this.handleScrubPointer(ev.clientX, false);
      }
    });

    const finishScrub = (ev: PointerEvent) => {
      if (!this.scrubbing) return;
      const wasDrag = this.scrubDragged;
      this.scrubbing = false;
      this.scrubDragged = false;
      try {
        this.stripArea.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      if (wasDrag) {
        this.handleScrubPointer(ev.clientX, true);
      }
    };
    this.stripArea.addEventListener('pointerup', finishScrub);
    this.stripArea.addEventListener('pointercancel', finishScrub);
  }

  private handleScrubPointer(clientX: number, commitNow: boolean): void {
    const rect = this.stripArea.getBoundingClientRect();
    if (rect.width <= 0 || this.session.duration <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const targetTime = Math.min(this.session.duration - 0.01, Math.max(0, ratio * this.session.duration));
    this.pendingScrubTime = targetTime;

    // Immediately show nearest cached frame & live timecode while dragging
    let nearestId = 0;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (const slot of this.session.slots) {
      const d = Math.abs(slot.time - targetTime);
      if (d < nearestDist) {
        nearestDist = d;
        nearestId = slot.id;
      }
    }
    this.session.selectBrushFrameById(nearestId);
    this.brushTimeEl.textContent = formatTimecodeMs(targetTime);
    this.brushPlayhead.style.left = `${(ratio * 100).toFixed(2)}%`;

    if (this.scrubDebounce !== null) {
      window.clearTimeout(this.scrubDebounce);
      this.scrubDebounce = null;
    }

    if (commitNow) {
      const t = this.pendingScrubTime;
      this.pendingScrubTime = null;
      void this.session.selectBrushTime(t);
    } else {
      this.scrubDebounce = window.setTimeout(() => {
        this.scrubDebounce = null;
        if (this.pendingScrubTime !== null && !this.scrubbing) {
          const t = this.pendingScrubTime;
          this.pendingScrubTime = null;
          void this.session.selectBrushTime(t);
        }
      }, 100);
    }
  }

  render(): void {
    const s = this.session;
    const dur = s.duration > 0 ? s.duration : 10;
    const endFormatted = `00:${String(Math.round(dur)).padStart(2, '0')}`;
    this.startEl.textContent = '00:00';
    this.endEl.textContent = endFormatted;
    this.legendStartEl.textContent = '00:00';
    this.legendEndEl.textContent = endFormatted;

    // Contextual dock bar
    const isTimeMap = s.viewMode === 'time-map';
    const isBrush = s.tool === 'brush' || s.tool === 'erase';
    this.timemapLegendEl.hidden = !isTimeMap;
    this.brushParamsEl.hidden = isTimeMap || !isBrush;
    this.dockModeLabelEl.textContent = isTimeMap
      ? 'Source time'
      : isBrush
      ? 'Paint frame'
      : 'Selected moment';

    const activeBrushSlot = s.slots[s.brushFrameId];
    if (activeBrushSlot) {
      if (!this.scrubbing) {
        this.brushTimeEl.textContent = formatTimecodeMs(activeBrushSlot.time);
      }
      this.unalignedPillEl.hidden = !activeBrushSlot.unalignedWarning;
      const pct = Math.max(0, Math.min(100, (activeBrushSlot.time / dur) * 100));
      if (!this.scrubbing) {
        this.brushPlayhead.style.left = `${pct.toFixed(2)}%`;
      }
    } else {
      this.brushTimeEl.textContent = '00:00.000';
      this.unalignedPillEl.hidden = true;
    }

    // Independent Inspect playhead marker
    if (s.inspectPoint && s.effectiveSourceFrameMap && s.slots.length > 0) {
      const p = s.inspectPoint.y * s.workWidth + s.inspectPoint.x;
      const lbl = s.effectiveSourceFrameMap[p];
      const inspSlot = lbl !== INVALID_LABEL ? s.slots[lbl] : undefined;
      if (inspSlot) {
        const pct = Math.max(0, Math.min(100, (inspSlot.time / dur) * 100));
        this.inspectPlayhead.hidden = false;
        this.inspectPlayhead.style.left = `${pct.toFixed(2)}%`;
      } else {
        this.inspectPlayhead.hidden = true;
      }
    } else {
      this.inspectPlayhead.hidden = true;
    }

    // Sync brush controls
    this.ghostBtn.classList.toggle('is-active', s.ghostEnabled);
    this.ghostBtn.setAttribute('aria-pressed', String(s.ghostEnabled));
    this.sizeInput.value = String(s.brushDiameter);
    this.sizeValEl.textContent = `${s.brushDiameter} px`;
    const featherPct = Math.round(s.brushFeather * 100);
    this.featherInput.value = String(featherPct);
    this.featherValEl.textContent = `${featherPct}%`;

    // Rebuild filmstrip thumbnails when job or base slot count changes
    const baseSlots = s.slots.filter((sl) => sl.isBase);
    if (this.lastJob !== s.job || this.lastSlotCount !== baseSlots.length) {
      this.lastJob = s.job;
      this.lastSlotCount = baseSlots.length;
      this.thumbsEl.innerHTML = '';

      const recSet = new Set(
        s.source?.demoEntry?.recommendedStrokes?.map((r) => r.sampleIndex) ?? []
      );

      for (const slot of baseSlots) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'timeline-sample';
        if (recSet.has(slot.id)) btn.classList.add('is-recommended');
        btn.dataset.testid = `sample-${slot.id}`;
        btn.dataset.slotId = String(slot.id);
        btn.title = `${formatTimecodeMs(slot.time)} (#${slot.id + 1})`;

        if (slot.thumbnailUrl) {
          const img = document.createElement('img');
          img.src = slot.thumbnailUrl;
          img.alt = `Frame at ${formatTimecodeMs(slot.time)}`;
          img.draggable = false;
          btn.appendChild(img);
        }

        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.session.selectBrushFrameById(slot.id);
          if (this.session.compareEnabled) {
            this.session.setBeforeFrameId(slot.id);
          }
        });

        this.thumbsEl.appendChild(btn);
      }
    }

    // Highlight active sample thumbnail
    for (let i = 0; i < this.thumbsEl.children.length; i++) {
      const el = this.thumbsEl.children[i] as HTMLElement;
      const id = Number(el.dataset.slotId);
      el.classList.toggle('is-selected', id === s.brushFrameId);
    }
  }
}
