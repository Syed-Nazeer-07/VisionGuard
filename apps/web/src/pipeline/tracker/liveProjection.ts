/**
 * Display-time projection for continuously playing video.
 * Inference can be much slower than the browser's paint rate; these helpers
 * are intentionally stateless and NEVER turn stale detections into fake boxes.
 */
export interface LiveTrack {
  id: number;
  className: string;
  confidence: number;
  x: number; // center X in ORIGINAL video pixels
  y: number; // center Y in ORIGINAL video pixels
  w: number;
  h: number;
  vx: number; // image motion, source px / media-second
  vy: number;
  motionPxPerSec: number | null;
  /** Bridged optical miss; never new incident evidence. */
  isPredicted?: boolean;
  /** A low-score detection was associated one-to-one with a previously confirmed track. */
  associationConfirmed?: boolean;
  sourceTrackId?: number;
  lastDetectedAt?: number;
  /** A primary but not yet confirmed detection; display only, no persistent ID or speed. */
  provisional?: boolean;
  speedKmh?: number | null;
  /** Known on every source; `speedKmh` only where the road has been measured. */
  motion?: 'moving' | 'stopped' | null;
  /** Last real optical observation; predictions must not refresh it. */
  lastOpticalAt?: number;
  /** Strong image evidence of a distinct freight cab/trailer, not just YOLO class confidence. */
  /** Original YOLO bus/truck evidence, not a colour-based guess. */
  classScores?: { bus: number; truck: number };
}

// When the optical pipeline stalls, expire old boxes quickly instead of
// painting them over unrelated background after a vehicle has departed.
export const MAX_TRACK_AGE_SEC = 0.22;
export const MAX_PROJECTION_SEC = 0.17;
export const MAX_PREDICTION_BRIDGE_SEC = 0.17;
/**
 * A confidently optical-matched, slow-moving vehicle can tolerate one extra
 * missed feature sample before its box vanishes. Fast vehicles, prediction-only
 * bridges and raw detector frames retain the strict 220ms expiration.
 *
 * A short conditional grace interval reduces on/off blinking without extending
 * unverified geometry over empty road or at the image boundary.
 */
export const OPTICALLY_CONFIRMED_SLOW_TRACK_AGE_SEC = 0.34;
export function allowedOverlayAge(track: LiveTrack, observedTime: number): number {
  if (track.isPredicted || track.lastOpticalAt === undefined ||
      !Number.isFinite(track.lastOpticalAt) ||
      Math.abs(track.lastOpticalAt - observedTime) > 0.025) {
    return MAX_TRACK_AGE_SEC;
  }
  const relativeSpeedPerSecond =
    Math.hypot(track.vx, track.vy) / Math.max(8, Math.min(track.w, track.h));
  return relativeSpeedPerSecond <= 1.2
    ? OPTICALLY_CONFIRMED_SLOW_TRACK_AGE_SEC : MAX_TRACK_AGE_SEC;
}

/** Prevent late asynchronous inference responses from wiping fresh evidence. */
export function hasFreshOpticalObservation(
  observedTime: number | undefined | null, currentMediaTime: number,
): boolean {
  if (observedTime == null || !Number.isFinite(currentMediaTime)) return false;
  const age = currentMediaTime - observedTime;
  return Number.isFinite(age) && age >= -0.065 && age <= MAX_TRACK_AGE_SEC;
}

/** Shared edge-exit policy for optical updates, predictions and canvas paint.
 * Do not retain a box once its observed motion is carrying it off-screen. */
