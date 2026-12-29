import type { BoundingBox } from '../types';
import { isPrimaryVehicle } from '../detector/liveVehicles';
import type { LiveTrack } from './liveProjection';
import { roadKmh, type Road } from './roadPlane';

/**
 * One tracker per video feed. It alone owns every vehicle's identity, box,
 * type and speed. Detections arrive at their own media time; boxesAt() answers
 * for any display time by interpolating between sightings, or by carrying the
 * last motion forward for a fraction of a second.
 */

type Key = { t: number; x: number; y: number; w: number; h: number };

type Track = {
  id: number;
  keys: Key[];
  born: number;
  seen: number;
  vx: number;
  vy: number;
  hits: number;
  confirmed: boolean;
  /** Seen at least once above the normal threshold. */
  strong: boolean;
  /** How many sightings were above the normal threshold. */
  clear: number;
  /** A lorry or a bus. */
  heavy: boolean;
  confidence: number;
  votes: Record<string, number>;
  speed: number | null;
  moving: boolean | null;
  speedAt: number;
};

const HISTORY_SEC = 4;
// How long a box is drawn past its last sighting. A guess that runs longer has
// usually slid off its vehicle, above all at night. The track itself is kept, so
// the vehicle has the same identity when it is seen again.
const HOLD_SEC = .4;
// Dark or distant vehicles often score just under the normal threshold. One may
// start a hidden track, which is shown only if it is seen three times and moves.
const WEAK_START = .28;
// A sighting waits this long for a second one; detail passes alternate sides.
const PENDING_SEC = 1.5;
const family = (classId: number) => classId === 1 || classId === 3 ? 'two' : 'four';

function iou(a: Key, b: { x: number; y: number; w: number; h: number }) {
  const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  if (w <= 0 || h <= 0) return 0;
  return w * h / (a.w * a.h + b.w * b.h - w * h);
}

const isHeavy = (classId: number) => classId === 5 || classId === 7;
// A long lorry or bus is often reported twice: the cab, and the whole vehicle.
const SAME_VEHICLE = .65;
// How much of the smaller box must lie inside the larger to be the same vehicle.
const NESTED = .8;

/** How much of the smaller box lies inside the other one. */
function covered(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  return w <= 0 || h <= 0 ? 0 : w * h / Math.max(1, Math.min(a.w * a.h, b.w * b.h));
}

type Drawn = { box: LiveTrack; track: Track };

/** Two boxes lying on each other and moving together are one vehicle read twice. */
function sameVehicle(a: Drawn, b: Drawn) {
  if ((a.box.className === 'motorcycle' || a.box.className === 'bicycle') !==
      (b.box.className === 'motorcycle' || b.box.className === 'bicycle')) return false;
  const areaA = a.box.w * a.box.h, areaB = b.box.w * b.box.h;
  const [big, small] = areaA >= areaB ? [a, b] : [b, a];
  if (covered(a.box, b.box) < NESTED) return false;
  // A car in front of a lorry lies wholly inside the lorry's box.
  if (big.track.heavy && Math.min(areaA, areaB) < .5 * Math.max(areaA, areaB)) return false;
  // A box seen once has no motion to compare. Vehicles that cross move apart.
  return small.track.hits < 2 ||
    Math.hypot(a.track.vx - b.track.vx, a.track.vy - b.track.vy) <= .5 * Math.sqrt(Math.min(areaA, areaB));
}

/** Which of two boxes on one vehicle stays: the older of two alike, else the larger. */
function outranks(a: Drawn, b: Drawn) {
  const areaA = a.box.w * a.box.h, areaB = b.box.w * b.box.h;
  return Math.min(areaA, areaB) > .5 * Math.max(areaA, areaB) ? a.track.id < b.track.id : areaA > areaB;
}

/** Join the parts of one long vehicle into a single box around all of it. */
function joinParts(boxes: BoundingBox[]): BoundingBox[] {
  const result: BoundingBox[] = [];
  for (const box of [...boxes].sort((a, b) => b.prob - a.prob)) {
    const i = isHeavy(box.classId) ? result.findIndex(o => isHeavy(o.classId) && covered(o, box) >= SAME_VEHICLE) : -1;
    if (i < 0) { result.push(box); continue; }
    const other = result[i];
    const left = Math.min(other.x - other.w / 2, box.x - box.w / 2), right = Math.max(other.x + other.w / 2, box.x + box.w / 2);
    const top = Math.min(other.y - other.h / 2, box.y - box.h / 2), bottom = Math.max(other.y + other.h / 2, box.y + box.h / 2);
    result[i] = { ...other, x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top };
  }
  return result;
}

