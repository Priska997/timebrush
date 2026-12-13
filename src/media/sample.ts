// Serial video decoder & frame sampler (PLAN.md §3).
// One shared <video> element, one in-flight seek at a time, requestVideoFrameCallback with
// seeked fallback so headless Chromium, Safari, and Firefox all extract exact frames reliably.

export type TimestampKind = 'pts' | 'seek';

export interface DecodedFrame {
  seekTarget: number;
  actualTime: number;
  timeKind: TimestampKind;
  rgba: Uint8ClampedArray;
}

export interface VideoMetadata {
  width: number;
  height: number;
  duration: number;
}

const SEEK_TIMEOUT_MS = 5000;

export class VideoFrameDecoder {
  readonly video: HTMLVideoElement;
  private scratchCanvas: HTMLCanvasElement;
  private scratchCtx: CanvasRenderingContext2D;
  private currentUrl: string | null = null;
  private busy = false;

  constructor(videoEl: HTMLVideoElement) {
    this.video = videoEl;
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.preload = 'auto';
    this.video.crossOrigin = null;

    this.scratchCanvas = document.createElement('canvas');
    this.scratchCanvas.width = 64;
    this.scratchCanvas.height = 64;
    const ctx = this.scratchCanvas.getContext('2d', {
      colorSpace: 'srgb',
      willReadFrequently: true,
    });
    if (!ctx) throw new Error('Unable to create 2D frame readback context.');
    this.scratchCtx = ctx;
  }

  isBusy(): boolean {
    return this.busy;
  }

  release(): void {
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.currentUrl = null;
    this.busy = false;
  }

