import type { BoundingBox } from '../types';
import { isPrimaryVehicle } from '../detector/liveVehicles';
import type { LiveTrack } from './liveProjection';
import { carsFit, pathKmh, type Road } from './roadPlane';

/**
 * One tracker per video feed. It alone owns every vehicle's identity, box,
 * type and speed. Detections arrive at their own media time and are stored as
 * they were measured; boxesAt() fits a smooth path through the sightings around
 * the asked time. A box therefore glides, and keeps its size, however much
 * single detections wobble.
 */

type Key = {
  t: number; x: number; y: number; w: number; h: number;
  /** How far to trust this sighting, 0–1: low where it disagrees with its neighbours. */
  q: number;
  /** Sides cut off by the edge of the picture. */
  cut: { left: boolean; right: boolean; top: boolean; bottom: boolean } | null;
};
type Rect = { x: number; y: number; w: number; h: number };
/** A box and how it changes per second: pixels for place, a ratio (log) for size. */
type Fit = Rect & { vx: number; vy: number; vw: number; vh: number };
// A correction to the box on screen is spread over about this long.
const SETTLE_SEC = .14;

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
  /** Sightings in the whole picture and in close-ups, and how many of each
   * were above the normal threshold. */
  looks: number;
  clear: number;
  closeLooks: number;
  closeClear: number;
  /** A lorry or a bus. */
  heavy: boolean;
  confidence: number;
  /** Its clearest sighting, and the clearest one as a bus. */
  best: number;
  bestBus: number;
  votes: Record<string, number>;
  /** Height compared with a car at the same place in the picture, and its weight. */
  tall: number;
  tallWeight: number;
  name: string;
  renameAt: number;
  /** The latest estimate, and the steadier reading that is shown. */
  estimate: number | null;
  speed: number | null;
  moving: boolean | null;
  speedAt: number;
  /** The box last drawn, and when. */
  shown: (Rect & { t: number }) | null;
};

const HISTORY_SEC = 4;
// Dark or distant vehicles often score just under the normal threshold. One may
// start a hidden track, which is shown only if it is seen three times and moves.
const WEAK_START = .28;
// A sighting waits this long for a second one; detail passes alternate sides.
const PENDING_SEC = 1.5;
// A standing vehicle found only in close-ups is looked at again after this long.
const RELOOK_SEC = 1.6;
// Signs and sheds score faintly as a lorry or bus, and never move.
const CLEAR_HEAVY = .55;
// A large vehicle is called a truck unless it has clearly looked like a bus.
const CLEAR_BUS = .5;
// A vehicle out of sight is let go once its place is this unsure, in its own sizes.
const LOST = .25;
// What is upright and lower than this part of the picture can be a road sign, and
// needs this clear a look to count as a vehicle before it has moved.
const SIGN_HIGH = .08;
const SURE_SIGN = .85;
const family = (classId: number) => classId === 1 || classId === 3 ? 'two' : 'four';

function iou(a: Rect, b: Rect) {
  const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  if (w <= 0 || h <= 0) return 0;
  return w * h / (a.w * a.h + b.w * b.h - w * h);
}

function look(track: Track, box: BoundingBox, closeUp: boolean) {
  const clear = isPrimaryVehicle(box) ? 1 : 0;
  if (closeUp) { track.closeLooks += 1; track.closeClear += clear; }
  else { track.looks += 1; track.clear += clear; }
}

const isHeavy = (classId: number) => classId === 5 || classId === 7;
// A long lorry or bus is often reported twice: the cab, and the whole vehicle.
const SAME_VEHICLE = .65;
// How much of the smaller box must lie inside the larger to be the same vehicle.
const NESTED = .8;

/** How much of the smaller box lies inside the other one. */
function covered(a: Rect, b: Rect) {
  const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2);
  return w <= 0 || h <= 0 ? 0 : w * h / Math.max(1, Math.min(a.w * a.h, b.w * b.h));
}

/** A vehicle worth a closer look. */
export type Doubt = Rect & { urgent: boolean };

type Drawn = { box: LiveTrack; track: Track; /** Seconds since the last sighting, if past it. */ guessed: number };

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

/**
 * Cars, vans, pickups and SUVs are all "car". Truck and bus are for vehicles
 * that stand well above the cars around them, which the detector's own label
 * does not guarantee. Where no cars have been seen yet, its label must lead.
 */