function className(track: Track) {
  let best = 'car', score = -1;
  for (const [name, value] of Object.entries(track.votes)) {
    if (value > score) { best = name; score = value; }
  }
  if (best !== 'car' && best !== 'bus' && best !== 'truck') return best;
  // Most vehicles are cars, so calling one a truck or a bus needs a clear lead.
  const { car = 0, bus = 0, truck = 0 } = track.votes;
  if (bus > 1.3 * Math.max(car, truck)) return 'bus';
  return truck > 1.2 * car && 1.3 * truck >= bus ? 'truck' : 'car';
}

const insideShare = (k: { x: number; y: number; w: number; h: number }, width: number, height: number) =>
  Math.max(0, Math.min(width, k.x + k.w / 2) - Math.max(0, k.x - k.w / 2)) *
  Math.max(0, Math.min(height, k.y + k.h / 2) - Math.max(0, k.y - k.h / 2)) / Math.max(1, k.w * k.h);

/** Only the vehicles the detector saw at `time`. A box held over a missed
 * frame may be drawn, but it is not another sighting to record. */
export const seenAt = <T extends { lastDetectedAt?: number }>(tracks: readonly T[], time: number) =>
  tracks.filter(track => track.lastDetectedAt === time);

export class FeedTracker {
  private tracks: Track[] = [];
  /** Vehicles that have left. A delayed picture can still need them. */
  private gone: Track[] = [];
  private lastTime = -Infinity;
  private interval = .2;
  /** Set only where the road has been measured; without it there is no speed. */
  road: Road | null = null;
  private width = 0;
  private height = 0;
  private nextId = 1;

  /** Forget every vehicle. Identifiers keep counting up. */
  reset() {
    this.tracks = [];
    this.gone = [];
    this.lastTime = -Infinity;
    this.interval = .2;
  }

  startIdsAt(id: number) { this.nextId = Math.max(1, Math.floor(id)); }

  /** How long a vehicle is carried without being seen again. */
  private coast(track: Track) {
    return Math.max(track.hits >= 4 ? 1.6 : .8, Math.min(5, this.interval * 2.6));
  }

  private predict(track: Track, time: number): Key {
    const last = track.keys[track.keys.length - 1];
    const dt = time - last.t;
    return { t: time, x: last.x + track.vx * dt, y: last.y + track.vy * dt, w: last.w, h: last.h };
  }

