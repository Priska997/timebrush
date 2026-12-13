import type { FrameAlignmentResult } from './align.ts';
import type { CropRect, Shift2D } from './maps.ts';

export type WorkerRequest =
  | {
      type: 'begin';
      job: number;
      width: number;
      height: number;
      duration: number;
      expectedCount: number;
    }
  | {
      type: 'frame';
      job: number;
      id: number;
      time: number;
      buffer: ArrayBuffer;
    }
  | {
      type: 'solve';
      job: number;
      alignEnabled: boolean;
    }
  | {
      type: 'alignExtra';
      job: number;
      requestId: number;
      width: number;
      height: number;
      refBuffer: ArrayBuffer;
      extraBuffer: ArrayBuffer;
    };

export type WorkerResponse =
  | {
      type: 'ack';
      job: number;
      id: number;
    }
  | {
      type: 'progress';
      job: number;
      phase: 'aligning' | 'solving';
      done: number;
      total: number;
    }
  | {
      type: 'result';
      job: number;
      width: number;
      height: number;
      refIndex: number;
      frameIds: number[];
      frameTimes: number[];
      frameBuffers: ArrayBuffer[];
      shifts: Shift2D[];
      diagnostics: FrameAlignmentResult[];
      acceptedIndices: number[];
      alignEnabled: boolean;
      alignUnreliable: boolean;
      alignMessage: string | null;
      crop: CropRect;
      baseSourceFrameMap: ArrayBuffer;
      confidenceMap: ArrayBuffer;
      uncoveredMask: ArrayBuffer;
      photoRgba: ArrayBuffer;
      stableEvidenceRatio: number;
      uncertainPixelCount: number;
      validPixelCount: number;
      alignMs: number;
      solveMs: number;
    }
  | {
      type: 'extraAligned';
      job: number;
      requestId: number;
      diagnostic: FrameAlignmentResult;
      extraBuffer: ArrayBuffer;
    }
  | {
      type: 'error';
      job: number;
      message: string;
    };
