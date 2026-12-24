import { MAX_SELECTED_VEHICLES } from '../pipeline/detector/liveVehicles';
import { advanceOpticalTracks, type GrayFrame } from '../pipeline/tracker/opticalTracking';
import type { LiveTrack } from '../pipeline/tracker/liveProjection';
import { classGroup } from '../pipeline/tracker/matching';
import { LABELS } from '../pipeline/detector/labels';
import type { BoundingBox } from '../pipeline/types';
import { recoverBriefOpticalMisses, reconcileVehicles, type PersistentTrack } from '../pipeline/tracker/stableVehicles';
import { getIOU } from '../pipeline/tracker/matching';

// Bounded visual history for catching delayed detector results up to the playing video.
// Each bridge needs real matching pixels. No indefinite velocity-only boxes.
export const OPTICAL_INTERVAL_SEC = 0.05;
export const OPTICAL_MAX_AI_AGE_SEC = 2;
export const MAX_HISTORY = 48;
export const MAX_OVERLAY_BOXES = MAX_SELECTED_VEHICLES;

export function grayFromCanvas(canvas: HTMLCanvasElement, time: number, scratch: HTMLCanvasElement): GrayFrame | null {
  return grayFromSource(canvas, canvas.width, canvas.height, time, scratch);
}

/** Read video directly into the bounded grayscale canvas, not video → 640px
 * RGB canvas → thumbnail. Coordinates still use the model's source space. */
export function grayFromSource(source: CanvasImageSource, sourceWidth: number, sourceHeight: number, time: number, scratch: HTMLCanvasElement): GrayFrame | null {
  if (!sourceWidth || !sourceHeight) return null;
  const ratio = Math.min(1, 448 / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * ratio));
  const height = Math.max(1, Math.round(sourceHeight * ratio));
  if (scratch.width !== width) scratch.width = width;
  if (scratch.height !== height) scratch.height = height;
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const pixels = new Uint8Array(width * height);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (77 * rgba[i * 4] + 150 * rgba[i * 4 + 1] + 29 * rgba[i * 4 + 2]) >>> 8;
  return { time, width, height, sourceWidth, sourceHeight, pixels };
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
  let missed: LiveTrack[] = [];
  let lastGood = origin;
  for (const frame of history) {
    if (frame.time <= previous.time + .025 || frame.time > currentTime + .03) continue;
    const observed = advanceOpticalTracks(boxes, previous, frame);
    const seen = new Set(observed.map(box => box.id));
    // One corrupt or blurred intermediate frame must not break a long replay.
    // Try the last good pixels directly against the next frame once. No
    // predicted position is allowed to become an observation or a new ID.
    if (missed.length && frame.time - lastGood.time <= .17) {
      observed.push(...advanceOpticalTracks(missed, lastGood, frame));
    }
    missed = boxes.filter(box => !box.provisional && !seen.has(box.id))
      .map(box => ({...box, isPredicted: true}));
    lastGood = previous;
    boxes = observed;
    if (!boxes.length && !missed.length) return [];
    previous = frame;
  }
  // Exact sampled geometry is allowed briefly; after that it needs current pixel evidence.
  return currentTime - previous.time <= .22 ? boxes : [];
}


/** Reconcile detector results only with independently pixel-matched boxes on
 * the same frame. A missed detector frame must not erase a real vehicle that
 * optical tracking is still following. Each camera owns its own identity map. */
export function correctMonitorTracks(existing: readonly PersistentTrack[], candidates: readonly LiveTrack[],
  detectedAt: number, currentTime: number, nextId: number, assignments: ReadonlyMap<number,number>) {
  const result = reconcileVehicles(existing.filter(t => !t.provisional), candidates.filter(t => !t.provisional),
    currentTime, nextId, assignments, detectedAt);
  const confirmed = result.tracks;
  const provisional: PersistentTrack[] = candidates.filter(t=>t.provisional && !t.isPredicted &&
    !confirmed.some(old=>getIOU(old,t) >= .55)).map(t=>({
    ...t,lastDetectedAt:detectedAt,lastOpticalAt:currentTime,speedKmh:null,speedIsEstimate:true
  }));
  return { ...result, tracks: [...confirmed,...provisional] };
}

/** A short display-only bridge withstands one optical miss; provisional
 * boxes never get prediction-only extensions. All retained tracks still
 * expire individually from their last genuine detector observation. */
export function advanceMonitorTracks(tracks: readonly PersistentTrack[], previous: GrayFrame, current: GrayFrame) {
  const recent = tracks.filter(t=>current.time-t.lastDetectedAt<=OPTICAL_MAX_AI_AGE_SEC);
  const observed = advanceOpticalTracks(recent,previous,current);
  const retained = recoverBriefOpticalMisses(recent.filter(t=>!t.provisional),
    observed.filter(t=>!t.provisional),previous.time,current.time,current.sourceWidth,current.sourceHeight);
  return [...retained,...observed.filter(t=>t.provisional)];
}