  update(detections: readonly BoundingBox[], time: number, width: number, height: number): void {
    if (!Number.isFinite(time)) return;
    // A seek or a looped clip: the old vehicles are not on screen any more.
    if (time < this.lastTime - .5 || width !== this.width || height !== this.height) this.reset();
    if (time <= this.lastTime) return;
    if (Number.isFinite(this.lastTime)) this.interval += (Math.min(3, time - this.lastTime) - this.interval) * .3;
    const previous = this.lastTime;
    this.lastTime = time;
    this.width = width;
    this.height = height;

    const boxes = joinParts(detections.filter(d => [d.x, d.y, d.w, d.h, d.prob].every(Number.isFinite) && d.w > 1 && d.h > 1));
    const predicted = this.tracks.map(track => this.predict(track, time));
    const usedTracks = new Set<number>(), usedBoxes = new Set<number>();

    // Confident detections are matched first; weak ones may only keep an
    // existing vehicle alive, never start a new one.
    for (const primary of [true, false]) {
      const pairs: { score: number; t: number; d: number }[] = [];
      this.tracks.forEach((track, t) => {
        if (usedTracks.has(t) || (!primary && !track.confirmed && track.strong)) return;
        const p = predicted[t];
        const trackFamily = track.votes.motorcycle || track.votes.bicycle ? 'two' : 'four';
        boxes.forEach((box, d) => {
          if (usedBoxes.has(d) || isPrimaryVehicle(box) !== primary || family(box.classId) !== trackFamily) return;
          if (!track.confirmed && !primary && box.prob < WEAK_START) return;
          const overlap = iou(p, box);
          const reach = Math.max(8, (Math.hypot(p.w, p.h) + Math.hypot(box.w, box.h)) / 2);
          const distance = Math.hypot(box.x - p.x, box.y - p.y) / reach;
          // A vehicle seen once has no measured motion yet, so look further, and
          // further still the longer ago that was.
          // One that was then missed has to be found where it was.
          const limit = track.hits < 2 && track.seen >= previous ? Math.min(3.5, Math.max(1.6, (time - track.seen) * 4)) : .75;
          if (overlap < .1 && distance > limit) return;
          const area = box.w * box.h / (p.w * p.h);
          const atEdge = box.x - box.w / 2 < 3 || box.y - box.h / 2 < 3 ||
            box.x + box.w / 2 > width - 3 || box.y + box.h / 2 > height - 3;
          if (!atEdge && overlap < .3 && (area > 3.5 || area < 1 / 3.5)) return;
          pairs.push({ score: overlap * 2 + Math.max(0, limit - distance), t, d });
        });
      });
      for (const pair of pairs.sort((a, b) => b.score - a.score)) {
        if (usedTracks.has(pair.t) || usedBoxes.has(pair.d)) continue;
        usedTracks.add(pair.t);
        usedBoxes.add(pair.d);
        this.correct(this.tracks[pair.t], predicted[pair.t], boxes[pair.d], time);
      }
    }

    boxes.forEach((box, d) => {
      if (usedBoxes.has(d) || !(isPrimaryVehicle(box) || box.prob >= WEAK_START)) return;
      // A second box on top of a tracked vehicle is the same vehicle.
      if (this.tracks.some((track, t) => usedTracks.has(t) && (iou(predicted[t], box) > .6 ||
          (isHeavy(box.classId) && track.heavy && covered(predicted[t], box) >= SAME_VEHICLE)))) return;
      const track: Track = {
        id: this.nextId++, keys: [{ t: time, x: box.x, y: box.y, w: box.w, h: box.h }],
        born: time, seen: time, vx: 0, vy: 0, hits: 1, confirmed: box.prob >= .65, strong: isPrimaryVehicle(box),
        clear: isPrimaryVehicle(box) ? 1 : 0,
        heavy: isHeavy(box.classId),
        confidence: box.prob, votes: {}, speed: null, moving: null, speedAt: -Infinity
      };
      this.vote(track, box);
      this.tracks.push(track);
    });

    // Two tracks on one long vehicle: the older identity stays.
    const repeats = new Set<Track>();
    for (const older of this.tracks) {
      if (!older.heavy || repeats.has(older)) continue;
      for (const younger of this.tracks) {
        if (younger.id <= older.id || !younger.heavy || (older.seen !== time && younger.seen !== time)) continue;
        if (covered(this.predict(older, time), this.predict(younger, time)) >= SAME_VEHICLE) repeats.add(younger);
      }
    }
    this.tracks = this.tracks.filter(track => {
      if (repeats.has(track)) return false;
      if (track.seen === time) return true;
      const p = this.predict(track, time);
      // Never-confirmed sightings are never drawn and are soon forgotten.
      if (!track.confirmed) return time - track.seen <= PENDING_SEC;
      if (time - track.seen <= this.coast(track) && insideShare(p, width, height) >= .15) return true;
      this.gone.push(track);
      return false;
    });
    this.gone = this.gone.filter(track => time - track.seen < HISTORY_SEC);
    for (const track of this.tracks) {
      while (track.keys.length > 2 && time - track.keys[1].t > HISTORY_SEC) track.keys.shift();
    }
  }

  private vote(track: Track, box: BoundingBox) {
    for (const name of Object.keys(track.votes)) track.votes[name] *= .97;
    // A large, whole view says far more than a distant or cut-off one: a lorry
    // seen from far away often reads as a bus.
    const size = Math.min(1, Math.max(.05, box.w * box.h / (this.width * .08) ** 2));
    const cut = box.x - box.w / 2 < 3 || box.y - box.h / 2 < 3 ||
      box.x + box.w / 2 > this.width - 3 || box.y + box.h / 2 > this.height - 3;
    const weight = cut ? size * .3 : size;
    const add = (name: string, value: number) => { track.votes[name] = (track.votes[name] ?? 0) + value * weight; };
    if (box.classScores && (box.classId === 5 || box.classId === 7)) {
      add('car', box.classScores.car ?? 0);
      add('bus', box.classScores.bus);
      add('truck', box.classScores.truck);
    } else add(box.className, box.prob);
  }