export function hasExitedVideoFrame(
  track: Pick<LiveTrack, 'x' | 'y' | 'w' | 'h' | 'vx' | 'vy'>,
  frameWidth: number,
  frameHeight: number,
): boolean {
  const { x, y, w, h, vx, vy } = track;
  if (![x, y, w, h, vx, vy, frameWidth, frameHeight].every(Number.isFinite) ||
      w <= 0 || h <= 0 || frameWidth <= 0 || frameHeight <= 0) return true;
  const left = x - w / 2, top = y - h / 2;
  const right = x + w / 2, bottom = y + h / 2;
  const visibleW = Math.max(0, Math.min(right, frameWidth) - Math.max(left, 0));
  const visibleH = Math.max(0, Math.min(bottom, frameHeight) - Math.max(top, 0));
  if (x < 0 || x > frameWidth || y < 0 || y > frameHeight ||
      visibleW * visibleH < w * h * 0.60) return true;
  // The box may still be mostly visible just as the vehicle reaches an edge.
  // When the *measured direction* points outwards, stop drawing immediately.
  const margin = Math.min(8, Math.max(2, Math.min(w, h) * 0.08));
  return (right >= frameWidth - margin && vx > 8) ||
    (left <= margin && vx < -8) ||
    (bottom >= frameHeight - margin && vy > 8) ||
    (top <= margin && vy < -8);
}

export function projectLiveTracks(
  tracks: readonly LiveTrack[],
  observedTime: number,
  mediaTime: number,
  frameWidth: number,
  frameHeight: number,
): LiveTrack[] {
  const age = mediaTime - observedTime;
  if (
    !Number.isFinite(age) || age < -0.065 || age > OPTICALLY_CONFIRMED_SLOW_TRACK_AGE_SEC ||
    frameWidth <= 0 || frameHeight <= 0
  ) return [];

  return tracks.flatMap((track) => {
    if (![track.x, track.y, track.w, track.h, track.vx, track.vy, track.confidence].every(Number.isFinite) ||
        track.confidence > 1 ||
        age > allowedOverlayAge(track, observedTime)) return [];
    const twoWheeler = track.className === 'motorcycle' || track.className === 'bicycle';
    const minimumSize = twoWheeler ? 4 : 6;
    const minimumConfidence = track.className === 'motorcycle' ? .28 :
      track.className === 'bicycle' ? .33 : track.associationConfirmed ? .20 : .42;
    if (track.w < minimumSize || track.h < minimumSize ||
        track.confidence < minimumConfidence) return [];
    if (track.isPredicted && (track.lastOpticalAt === undefined ||
        !Number.isFinite(track.lastOpticalAt) ||
        mediaTime - track.lastOpticalAt < -0.065 ||
        mediaTime - track.lastOpticalAt > MAX_PREDICTION_BRIDGE_SEC)) return [];

    // Predict only briefly between consecutive real detector observations.
    // Never grow boxes indefinitely during a stalled inference.
    const dt = Math.max(0, Math.min(age, MAX_PROJECTION_SEC));
    const cx = track.x + track.vx * dt;
    const cy = track.y + track.vy * dt;
    const projected = { ...track, x: cx, y: cy };
    if (hasExitedVideoFrame(projected, frameWidth, frameHeight)) return [];
    return [projected];
  });
}

export function calculateMotion(
  previous: { x: number; y: number; h: number; time: number; vx: number; vy: number } | undefined,
  current: { x: number; y: number; h: number },
  mediaTime: number,
): { vx: number; vy: number; motionPxPerSec: number | null } {
  if (!previous || ![previous.x, previous.y, previous.h, previous.time, previous.vx,
    previous.vy, current.x, current.y, current.h, mediaTime].every(Number.isFinite) ||
    previous.h <= 0 || current.h <= 0) return { vx: 0, vy: 0, motionPxPerSec: null };
  const elapsed = mediaTime - previous.time;
  if (elapsed < 0.035 || elapsed > 1.5) return { vx: 0, vy: 0, motionPxPerSec: null };
  const vxMeasured = (current.x - previous.x) / elapsed;
  // These velocities move the BOX CENTER, not the road contact point.
  // Ground-plane speed is calculated separately from the bottom-center.
  const vyMeasured = (current.y - previous.y) / elapsed;
  // Smooth noisy detections rather than jittering the box and speed label.
  const vx = previous.vx * 0.40 + vxMeasured * 0.60;
  const vy = previous.vy * 0.40 + vyMeasured * 0.60;
  const magnitude = Math.hypot(vx, vy);
  if (!Number.isFinite(magnitude) || magnitude > 5000) return { vx: 0, vy: 0, motionPxPerSec: null };
  return { vx, vy, motionPxPerSec: magnitude };
}