function typeOf(track: Track) {
  let best = 'car', score = -1;
  for (const [name, value] of Object.entries(track.votes)) {
    if (value > score) { best = name; score = value; }
  }
  if (best !== 'car' && best !== 'bus' && best !== 'truck') return best;
  const { car = 0, bus = 0, truck = 0 } = track.votes;
  const large = bus + truck;
  const isLarge = track.tallWeight > .3
    ? (track.tall >= 1.5 && large > .8 * car) || (track.tall >= 1.3 && large > 2 * car)
    : Math.max(bus, truck) > 1.3 * car;
  return !isLarge ? 'car' : bus > 1.6 * truck && track.bestBus >= CLEAR_BUS ? 'bus' : 'truck';
}

/** A single stray reading as a truck does not make two queued cars one lorry. */
const isLarge = (track: Track) => track.heavy && typeOf(track) !== 'car';

/** Height of a car whose wheels are at a given line of the picture. */
class CarHeights {
  private n = 0; private y = 0; private h = 0; private yy = 0; private yh = 0;
  private low = Infinity; private high = -Infinity;

  add(bottom: number, height: number) {
    const keep = .998;
    this.n = this.n * keep + 1;
    this.y = this.y * keep + bottom; this.h = this.h * keep + height;
    this.yy = this.yy * keep + bottom * bottom; this.yh = this.yh * keep + bottom * height;
    this.low = Math.min(this.low, bottom); this.high = Math.max(this.high, bottom);
  }

  at(bottom: number): number | null {
    if (this.n < 15) return null;
    const my = this.y / this.n, mh = this.h / this.n;
    const spread = this.yy / this.n - my * my;
    const slope = spread > 1 ? Math.max(0, (this.yh / this.n - my * mh) / spread) : 0;
    const reach = (this.high - this.low) * .25;
    if (bottom < this.low - reach || bottom > this.high + reach) return null;
    const height = mh + slope * (bottom - my);
    return height > mh * .2 ? height : null;
  }

  /** Two lines of the picture where many cars are seen: the middle, and nearer. */
  usual() {
    const mean = this.y / this.n, spread = Math.sqrt(Math.max(0, this.yy / this.n - mean * mean));
    return [mean, mean + spread];
  }
}

/** Straight line through weighted points: its value and slope at `at`. */
function line(keys: readonly Key[], weights: readonly number[], at: number, value: (key: Key) => number) {
  let sw = 0, st = 0, sv = 0;
  keys.forEach((key, i) => { sw += weights[i]; st += weights[i] * (key.t - at); sv += weights[i] * value(key); });
  const mt = st / sw, mv = sv / sw;
  let tt = 0, tv = 0;
  keys.forEach((key, i) => {
    const dt = key.t - at - mt;
    tt += weights[i] * dt * dt; tv += weights[i] * dt * (value(key) - mv);
  });
  const slope = tt > 1e-9 * sw ? tv / tt : 0;
  return { value: mv - slope * mt, slope };
}

const distance = (a: Rect, b: Rect) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where a track last jumped and then stood still at once, which no vehicle
 * does: what came before was something else. 0 if it never did. */
function stoppedDead(keys: readonly Key[], size: number) {
  for (let i = keys.length - 1; i >= 2; i--) {
    const jump = distance(keys[i - 2], keys[i - 1]);
    if (jump > .8 * size && distance(keys[i - 1], keys[i]) < .25 * jump) return i - 1;
  }
  return 0;
}