  private correct(track: Track, p: Key, box: BoundingBox, time: number) {
    const last = track.keys[track.keys.length - 1];
    const dt = Math.max(.001, time - track.seen);
    // Follow the detector closely for position; ease size so boxes never pulse.
    // The second sighting is taken as it is, so the first speed is not short.
    const follow = track.hits < 2 ? 1 : .75;
    const x = p.x + (box.x - p.x) * follow;
    const y = p.y + (box.y - p.y) * follow;
    const settling = track.hits < 3;
    const leaving = box.x - box.w / 2 < 3 || box.y - box.h / 2 < 3 ||
      box.x + box.w / 2 > this.width - 3 || box.y + box.h / 2 > this.height - 3;
    const ease = (from: number, to: number) => {
      if (settling) return from + (to - from) * .7;
      const most = from * (leaving ? 2.5 : .9) * dt;
      return from + Math.max(-most, Math.min(most, (to - from) * .55));
    };
    const w = ease(last.w, box.w), h = ease(last.h, box.h);
    // Motion is measured between actual sightings.
    const vx = (x - last.x) / dt, vy = (y - last.y) / dt;
    const blend = track.hits < 2 ? 1 : .4;
    track.vx += (vx - track.vx) * blend;
    track.vy += (vy - track.vy) * blend;
    track.keys.push({ t: time, x, y, w, h });
    track.seen = time;
    track.hits += 1;
    track.strong ||= isPrimaryVehicle(box);
    const first = track.keys[0];
    const moved = Math.hypot(x - first.x, y - first.y) > .4 * Math.sqrt(w * h) || w * h > first.w * first.h * 1.35;
    if (isPrimaryVehicle(box)) track.clear += 1;
    track.heavy ||= isHeavy(box.classId);
    // A road sign the detector takes for a car now and then scores faintly in
    // between. Something that has not moved and does that needs a third clear look.
    const steady = track.clear === track.hits || track.clear >= 3;
    track.confirmed ||= box.prob >= .65 ||
      (track.strong ? track.hits >= 2 && (moved || steady) : track.hits >= 3 && moved);
    track.confidence = box.prob;
    this.vote(track, box);
    this.measureSpeed(track, time);
  }

  private measureSpeed(track: Track, time: number) {
    if (time - track.born < 1 || time - track.speedAt < .8) return;
    const now = track.keys[track.keys.length - 1];
    // A tiny distant box moves by less than its own jitter: no reading from it.
    if (Math.max(now.w, now.h) < this.width * .02) return;
    // A box cut off by the frame edge no longer sits where the wheels are.
    if (now.x - now.w / 2 < 3 || now.x + now.w / 2 > this.width - 3 || now.y + now.h / 2 > this.height - 3) return;
    let past: Key | undefined;
    for (const key of track.keys) {
      if (now.t - key.t < .7) break;
      past = key;
      if (now.t - key.t <= 2) break;
    }
    if (!past) return;
    track.speedAt = time;
    // Less than a tenth of the vehicle's size is box noise. Only a vehicle that
    // is close enough to show its motion is then called standing.
    const moved = Math.hypot(now.x - past.x, now.y + now.h / 2 - past.y - past.h / 2) >=
      Math.max(2, Math.min(now.w, now.h) * .1);
    if (!moved && Math.max(now.w, now.h) < this.width * .04) return;
    track.moving = moved;
    if (!this.road) return;
    const kmh = moved ? roadKmh(this.road, past, now, now.t - past.t, this.width, this.height) : 0;
    if (kmh === null) return;
    track.speed = !track.speed || kmh === 0 ? kmh : track.speed * .6 + kmh * .4;
  }

  /** Every confirmed vehicle as it should be drawn on the picture at `time`. */
  boxesAt(time: number): LiveTrack[] {
    const result: Drawn[] = [];
    for (const track of [...this.gone, ...this.tracks]) {
      if (!track.confirmed || time < track.keys[0].t - .12) continue;
      const last = track.keys[track.keys.length - 1];
      let box: Key;
      if (time >= last.t) {
        if (time - last.t > HOLD_SEC) continue;
        box = this.predict(track, time);
      } else {
        let i = track.keys.length - 1;
        while (i > 0 && track.keys[i - 1].t > time) i--;
        const a = track.keys[Math.max(0, i - 1)], b = track.keys[i];
        const f = b.t > a.t ? Math.max(0, Math.min(1, (time - a.t) / (b.t - a.t))) : 0;
        box = { t: time, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f,
          w: a.w + (b.w - a.w) * f, h: a.h + (b.h - a.h) * f };
      }
      // A carried box mostly outside the picture is a vehicle that has left.
      if (insideShare(box, this.width, this.height) < (time > last.t + .2 ? .6 : .2)) continue;
      const left = Math.max(0, box.x - box.w / 2), right = Math.min(this.width, box.x + box.w / 2);
      const top = Math.max(0, box.y - box.h / 2), bottom = Math.min(this.height, box.y + box.h / 2);
      result.push({ track, box: {
        id: track.id, className: className(track), confidence: track.confidence,
        x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top,
        vx: track.vx, vy: track.vy, motionPxPerSec: Math.hypot(track.vx, track.vy),
        associationConfirmed: true, isPredicted: false, lastDetectedAt: track.seen,
        speedKmh: track.speed,
        motion: track.moving === null ? null : track.moving ? 'moving' : 'stopped'
      } });
    }
    return result
      .filter(drawn => !result.some(other => other !== drawn && outranks(other, drawn) && sameVehicle(other, drawn)))
      .map(drawn => drawn.box);
  }
}
