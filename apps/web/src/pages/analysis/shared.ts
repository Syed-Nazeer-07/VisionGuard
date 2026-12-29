import { isPrimaryVehicle } from '../../pipeline/detector/liveVehicles';
import type { BoundingBox } from '../../pipeline/types';
import type { PersistentTrack } from '../../pipeline/tracker/stableVehicles';
import type { LiveTrack } from '../../pipeline/tracker/liveProjection';

// A separate, public HTTPS model host (for example R2) avoids Pages' 25 MiB
// per-asset limit. A local model remains convenient during development.
export const MIN_CAPTURE_INTERVAL = 0.065;
export const MAX_CAPTURE_WIDTH = 640;
export const WORKER_TIMEOUT_MS = 20_000;

export type DetectorState = 'idle' | 'downloading' | 'initializing' | 'ready' | 'error';
export type StreamHealth = 'idle' | 'connecting' | 'playing' | 'buffering' | 'reconnecting' | 'ended' | 'error';
export const STREAM_STALL_MS = 15_000;
export const BROWSER_CAMERA_SOURCE = 'visionguard:browser-camera';
export const BROWSER_TAB_SOURCE = 'visionguard:shared-browser-tab';

export const SAMPLE_URL = '/imagery/motorway-sample.mp4';
export const SAMPLE_NAME = 'Sample · A40 motorway';

export type Observation = { time: number; tracks: LiveTrack[] };
export const asVehicles = (tracks: LiveTrack[], time: number): PersistentTrack[] => tracks.map(track => ({
  ...track, speedKmh: track.speedKmh ?? null, speedIsEstimate: true, lastDetectedAt: track.lastDetectedAt ?? time
}));
export const stillBoxes = (boxes: readonly BoundingBox[]): LiveTrack[] => boxes.filter(isPrimaryVehicle).map((box, i) => ({
  id: i + 1, className: box.className, confidence: box.prob, x: box.x, y: box.y, w: box.w, h: box.h,
  vx: 0, vy: 0, motionPxPerSec: null
}));
