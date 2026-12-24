import { hasExitedVideoFrame, type LiveTrack } from './liveProjection';
import { assignNearby, getIOU } from './matching';

export interface PersistentTrack extends LiveTrack {
  lastDetectedAt: number;
  speedKmh: number | null;
  speedIsEstimate: boolean;
  classVotes?: Record<string, number>;
  pendingClass?: string;
  /** Most recent frame with a reliable visual match (not a predicted position). */
  lastOpticalAt?: number;
  /** Short-lived prediction is display-only and must not drive measured speed. */
  isPredicted?: boolean;
}
export interface TrajectoryPoint { time: number; x: number; y: number; width?: number }
export interface SpeedHistory {
  points: TrajectoryPoint[];
  smoothedKmh: number | null;
  /** Assumed physical width is class-dependent; do not mix incompatible scales. */
  scaleClass?: string;
}
const PHYSICAL_WIDTH_METERS: Record<string, number> = {
  bicycle: 0.65,
  motorcycle: 0.80,
  car: 1.82,
  bus: 2.55,
  truck: 2.50,
  train: 2.85,
  'bus/truck': 2.55,
};
function classFamily(value: string): string {
  if (value === 'bicycle' || value === 'motorcycle') return 'two-wheeler';
  return ['car', 'bus', 'truck', 'bus/truck'].includes(value) ? 'motor-vehicle' : value;
}
function finiteTrack(t: LiveTrack) {
  const minimum = t.className === 'motorcycle' || t.className === 'bicycle' ? 3 : 5;
  return [t.x, t.y, t.w, t.h].every(Number.isFinite) && t.w > minimum && t.h > minimum;
}
function compatibility(a: LiveTrack, b: LiveTrack) {
  if (classFamily(a.className) !== classFamily(b.className)) return -1;
  const sizeRatio = Math.max(a.w / b.w, b.w / a.w, a.h / b.h, b.h / a.h);
  if (!Number.isFinite(sizeRatio) || sizeRatio > 2.1) return -1;
  const iou = getIOU(a, b);
  if (classFamily(a.className) === 'two-wheeler' && a.className !== b.className && iou < .65) return -1;
  const distance = Math.hypot(a.x - b.x, a.y - b.y);
  const allowed = Math.max(9, Math.min(a.w + b.w, a.h + b.h) * .34);
  if (iou < .17 && distance > allowed) return -1;
  return iou * 3 - distance / Math.max(10, (a.w + a.h) / 2) - (sizeRatio - 1) * .3;
}

function overlapsDuplicate(a: LiveTrack, b: LiveTrack, sameClassThreshold: number) {
  const family = classFamily(a.className);
  if (family !== classFamily(b.className)) return false;
  const threshold = family === 'two-wheeler' && a.className !== b.className ? .72 : sameClassThreshold;
  return getIOU(a, b) > threshold;
}


/**
 * Derive a heavy-vehicle label from actual YOLO bus/truck scores, averaged
 * over successive sightings. Never infer TRUCK from cargo colour, and never
 * claim a decisive BUS/TRUCK classification when scores are too close.
 */
export function chooseHeavyVehicleLabel(
  scores: { bus: number; truck: number },
  previous?: { className: string; classVotes?: Record<string, number>; confidence: number }
): { label: string; votes: Record<string, number> } {
  const previousBus = previous?.classVotes?.bus ??
    (previous?.className === 'bus' ? previous.confidence : 0);
  const previousTruck = previous?.classVotes?.truck ??
    (previous?.className === 'truck' ? previous.confidence : 0);
  const bus = Math.max(0, previousBus * .65 + (Number.isFinite(scores.bus) ? scores.bus : 0));
  const truck = Math.max(0, previousTruck * .65 + (Number.isFinite(scores.truck) ? scores.truck : 0));
  const confidentBus = bus >= .35 && bus >= truck * 1.55 && bus - truck >= .24;
  const confidentTruck = truck >= .35 && truck >= bus * 1.55 && truck - bus >= .24;
  const label = confidentBus ? 'bus' : confidentTruck ? 'truck' :
    (previous?.className === 'bus' || previous?.className === 'truck')
      ? previous.className : 'bus/truck';
  return { label, votes: { bus, truck } };
}

/**
 * Match YOLO's newly detected vehicles to the optically tracked objects
 * already visible on the SAME display frame, never to 1-second-old boxes.
 * Component-wise one-to-one matching prevents two nearby cars taking the same ID.
 */
