/// <reference lib="webworker" />

import { alignExtraFrame, alignSequence } from './align.ts';
import { solveConsensusPlate } from './consensus.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

interface ActiveJobState {
  job: number;
  width: number;
  height: number;
  duration: number;
  expectedCount: number;
  frameIds: number[];
  frameTimes: number[];
  frames: Uint8ClampedArray[];
}

let active: ActiveJobState | null = null;

function post(msg: WorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer);
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'begin') {
      active = {
        job: msg.job,
        width: msg.width,
        height: msg.height,
        duration: msg.duration,
        expectedCount: msg.expectedCount,
        frameIds: [],
        frameTimes: [],
        frames: [],
      };
      return;
    }

    if (msg.type === 'frame') {
      if (!active || active.job !== msg.job) return;
      active.frameIds.push(msg.id);
      active.frameTimes.push(msg.time);
      active.frames.push(new Uint8ClampedArray(msg.buffer));
      post({ type: 'ack', job: msg.job, id: msg.id });
      return;
    }

    if (msg.type === 'solve') {
      if (!active || active.job !== msg.job) return;
      const state = active;
      active = null;

      const t0 = performance.now();
      const alignRes = alignSequence(
        state.frames,
        state.width,
        state.height,
        msg.alignEnabled,
        (done, total) => {
          post({ type: 'progress', job: state.job, phase: 'aligning', done, total });
        }
      );
      const t1 = performance.now();

      const refIndex = Math.floor(state.frames.length / 2);
      const consensus = solveConsensusPlate({
        frames: state.frames,
        frameTimes: state.frameTimes,
        duration: state.duration,
        shifts: alignRes.shifts,
        acceptedIndices: alignRes.acceptedIndices,
        w: state.width,
        h: state.height,
        refIndex,
        onProgress: (done, total) => {
          post({ type: 'progress', job: state.job, phase: 'solving', done, total });
        },
      });
      const t2 = performance.now();

      const frameBuffers = state.frames.map((f) => f.buffer as ArrayBuffer);
      const baseMapBuf = consensus.baseSourceFrameMap.buffer as ArrayBuffer;
      const confBuf = consensus.confidenceMap.buffer as ArrayBuffer;
      const uncovBuf = consensus.uncoveredMask.buffer as ArrayBuffer;
      const photoBuf = consensus.photoRgba.buffer as ArrayBuffer;

      const transfers: Transferable[] = [
        ...frameBuffers,
        baseMapBuf,
        confBuf,
        uncovBuf,
        photoBuf,
      ];

      post(
        {
          type: 'result',
          job: state.job,
          width: state.width,
          height: state.height,
          refIndex,
          frameIds: state.frameIds,
          frameTimes: state.frameTimes,
          frameBuffers,
          shifts: alignRes.shifts,
          diagnostics: alignRes.diagnostics,
          acceptedIndices: alignRes.acceptedIndices,
          alignEnabled: msg.alignEnabled && !alignRes.unreliable,
          alignUnreliable: alignRes.unreliable,
          alignMessage: alignRes.reason,
          crop: consensus.crop,
          baseSourceFrameMap: baseMapBuf,
          confidenceMap: confBuf,
          uncoveredMask: uncovBuf,
          photoRgba: photoBuf,
          stableEvidenceRatio: consensus.stableEvidenceRatio,
          uncertainPixelCount: consensus.uncertainPixelCount,
          validPixelCount: consensus.validPixelCount,
          alignMs: t1 - t0,
          solveMs: t2 - t1,
        },
        transfers
      );
      return;
    }

    if (msg.type === 'alignExtra') {
      const refArr = new Uint8ClampedArray(msg.refBuffer);
      const extraArr = new Uint8ClampedArray(msg.extraBuffer);
      const diag = alignExtraFrame(refArr, extraArr, msg.width, msg.height);
      post(
        {
          type: 'extraAligned',
          job: msg.job,
          requestId: msg.requestId,
          diagnostic: diag,
          extraBuffer: msg.extraBuffer,
        },
        [msg.extraBuffer]
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    post({ type: 'error', job: msg.job, message });
  }
};