const insideShare = (k: Rect, width: number, height: number) =>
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
  /** When the whole picture was last looked at, and the usual time between two such looks. */
  private lastWhole = -Infinity;
  private interval = .2;
  /** Set only where the road is known; without it there is no speed. */
  road: Road | null = null;
  /** Seconds of sightings that are always known past the picture on screen. */
  ahead = .3;
  private width = 0;
  private height = 0;
  private nextId = 1;
  private cars = new CarHeights();

  /** Forget every vehicle. Identifiers keep counting up. */
  reset() {
    this.tracks = [];
    this.gone = [];
    this.lastTime = this.lastWhole = -Infinity;
    this.interval = .2;
    this.cars = new CarHeights();
  }

  startIdsAt(id: number) { this.nextId = Math.max(1, Math.floor(id)); }

  /** Standing, as measured or, for a vehicle only close-ups have found, because
   * they found it in the same place: the whole picture cannot show its motion. */
  private stands(track: Track) {
    if (track.moving !== null || track.looks || track.keys.length < 2) return track.moving === false;
    const first = track.keys[0], last = track.keys[track.keys.length - 1];
    return Math.hypot(last.x - first.x, last.y - first.y) < .2 * Math.min(last.w, last.h);
  }

  /** How long an unseen vehicle can still be recognised as the same one. */
  private coast(track: Track) {
    if (this.stands(track)) return 5;
    return Math.max(track.hits >= 4 ? 1.6 : .8, Math.min(5, this.interval * 2.6));
  }

  /** How long an unseen vehicle stays boxed. One that stands still is still there;
   * one that moves is carried on along its path, for longer the better that is known. */
  private hold(track: Track) {
    if (this.stands(track)) return 3;
    return track.hits >= 6 && track.seen - track.born >= .8 ? .9 : track.hits >= 3 ? .5 : .3;
  }

  /** How clear one look must be to count as a vehicle at once. */
  private sure(box: Rect, upright: boolean) {
    return upright && box.h < SIGN_HIGH * this.height ? SURE_SIGN : .65;
  }

  /** How a vehicle that is out of sight moves on, and how far off that may be
   * after `gap` seconds. One sighting of something else bends the end of a path:
   * the whole of the last seconds says better where the vehicle went, and
   * sightings that do not lie on one line say that nobody knows. */
  private carried(track: Track, gap: number) {
    const last = track.keys[track.keys.length - 1];
    const keys = track.keys.filter(key => last.t - key.t < 1.6), even = keys.map(() => 1);
    const size = Math.sqrt(last.w * last.h);
    const x = line(keys, even, last.t, key => key.x), foot = line(keys, even, last.t, key => key.y + key.h / 2);
    const mean = keys.reduce((sum, key) => sum + key.t - last.t, 0) / keys.length;
    const spread = keys.reduce((sum, key) => sum + (key.t - last.t - mean) ** 2, 0);
    const miss = keys.reduce((sum, key) => sum + (key.x - x.value - x.slope * (key.t - last.t)) ** 2 +
      (key.y + key.h / 2 - foot.value - foot.slope * (key.t - last.t)) ** 2, 0);
    const noise = keys.length > 2 ? Math.max(.04 * size, Math.sqrt(miss / (keys.length - 2))) : .2 * size;
    return { vx: x.slope, vy: foot.slope,
      doubt: spread > 0 ? noise * Math.sqrt(1 / keys.length + (gap - mean) ** 2 / spread) / size : 0 };
  }

  /** The vehicle's whole box at `time`, from the sightings around it. */
  private fit(track: Track, time: number): Fit {
    const { keys } = track;
    const first = keys[0], last = keys[keys.length - 1];
    if (keys.length === 1) return { x: last.x, y: last.y, w: last.w, h: last.h, vx: 0, vy: 0, vw: 0, vh: 0 };
    const at = Math.max(first.t, Math.min(last.t, time));
    // Near the newest sighting there is nothing on the far side to lean on.
    const edge = Math.max(0, 1 - (last.t - at) / this.ahead);
    const path = this.around(keys, at, Math.min(1.6, Math.max(.35, this.interval * 2.2) * (1 + .6 * edge)));
    const size = this.around(keys, at, Math.min(2.4, Math.max(1, this.interval * 5)));
    const x = line(keys, path, at, key => key.x);
    // The wheels are the steadiest part of a box, so it is hung from them.
    const foot = line(keys, path, at, key => key.y + key.h / 2);
    const w = line(keys, size, at, key => Math.log(key.w));
    const h = line(keys, size, at, key => Math.log(key.h));
    const ahead = time - at, grow = Math.max(-.5, Math.min(.5, ahead));
    if (ahead > 0) { const on = this.carried(track, ahead); x.slope = on.vx; foot.slope = on.vy; }
    const vw = Math.max(-.6, Math.min(.6, w.slope)), vh = Math.max(-.6, Math.min(.6, h.slope));
    const width = Math.exp(w.value + vw * grow), height = Math.exp(h.value + vh * grow);
    return { x: x.value + x.slope * ahead, y: foot.value + foot.slope * ahead - height / 2, w: width, h: height,
      vx: x.slope, vy: foot.slope, vw, vh };
  }

  /** The fit, eased in from the box that is on screen: it moves on at the
   * vehicle's own speed, and what a new sighting changes never shows as a jump. */
  private eased(track: Track, time: number): Rect {
    const fit = this.fit(track, time), { shown } = track;
    const dt = shown ? time - shown.t : -1;
    if (shown && dt === 0) return shown;
    let box: Rect = fit;
    if (shown && dt > 0 && dt < .3) {
      const x = shown.x + fit.vx * dt, foot = shown.y + shown.h / 2 + fit.vy * dt;
      const offX = fit.x - x, offFoot = fit.y + fit.h / 2 - foot;
      // Further off than its own size is another place, not a wobble.
      if (Math.hypot(offX, offFoot) < Math.max(fit.w, fit.h)) {
        const k = 1 - Math.exp(-dt / SETTLE_SEC);
        const w = shown.w * Math.exp(fit.vw * dt), h = shown.h * Math.exp(fit.vh * dt);
        box = { x: x + offX * k, y: 0, w: w * (fit.w / w) ** k, h: h * (fit.h / h) ** k };
        box.y = foot + offFoot * k - box.h / 2;
      }
    }
    track.shown = { t: time, x: box.x, y: box.y, w: box.w, h: box.h };
    return box;
  }

  /**
   * How much each sighting counts at a given time. Weight fades to nothing at
   * `reach` before and `ahead` after it. New sightings land beyond that, so
   * their arrival never moves a box that is already on screen.
   */
  private around(keys: readonly Key[], at: number, reach: number) {
    return keys.map(key => {
      const gap = key.t - at, u = gap > 0 ? gap / Math.min(reach, this.ahead) : -gap / reach;
      const near = u < 1 ? (1 - u * u * u) ** 3 : 0;
      // The trace of weight left further away only matters where nothing is near.
      return (near + 1e-3 * Math.exp(-4 * Math.abs(gap))) * key.q;
    });
  }

  private predict(track: Track, time: number): Rect { return this.fit(track, time); }

  /** One sighting as a key, completing a vehicle that the picture's edge cuts off. */
  private measured(track: Track | null, box: BoundingBox, time: number): Key {
    const edge = Math.max(3, this.width * .004);
    const left = box.x - box.w / 2, right = box.x + box.w / 2, top = box.y - box.h / 2, bottom = box.y + box.h / 2;
    const cut = { left: left < edge, right: right > this.width - edge, top: top < edge, bottom: bottom > this.height - edge };
    const isCut = cut.left || cut.right || cut.top || cut.bottom;
    const key: Key = { t: time, x: box.x, y: box.y, w: box.w, h: box.h, q: 1, cut: isCut ? cut : null };
    const whole = track?.keys.findLast(other => !other.cut);
    return isCut && whole ? complete(key, whole) : key;
  }

  /** Trust a sighting less where its size or place does not fit the others. */
  private weigh(track: Track) {
    const { keys } = track;
    for (let i = Math.max(0, keys.length - 2); i < keys.length; i++) {
      const key = keys[i], others = keys.filter((other, n) => n !== i && Math.abs(other.t - key.t) < 1.2);
      if (others.length < 3) continue;
      const weights = others.map(other => other.q);
      const dw = Math.log(key.w) - line(others, weights, key.t, other => Math.log(other.w)).value;
      const dh = Math.log(key.h) - line(others, weights, key.t, other => Math.log(other.h)).value;
      const off = Math.max(Math.abs(dw), Math.abs(dh)) / .15;
      key.q = Math.max(.03, 1 / (1 + off * off * off));
    }
  }

  /** Vehicles that a closer look could settle: not yet shown, or shown and since
   * missed. Urgent ones are lost without it: only close-ups have found them. */
  doubts(): Doubt[] {
    return this.tracks.flatMap(track => {
      const unseen = this.lastTime - track.seen;
      if (track.confirmed && unseen <= .4) return [];
      const { x, y, w, h } = track.keys[track.keys.length - 1];
      return [{ x, y, w, h, urgent: track.confirmed ? unseen > RELOOK_SEC : !track.looks && track.closeLooks < 4 }];
    });
  }

  /** `partial` is a close-up: vehicles missing from it may lie outside it. */
  update(detections: readonly BoundingBox[], time: number, width: number, height: number, partial = false): void {
    if (!Number.isFinite(time)) return;
    // A seek or a looped clip: the old vehicles are not on screen any more.
    if (time < this.lastTime - .5 || width !== this.width || height !== this.height) this.reset();
    if (time <= this.lastTime) return;
    const previous = this.lastWhole;
    this.lastTime = time;
    if (!partial) {
      if (Number.isFinite(previous)) this.interval += (Math.min(3, time - previous) - this.interval) * .3;
      this.lastWhole = time;
    }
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
        if (usedTracks.has(t)) return;
        const p = predicted[t];
        const trackFamily = track.votes.motorcycle || track.votes.bicycle ? 'two' : 'four';
        boxes.forEach((box, d) => {
          if (usedBoxes.has(d) || isPrimaryVehicle(box) !== primary || family(box.classId) !== trackFamily) return;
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
          // A lorry coming up behind a small car does not become that car.
          if (!atEdge && track.hits >= 4 && isHeavy(box.classId) && !isLarge(track) && box.h > 1.6 * p.h) return;
          pairs.push({ score: overlap * 2 + Math.max(0, limit - distance), t, d });
        });
      });
      for (const pair of pairs.sort((a, b) => b.score - a.score)) {
        if (usedTracks.has(pair.t) || usedBoxes.has(pair.d)) continue;
        usedTracks.add(pair.t);
        usedBoxes.add(pair.d);
        this.correct(this.tracks[pair.t], boxes[pair.d], time, partial);
      }
    }

    boxes.forEach((box, d) => {
      if (usedBoxes.has(d) || !(isPrimaryVehicle(box) || box.prob >= WEAK_START)) return;
      // A second box on top of a tracked vehicle is the same vehicle.
      if (this.tracks.some((track, t) => usedTracks.has(t) && (iou(predicted[t], box) > .6 ||
          (isHeavy(box.classId) && isLarge(track) && covered(predicted[t], box) >= SAME_VEHICLE)))) return;
      const first = this.measured(null, box, time);
      const track: Track = {
        id: this.nextId++, keys: [first],
        born: time, seen: time, vx: 0, vy: 0, hits: 1, strong: isPrimaryVehicle(box),
        confirmed: box.prob >= this.sure(first, family(box.classId) === 'four' && first.w < first.h),
        looks: 0, clear: 0, closeLooks: 0, closeClear: 0,
        heavy: isHeavy(box.classId),
        confidence: box.prob, best: box.prob, bestBus: 0, votes: {}, tall: 0, tallWeight: 0, name: 'car', renameAt: Infinity,
        estimate: null, speed: null, moving: null, speedAt: -Infinity, shown: null
      };
      look(track, box, partial);
      this.vote(track, box);
      this.tracks.push(track);
    });

    // Two tracks on one long vehicle: the older identity stays.
    const repeats = new Set<Track>();
    for (const older of this.tracks) {
      if (!isLarge(older) || repeats.has(older)) continue;
      for (const younger of this.tracks) {
        if (younger.id <= older.id || !isLarge(younger) || (older.seen !== time && younger.seen !== time)) continue;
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
    if (!cut) track.bestBus = Math.max(track.bestBus, box.classScores?.bus ?? (box.classId === 5 ? box.prob : 0));
    const add = (name: string, value: number) => { track.votes[name] = (track.votes[name] ?? 0) + value * weight; };
    if (box.classScores && (box.classId === 5 || box.classId === 7)) {
      add('car', box.classScores.car ?? 0);
      add('bus', box.classScores.bus);
      add('truck', box.classScores.truck);
    } else add(box.className, box.prob);
    if (!cut) {
      const bottom = box.y + box.h / 2, usual = this.cars.at(bottom);
      if (usual) {
        track.tall = (track.tall * track.tallWeight + box.h / usual * weight) / (track.tallWeight + weight);
        track.tallWeight = Math.min(4, track.tallWeight + weight);
      }
      if (box.classId === 2 && box.prob >= .55) this.cars.add(bottom, box.h);
    }
    // A new name must hold for a while, so that a label never flickers.
    const name = typeOf(track);
    if (name === track.name) track.renameAt = Infinity;
    else if (track.hits <= 3) track.name = name;
    else if (track.renameAt === Infinity) track.renameAt = this.lastTime + .4;
    else if (this.lastTime >= track.renameAt) { track.name = name; track.renameAt = Infinity; }
  }

  private correct(track: Track, box: BoundingBox, time: number, partial: boolean) {
    const key = this.measured(track, box, time);
    // The first whole view tells how large the vehicle was while it came in.
    if (!key.cut && track.keys.every(other => other.cut)) track.keys = track.keys.map(other => complete(other, key));
    track.keys.push(key);
    this.weigh(track);
    track.seen = time;
    // The faintest sightings keep a hidden track in its place, but do not count for it.
    if (track.confirmed || box.prob >= WEAK_START) track.hits += 1;
    look(track, box, partial);
    const now = this.fit(track, time);
    track.vx = now.vx;
    track.vy = now.vy;
    track.strong ||= isPrimaryVehicle(box);
    const first = track.keys[0];
    track.heavy ||= isHeavy(box.classId);
    track.best = Math.max(track.best, box.prob);
    // A car that reads as half a truck is not one of them.
    const faintHeavy = track.heavy && track.best < CLEAR_HEAVY && typeOf(track) !== 'car';
    const moved = Math.hypot(now.x - first.x, now.y - first.y) > .4 * Math.sqrt(now.w * now.h) ||
      // Coming closer, a vehicle grows both ways. One odd sighting stretches one side.
      (!faintHeavy && Math.min(now.w / first.w, now.h / first.h) > 1.16);
    // A road sign taken for a car scores faintly most of the time, also close
    // up. A real vehicle that stands still looks clear at least when close up.
    // In some light a sign scores like a car all day, but is taller than wide.
    const narrow = (k: Rect) => k.w < k.h;
    const upright = family(box.classId) === 'four' && (narrow(box) || track.keys.filter(narrow).length * 2 > track.keys.length);
    const steady = !faintHeavy && !upright && (
      (track.clear >= 2 && track.clear === track.looks) || (track.clear >= 3 && track.clear * 3 >= track.looks) ||
      (track.closeClear >= (track.looks ? 3 : 2) && track.closeClear * 2 > track.closeLooks));
    // A passing car and then a sign look like one thing that moved. What is
    // upright has to have moved at more than one sighting since it last stopped dead.
    const size = Math.sqrt(now.w * now.h), stop = stoppedDead(track.keys, size), from = track.keys[stop];
    const sure = this.sure(now, upright);
    if (stop && upright && box.prob < sure && track.confirmed) {
      // The vehicle has gone. This starts again as something not yet known.
      track.keys = track.keys.slice(stop);
      track.confirmed = false;
      track.hits = track.looks = track.keys.length;
      track.clear = track.closeLooks = track.closeClear = 0;
      track.best = box.prob;
    }
    const before = track.keys[track.keys.length - 2];
    const travels = moved && (!upright || (distance(before, from) > .15 * size && distance(key, from) > .4 * size));
    track.confirmed ||= box.prob >= sure ||
      (track.strong ? track.hits >= 2 && (travels || steady) : track.hits >= 3 && travels);
    track.confidence = box.prob;
    this.vote(track, box);
    this.measureSpeed(track, time);
  }

  private measureSpeed(track: Track, time: number) {
    if (time - track.born < .9 || time - track.speedAt < .5) return;
    const now = track.keys[track.keys.length - 1];
    // A tiny distant box moves by less than its own jitter: no reading from it.
    if (Math.max(now.w, now.h) < this.width * .02) return;
    // A box cut off by the frame edge no longer sits where the wheels are.
    if (now.cut?.left || now.cut?.right || now.cut?.bottom) return;
    const from = this.fit(track, Math.max(track.born, time - 1.5));
    track.speedAt = time;
    // Less than a tenth of the vehicle's size is box noise. Only a vehicle that
    // is close enough to show its motion is then called standing.
    const shift = Math.hypot(now.x - from.x, now.y + now.h / 2 - from.y - from.h / 2);
    const size = Math.min(now.w, now.h);
    // A standing vehicle has to move clearly before it counts as moving again.
    const moved = shift >= Math.max(2, size * (track.moving === false ? .2 : .1));
    if (!moved && Math.max(now.w, now.h) < this.width * .04) return;
    track.moving = moved;
    if (!this.road || !this.onRoad(this.road)) { track.estimate = track.speed = null; return; }
    if (!moved) { track.estimate = track.speed = 0; return; }
    const kmh = pathKmh(this.road, track.keys.filter(key => time - key.t <= 2.5 && !key.cut?.bottom), this.width, this.height);
    // One that has just set off is not at 0 any more, even if its speed is unknown.
    if (kmh === null) { track.speed ||= null; return; }
    track.estimate = !track.estimate ? kmh : track.estimate + (kmh - track.estimate) * .35;
    // The number on screen changes only when the speed really has.
    const { step = 1 } = this.road;
    if (!track.speed || Math.abs(track.estimate - track.speed) >= Math.max(2, step * .8)) {
      track.speed = Math.max(step, Math.round(track.estimate / step) * step);
    }
  }

  /** A camera that can be re-aimed shows the known road only while the cars on it
   * are as large as they should be, in the middle and nearer. */
  private onRoad(road: Road) {
    return !road.carHeight || this.cars.usual().every(y => {
      const height = this.cars.at(y);
      return height !== null && carsFit(road, y, height, this.height);
    });
  }

  /** The boxes for the picture now going on screen. */
  draw(time: number): LiveTrack[] {
    return this.boxes(time, track => this.eased(track, time));
  }

  /** Every confirmed vehicle at `time`. */
  boxesAt(time: number): LiveTrack[] {
    return this.boxes(time, track => this.fit(track, time));
  }

  private boxes(time: number, place: (track: Track) => Rect): LiveTrack[] {
    const result: Drawn[] = [];
    for (const track of [...this.gone, ...this.tracks]) {
      const last = track.keys[track.keys.length - 1];
      if (!track.confirmed || time < track.keys[0].t - (track.hits >= 3 ? .25 : .12)) continue;
      if (time - last.t > this.hold(track)) continue;
      if (time > last.t && !this.stands(track) && this.carried(track, time - last.t).doubt > LOST) continue;
      const box = place(track);
      // A box mostly outside the picture is a vehicle that has left.
      if (insideShare(box, this.width, this.height) < (time > last.t + .2 ? .4 : .1)) continue;
      const left = Math.max(0, box.x - box.w / 2), right = Math.min(this.width, box.x + box.w / 2);
      const top = Math.max(0, box.y - box.h / 2), bottom = Math.min(this.height, box.y + box.h / 2);
      if (right - left < 3 || bottom - top < 3) continue;
      result.push({ track, guessed: time - last.t, box: {
        id: track.id, className: track.name, confidence: track.confidence,
        x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top,
        vx: track.vx, vy: track.vy, motionPxPerSec: Math.hypot(track.vx, track.vy),
        associationConfirmed: true, isPredicted: false, lastDetectedAt: track.seen,
        speedKmh: track.speed,
        motion: track.moving === null ? null : track.moving ? 'moving' : 'stopped'
      } });
    }
    return result
      .filter(drawn => !result.some(other => other !== drawn && (
        (outranks(other, drawn) && sameVehicle(other, drawn)) ||
        // A carried box that has drifted onto a vehicle in plain view is wrong.
        (drawn.guessed > .25 && other.guessed < drawn.guessed - .2 && covered(other.box, drawn.box) > .4))))
      .map(drawn => drawn.box);
  }
}

/** Extend a box that the picture's edge cuts off to the vehicle's full size. */
function complete(key: Key, whole: Rect): Key {
  const { cut } = key;
  if (!cut) return key;
  const result = { ...key };
  if (cut.left !== cut.right && whole.w > key.w) {
    result.x = cut.left ? key.x + key.w / 2 - whole.w / 2 : key.x - key.w / 2 + whole.w / 2;
    result.w = whole.w;
  }
  if (cut.top !== cut.bottom && whole.h > key.h) {
    result.y = cut.top ? key.y + key.h / 2 - whole.h / 2 : key.y - key.h / 2 + whole.h / 2;
    result.h = whole.h;
  }
  return result;
}
