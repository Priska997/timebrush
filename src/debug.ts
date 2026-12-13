// Read-only test & capture debug bridge (PLAN.md §6).
// Only mounted when compiled with --mode test or --mode capture (__TIMEBRUSH_DEBUG__ === true).
// Absent in production builds.

import type { TimeBrushSession } from './session.ts';

export type HashableLayer = 'photo' | 'baseMap' | 'effectiveMap' | 'timeMap' | 'uncoveredMask';

function fnv1aHex(bytes: Uint8Array | Uint8ClampedArray | null): string {
  if (!bytes) return 'null';
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export interface TimeBrushDebugHandle {
  whenReady: (job?: number) => Promise<void>;
  snapshot: () => Record<string, unknown>;
  probe: (x: number, y: number) => ReturnType<TimeBrushSession['probePixel']>;
  hash: (layer: HashableLayer) => string;
  imageToClient: (x: number, y: number) => { clientX: number; clientY: number } | null;
}

declare global {
  interface Window {
    __TIMEBRUSH__?: TimeBrushDebugHandle;
  }
}

export function installDebugBridge(
  session: TimeBrushSession,
  imageToClientFn: (x: number, y: number) => { clientX: number; clientY: number } | null
): void {
  if (!__TIMEBRUSH_DEBUG__) return;

  window.__TIMEBRUSH__ = {
    whenReady: (job?: number) => session.whenReady(job),
    snapshot: () => ({
      job: session.job,
      phase: session.phase,
      sourceId: session.source?.id ?? null,
      codec: session.source?.codec ?? null,
      workWidth: session.workWidth,
      workHeight: session.workHeight,
      duration: session.duration,
      crop: { ...session.crop },
      refIndex: session.refIndex,
      slotCount: session.slots.length,
      baseSlotCount: session.slots.filter((s) => s.isBase).length,
      frameTimes: session.slots.map((s) => s.time),
      timeKinds: session.slots.map((s) => s.timeKind),
      shifts: session.slots.map((s) => ({ dx: s.shift.dx, dy: s.shift.dy })),
      alignQualities: session.slots.map((s) => Number(s.alignQuality.toFixed(4))),
      alignEnabled: session.alignEnabled,
      alignUnreliable: session.alignUnreliable,
      alignNotice: session.alignNotice,
      acceptedCount: session.acceptedIndices.length,
      tool: session.tool,
      viewMode: session.viewMode,
      compareEnabled: session.compareEnabled,
      splitRatio: session.splitRatio,
      coverageOverlay: session.coverageOverlay,
      stableEvidenceRatio: session.stableEvidenceRatio,
      uncertainPixelCount: session.uncertainPixelCount,
      validPixelCount: session.validPixelCount,
      inspectPoint: session.inspectPoint ? { ...session.inspectPoint } : null,
      inspectLocked: session.inspectLocked,
      brushFrameId: session.brushFrameId,
      brushDiameter: session.brushDiameter,
      brushFeather: session.brushFeather,
      ghostEnabled: session.ghostEnabled,
      beforeFrameId: session.beforeFrameId,
      historyCursor: session.history.getCursor(),
      historyLength: session.history.getLength(),
      activeStrokeCount: session.history.getActiveStrokes().length,
      skippedStrokePixels: session.skippedStrokePixels,
      budgetPlan: session.budgetPlan ? { ...session.budgetPlan } : null,
      timings: { ...session.timings },
      errorMessage: session.errorMessage,
    }),
    probe: (x: number, y: number) => session.probePixel(x, y),
    hash: (layer: HashableLayer) => {
      switch (layer) {
        case 'photo':
          return fnv1aHex(session.photoRgba);
        case 'baseMap':
          return fnv1aHex(session.baseSourceFrameMap);
        case 'effectiveMap':
          return fnv1aHex(session.effectiveSourceFrameMap);
        case 'timeMap':
          return fnv1aHex(session.timeMapRgba);
        case 'uncoveredMask':
          return fnv1aHex(session.uncoveredMask);
      }
    },
    imageToClient: (x: number, y: number) => imageToClientFn(x, y),
  };
}
