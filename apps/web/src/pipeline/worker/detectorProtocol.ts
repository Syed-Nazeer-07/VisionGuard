import type { BoundingBox } from '../types';
import type { LiveTrack } from '../tracker/liveProjection';

export type DetectorProvider = 'auto' | 'wasm';
export type DetectorStartup = {
  downloadMs: number;
  modelBytes: number;
  adapterMs: number;
  runtimeImportMs: number;
  sessionMs: number;
  validationMs: number;
  wasmThreads?: number;
  adapter?: { vendor?: string; architecture?: string; device?: string; description?: string };
};

export type DetectorFrame = {
  type: 'frame';
  bitmap: ImageBitmap;
  mediaTime: number;
  generation: number;
  sourceWidth: number;
  sourceHeight: number;
  requestId: number;
  /** Optional isolated monitor slot, 0–3. Omitted for existing Live analysis. */
  streamId?: number;
  preview?: boolean;
  tiled?: boolean;
  /** Enhanced detail permits one additional localized model pass on the same image. */
  detail?: boolean;
  diagnostics?: boolean;
};

export type DetectorRequest =
  | { type: 'init'; modelPath: string; provider?: DetectorProvider }
  | { type: 'reset'; streamId?: number }
  | DetectorFrame;

export type DetectorEvent =
  | { type: 'loading'; stage: 'downloading' | 'initializing' }
  | { type: 'progress'; receivedBytes: number; totalBytes: number | null }
  | { type: 'cache-hit'; modelBytes: number }
  | { type: 'ready'; provider: string; fallbackReason?: string; startup: DetectorStartup }
  | {
      type: 'result'; requestId: number; generation: number; mediaTime: number; tracks: LiveTrack[];
      detectionCount: number; inferenceMs: number; provider: string; detections?: BoundingBox[];
      /** Includes weak boxes that may only sustain an existing vehicle. */
      candidates?: BoundingBox[];
      preprocessMs: number; modelRunMs: number; postprocessMs: number;
    }
  | { type: 'skipped'; requestId: number; generation: number }
  | { type: 'error'; requestId: number; generation: number; message: string };