export function reconcileVehicles(
  existing: readonly PersistentTrack[],
  candidates: readonly LiveTrack[],
  mediaTime: number,
  nextId: number,
  knownSourceIds: ReadonlyMap<number, number> = new Map(),
  captureTime = mediaTime,
): { tracks: PersistentTrack[]; nextId: number; sourceAssignments: Map<number, number> } {
  // Predicted boxes are display-only and must never be interpreted as a
  // fresh YOLO/optical observation during identity reconciliation. Otherwise
  // their extrapolated road positions can overwrite real vehicle locations.
  // One detector identity must not update two persistent vehicles. If a
  // frame carries conflicting copies of an ID, preserve existing real
  // optical observations rather than promote either ambiguous candidate.
  const counts = new Map<number, number>();
  for (const candidate of candidates) counts.set(candidate.id, (counts.get(candidate.id) ?? 0) + 1);
  const viable = candidates.filter(track => counts.get(track.id) === 1 &&
    // The separate two-wheeler associator intentionally allocates negative
    // source IDs, disjoint from ByteTracker's positive IDs. Only the final
    // persistent IDs must be positive; do not discard valid motorcycles.
    Number.isSafeInteger(track.id) &&
    (track.id >= 0 || classFamily(track.className) === 'two-wheeler') &&
    Number.isFinite(track.confidence) && track.confidence >= 0 && track.confidence <= 1 &&
    finiteTrack(track) && !track.isPredicted);
  const invalid = Math.min(existing.length, viable.length) + 1;
  const costs = existing.map(old => viable.map(candidate => {
    if (Math.abs(old.x-candidate.x) > Math.max(9, old.w+candidate.w) ||
        Math.abs(old.y-candidate.y) > Math.max(9, old.h+candidate.h)) return invalid;
    const score = compatibility(old, candidate);
    if (score <= -1) return invalid;
    // A previous detector ID breaks close ties, never overrides geometry.
    const bonus = knownSourceIds.get(candidate.id) === old.id ? .2 : 0;
    return (3.2 - score - bonus) / 4.2;
  }));
  const usedOld = new Set<number>();
  const usedNew = new Set<number>();
  const assigned: PersistentTrack[] = [];
  const sourceAssignments = new Map<number, number>();
  for (const [previous, current] of assignNearby(costs, invalid)) {
    if (usedOld.has(previous) || usedNew.has(current)) continue;
    const before = existing[previous];
    const after = viable[current];
    usedOld.add(previous);
    usedNew.add(current);
    sourceAssignments.set(after.id, before.id);
    // A gradual correction avoids the huge visual leap when YOLO finally
    // finishes the frame that optical flow has already advanced through.
    const displacement = Math.hypot(before.x-after.x, before.y-after.y);
    const correction = before.isPredicted ? 1 :
      displacement > Math.min(after.w,after.h)*.12 ? .9 : .65;
    const mix = (x: number, y: number) => x + correction * (y - x);
    // Correct moderate detector-confirmed size changes promptly, while
    // retaining the original conservative limit for extreme box jumps.
    const observedScale = Math.max(after.w / before.w, before.w / after.w,
      after.h / before.h, before.h / after.h);
    const smoothSize = (oldValue: number, observed: number) => {
      if (observedScale <= 1.5) return oldValue + .65 * (observed - oldValue);
      if (before.className !== after.className && !after.associationConfirmed) {
        return oldValue + .06 * (observed-oldValue);
      }
      const bounded = Math.max(oldValue * .66, Math.min(oldValue * 1.5, observed));
      return oldValue + .72 * (bounded - oldValue);
    };
    // For buses/trucks, smooth the actual class probabilities instead of
    // inventing a label from the colour of a vehicle's roof or trailer.
    const isHeavy = after.classScores && ['bus', 'truck', 'bus/truck'].includes(before.className);
    const heavy = isHeavy ? chooseHeavyVehicleLabel(after.classScores!, before) : null;
    const oldVotes = before.classVotes ?? { [before.className]: before.confidence * 2 };
    const simpleVotes = Object.fromEntries(Object.entries(oldVotes).map(([key, value]) => [key, value * .84]));
    simpleVotes[after.className] = (simpleVotes[after.className] ?? 0) + after.confidence;
    const votes = heavy?.votes ?? simpleVotes;
    const winner = heavy?.label ??
      Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0];
    // Require support from consecutive classifications before changing a
    // visible label. Ambiguous initial heavy labels may resolve immediately.
    const pendingClass = before.className !== 'bus/truck' && winner !== before.className &&
      before.pendingClass !== winner ? winner : undefined;
    const label = pendingClass ? before.className : winner;
    assigned.push({
      ...after,
      pendingClass,
      id: before.id,
      sourceTrackId: after.id,
      className: label,
      classVotes: votes,
      x: mix(before.x, after.x),
      y: mix(before.y, after.y),
      w: smoothSize(before.w, after.w),
      h: smoothSize(before.h, after.h),
      vx: before.isPredicted ? after.vx : before.vx,
      vy: before.isPredicted ? after.vy : before.vy,
      speedKmh: before.speedKmh,
      speedIsEstimate: true,
      lastOpticalAt: mediaTime,
      isPredicted: false,
      lastDetectedAt: captureTime
    });
  }
  const inUse = new Set(assigned.map(track => track.id));
  viable.forEach((candidate, index) => {
    if (usedNew.has(index) || candidate.isPredicted) return;
    // A predicted-only box cannot establish a fresh vehicle ID.
    // Avoid duplicated boxes for the same vehicle.
    if (assigned.some(track => overlapsDuplicate(track, candidate, .65))) return;
    // If optical tracking temporarily lost this car, reuse the ID that the
    // persistent detector assigned it earlier rather than creating a new tag.
    const remembered = knownSourceIds.get(candidate.id);
    const persistentId = remembered !== undefined && !inUse.has(remembered)
      ? remembered : nextId++;
    inUse.add(persistentId);
    sourceAssignments.set(candidate.id, persistentId);
    assigned.push({
      ...candidate,
      id: persistentId,
      sourceTrackId: candidate.id,
      speedKmh: null,
      speedIsEstimate: true,
      className: candidate.classScores
        ? chooseHeavyVehicleLabel(candidate.classScores).label : candidate.className,
      classVotes: candidate.classScores
        ? chooseHeavyVehicleLabel(candidate.classScores).votes
        : { [candidate.className]: candidate.confidence * 2 },
      lastOpticalAt: mediaTime,
      isPredicted: false,
      lastDetectedAt: captureTime
    });
  });
  // Keep a missed YOLO track only if fresh optical evidence still sees it.
  // Predicted-only boxes are a brief rendering bridge, NOT reliable evidence
  // that a vehicle remains on screen after another YOLO detector miss.
  existing.forEach((old, index) => {
    if (usedOld.has(index) || old.isPredicted ||
        mediaTime - (old.lastOpticalAt ?? old.lastDetectedAt) > 0.38 ||
        mediaTime - old.lastDetectedAt > 1.7 ||
        assigned.some(track => track.id === old.id)) return;
    if (assigned.some(track => overlapsDuplicate(track, old, .65))) return;
    assigned.push(old);
  });
  return { tracks: assigned, nextId, sourceAssignments };
}

