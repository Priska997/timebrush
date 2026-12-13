// Core TimeBrush session state machine, memory ownership, Worker coordination,
// on-demand brush frame fetching, undo/redo, and working/HD PNG export (PLAN.md §3–5).

import {
  applyBrushSegmentToMap,
  compressPolyline,
  computeStrokeBbox,
  replayStrokesIntoRegion,
  type BrushMode,
  type BrushPoint,
  type BrushStroke,
} from './edit/brush.ts';
import {
  composeHdPhotoAndTimeMap,
  computeHdExportPlan,
  rgbaToPngBlob,
  sliceRgbaToCrop,
} from './edit/export.ts';
import { EditHistory } from './edit/history.ts';
import { computePixelSupportDetail, type PixelSupportDetail } from './engine/consensus.ts';
import {
  INVALID_LABEL,
  renderPhotoFromMap,
  renderTimeMapRgba,
  type CropRect,
  type DirtyRect,
  type Shift2D,
} from './engine/maps.ts';
import type { WorkerRequest, WorkerResponse } from './engine/protocol.ts';
import {
  detectMemoryTier,
  planVideoBudget,
  type BudgetPlan,
  type MemoryTier,
} from './media/budget.ts';
import {
  fetchDemoBlobSource,
  loadDemoManifest,
  openLocalFileSource,
  pickPreferredDemoCodecs,
  type DemoEntry,
  type DemoManifest,
  type OpenedSource,
} from './media/open.ts';
import {
  buildSampleSchedule,
  VideoFrameDecoder,
  type TimestampKind,
} from './media/sample.ts';

export type SessionPhase =
  | 'idle'
  | 'opening'
  | 'sampling'
  | 'aligning'
  | 'solving'
  | 'ready'
  | 'fetchingFrame'
  | 'exporting'
  | 'failed';

export type ToolMode = 'inspect' | 'brush' | 'erase';
export type ViewMode = 'photo' | 'time-map';

export interface FrameSlot {
  id: number;
  isBase: boolean;
  time: number;
  seekTarget: number;
  timeKind: TimestampKind;
  rgba: Uint8ClampedArray | null;
  shift: Shift2D;
  alignQuality: number;
  alignAccepted: boolean;
  unalignedWarning: boolean;
  thumbnailUrl?: string;
}

export interface SessionTimings {
  navigationStart: number;
  jobStart: number;
  metadataMs: number | null;
  sampleDoneMs: number | null;
  alignMs: number | null;
  solveMs: number | null;
  plateReadyMs: number | null;
  afterPaintMs: number | null;
  inspectReadyMs: number | null;
}

export interface ActiveStrokeDraft {
  mode: BrushMode;
  frameId: number;
  radius: number;
  feather: number;
  seed: number;
  points: BrushPoint[];
  dirty: DirtyRect | null;
}

export interface SessionEvent {
  type:
    | 'state'
    | 'photoDirty'
    | 'inspect'
    | 'revealSweep'
    | 'exportReady'
    | 'toast';
  dirty?: DirtyRect;
  toast?: string;
  exportUrl?: string;
  exportFilename?: string;
  exportWidth?: number;
  exportHeight?: number;
}

type Listener = (ev: SessionEvent) => void;

export class TimeBrushSession {
  readonly decoder: VideoFrameDecoder;
  readonly history = new EditHistory();

  manifest: DemoManifest | null = null;
  phase: SessionPhase = 'idle';
  job = 0;
  progressText = '';
  errorMessage: string | null = null;
  alignNotice: string | null = null;
  skippedStrokePixels = 0;

  source: OpenedSource | null = null;
  tier: MemoryTier = detectMemoryTier();
  budgetPlan: BudgetPlan | null = null;
  duration = 0;
  workWidth = 0;
  workHeight = 0;
  refIndex = 0;
  crop: CropRect = { L: 0, T: 0, R: 0, B: 0 };

  slots: FrameSlot[] = [];
  acceptedIndices: number[] = [];

  baseSourceFrameMap: Uint8Array | null = null;
  effectiveSourceFrameMap: Uint8Array | null = null;
  confidenceMap: Uint8Array | null = null;
  uncoveredMask: Uint8Array | null = null;
  photoRgba: Uint8ClampedArray | null = null;
  timeMapRgba: Uint8ClampedArray | null = null;
  stableEvidenceRatio = 1;
  uncertainPixelCount = 0;
  validPixelCount = 0;

  // Interactive workbench settings
  tool: ToolMode = 'inspect';
  viewMode: ViewMode = 'photo';
  alignEnabled = true;
  alignUnreliable = false;
  coverageOverlay = false;
  compareEnabled = false;
  splitRatio = 0.5;
  spaceHoldBefore = false;
  beforeFrameId = 0;

  // Inspect state
  inspectPoint: { x: number; y: number } | null = null;
  inspectLocked = false;

  // Brush state
  brushFrameId = 0;
  brushDiameter = 96;
  brushFeather = 0.2;
  ghostEnabled = true;
  private activeDraft: ActiveStrokeDraft | null = null;
  private draftBaseSnapshotMap: Uint8Array | null = null;

  // Export state
  exportKind: 'photo' | 'time-map' = 'photo';
  exportScale: 'work' | 'hd' = 'hd';
  exportCancelled = false;
  exportProgressText = '';
  lastExportBlobUrl: string | null = null;
  lastExportFilename: string | null = null;

  timings: SessionTimings = {
    navigationStart: performance.timeOrigin,
    jobStart: performance.now(),
    metadataMs: null,
    sampleDoneMs: null,
    alignMs: null,
    solveMs: null,
    plateReadyMs: null,
    afterPaintMs: null,
    inspectReadyMs: null,
  };

  private worker: Worker | null = null;
  private fetchAbort: AbortController | null = null;
  private extraReqCounter = 0;
  private listeners = new Set<Listener>();
  private readyResolvers = new Map<number, (() => void)[]>();
  private userInteracted = false;