  async loadUrl(blobUrl: string, isCancelled: () => boolean): Promise<VideoMetadata> {
    this.video.pause();
    this.currentUrl = blobUrl;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        finish(new Error('Timed out waiting for video metadata.'));
      }, SEEK_TIMEOUT_MS);

      const cleanup = () => {
        window.clearTimeout(timer);
        this.video.removeEventListener('loadeddata', onReady);
        this.video.removeEventListener('canplay', onReady);
        this.video.removeEventListener('error', onError);
        this.video.removeEventListener('abort', onAbort);
      };

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve();
      };

      const onReady = () => {
        if (isCancelled()) {
          finish(new Error('Cancelled'));
          return;
        }
        if (this.video.readyState >= 2 && this.video.videoWidth > 0 && this.video.videoHeight > 0) {
          finish();
        }
      };

      const onError = () => {
        const mediaErr = this.video.error;
        finish(
          new Error(
            mediaErr
              ? `Codec or container unsupported (MediaError ${mediaErr.code}). Re-encode to H.264 8-bit yuv420p MP4 or VP9 WebM.`
              : 'Failed to decode video stream.'
          )
        );
      };

      const onAbort = () => finish(new Error('Video load aborted.'));

      this.video.addEventListener('loadeddata', onReady);
      this.video.addEventListener('canplay', onReady);
      this.video.addEventListener('error', onError);
      this.video.addEventListener('abort', onAbort);

      this.video.src = blobUrl;
      this.video.load();
    });

    this.video.pause();
    return {
      width: this.video.videoWidth,
      height: this.video.videoHeight,
      duration: this.video.duration,
    };
  }

  async seekAndGrab(
    targetTime: number,
    outW: number,
    outH: number,
    isCancelled: () => boolean,
    knownCfrPts?: number
  ): Promise<DecodedFrame> {
    if (!this.currentUrl) {
      throw new Error('No video loaded.');
    }
    this.busy = true;
    try {
      const clampedTarget = Math.max(0, Math.min(Math.max(0, this.video.duration - 0.001), targetTime));
      const { actualTime, timeKind } = await this.performSeekWithRetry(
        clampedTarget,
        isCancelled,
        knownCfrPts
      );

      if (isCancelled()) {
        throw new Error('Cancelled');
      }

      if (this.scratchCanvas.width !== outW || this.scratchCanvas.height !== outH) {
        this.scratchCanvas.width = outW;
        this.scratchCanvas.height = outH;
      }

      this.scratchCtx.drawImage(this.video, 0, 0, outW, outH);
      const img = this.scratchCtx.getImageData(0, 0, outW, outH);
      // Force full opaque alpha so source bytes obey strict opaque sRGB contract
      const rgba = img.data;
      for (let i = 3; i < rgba.length; i += 4) {
        rgba[i] = 255;
      }

      return {
        seekTarget: clampedTarget,
        actualTime,
        timeKind,
        rgba,
      };
    } finally {
      this.busy = false;
    }
  }

  private async performSeekWithRetry(
    targetTime: number,
    isCancelled: () => boolean,
    knownCfrPts?: number
  ): Promise<{ actualTime: number; timeKind: TimestampKind }> {
    try {
      return await this.performSingleSeek(targetTime, isCancelled, knownCfrPts);
    } catch (err) {
      if (isCancelled() || !this.currentUrl) throw err;
      // Retry once after reloading source as specified in PLAN.md §3
      await this.loadUrl(this.currentUrl, isCancelled);
      return await this.performSingleSeek(targetTime, isCancelled, knownCfrPts);
    }
  }

  private performSingleSeek(
    targetTime: number,
    isCancelled: () => boolean,
    knownCfrPts?: number
  ): Promise<{ actualTime: number; timeKind: TimestampKind }> {
    return new Promise((resolve, reject) => {
      if (isCancelled()) {
        reject(new Error('Cancelled'));
        return;
      }

      const v = this.video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
        cancelVideoFrameCallback?: (id: number) => void;
      };

      const alreadyThere =
        !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - targetTime) < 0.0005;

      if (alreadyThere) {
        resolve({
          actualTime: typeof knownCfrPts === 'number' ? knownCfrPts : v.currentTime,
          timeKind: typeof knownCfrPts === 'number' ? 'pts' : 'seek',
        });
        return;
      }

      let settled = false;
      let rvfcId: number | null = null;
      let rvfcMediaTime: number | null = null;
      let postSeekTimer: number | null = null;

      const timeout = window.setTimeout(() => {
        finish(new Error(`Seek to ${targetTime.toFixed(3)}s timed out.`));
      }, SEEK_TIMEOUT_MS);

      const cleanup = () => {
        window.clearTimeout(timeout);
        if (postSeekTimer !== null) window.clearTimeout(postSeekTimer);
        if (rvfcId !== null && typeof v.cancelVideoFrameCallback === 'function') {
          try {
            v.cancelVideoFrameCallback(rvfcId);
          } catch {
            // ignore
          }
          rvfcId = null;
        }
        v.removeEventListener('seeked', onSeeked);
        v.removeEventListener('error', onError);
        v.removeEventListener('abort', onAbort);
      };

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) {
          reject(err);
          return;
        }
        if (typeof knownCfrPts === 'number') {
          resolve({ actualTime: knownCfrPts, timeKind: 'pts' });
        } else if (rvfcMediaTime !== null && Math.abs(rvfcMediaTime - targetTime) < 0.25) {
          resolve({ actualTime: rvfcMediaTime, timeKind: 'pts' });
        } else {
          resolve({ actualTime: v.currentTime, timeKind: 'seek' });
        }
      };

      const onSeeked = () => {
        if (isCancelled()) {
          finish(new Error('Cancelled'));
          return;
        }
        if (v.seeking || v.readyState < 2) return;
        if (typeof knownCfrPts === 'number' || rvfcMediaTime !== null || typeof v.requestVideoFrameCallback !== 'function') {
          finish();
        } else {
          // Give rVFC up to 40ms to report mediaTime, otherwise fall back to seeked currentTime
          postSeekTimer = window.setTimeout(() => finish(), 40);
        }
      };

      const onError = () => finish(new Error('Video decoding error during seek.'));
      const onAbort = () => finish(new Error('Video seek aborted.'));

      v.addEventListener('seeked', onSeeked);
      v.addEventListener('error', onError);
      v.addEventListener('abort', onAbort);

      if (typeof knownCfrPts !== 'number' && typeof v.requestVideoFrameCallback === 'function') {
        try {
          rvfcId = v.requestVideoFrameCallback((_now, meta) => {
            rvfcId = null;
            if (typeof meta?.mediaTime === 'number' && Number.isFinite(meta.mediaTime)) {
              rvfcMediaTime = meta.mediaTime;
            }
            if (!v.seeking && v.readyState >= 2 && postSeekTimer !== null) {
              finish();
            }
          });
        } catch {
          rvfcId = null;
        }
      }

      // Never use fastSeek — always exact currentTime seek
      v.currentTime = targetTime;
    });
  }
}

export function buildSampleSchedule(
  duration: number,
  sampleCount: number,
  demoEntry?: { fps: number; sampleIndices: number[] }
): { seekTarget: number; knownPts?: number }[] {
  if (demoEntry) {
    return demoEntry.sampleIndices.map((k) => ({
      seekTarget: (k + 0.5) / demoEntry.fps,
      knownPts: k / demoEntry.fps,
    }));
  }
  const out: { seekTarget: number; knownPts?: number }[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const t = ((i + 0.5) * duration) / sampleCount;
    out.push({ seekTarget: Math.min(duration - 0.01, Math.max(0.01, t)) });
  }
  return out;
}
