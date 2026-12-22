import { advanceOpticalTracks, type GrayFrame } from '../pipeline/tracker/opticalTracking';
import type { LiveTrack } from '../pipeline/tracker/liveProjection';
import { classGroup } from '../pipeline/tracker/matching';
import { LABELS } from '../pipeline/detector/labels';
import type { BoundingBox } from '../pipeline/types';

// Bounded visual history for catching delayed detector results up to the playing video.
// Each bridge needs real matching pixels. No indefinite velocity-only boxes.
export const OPTICAL_INTERVAL_SEC = 0.05;
export const OPTICAL_MAX_AI_AGE_SEC = 2;
export const MAX_HISTORY = 48;
export const MAX_OVERLAY_BOXES = 80;

export function grayFromCanvas(canvas: HTMLCanvasElement, time: number, scratch: HTMLCanvasElement): GrayFrame | null {
  if (!canvas.width || !canvas.height) return null;
  const ratio = Math.min(1, 448 / Math.max(canvas.width, canvas.height));
  const width = Math.max(1, Math.round(canvas.width * ratio));
  const height = Math.max(1, Math.round(canvas.height * ratio));
  if (scratch.width !== width) scratch.width = width;
  if (scratch.height !== height) scratch.height = height;
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(canvas, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const pixels = new Uint8Array(width * height);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (77 * rgba[i * 4] + 150 * rgba[i * 4 + 1] + 29 * rgba[i * 4 + 2]) >>> 8;
  return { time, width, height, sourceWidth: canvas.width, sourceHeight: canvas.height, pixels };
}

function overlap(a: Pick<LiveTrack, 'x'|'y'|'w'|'h'>, b: BoundingBox) {
  const w = Math.max(0, Math.min(a.x + a.w/2, b.x + b.w/2) - Math.max(a.x - a.w/2, b.x - b.w/2));
  const h = Math.max(0, Math.min(a.y + a.h/2, b.y + b.h/2) - Math.max(a.y - a.h/2, b.y - b.h/2));
  return w*h / Math.max(1, a.w*a.h + b.w*b.h - w*h);
}

/** Unconfirmed detections also get actual boxes, but never invented persistent IDs. */
export function monitorBoxes(tracks: readonly LiveTrack[], detections: readonly BoundingBox[]): LiveTrack[] {
  const confirmed = tracks.filter(t => !t.isPredicted);
  // A raw weak bike/person ambiguity needs repeat evidence from the
  // associator. Do not expose those rejected tentative objects as boxes.
  const raw = detections.filter(b => b.prob >= (b.classId === 3 ? .36 : b.classId === 1 ? .41 : .43) &&
      !confirmed.some(t => (t.className === 'bus/truck' ? classGroup(b.classId) === 2 : classGroup(LABELS.indexOf(t.className)) === classGroup(b.classId)) && overlap(t, b) >= .55))
    .map((b, i) => ({ id: -(i + 1), x:b.x, y:b.y, w:b.w, h:b.h, className:b.className,
      confidence:b.prob, vx:0, vy:0, motionPxPerSec:null, provisional:true, classScores:b.classScores }));
  return [...confirmed, ...raw].sort((a,b) => b.confidence - a.confidence).slice(0, MAX_OVERLAY_BOXES);
}

export function bridgeMonitorBoxes(boxes: LiveTrack[], origin: GrayFrame, history: readonly GrayFrame[], currentTime: number) {
  if (currentTime - origin.time > OPTICAL_MAX_AI_AGE_SEC || currentTime < origin.time - .03) return [];
  let previous = origin;
  for (const frame of history) {
    if (frame.time <= previous.time + .025 || frame.time > currentTime + .03) continue;
    boxes = advanceOpticalTracks(boxes, previous, frame);
    if (!boxes.length) return [];
    previous = frame;
  }
  // Exact sampled geometry is allowed briefly; after that it needs current pixel evidence.
  return currentTime - previous.time <= .22 ? boxes : [];
}