/**
 * Approximate ONLY: no image-only algorithm knows absolute road distances
 * without camera geometry or a trusted reference measurement. Typical vehicle
 * widths provide a rough scale, not certified km/h. Stationary checks use a
 * half-second trajectory and treat subpixel tracking noise as zero.
 */
export function updateScreenSpeed(
  history: SpeedHistory,
  track: LiveTrack,
  mediaTime: number
): { history: SpeedHistory; kmh: number | null } {
  if (track.isPredicted || !Number.isFinite(mediaTime) || mediaTime < 0 || !finiteTrack(track)) {
    return { history, kmh: null };
  }
  const point = { time: mediaTime, x: track.x, y: track.y + track.h / 2, width: track.w };
  const scaleClass = track.className;
  if (!Object.hasOwn(PHYSICAL_WIDTH_METERS, scaleClass)) {
    return { history: { points: [], smoothedKmh: null }, kmh: null };
  }
  const previousPoint = history.points[history.points.length - 1];
  if (previousPoint && (mediaTime < previousPoint.time ||
      mediaTime - previousPoint.time > 2.4 ||
      (mediaTime - previousPoint.time > .25 &&
        Math.hypot(point.x-previousPoint.x, point.y-previousPoint.y) > 2.5 * track.w) ||
      (history.scaleClass !== undefined && history.scaleClass !== scaleClass))) {
    return { history: { points: [point], smoothedKmh: null, scaleClass }, kmh: null };
  }
  // Detector correction and optical sampling can refer to the same decoded
  // frame. Never recompute motion from a changed box at an unchanged time.
  if (previousPoint && mediaTime - previousPoint.time <= .035) {
    return { history, kmh: history.smoothedKmh };
  }
  // Slow CPU/WASM inference can leave >1s between real observations.
  // Keep a bounded two-second trajectory for a *coarse optical estimate*,
  // but never reuse a reading once the last actual sample has become stale.
  const points = history.points.filter(p =>
    mediaTime - p.time <= 2.4 && p.time <= mediaTime
  );
  const previousEstimate = points.length ? history.smoothedKmh : null;
  points.push(point);
  while(points.length>32) points.shift();
  const minAge = .50;
  const past = points.find(p => mediaTime - p.time >= minAge);
  if (!past) return { history: { points, smoothedKmh: previousEstimate, scaleClass }, kmh: previousEstimate };
  const elapsed = mediaTime - past.time;
  const dx = track.x - past.x;
  const dy = track.y + track.h / 2 - past.y;
  const relativeTravel = Math.hypot(dx, dy) / Math.max(8, track.w);
  // A tenth of the car width in ~0.5 seconds is often matching jitter rather
  // than real motion. Set known stationary cars to exactly zero.
  if (relativeTravel < .07) {
    const next = previousEstimate === null ? 0 : Math.max(0, previousEstimate * .4);
    const kmh = next < 2 ? 0 : next;
    return { history: { points, smoothedKmh: kmh, scaleClass }, kmh };
  }
  const assumedWidth = PHYSICAL_WIDTH_METERS[scaleClass];
  const widths = points.map(p=>p.width??track.w).sort((a,b)=>a-b);
  const metersPerPixel = assumedWidth / Math.max(8,widths[Math.floor(widths.length/2)]);
  // Vertical component is foreshortened in typical elevated roadside footage.
  // This factor is a heuristic only. It MUST be labeled as estimated, not exact.
  // Median directional velocity across separated observations resists a noisy
  // endpoint or one optical correction. It remains a rough scale heuristic.
  const horizontal:number[]=[],vertical:number[]=[];
  for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++){
    const dt=points[j].time-points[i].time;
    if(dt<.35)continue;
    horizontal.push((points[j].x-points[i].x)/dt);
    vertical.push((points[j].y-points[i].y)/dt);
  }
  const median=(values:number[])=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
  const groundPixelPerSecond = horizontal.length ? Math.hypot(median(horizontal),median(vertical)*2) : Math.hypot(dx,dy*2)/elapsed;
  const estimate = 3.6 * metersPerPixel * groundPixelPerSecond;
  if (!Number.isFinite(estimate) || estimate > 160) {
    return { history: { points: [point], smoothedKmh: null, scaleClass }, kmh: null };
  }
  const next = previousEstimate === null ? estimate : previousEstimate * .75 + estimate * .25;
  return { history: { points, smoothedKmh: next, scaleClass }, kmh: next };
}