  constructor(videoEl: HTMLVideoElement) {
    this.decoder = new VideoFrameDecoder(videoEl);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(ev: SessionEvent): void {
    for (const fn of this.listeners) fn(ev);
  }

  markUserInteracted(): void {
    this.userInteracted = true;
  }

  hasUserInteracted(): boolean {
    return this.userInteracted;
  }

  whenReady(targetJob?: number): Promise<void> {
    const wanted = typeof targetJob === 'number' ? targetJob : this.job;
    if (this.job >= wanted && (this.phase === 'ready' || this.phase === 'failed')) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const list = this.readyResolvers.get(wanted) ?? [];
      list.push(resolve);
      this.readyResolvers.set(wanted, list);
    });
  }

  private resolveWaiters(jobNum: number): void {
    for (const [k, resolvers] of Array.from(this.readyResolvers.entries())) {
      if (k <= jobNum) {
        this.readyResolvers.delete(k);
        for (const r of resolvers) r();
      }
    }
  }

  async init(): Promise<void> {
    this.manifest = await loadDemoManifest();
    this.emit({ type: 'state' });
    const street = this.manifest.demos.find((d) => d.id === 'crowd-street') ?? this.manifest.demos[0];
    if (street) {
      await this.openDemo(street.id);
    }
  }

  getDemoEntry(id: string): DemoEntry | undefined {
    return this.manifest?.demos.find((d) => d.id === id);
  }

  cancelActiveJob(): void {
    if (this.phase === 'exporting') {
      this.exportCancelled = true;
      this.phase = 'ready';
      this.exportProgressText = '';
      this.emit({ type: 'state' });
      return;
    }
    if (this.phase === 'ready' || this.phase === 'idle') return;
    this.job++;
    this.teardownWorkerAndFetch();
    this.phase = this.photoRgba ? 'ready' : 'idle';
    this.progressText = '';
    this.emit({ type: 'state' });
  }

  private teardownWorkerAndFetch(forceTerminateWorker = false): void {
    if (this.fetchAbort) {
      this.fetchAbort.abort();
      this.fetchAbort = null;
    }
    const workerBusy =
      this.phase === 'sampling' ||
      this.phase === 'aligning' ||
      this.phase === 'solving' ||
      this.phase === 'fetchingFrame';
    if (this.worker && (forceTerminateWorker || workerBusy)) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./engine/worker.ts', import.meta.url), {
        type: 'module',
      });
    }
    return this.worker;
  }

  private releaseSourceMedia(): void {
    this.decoder.release();
    if (this.source?.blobUrl) {
      URL.revokeObjectURL(this.source.blobUrl);
    }
    this.source = null;
    if (this.lastExportBlobUrl) {
      URL.revokeObjectURL(this.lastExportBlobUrl);
      this.lastExportBlobUrl = null;
      this.lastExportFilename = null;
    }
  }

  private clearFrameData(): void {
    this.slots = [];
    this.acceptedIndices = [];
    this.baseSourceFrameMap = null;
    this.effectiveSourceFrameMap = null;
    this.confidenceMap = null;
    this.uncoveredMask = null;
    this.photoRgba = null;
    this.timeMapRgba = null;
    this.activeDraft = null;
    this.draftBaseSnapshotMap = null;
    this.history.discardAll();
    this.inspectPoint = null;
    this.inspectLocked = false;
    this.skippedStrokePixels = 0;
  }

  async openDemo(demoId: string): Promise<void> {
    if (!this.manifest) {
      this.manifest = await loadDemoManifest();
    }
    const demo = this.getDemoEntry(demoId);
    if (!demo) {
      this.failJob(this.job, `Demo "${demoId}" not found in manifest.`);
      return;
    }

    const myJob = ++this.job;
    this.teardownWorkerAndFetch();
    this.releaseSourceMedia();
    this.clearFrameData();

    this.phase = 'opening';
    this.errorMessage = null;
    this.alignNotice = null;
    this.progressText = `Loading ${demo.title}…`;
    this.tool = demo.id === 'stride-clone' ? 'brush' : 'inspect';
    this.viewMode = 'photo';
    this.compareEnabled = false;
    this.coverageOverlay = demo.id === 'blocked-corner';
    this.alignEnabled = demo.id === 'crowd-street';
    this.alignUnreliable = false;
    this.brushDiameter = demo.id === 'stride-clone' ? 190 : 96;
    this.brushFeather = 0.2;
    this.resetTimings();
    this.emit({ type: 'state' });

    const codecs = pickPreferredDemoCodecs(this.decoder.video);
    let lastErr: Error | null = null;

    for (const codec of codecs) {
      if (this.job !== myJob) return;
      const ac = new AbortController();
      this.fetchAbort = ac;
      try {
        const opened = await fetchDemoBlobSource(demo, codec, ac.signal);
        if (this.job !== myJob) {
          URL.revokeObjectURL(opened.blobUrl);
          return;
        }
        this.source = opened;
        await this.decodeSampleAndSolve(myJob, opened, this.tier);
        return;
      } catch (err) {
        if (this.job !== myJob) return;
        lastErr = err instanceof Error ? err : new Error(String(err));
        this.releaseSourceMedia();
      }
    }

    this.failJob(
      myJob,
      lastErr?.message ??
        'Could not decode built-in demo video in this browser. Try Chrome, Safari, or Firefox with H.264/VP9 support.'
    );
  }

  async openLocalFile(file: File): Promise<void> {
    const myJob = ++this.job;
    this.teardownWorkerAndFetch();
    this.releaseSourceMedia();
    this.clearFrameData();

    this.phase = 'opening';
    this.errorMessage = null;
    this.alignNotice = null;
    this.progressText = `Opening ${file.name}…`;
    this.tool = 'inspect';
    this.viewMode = 'photo';
    this.compareEnabled = false;
    this.coverageOverlay = false;
    this.alignEnabled = true;
    this.alignUnreliable = false;
    this.brushDiameter = 96;
    this.resetTimings();
    this.emit({ type: 'state' });

    const opened = openLocalFileSource(file);
    this.source = opened;

    try {
      await this.decodeSampleAndSolve(myJob, opened, this.tier);
    } catch (err) {
      if (this.job !== myJob) return;
      // Retry once in low-memory tier if allocation error occurred on desktop
      const msg = err instanceof Error ? err.message : String(err);
      if (this.tier === 'desktop' && /memory|alloc|canvas/i.test(msg)) {
        try {
          await this.decodeSampleAndSolve(myJob, opened, 'low');
          return;
        } catch (retryErr) {
          if (this.job !== myJob) return;
          this.failJob(myJob, retryErr instanceof Error ? retryErr.message : String(retryErr));
          return;
        }
      }
      this.failJob(myJob, msg);
    }
  }

  private resetTimings(): void {
    this.timings = {
      navigationStart: performance.timeOrigin,
      jobStart: performance.now(),
      metadataMs: null,
      sampleDoneMs: null,
      alignMs: null,
      solveMs: null,
      plateReadyMs: null,
      afterPaintMs: null,
      inspectReadyMs: null,
    };
  }

  private failJob(myJob: number, message: string): void {
    if (this.job !== myJob) return;
    this.phase = 'failed';
    this.errorMessage = message;
    this.progressText = '';
    this.emit({ type: 'state' });
    this.resolveWaiters(myJob);
  }

  private async decodeSampleAndSolve(
    myJob: number,
    opened: OpenedSource,
    tier: MemoryTier
  ): Promise<void> {
    const isCancelled = () => this.job !== myJob;
    const meta = await this.decoder.loadUrl(opened.blobUrl, isCancelled);
    if (isCancelled()) return;
    this.timings.metadataMs = performance.now() - this.timings.jobStart;

    const planned = planVideoBudget(
      {
        width: meta.width,
        height: meta.height,
        duration: meta.duration,
        fileSizeBytes: opened.fileSizeBytes,
        demoSampleCount: opened.demoEntry?.sampleIndices.length,
      },
      tier
    );

    if (!planned.ok) {
      this.failJob(myJob, planned.message);
      return;
    }

    const plan = planned.plan;
    this.budgetPlan = plan;
    this.history.setBudgetBytes(plan.historyBudgetBytes);
    this.duration = meta.duration;
    this.workWidth = plan.workWidth;
    this.workHeight = plan.workHeight;

    const schedule = buildSampleSchedule(meta.duration, plan.baseSamples, opened.demoEntry);

    this.phase = 'sampling';
    this.progressText = `Sampling 0/${schedule.length}`;
    this.emit({ type: 'state' });

    const worker = this.ensureWorker();
    worker.postMessage({
      type: 'begin',
      job: myJob,
      width: plan.workWidth,
      height: plan.workHeight,
      duration: meta.duration,
      expectedCount: schedule.length,
    } satisfies WorkerRequest);

    const pendingMeta: { id: number; time: number; seekTarget: number; timeKind: TimestampKind }[] = [];
    const seenPts = new Set<number>();

    for (let i = 0; i < schedule.length; i++) {
      if (isCancelled()) return;
      const item = schedule[i];
      const decoded = await this.decoder.seekAndGrab(
        item.seekTarget,
        plan.workWidth,
        plan.workHeight,
        isCancelled,
        item.knownPts
      );
      if (isCancelled()) return;

      // Deduplicate identical confirmed PTS only (never deduplicate static RGB!)
      if (decoded.timeKind === 'pts') {
        const ptsKey = Math.round(decoded.actualTime * 10000);
        if (seenPts.has(ptsKey)) continue;
        seenPts.add(ptsKey);
      }

      const id = pendingMeta.length;
      pendingMeta.push({
        id,
        time: decoded.actualTime,
        seekTarget: decoded.seekTarget,
        timeKind: decoded.timeKind,
      });

      const buf = decoded.rgba.buffer as ArrayBuffer;
      await this.sendFrameAndWaitAck(worker, myJob, id, decoded.actualTime, buf, isCancelled);
      if (isCancelled()) return;

      this.progressText = `Sampling ${i + 1}/${schedule.length}`;
      this.emit({ type: 'state' });
    }

    if (pendingMeta.length < 4) {
      this.failJob(
        myJob,
        `Only ${pendingMeta.length} unique frames could be sampled (minimum 4 required). Try a longer or differently encoded clip.`
      );
      return;
    }

    this.timings.sampleDoneMs = performance.now() - this.timings.jobStart;
    this.phase = this.alignEnabled ? 'aligning' : 'solving';
    this.progressText = this.alignEnabled ? 'Aligning frames…' : 'Compositing clean plate…';
    this.emit({ type: 'state' });

    const result = await this.runWorkerSolve(worker, myJob, this.alignEnabled, isCancelled);
    if (!result || isCancelled()) return;

    this.applySolveResult(result, pendingMeta, true);
  }

  private sendFrameAndWaitAck(
    worker: Worker,
    myJob: number,
    id: number,
    time: number,
    buffer: ArrayBuffer,
    isCancelled: () => boolean
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const onMsg = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        if (msg.job !== myJob) return;
        if (msg.type === 'ack' && msg.id === id) {
          cleanup();
          resolve();
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.message));
        }
      };
      const onErr = (ev: ErrorEvent) => {
        cleanup();
        reject(new Error(ev.message || 'Worker error while transferring frame.'));
      };
      const cleanup = () => {
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
      };
      if (isCancelled()) {
        reject(new Error('Cancelled'));
        return;
      }
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      worker.postMessage(
        { type: 'frame', job: myJob, id, time, buffer } satisfies WorkerRequest,
        [buffer]
      );
    });
  }

  private runWorkerSolve(
    worker: Worker,
    myJob: number,
    alignEnabled: boolean,
    isCancelled: () => boolean
  ): Promise<Extract<WorkerResponse, { type: 'result' }> | null> {
    return new Promise((resolve, reject) => {
      const onMsg = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        if (msg.job !== myJob) return;
        if (msg.type === 'progress') {
          if (isCancelled()) return;
          this.phase = msg.phase;
          this.progressText =
            msg.phase === 'aligning'
              ? `Aligning ${msg.done}/${msg.total}`
              : `Compositing ${Math.round((msg.done / Math.max(1, msg.total)) * 100)}%`;
          this.emit({ type: 'state' });
        } else if (msg.type === 'result') {
          cleanup();
          resolve(msg);
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.message));
        }
      };
      const onErr = (ev: ErrorEvent) => {
        cleanup();
        reject(new Error(ev.message || 'Worker failed during solve.'));
      };
      const cleanup = () => {
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
      };
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      worker.postMessage({ type: 'solve', job: myJob, alignEnabled } satisfies WorkerRequest);
    });
  }

  private applySolveResult(
    res: Extract<WorkerResponse, { type: 'result' }>,
    baseMeta: { id: number; time: number; seekTarget: number; timeKind: TimestampKind }[],
    isFreshSource: boolean
  ): void {
    const acceptedSet = new Set(res.acceptedIndices);
    const existingExtraSlots = isFreshSource ? [] : this.slots.filter((s) => !s.isBase);

    const baseSlots: FrameSlot[] = res.frameBuffers.map((buf, i) => {
      const m = baseMeta[i];
      const diag = res.diagnostics[i];
      return {
        id: i,
        isBase: true,
        time: m.time,
        seekTarget: m.seekTarget,
        timeKind: m.timeKind,
        rgba: new Uint8ClampedArray(buf),
        shift: res.shifts[i] ?? { dx: 0, dy: 0 },
        alignQuality: diag?.quality ?? 1,
        alignAccepted: acceptedSet.has(i),
        unalignedWarning: !acceptedSet.has(i),
      };
    });

    this.slots = [...baseSlots, ...existingExtraSlots];
    this.refIndex = res.refIndex;
    this.acceptedIndices = res.acceptedIndices;
    this.alignEnabled = res.alignEnabled;
    this.alignUnreliable = res.alignUnreliable;
    this.alignNotice = res.alignMessage;
    this.crop = res.crop;

    this.baseSourceFrameMap = new Uint8Array(res.baseSourceFrameMap);
    this.effectiveSourceFrameMap = new Uint8Array(this.baseSourceFrameMap);
    this.confidenceMap = new Uint8Array(res.confidenceMap);
    this.uncoveredMask = new Uint8Array(res.uncoveredMask);
    this.photoRgba = new Uint8ClampedArray(res.photoRgba);
    this.timeMapRgba = new Uint8ClampedArray(this.workWidth * this.workHeight * 4);
    this.stableEvidenceRatio = res.stableEvidenceRatio;
    this.uncertainPixelCount = res.uncertainPixelCount;
    this.validPixelCount = res.validPixelCount;

    if (isFreshSource) {
      const demo = this.source?.demoEntry;
      this.beforeFrameId =
        demo && demo.posterSampleIndex < baseSlots.length ? demo.posterSampleIndex : 0;
      this.brushFrameId =
        demo?.id === 'stride-clone' && demo.recommendedStrokes?.[0]
          ? demo.recommendedStrokes[0].sampleIndex
          : this.beforeFrameId;

      // Pre-select the high-contrast crosswalk inspect point on Busy Street!
      if (demo?.inspectPoints && demo.inspectPoints.length > 0) {
        const pt = demo.inspectPoints[0];
        this.inspectPoint = {
          x: Math.max(this.crop.L, Math.min(this.crop.R - 1, pt.x)),
          y: Math.max(this.crop.T, Math.min(this.crop.B - 1, pt.y)),
        };
        this.inspectLocked = false;
      } else {
        this.inspectPoint = {
          x: Math.floor((this.crop.L + this.crop.R) / 2),
          y: Math.floor((this.crop.T + this.crop.B) / 2),
        };
        this.inspectLocked = false;
      }
    } else {
      // Re-replay any active Time Brush strokes on top of the recomputed clean plate
      const activeStrokes = this.history.getActiveStrokes();
      if (activeStrokes.length > 0) {
        const replay = replayStrokesIntoRegion(
          this.baseSourceFrameMap,
          this.effectiveSourceFrameMap,
          this.getFrameRgbaList(),
          this.getShiftList(),
          this.workWidth,
          this.workHeight,
          this.crop,
          activeStrokes,
          this.photoRgba
        );
        this.skippedStrokePixels = replay.skippedOutOfBounds;
      } else {
        this.skippedStrokePixels = 0;
      }
    }

    this.refreshTimeMapBuffer();
    this.generateSlotThumbnails();

    this.timings.alignMs = res.alignMs;
    this.timings.solveMs = res.solveMs;
    this.timings.plateReadyMs = performance.now() - this.timings.jobStart;

    this.phase = 'ready';
    this.progressText = '';
    this.emit({ type: 'state' });
    this.emit({ type: 'photoDirty' });
    this.emit({ type: 'inspect' });

    // Record paint & inspect timings on next 2 rAFs, trigger reveal sweep on Busy Street cold open
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (this.timings.afterPaintMs === null) {
          this.timings.afterPaintMs = performance.now() - this.timings.jobStart;
        }
        if (this.timings.inspectReadyMs === null) {
          this.timings.inspectReadyMs = performance.now() - this.timings.jobStart;
        }
        if (
          isFreshSource &&
          this.source?.demoEntry?.id === 'crowd-street' &&
          !this.userInteracted
        ) {
          this.emit({ type: 'revealSweep' });
        }
        this.resolveWaiters(res.job);
      });
    });
  }

  async toggleAlignment(nextEnabled: boolean): Promise<void> {
    if (this.phase !== 'ready' || !this.baseSourceFrameMap) return;
    if (nextEnabled === this.alignEnabled && !this.alignUnreliable) return;

    this.markUserInteracted();
    this.cancelDraftStroke();

    const myJob = ++this.job;
    const isCancelled = () => this.job !== myJob;

    const baseSlots = this.slots.filter((s) => s.isBase);
    const extraSlots = this.slots.filter((s) => !s.isBase);
    const baseMeta = baseSlots.map((s) => ({
      id: s.id,
      time: s.time,
      seekTarget: s.seekTarget,
      timeKind: s.timeKind,
    }));

    this.phase = nextEnabled ? 'aligning' : 'solving';
    this.progressText = nextEnabled ? 'Aligning frames…' : 'Recomputing unaligned plate…';
    this.alignNotice = null;
    this.emit({ type: 'state' });

    const worker = this.ensureWorker();
    worker.postMessage({
      type: 'begin',
      job: myJob,
      width: this.workWidth,
      height: this.workHeight,
      duration: this.duration,
      expectedCount: baseSlots.length,
    } satisfies WorkerRequest);

    try {
      for (let i = 0; i < baseSlots.length; i++) {
        const slot = baseSlots[i];
        if (!slot.rgba) throw new Error('Frame buffer unavailable for recompute.');
        const buf = slot.rgba.buffer as ArrayBuffer;
        slot.rgba = null;
        await this.sendFrameAndWaitAck(worker, myJob, i, slot.time, buf, isCancelled);
        if (isCancelled()) return;
      }

      const res = await this.runWorkerSolve(worker, myJob, nextEnabled, isCancelled);
      if (!res || isCancelled()) return;

      // Also re-align or zero any extra frames against reference frame
      const refRgba = new Uint8ClampedArray(res.frameBuffers[res.refIndex]);
      for (const extra of extraSlots) {
        if (!extra.rgba) continue;
        if (!res.alignEnabled) {
          extra.shift = { dx: 0, dy: 0 };
          extra.alignQuality = 1;
          extra.alignAccepted = true;
          extra.unalignedWarning = false;
        } else {
          const aligned = await this.alignExtraInWorker(
            worker,
            myJob,
            refRgba,
            extra.rgba,
            isCancelled
          );
          if (!aligned || isCancelled()) return;
          extra.rgba = aligned.rgba;
          extra.shift = { dx: aligned.diag.dx, dy: aligned.diag.dy };
          extra.alignQuality = aligned.diag.quality;
          extra.alignAccepted = aligned.diag.accepted;
          extra.unalignedWarning = !aligned.diag.accepted;
        }
      }

      this.applySolveResult(res, baseMeta, false);
    } catch (err) {
      if (isCancelled()) return;
      this.failJob(myJob, err instanceof Error ? err.message : String(err));
    }
  }

  private alignExtraInWorker(
    worker: Worker,
    myJob: number,
    refRgba: Uint8ClampedArray,
    extraRgba: Uint8ClampedArray,
    isCancelled: () => boolean
  ): Promise<{ diag: Extract<WorkerResponse, { type: 'extraAligned' }>['diagnostic']; rgba: Uint8ClampedArray } | null> {
    const requestId = ++this.extraReqCounter;
    // Copy reference frame once for transfer; transfer extra frame and receive it back
    const refCopy = new Uint8ClampedArray(refRgba);
    const extraBuf = extraRgba.buffer as ArrayBuffer;

    return new Promise((resolve, reject) => {
      const onMsg = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        if (msg.job !== myJob) return;
        if (msg.type === 'extraAligned' && msg.requestId === requestId) {
          cleanup();
          resolve({ diag: msg.diagnostic, rgba: new Uint8ClampedArray(msg.extraBuffer) });
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.message));
        }
      };
      const onErr = (ev: ErrorEvent) => {
        cleanup();
        reject(new Error(ev.message || 'Worker failed while aligning extra frame.'));
      };
      const cleanup = () => {
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
      };
      if (isCancelled()) {
        resolve(null);
        return;
      }
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      worker.postMessage(
        {
          type: 'alignExtra',
          job: myJob,
          requestId,
          width: this.workWidth,
          height: this.workHeight,
          refBuffer: refCopy.buffer as ArrayBuffer,
          extraBuffer: extraBuf,
        } satisfies WorkerRequest,
        [refCopy.buffer as ArrayBuffer, extraBuf]
      );
    });
  }

  /**
   * Selects a cached sample frame for Time Brush, or decodes an arbitrary on-demand frame into
   * one of the 8 extra frame slots (PLAN.md §5.2).
   */
  async selectBrushTime(targetTime: number): Promise<number | null> {
    if (this.phase !== 'ready' || !this.slots.length) return null;
    this.markUserInteracted();

    // Reuse existing slot if within 20ms
    let nearestIdx = -1;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (const s of this.slots) {
      const d = Math.abs(s.time - targetTime);
      if (d < nearestDist) {
        nearestDist = d;
        nearestIdx = s.id;
      }
    }
    if (nearestIdx >= 0 && nearestDist <= 0.02) {
      this.brushFrameId = nearestIdx;
      this.emit({ type: 'state' });
      return nearestIdx;
    }

    const plan = this.budgetPlan;
    if (!plan) return null;

    // Determine target slot among the 8 extra slots
    const referenced = this.history.getReferencedFrameIds();
    referenced.add(this.beforeFrameId);

    const baseCount = this.slots.filter((s) => s.isBase).length;
    const maxSlots = plan.totalSlots;
    let targetSlotId = -1;

    if (this.slots.length < maxSlots) {
      targetSlotId = this.slots.length;
    } else {
      // Recycle an unreferenced extra slot (preferring one not currently selected)
      for (let id = baseCount; id < this.slots.length; id++) {
        if (!referenced.has(id) && id !== this.brushFrameId) {
          targetSlotId = id;
          break;
        }
      }
      if (targetSlotId < 0) {
        for (let id = baseCount; id < this.slots.length; id++) {
          if (!referenced.has(id)) {
            targetSlotId = id;
            break;
          }
        }
      }
    }

    if (targetSlotId < 0) {
      this.emit({
        type: 'toast',
        toast: 'All 8 extra time slots are used by your strokes. Pick an existing moment or clear edits.',
      });
      return null;
    }

    const myJob = this.job;
    const isCancelled = () => this.job !== myJob;
    this.phase = 'fetchingFrame';
    this.progressText = `Decoding ${targetTime.toFixed(2)}s…`;
    this.emit({ type: 'state' });

    try {
      const demo = this.source?.demoEntry;
      let seekTarget = targetTime;
      let knownPts: number | undefined;
      if (demo) {
        const k = Math.max(0, Math.min(demo.frameCount - 1, Math.round(targetTime * demo.fps)));
        seekTarget = (k + 0.5) / demo.fps;
        knownPts = k / demo.fps;
      }

      const decoded = await this.decoder.seekAndGrab(
        seekTarget,
        this.workWidth,
        this.workHeight,
        isCancelled,
        knownPts
      );
      if (isCancelled()) return null;

      let rgba = decoded.rgba;
      let shift: Shift2D = { dx: 0, dy: 0 };
      let alignQuality = 1;
      let alignAccepted = true;
      let unalignedWarning = false;

      const refSlot = this.slots[this.refIndex];
      if (this.alignEnabled && refSlot?.rgba) {
        const worker = this.ensureWorker();
        const aligned = await this.alignExtraInWorker(worker, myJob, refSlot.rgba, rgba, isCancelled);
        if (!aligned || isCancelled()) return null;
        rgba = aligned.rgba;
        shift = { dx: aligned.diag.dx, dy: aligned.diag.dy };
        alignQuality = aligned.diag.quality;
        alignAccepted = aligned.diag.accepted;
        unalignedWarning = !aligned.diag.accepted;
      }

      const slot: FrameSlot = {
        id: targetSlotId,
        isBase: false,
        time: decoded.actualTime,
        seekTarget: decoded.seekTarget,
        timeKind: decoded.timeKind,
        rgba,
        shift,
        alignQuality,
        alignAccepted,
        unalignedWarning,
        thumbnailUrl: this.makeThumbnailDataUrl(rgba, this.workWidth, this.workHeight),
      };

      if (targetSlotId === this.slots.length) {
        this.slots.push(slot);
      } else {
        this.slots[targetSlotId] = slot;
      }

      this.brushFrameId = targetSlotId;
      this.phase = 'ready';
      this.progressText = '';
      this.emit({ type: 'state' });
      return targetSlotId;
    } catch (err) {
      if (isCancelled()) return null;
      this.phase = 'ready';
      this.progressText = '';
      this.emit({
        type: 'toast',
        toast: err instanceof Error ? err.message : 'Failed to decode selected time.',
      });
      this.emit({ type: 'state' });
      return null;
    }
  }

  selectBrushFrameById(frameId: number): void {
    if (frameId < 0 || frameId >= this.slots.length) return;
    this.markUserInteracted();
    this.brushFrameId = frameId;
    this.emit({ type: 'state' });
  }

  setBeforeFrameId(frameId: number): void {
    if (frameId < 0 || frameId >= this.slots.length) return;
    this.markUserInteracted();
    this.beforeFrameId = frameId;
    this.emit({ type: 'state' });
  }

  setTool(tool: ToolMode): void {
    this.markUserInteracted();
    this.cancelDraftStroke();
    this.tool = tool;
    if (tool === 'brush' || tool === 'erase') {
      this.viewMode = 'photo';
      this.compareEnabled = false;
    }
    this.emit({ type: 'state' });
  }

  setViewMode(mode: ViewMode): void {
    this.markUserInteracted();
    this.cancelDraftStroke();
    this.viewMode = mode;
    if (mode === 'time-map') {
      this.compareEnabled = false;
      this.refreshTimeMapBuffer();
    }
    this.emit({ type: 'state' });
  }

  setCompareEnabled(enabled: boolean): void {
    this.markUserInteracted();
    this.cancelDraftStroke();
    this.compareEnabled = enabled;
    if (enabled) {
      this.viewMode = 'photo';
    }
    this.emit({ type: 'state' });
  }

  setSplitRatio(ratio: number): void {
    this.splitRatio = Math.max(0, Math.min(1, ratio));
    this.emit({ type: 'state' });
  }

  setCoverageOverlay(enabled: boolean): void {
    this.markUserInteracted();
    this.coverageOverlay = enabled;
    this.emit({ type: 'state' });
  }

  setGhostEnabled(enabled: boolean): void {
    this.markUserInteracted();
    this.ghostEnabled = enabled;
    this.emit({ type: 'state' });
  }

  setBrushDiameter(px: number): void {
    this.brushDiameter = Math.max(4, Math.min(320, Math.round(px)));
    this.emit({ type: 'state' });
  }

  setBrushFeather(val: number): void {
    this.brushFeather = Math.max(0, Math.min(1, val));
    this.emit({ type: 'state' });
  }

  setInspectPoint(x: number, y: number, lock = false): void {
    if (x < this.crop.L || x >= this.crop.R || y < this.crop.T || y >= this.crop.B) return;
    if (!lock && this.inspectLocked) return;
    this.inspectPoint = { x, y };
    if (lock) {
      this.markUserInteracted();
      this.inspectLocked = true;
    }
    this.emit({ type: 'inspect' });
  }

  unlockInspect(): void {
    if (!this.inspectLocked) return;
    this.inspectLocked = false;
    this.emit({ type: 'inspect' });
  }

  // --- Time Brush live stroke lifecycle ---

  beginStroke(x: number, y: number): boolean {
    if (
      this.phase !== 'ready' ||
      !this.effectiveSourceFrameMap ||
      !this.baseSourceFrameMap ||
      !this.photoRgba
    ) {
      return false;
    }
    if (this.tool !== 'brush' && this.tool !== 'erase') return false;

    const mode: BrushMode = this.tool === 'erase' ? 'erase' : 'paint';
    const frameId = this.brushFrameId;
    if (mode === 'paint' && !this.slots[frameId]?.rgba) return false;

    this.markUserInteracted();
    this.draftBaseSnapshotMap = new Uint8Array(this.effectiveSourceFrameMap);
    const seed = (this.history.allocateStrokeId() * 2654435761) >>> 0;
    const radius = this.brushDiameter / 2;
    this.activeDraft = {
      mode,
      frameId,
      radius,
      feather: this.brushFeather,
      seed,
      points: [{ x, y }],
      dirty: null,
    };

    this.applyDraftSegment(x, y, x, y);
    return true;
  }

  extendStroke(x: number, y: number): void {
    if (!this.activeDraft) return;
    const prev = this.activeDraft.points[this.activeDraft.points.length - 1];
    this.activeDraft.points.push({ x, y });
    this.applyDraftSegment(prev.x, prev.y, x, y);
  }

  private applyDraftSegment(ax: number, ay: number, bx: number, by: number): void {
    if (
      !this.activeDraft ||
      !this.effectiveSourceFrameMap ||
      !this.baseSourceFrameMap ||
      !this.photoRgba
    ) {
      return;
    }
    const d = this.activeDraft;
    const shift = d.mode === 'paint' ? this.slots[d.frameId]?.shift ?? null : null;
    const res = applyBrushSegmentToMap(
      this.effectiveSourceFrameMap,
      this.baseSourceFrameMap,
      this.workWidth,
      this.workHeight,
      this.crop,
      shift,
      d.mode,
      d.frameId,
      ax,
      ay,
      bx,
      by,
      d.radius,
      d.feather,
      d.seed
    );
    d.dirty = d.dirty
      ? {
          x0: Math.min(d.dirty.x0, res.dirty.x0),
          y0: Math.min(d.dirty.y0, res.dirty.y0),
          x1: Math.max(d.dirty.x1, res.dirty.x1),
          y1: Math.max(d.dirty.y1, res.dirty.y1),
        }
      : res.dirty;

    if (res.changed > 0) {
      renderPhotoFromMap(
        this.getFrameRgbaList(),
        this.getShiftList(),
        this.effectiveSourceFrameMap,
        this.workWidth,
        this.workHeight,
        this.photoRgba,
        res.dirty
      );
      this.emit({ type: 'photoDirty', dirty: res.dirty });
    }
  }

  commitStroke(): void {
    if (!this.activeDraft) return;
    const draft = this.activeDraft;
    this.activeDraft = null;
    this.draftBaseSnapshotMap = null;

    const compressed = compressPolyline(draft.points);
    const stroke: BrushStroke = {
      id: this.history.allocateStrokeId(),
      mode: draft.mode,
      frameId: draft.frameId,
      radius: draft.radius,
      feather: draft.feather,
      seed: draft.seed,
      points: compressed,
      bbox: computeStrokeBbox(compressed, draft.radius, this.workWidth, this.workHeight),
    };

    const pushRes = this.history.pushStroke(stroke);
    if (!pushRes.ok) {
      // Revert to history replay if budget exceeded
      this.replayFullOrRect(draft.dirty ?? undefined);
      this.emit({ type: 'toast', toast: pushRes.message });
    } else {
      // Re-run clean deterministic stroke replay on bbox so committed state === undo/redo replay bit-for-bit!
      this.replayFullOrRect(stroke.bbox);
      this.refreshTimeMapBuffer();
    }
    this.emit({ type: 'state' });
    this.emit({ type: 'inspect' });
  }

  cancelDraftStroke(): boolean {
    if (!this.activeDraft) return false;
    const dirty = this.activeDraft.dirty;
    this.activeDraft = null;
    if (this.draftBaseSnapshotMap && this.effectiveSourceFrameMap && this.photoRgba) {
      this.effectiveSourceFrameMap.set(this.draftBaseSnapshotMap);
      renderPhotoFromMap(
        this.getFrameRgbaList(),
        this.getShiftList(),
        this.effectiveSourceFrameMap,
        this.workWidth,
        this.workHeight,
        this.photoRgba,
        dirty ?? undefined
      );
      this.emit({ type: 'photoDirty', dirty: dirty ?? undefined });
    }
    this.draftBaseSnapshotMap = null;
    return true;
  }

  isStrokeInProgress(): boolean {
    return this.activeDraft !== null;
  }

  undo(): void {
    if (this.phase !== 'ready') return;
    this.cancelDraftStroke();
    const res = this.history.undo();
    if (!res.changed) return;
    this.replayFullOrRect(res.affectedRect ?? undefined);
    this.refreshTimeMapBuffer();
    this.emit({ type: 'state' });
    this.emit({ type: 'inspect' });
  }

  redo(): void {
    if (this.phase !== 'ready') return;
    this.cancelDraftStroke();
    const res = this.history.redo();
    if (!res.changed) return;
    this.replayFullOrRect(res.affectedRect ?? undefined);
    this.refreshTimeMapBuffer();
    this.emit({ type: 'state' });
    this.emit({ type: 'inspect' });
  }

  clearEdits(): void {
    if (this.phase !== 'ready') return;
    this.cancelDraftStroke();
    if (!this.history.pushClearEdits()) return;
    this.replayFullOrRect();
    this.refreshTimeMapBuffer();
    this.emit({ type: 'state' });
    this.emit({ type: 'inspect' });
  }

  discardHistory(): void {
    if (this.phase !== 'ready') return;
    this.cancelDraftStroke();
    this.history.discardAll();
    this.replayFullOrRect();
    this.refreshTimeMapBuffer();
    this.emit({ type: 'state' });
    this.emit({ type: 'inspect' });
  }

  private replayFullOrRect(rect?: DirtyRect): void {
    if (!this.baseSourceFrameMap || !this.effectiveSourceFrameMap || !this.photoRgba) return;
    const replay = replayStrokesIntoRegion(
      this.baseSourceFrameMap,
      this.effectiveSourceFrameMap,
      this.getFrameRgbaList(),
      this.getShiftList(),
      this.workWidth,
      this.workHeight,
      this.crop,
      this.history.getActiveStrokes(),
      this.photoRgba,
      rect
    );
    this.skippedStrokePixels = replay.skippedOutOfBounds;
    this.emit({ type: 'photoDirty', dirty: rect });
  }

  refreshTimeMapBuffer(): void {
    if (!this.effectiveSourceFrameMap || !this.timeMapRgba) return;
    renderTimeMapRgba(
      this.effectiveSourceFrameMap,
      this.slots.map((s) => s.time),
      this.duration,
      this.workWidth,
      this.workHeight,
      this.crop,
      this.timeMapRgba
    );
  }

  // --- Export ---

  getExportDimensionSummary(): {
    workW: number;
    workH: number;
    hdW: number;
    hdH: number;
    canHd: boolean;
  } {
    const workW = Math.max(0, this.crop.R - this.crop.L);
    const workH = Math.max(0, this.crop.B - this.crop.T);
    const plan = this.budgetPlan;
    if (!plan || !plan.canExportHd || !this.effectiveSourceFrameMap) {
      return { workW, workH, hdW: workW, hdH: workH, canHd: false };
    }
    const hdPlan = computeHdExportPlan(
      this.effectiveSourceFrameMap,
      this.workWidth,
      this.workHeight,
      this.crop,
      this.getShiftList(),
      plan.hdWidth,
      plan.hdHeight
    );
    return {
      workW,
      workH,
      hdW: hdPlan.outWidth,
      hdH: hdPlan.outHeight,
      canHd: hdPlan.outWidth > workW || hdPlan.outHeight > workH,
    };
  }

  async runExport(kind: 'photo' | 'time-map', scale: 'work' | 'hd'): Promise<{
    blobUrl: string;
    filename: string;
    width: number;
    height: number;
  } | null> {
    if (this.phase !== 'ready' || !this.effectiveSourceFrameMap || !this.photoRgba) return null;
    this.cancelDraftStroke();

    const myJob = this.job;
    this.exportKind = kind;
    this.exportScale = scale;
    this.exportCancelled = false;
    this.phase = 'exporting';
    this.exportProgressText = 'Preparing PNG…';
    this.emit({ type: 'state' });

    const isCancelled = () => this.exportCancelled || this.job !== myJob;

    try {
      let rgba: Uint8ClampedArray;
      let outW: number;
      let outH: number;

      const plan = this.budgetPlan;
      const useHd = scale === 'hd' && !!plan?.canExportHd;

      if (!useHd) {
        if (kind === 'time-map') this.refreshTimeMapBuffer();
        const src = kind === 'photo' ? this.photoRgba : this.timeMapRgba!;
        const sliced = sliceRgbaToCrop(src, this.workWidth, this.crop);
        rgba = sliced.rgba;
        outW = sliced.width;
        outH = sliced.height;
      } else {
        // Freeze snapshot references
        const frozenMap = new Uint8Array(this.effectiveSourceFrameMap);
        const frozenCrop = { ...this.crop };
        const frozenShifts = this.getShiftList().map((s) => ({ ...s }));
        const frozenTimes = this.slots.map((s) => s.time);
        const frozenSeekTargets = this.slots.map((s) => s.seekTarget);
        const frozenKnownPts = this.slots.map((s) => (s.timeKind === 'pts' ? s.time : undefined));

        const composed = await composeHdPhotoAndTimeMap({
          effectiveMap: frozenMap,
          workW: this.workWidth,
          workH: this.workHeight,
          workCrop: frozenCrop,
          workShifts: frozenShifts,
          frameTimes: frozenTimes,
          duration: this.duration,
          hdW: plan!.hdWidth,
          hdH: plan!.hdHeight,
          kind,
          isCancelled,
          onProgress: (done, total) => {
            if (isCancelled()) return;
            this.exportProgressText = `HD export ${done}/${total} frames`;
            this.emit({ type: 'state' });
          },
          decodeHdFrame: async (frameId, hdW, hdH) => {
            const decoded = await this.decoder.seekAndGrab(
              frozenSeekTargets[frameId],
              hdW,
              hdH,
              isCancelled,
              frozenKnownPts[frameId]
            );
            return decoded.rgba;
          },
        });

        if (isCancelled()) {
          return null;
        }
        if (!composed) {
          this.phase = 'ready';
          this.exportProgressText = '';
          this.emit({
            type: 'toast',
            toast: 'HD export could not verify all frames cleanly — try Working resolution PNG.',
          });
          this.emit({ type: 'state' });
          return null;
        }
        rgba = composed.rgba;
        outW = composed.width;
        outH = composed.height;
      }

      if (isCancelled()) return null;

      this.exportProgressText = 'Encoding PNG…';
      this.emit({ type: 'state' });
      const blob = await rgbaToPngBlob(rgba, outW, outH);
      if (isCancelled()) return null;

      if (this.lastExportBlobUrl) {
        URL.revokeObjectURL(this.lastExportBlobUrl);
      }
      const blobUrl = URL.createObjectURL(blob);
      const prefix = kind === 'photo' ? 'timebrush-photo' : 'timebrush-time';
      const filename = `${prefix}-${outW}x${outH}.png`;
      this.lastExportBlobUrl = blobUrl;
      this.lastExportFilename = filename;

      this.phase = 'ready';
      this.exportProgressText = '';
      this.emit({ type: 'state' });
      this.emit({
        type: 'exportReady',
        exportUrl: blobUrl,
        exportFilename: filename,
        exportWidth: outW,
        exportHeight: outH,
      });

      return { blobUrl, filename, width: outW, height: outH };
    } catch (err) {
      if (isCancelled()) return null;
      this.phase = 'ready';
      this.exportProgressText = '';
      this.emit({
        type: 'toast',
        toast: err instanceof Error ? err.message : 'PNG export failed.',
      });
      this.emit({ type: 'state' });
      return null;
    }
  }

  // --- Helpers & queries ---

  getFrameRgbaList(): (Uint8ClampedArray | null)[] {
    return this.slots.map((s) => s.rgba);
  }

  getShiftList(): Shift2D[] {
    return this.slots.map((s) => s.shift);
  }

  probePixel(x: number, y: number): {
    x: number;
    y: number;
    inCrop: boolean;
    baseFrameId: number;
    effectiveFrameId: number;
    fromBrush: boolean;
    time: number;
    timeKind: TimestampKind;
    qx: number;
    qy: number;
    rgba: [number, number, number, number];
    sourceRgba: [number, number, number, number];
    confidence: number;
    uncertain: boolean;
    support: PixelSupportDetail;
  } | null {
    if (
      !this.baseSourceFrameMap ||
      !this.effectiveSourceFrameMap ||
      !this.photoRgba ||
      !this.confidenceMap ||
      !this.uncoveredMask
    ) {
      return null;
    }
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= this.workWidth || iy < 0 || iy >= this.workHeight) return null;

    const inCrop = ix >= this.crop.L && ix < this.crop.R && iy >= this.crop.T && iy < this.crop.B;
    const p = iy * this.workWidth + ix;
    const baseFrameId = this.baseSourceFrameMap[p];
    const effectiveFrameId = this.effectiveSourceFrameMap[p];
    const slot = effectiveFrameId !== INVALID_LABEL ? this.slots[effectiveFrameId] : undefined;
    const sh = slot?.shift ?? { dx: 0, dy: 0 };
    const qx = ix - sh.dx;
    const qy = iy - sh.dy;

    const po = p * 4;
    const rgba: [number, number, number, number] = [
      this.photoRgba[po],
      this.photoRgba[po + 1],
      this.photoRgba[po + 2],
      this.photoRgba[po + 3],
    ];

    let sourceRgba: [number, number, number, number] = [0, 0, 0, 0];
    if (slot?.rgba && qx >= 0 && qx < this.workWidth && qy >= 0 && qy < this.workHeight) {
      const so = (qy * this.workWidth + qx) * 4;
      sourceRgba = [slot.rgba[so], slot.rgba[so + 1], slot.rgba[so + 2], slot.rgba[so + 3]];
    }

    const support = computePixelSupportDetail(
      this.getFrameRgbaList(),
      this.slots.map((s) => s.time),
      this.duration,
      this.getShiftList(),
      this.acceptedIndices,
      this.workWidth,
      this.workHeight,
      ix,
      iy,
      effectiveFrameId
    );

    return {
      x: ix,
      y: iy,
      inCrop,
      baseFrameId,
      effectiveFrameId,
      fromBrush: effectiveFrameId !== baseFrameId,
      time: slot?.time ?? 0,
      timeKind: slot?.timeKind ?? 'seek',
      qx,
      qy,
      rgba,
      sourceRgba,
      confidence: this.confidenceMap[p] / 255,
      uncertain: this.uncoveredMask[p] !== 0,
      support,
    };
  }

  private generateSlotThumbnails(): void {
    for (const slot of this.slots) {
      if (!slot.thumbnailUrl && slot.rgba) {
        slot.thumbnailUrl = this.makeThumbnailDataUrl(slot.rgba, this.workWidth, this.workHeight);
      }
    }
  }

  private makeThumbnailDataUrl(rgba: Uint8ClampedArray, w: number, h: number): string {
    const scale = Math.min(1, 96 / Math.max(w, h));
    const tw = Math.max(16, Math.round(w * scale));
    const th = Math.max(16, Math.round(h * scale));
    const srcC = document.createElement('canvas');
    srcC.width = w;
    srcC.height = h;
    const sCtx = srcC.getContext('2d', { colorSpace: 'srgb' });
    if (!sCtx) return '';
    sCtx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);

    const dstC = document.createElement('canvas');
    dstC.width = tw;
    dstC.height = th;
    const dCtx = dstC.getContext('2d', { colorSpace: 'srgb' });
    if (!dCtx) return '';
    dCtx.drawImage(srcC, 0, 0, tw, th);
    return dstC.toDataURL('image/jpeg', 0.72);
  }
}
