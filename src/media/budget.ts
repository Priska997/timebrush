export type MemoryTier = 'desktop' | 'low';

export interface BudgetLimits {
  tier: MemoryTier;
  maxSide: number;
  maxArea: number;
  budgetBytes: number;
  fixedReserveBytes: number;
  historyBudgetBytes: number;
  hdMaxSide: number;
  hdMaxArea: number;
  exportTotalBudgetBytes: number;
}

export interface VideoInputMeta {
  width: number;
  height: number;
  duration: number;
  fileSizeBytes?: number;
  demoSampleCount?: number;
}

export interface BudgetPlan {
  tier: MemoryTier;
  sourceWidth: number;
  sourceHeight: number;
  workWidth: number;
  workHeight: number;
  hdWidth: number;
  hdHeight: number;
  baseSamples: number;
  extraSlots: number;
  totalSlots: number;
  estimatedPeakBytes: number;
  budgetBytes: number;
  historyBudgetBytes: number;
  exportTotalBudgetBytes: number;
  canExportHd: boolean;
}

export interface BudgetResult {
  ok: true;
  plan: BudgetPlan;
}

export interface BudgetError {
  ok: false;
  code:
    | 'INVALID_DIMENSIONS'
    | 'DIMENSIONS_TOO_LARGE'
    | 'DIMENSIONS_TOO_SMALL'
    | 'INVALID_DURATION'
    | 'DURATION_OUT_OF_RANGE'
    | 'FILE_TOO_LARGE';
  message: string;
}

const MiB = 1024 * 1024;

export const MAX_FILE_BYTES = 250 * MiB;
export const MAX_SOURCE_AREA = 8_294_400; // 3840 * 2160
export const MAX_SOURCE_SIDE = 4096;
export const MIN_DURATION_SEC = 0.5;
export const MAX_DURATION_SEC = 30.0;
export const MIN_WORK_SIDE = 64;
export const EXTRA_FRAME_SLOTS = 8;
export const MAX_TOTAL_SLOTS = 32;

export function getTierLimits(tier: MemoryTier): BudgetLimits {
  if (tier === 'low') {
    return {
      tier: 'low',
      maxSide: 640,
      maxArea: 230_400,
      budgetBytes: 56 * MiB,
      fixedReserveBytes: 12 * MiB,
      historyBudgetBytes: 4 * MiB,
      hdMaxSide: 1280,
      hdMaxArea: 921_600,
      exportTotalBudgetBytes: 76 * MiB,
    };
  }
  return {
    tier: 'desktop',
    maxSide: 960,
    maxArea: 518_400,
    budgetBytes: 112 * MiB,
    fixedReserveBytes: 16 * MiB,
    historyBudgetBytes: 8 * MiB,
    hdMaxSide: 1920,
    hdMaxArea: 2_073_600,
    exportTotalBudgetBytes: 144 * MiB,
  };
}

export function detectMemoryTier(): MemoryTier {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'desktop';
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) {
    return 'low';
  }
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  if (coarsePointer && Math.min(window.innerWidth, window.innerHeight) <= 768) {
    return 'low';
  }
  return 'desktop';
}

export function planVideoBudget(
  meta: VideoInputMeta,
  tier: MemoryTier = 'desktop'
): BudgetResult | BudgetError {
  const { width: W, height: H, duration, fileSizeBytes, demoSampleCount } = meta;

  if (typeof fileSizeBytes === 'number' && fileSizeBytes > MAX_FILE_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      message: `File is ${(fileSizeBytes / MiB).toFixed(0)} MiB (limit 250 MiB). Trim to 5–15 seconds or re-encode to H.264 1080p.`,
    };
  }

  if (!Number.isFinite(W) || !Number.isFinite(H) || W <= 0 || H <= 0) {
    return {
      ok: false,
      code: 'INVALID_DIMENSIONS',
      message: 'Could not read valid video dimensions. Try a standard H.264 MP4 or VP9 WebM clip.',
    };
  }

  if (W > MAX_SOURCE_SIDE || H > MAX_SOURCE_SIDE || W * H > MAX_SOURCE_AREA) {
    return {
      ok: false,
      code: 'DIMENSIONS_TOO_LARGE',
      message: `Video resolution ${W}×${H} exceeds the 4K browser limit. Downscale to 1920×1080 (H.264 yuv420p) before opening.`,
    };
  }

  if (!Number.isFinite(duration) || duration <= 0) {
    return {
      ok: false,
      code: 'INVALID_DURATION',
      message: 'Video duration is unavailable or non-seekable. Re-mux with faststart or transcode to MP4/WebM.',
    };
  }

  if (duration < MIN_DURATION_SEC || duration > MAX_DURATION_SEC) {
    return {
      ok: false,
      code: 'DURATION_OUT_OF_RANGE',
      message:
        duration < MIN_DURATION_SEC
          ? `Clip is too short (${duration.toFixed(2)}s). Use a 2–15 second clip (minimum 0.5s).`
          : `Clip is ${duration.toFixed(1)}s long (maximum 30s). Trim to the best 5–15 seconds for sharp results.`,
    };
  }

  const limits = getTierLimits(tier);
  const baseSamples =
    typeof demoSampleCount === 'number'
      ? Math.min(24, Math.max(4, Math.round(demoSampleCount)))
      : Math.min(24, Math.max(8, Math.ceil(2 * duration)));
  const extraSlots = EXTRA_FRAME_SLOTS;
  const totalSlots = Math.min(MAX_TOTAL_SLOTS, baseSamples + extraSlots);

  const pMax = Math.min(
    limits.maxArea,
    Math.floor((limits.budgetBytes - limits.fixedReserveBytes) / (4 * totalSlots + 40))
  );

  const scale = Math.min(1, limits.maxSide / Math.max(W, H), Math.sqrt(pMax / (W * H)));
  const workWidth = Math.floor(W * scale);
  const workHeight = Math.floor(H * scale);

  if (workWidth < MIN_WORK_SIDE || workHeight < MIN_WORK_SIDE) {
    return {
      ok: false,
      code: 'DIMENSIONS_TOO_SMALL',
      message: `Scaled working size (${workWidth}×${workHeight}) is smaller than the ${MIN_WORK_SIDE}px minimum side.`,
    };
  }

  const workPixels = workWidth * workHeight;
  const estimatedPeakBytes = (4 * totalSlots + 40) * workPixels + limits.fixedReserveBytes;

  // HD export target dimensions (never upscale beyond source)
  const hdScale = Math.min(
    1,
    limits.hdMaxSide / Math.max(W, H),
    Math.sqrt(limits.hdMaxArea / (W * H))
  );
  const hdWidth = Math.floor(W * hdScale);
  const hdHeight = Math.floor(H * hdScale);
  const hdScratchBytes = 16 * hdWidth * hdHeight;
  const canExportHd =
    (hdWidth > workWidth || hdHeight > workHeight) &&
    estimatedPeakBytes + hdScratchBytes <= limits.exportTotalBudgetBytes;

  return {
    ok: true,
    plan: {
      tier,
      sourceWidth: W,
      sourceHeight: H,
      workWidth,
      workHeight,
      hdWidth,
      hdHeight,
      baseSamples,
      extraSlots,
      totalSlots,
      estimatedPeakBytes,
      budgetBytes: limits.budgetBytes,
      historyBudgetBytes: limits.historyBudgetBytes,
      exportTotalBudgetBytes: limits.exportTotalBudgetBytes,
      canExportHd,
    },
  };
}