/**
 * A single failed optical match is NOT evidence that a vehicle disappeared.
 * Bridge at most 0.17s (roughly two optical samples). A longer ghost
 * after the last actual pixel match causes boxes to linger at scene exits.
 * Never reuse a predicted point for speed or incident detection.
 */
export function recoverBriefOpticalMisses(
  previous: readonly PersistentTrack[],
  observed: readonly PersistentTrack[],
  previousTime: number,
  mediaTime: number,
  frameWidth: number,
  frameHeight: number,
): PersistentTrack[] {
  // Never let a caller accidentally turn predicted geometry into a new
  // optical confirmation. Only actual image-matched tracks enter this list.
  const result: PersistentTrack[] = observed
    .filter(track => !track.isPredicted)
    .map(track => ({ ...track, lastOpticalAt: mediaTime, isPredicted: false }));
  const present = new Set(result.map(t => t.id));
  const elapsed = mediaTime - previousTime;
  if (!(elapsed > 0 && elapsed <= .25)) return result;
  for (const track of previous) {
    if (present.has(track.id)) continue;
    if (track.provisional) continue;
    const sinceReliable = mediaTime - (track.lastOpticalAt ?? track.lastDetectedAt);
    const exiting = (track.vy > 0 && track.y + track.h * .75 >= frameHeight) ||
      (track.vy < 0 && track.y < track.h * .75) ||
      (track.vx > 0 && track.x + track.w * .75 >= frameWidth) ||
      (track.vx < 0 && track.x < track.w * .75);
    if (exiting || sinceReliable < 0 || sinceReliable > .17) continue;
    const velocityLimit = Math.max(110, Math.max(track.w, track.h) * 2.5);
    const rawSpeed = Math.hypot(track.vx, track.vy);
    const scale = rawSpeed > velocityLimit ? velocityLimit / rawSpeed : 1;
    const cx = track.x + track.vx * scale * elapsed;
    const cy = track.y + track.vy * scale * elapsed;
    const predicted = { ...track, x: cx, y: cy, isPredicted: true };
    if (hasExitedVideoFrame(predicted, frameWidth, frameHeight)) continue;
    result.push(predicted);
  }
  return result;
}
