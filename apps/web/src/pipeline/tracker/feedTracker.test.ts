import { describe, expect, it } from 'vitest';
import { FeedTracker, seenAt } from './feedTracker';
import { SAMPLE_ROAD } from './roadPlane';

const car = (x: number, y = 200, prob = .8, w = 60, h = 40) =>
  ({ x, y, w, h, prob, classId: 2, className: 'car' });
const run = (tracker: FeedTracker, frames: number, x: (i: number) => number, seen: (i: number) => boolean = () => true) => {
  for (let i = 0; i < frames; i++) tracker.update(seen(i) ? [car(x(i))] : [], i * .2, 1280, 720);
};

describe('feed tracker', () => {
  it('keeps one identity and fills the gap between sightings smoothly', () => {
    const tracker = new FeedTracker();
    run(tracker, 10, i => 100 + i * 20);
    const [a] = tracker.boxesAt(1.0), [b] = tracker.boxesAt(1.1);
    expect(a.id).toBe(b.id);
    expect(b.x).toBeGreaterThan(a.x);
    expect(b.x - a.x).toBeCloseTo(10, 0);
  });

  it('keeps the box on a moving vehicle the detector misses for a moment', () => {
    const tracker = new FeedTracker();
    run(tracker, 12, i => 100 + i * 20, i => i < 8 || i > 10);
    const boxes = tracker.boxesAt(1.9);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].id).toBe(1);
    expect(boxes[0].x).toBeCloseTo(290, -1);
  });

  it('carries a moving vehicle on along its path for under a second, and keeps the identity', () => {
    const tracker = new FeedTracker();
    run(tracker, 8, i => 100 + i * 20);
    const [carried] = tracker.boxesAt(2.0);
    expect(carried.x).toBeCloseTo(300, -1);
    expect(tracker.boxesAt(2.4)).toHaveLength(0);
    tracker.update([car(340)], 2.4, 1280, 720);
    expect(tracker.boxesAt(2.4).map(box => box.id)).toEqual([1]);
  });

  it('moves the box on screen without a jump when a sighting corrects it', () => {
    const tracker = new FeedTracker();
    const drawn: number[] = [];
    for (let i = 0; i < 20; i++) {
      tracker.update([car(100 + i * 20 + (i % 2 ? 4 : -4))], i * .2, 1280, 720);
      // The picture on screen runs behind the newest sighting.
      for (let n = 0; n < 6; n++) drawn.push(tracker.draw(i * .2 - .3 + n * .2 / 6)[0]?.x ?? NaN);
    }
    const steps = drawn.slice(60).map((x, i, all) => x - all[i - 1]).slice(1);
    for (const step of steps) { expect(step).toBeGreaterThan(1.5); expect(step).toBeLessThan(5.5); }
  });

  it('never shows a single weak flash, and lets weak boxes only sustain a vehicle', () => {
    const tracker = new FeedTracker();
    tracker.update([car(100, 200, .5)], 0, 1280, 720);
    tracker.update([], .2, 1280, 720);
    tracker.update([car(600, 400, .25)], .4, 1280, 720);
    tracker.update([car(602, 400, .25)], .6, 1280, 720);
    expect(tracker.boxesAt(.6)).toHaveLength(0);
    tracker.update([car(300)], .8, 1280, 720);
    tracker.update([car(310)], 1, 1280, 720);
    tracker.update([car(320, 200, .25)], 1.2, 1280, 720);
    expect(tracker.boxesAt(1.2)).toHaveLength(1);
  });

  it('does not let box size pulse when one detection is much larger', () => {
    const tracker = new FeedTracker();
    run(tracker, 6, () => 400);
    tracker.update([car(400, 200, .8, 100, 70)], 1.2, 1280, 720);
    expect(tracker.boxesAt(1.2)[0].w).toBeLessThan(75);
  });

  it('follows a vehicle out of the frame and then drops it', () => {
    const tracker = new FeedTracker();
    run(tracker, 10, i => 1100 + i * 20, i => i < 8);
    expect(tracker.boxesAt(1.6)).toHaveLength(1);
    for (let i = 10; i < 30; i++) tracker.update([], i * .2, 1280, 720);
    expect(tracker.boxesAt(5.8)).toHaveLength(0);
  });

  it('keeps identities apart when two vehicles cross in opposite directions', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 12; i++)
      tracker.update([car(200 + i * 30, 200), car(530 - i * 30, 230)], i * .2, 1280, 720);
    const boxes = tracker.boxesAt(2.2).sort((a, b) => a.id - b.id);
    expect(boxes.map(box => box.id)).toEqual([1, 2]);
    expect(boxes[0].x).toBeGreaterThan(boxes[1].x);
  });

  it('ignores a still object that only now and then looks like a car, but boxes a parked car', () => {
    const tracker = new FeedTracker();
    // A road sign: mostly faint, with a moderately confident sighting now and then.
    [.3, .5, .3, .5, .3].forEach((prob, i) => tracker.update([car(300, 160, prob)], i * .2, 1280, 720));
    expect(tracker.boxesAt(.8)).toHaveLength(0);
    const parked = new FeedTracker();
    [.5, .5, .5].forEach((prob, i) => parked.update([car(300, 160, prob)], i * .2, 1280, 720));
    expect(parked.boxesAt(.4)).toHaveLength(1);
  });

  it('goes on ignoring a sign that is clear now and then, in the whole picture or close up', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 60; i++) {
      const closeUp = i % 4 === 3;
      tracker.update([car(300, 160, (closeUp ? i % 16 === 3 : i % 5 === 2) ? .5 : .3)], i * .15, 1280, 720, closeUp);
      expect(tracker.boxesAt(i * .15)).toHaveLength(0);
    }
  });

  it('does not take one stretched sighting of a sign for a vehicle coming closer', () => {
    const tracker = new FeedTracker();
    // A car passing behind the sign makes its box much taller for a moment.
    const sign = (time: number, prob: number, h = 17, y = 65) => tracker.update([car(296, y, prob, 16, h)], time, 480, 270);
    [.3, .33, .31, .5, .32, .3].forEach((prob, i) => sign(i * .2, prob));
    for (let time = 1.1; time < 2.35; time += .1) tracker.update([], time, 480, 270);
    sign(2.4, .5);
    sign(2.5, .3, 25, 62);
    expect(tracker.boxesAt(2.5)).toHaveLength(0);
  });

  it('ignores an upright sign that scores like a parked car, until such a shape moves', () => {
    const tracker = new FeedTracker();
    const upright = (x: number, i: number) => tracker.update([car(x, 65, .55, 15, 19)], i * .2, 480, 270);
    for (let i = 0; i < 50; i++) { upright(296, i); expect(tracker.boxesAt(i * .2)).toHaveLength(0); }
    for (let i = 50; i < 56; i++) upright(296 + (i - 49) * 3, i);
    expect(tracker.boxesAt(11)).toHaveLength(1);
  });

  it('does not turn a small car into the lorry that comes up behind it', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 10; i++) tracker.update([car(570 - i, 320, .6, 18, 12)], i * .1, 960, 540);
    for (let i = 10; i < 20; i++) tracker.update([{ ...car(566 - i, 314, .7, 28, 25), classId: 7, className: 'truck' }], i * .1, 960, 540);
    const truck = tracker.boxesAt(1.9).find(box => box.className === 'truck');
    expect(truck?.id).toBe(2);
    expect(tracker.boxesAt(.7).map(box => box.className)).toEqual(['car']);
  });

  it('does not take a passing car and then a sign for one thing that moved', () => {
    const tracker = new FeedTracker();
    tracker.update([car(330, 51, .5, 24, 19)], 0, 480, 270);
    for (let i = 1; i < 20; i++) {
      tracker.update([car(297, 66, .5, 15, 18)], i * .07, 480, 270);
      expect(tracker.boxesAt(i * .07)).toHaveLength(0);
    }
  });

  it('lets go of a vehicle that seems to jump to a sign and stop dead there', () => {
    const sign = (i: number) => car(297, 65 + i % 2, .5, 16, 18);
    // Two looks at a passing car, or one clear look that was boxed at once.
    for (const passing of [[car(363, 13, .5, 23, 11), car(333, 27, .5, 14, 8)], [car(250, 41, .8, 29, 34)]]) {
      const tracker = new FeedTracker();
      passing.forEach((box, i) => tracker.update([box], i * .2, 480, 270));
      for (let i = 0; i < 20; i++) tracker.update([sign(i)], .4 + i * .2, 480, 270);
      expect(tracker.boxesAt(4.2)).toHaveLength(0);
    }
  });

  it('does not take a small sign for a vehicle because of one clear look', () => {
    // Clear at first sight, and clear later on.
    for (const clear of [0, 5]) {
      const tracker = new FeedTracker();
      for (let i = 0; i < 12; i++) {
        tracker.update([car(297, 65 + i % 2, i === clear ? .72 : .5, 15, 18)], i * .2, 480, 270);
        expect(tracker.boxesAt(i * .2)).toHaveLength(0);
      }
    }
  });

  it('does not send a box flying when the last sighting was of something else', () => {
    const tracker = new FeedTracker();
    // As recorded on the sample clip: at the end, the lorry behind is taken for the car.
    [[636, 328, 15, 12], [636, 324, 11, 9], [631, 321, 23, 14], [630, 321, 23, 12], [631, 301, 24, 14]]
      .forEach(([x, y, w, h], i) => tracker.update([car(x, y, .5, w, h)], i * .1, 960, 540));
    for (let t = .5; t < 1.4; t += .1) {
      tracker.update([], t, 960, 540);
      for (const box of tracker.boxesAt(t)) expect(box.y).toBeGreaterThan(290);
    }
  });

  it('boxes a standing vehicle that only close-ups show, and keeps the box between them', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 40; i++) {
      const time = i * .2;
      tracker.update(i === 0 || i === 3 || i % 10 === 0 ? [car(300, 60, .55, 40, 20)] : [], time, 1280, 720, i < 4 || i % 10 === 0);
      if (i >= 3) expect(tracker.boxesAt(time), String(i)).toHaveLength(1);
    }
  });

  it('asks for a quick second look at a vehicle that only a close-up has found', () => {
    const tracker = new FeedTracker();
    tracker.update([car(300, 60, .55, 40, 20)], 1, 1280, 720, true);
    expect(tracker.doubts()).toMatchObject([{ x: 300, y: 60, urgent: true }]);
    tracker.update([car(300, 60, .55, 40, 20)], 1.5, 1280, 720, true);
    expect(tracker.doubts()).toHaveLength(0);
    // Missing from the whole picture, it is due again before its box goes.
    for (let time = 1.7; time < 3.3; time += .2) tracker.update([], time, 1280, 720);
    expect(tracker.doubts()).toMatchObject([{ urgent: true }]);
    expect(tracker.boxesAt(3.1)).toHaveLength(1);
  });

  it('does not count a vehicle as missed when a close-up looked elsewhere', () => {
    const plain = new FeedTracker(), mixed = new FeedTracker();
    for (let i = 0; i < 12; i++) {
      plain.update([car(100 + i * 20)], i * .2, 1280, 720);
      mixed.update([car(100 + i * 20)], i * .2, 1280, 720);
      mixed.update([], i * .2 + .1, 1280, 720, true);
    }
    expect(mixed.boxesAt(1.7)).toEqual(plain.boxesAt(1.7));
  });

  it('keeps both of two queued cars when one reads as a truck for a moment', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 15; i++) {
      const read = (box: ReturnType<typeof car>, asTruck: boolean) => asTruck ? { ...box, classId: 7, className: 'truck' } : box;
      tracker.update([read(car(300, 200, .6, 60, 56), i === 6), read(car(308, 188, .6, 60, 58), i === 7)], i * .2, 1280, 720);
    }
    expect(tracker.boxesAt(2.8).map(box => box.id).sort()).toEqual([1, 2]);
  });

  it('does not let a tracked car take over the faint car beside it', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 20; i++) {
      // The far car drops out now and then; the one in front stays faint.
      tracker.update([...(i % 5 === 4 ? [] : [car(300, 160, .6, 50, 44)]), car(276, 184, i % 2 ? .3 : .24, 56, 54)], i * .2, 1280, 720);
    }
    const far = tracker.boxesAt(3.6).find(box => box.id === 1);
    expect(far?.x).toBeCloseTo(300, -1);
    expect(far?.y).toBeCloseTo(160, -1);
  });

  const truck = (x: number, y: number, w: number, h: number, prob = .8) =>
    ({ x, y, w, h, prob, classId: 7, className: 'truck' });
  // Measured from a tanker seen at an angle: the whole vehicle, and its cab.
  const whole = truck(215, 357, 299, 304), cab = truck(162, 451, 213, 238, .7);

  it('draws one box round a long lorry reported as a cab and a whole vehicle', () => {
    const tracker = new FeedTracker();
    tracker.update([whole, cab], 0, 1280, 720);
    tracker.update([whole, cab], .2, 1280, 720);
    const boxes = tracker.boxesAt(.2);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].h).toBeGreaterThan(350);
  });

  it('keeps one lorry when the cab and the whole vehicle arrive in turns', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 8; i++) tracker.update([i % 2 ? cab : whole], i * .2, 1280, 720);
    expect(tracker.boxesAt(1.4)).toHaveLength(1);
  });

  it('keeps two lorries that only overlap at the edges', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 3; i++) tracker.update([truck(300, 300, 200, 160), truck(440, 330, 200, 160)], i * .2, 1280, 720);
    expect(tracker.boxesAt(.4)).toHaveLength(2);
  });

  it('draws one box on a vehicle reported twice, and two on neighbours that overlap', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 4; i++) tracker.update([
      car(300, 200, .8, 80, 60), car(312, 206, .7, 70, 50), car(285, 190, .7, 30, 22),
      car(600, 200, .8, 80, 60), car(640, 210, .8, 80, 60)
    ], i * .2, 1280, 720);
    expect(tracker.boxesAt(.6).map(box => Math.round(box.x)).sort((a, b) => a - b)).toEqual([300, 600, 640]);
  });

  it('keeps a car boxed in front of a lorry', () => {
    const tracker = new FeedTracker();
    const lorry = { ...car(400, 250, .8, 300, 160), classId: 7, className: 'truck' };
    for (let i = 0; i < 4; i++) tracker.update([lorry, car(330, 290, .8, 60, 40)], i * .2, 1280, 720);
    expect(tracker.boxesAt(.6)).toHaveLength(2);
  });

  it('boxes a hundred vehicles when the detector reports them', () => {
    const tracker = new FeedTracker();
    const many = Array.from({ length: 100 }, (_, i) => car(40 + (i % 20) * 90, 60 + Math.floor(i / 20) * 120));
    tracker.update(many, 0, 1920, 720);
    tracker.update(many, .2, 1920, 720);
    expect(tracker.boxesAt(.2)).toHaveLength(100);
  });

  it('says moving or stopped, and no speed, where the road is not measured', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 20; i++) tracker.update([car(100 + i * 20, 200), car(600, 500)], i * .2, 1280, 720);
    const boxes = tracker.boxesAt(3.8).sort((a, b) => a.id - b.id);
    expect(boxes.map(box => box.motion)).toEqual(['moving', 'stopped']);
    expect(boxes.map(box => box.speedKmh)).toEqual([null, null]);
  });

  it('does not call a distant vehicle stopped when its motion is too small to see', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 20; i++) tracker.update([car(600, 300, .8, 32, 24)], i * .2, 1280, 720);
    expect(tracker.boxesAt(3.8)[0]).toMatchObject({ motion: null, speedKmh: null });
  });

  it('gives one steady speed to a car driving along a measured road', () => {
    const tracker = new FeedTracker(), speeds: number[] = [];
    tracker.road = SAMPLE_ROAD;
    // Where a car `z` metres away and `x` metres off the vanishing line appears.
    const at = (z: number, x: number) => {
      const drop = SAMPLE_ROAD.depth / z * 540, ppm = drop / SAMPLE_ROAD.cameraHeight;
      const w = 1.85 * ppm, h = 1.5 * ppm;
      return car(SAMPLE_ROAD.vanishX * 960 + x * ppm, SAMPLE_ROAD.horizonY * 540 + drop - h / 2, .8, w, h);
    };
    for (let i = 0; i < 20; i++) {
      tracker.update([at(40 + i * 3, -9), at(45 + i * 3, 0)], i * .2, 960, 540);
      const first = tracker.boxesAt(i * .2).find(box => box.id === 1);
      if (i > 8 && first?.speedKmh != null) speeds.push(first.speedKmh);
    }
    // 15 m/s is 54 km/h, near and far.
    expect(speeds.length).toBeGreaterThan(8);
    expect(Math.min(...speeds)).toBeGreaterThan(49);
    expect(Math.max(...speeds)).toBeLessThan(59);
  });

  it('shows rounded speeds on a live camera, and none once it is zoomed', () => {
    const road = { vanishX: .5, horizonY: 0, depth: 20, cameraHeight: 6, carHeight: 1.5, step: 5 };
    for (const zoom of [1, 1.6]) {
      const tracker = new FeedTracker(), speeds = new Set<number | null>();
      tracker.road = road;
      // Cars crossing at 10 m/s, 36 km/h, one behind the other, as seen at this zoom.
      for (let i = 0; i < 30; i++) {
        tracker.update([110, 200].flatMap(y => [-20, 0, 20].map(x => {
          const scale = y / road.cameraHeight;
          return car(240 + (x + (i * 2) % 20 - 10) * scale, y - .75 * scale * zoom, .8, 4.5 * scale * zoom, 1.5 * scale * zoom);
        })).filter(box => box.x > 30 && box.x < 450), i * .2, 480, 270);
        if (i > 6) for (const box of tracker.boxesAt(i * .2)) if (box.motion === 'moving') speeds.add(box.speedKmh ?? null);
      }
      // A car that has just come into view has no speed yet.
      if (zoom === 1) speeds.delete(null);
      expect([...speeds]).toEqual(zoom === 1 ? [35] : [null]);
    }
  });

  it('never shows a moving vehicle at 0 km/h when it is too far away for a speed', () => {
    const tracker = new FeedTracker(), seen = new Set<string>();
    tracker.road = { vanishX: .5, horizonY: 0, depth: 20, cameraHeight: 6 };
    for (let i = 0; i < 40; i++) {
      tracker.update([car(100 + Math.max(0, i - 15) * 4, 32, .8, 28, 15)], i * .2, 480, 270);
      for (const box of tracker.boxesAt(i * .2)) seen.add(box.motion + ' ' + box.speedKmh);
    }
    expect(seen).toContain('stopped 0');
    expect(seen).toContain('moving null');
    expect(seen).not.toContain('moving 0');
  });

  it('picks up a fast vehicle when the detector only looks once a second', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 4; i++) tracker.update([car(100 + i * 190, 200, .5)], i * .8, 1280, 720);
    expect(tracker.boxesAt(2.4)).toMatchObject([{ id: 1 }]);
  });

  it('shows a weak vehicle only once it has moved over three sightings', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 6; i++) tracker.update([car(100 + i * 25, 200, .35), car(600, 400, .35)], i * .2, 1280, 720);
    expect(tracker.boxesAt(1).map(box => box.y)).toEqual([200]);
  });

  it('confirms a distant vehicle that only every other detail pass can see', () => {
    const tracker = new FeedTracker();
    for (let i = 0; i < 7; i++) tracker.update(i % 6 === 0 ? [car(500, 200, .5, 24, 18)] : [], i * .2, 1280, 720);
    expect(tracker.boxesAt(1.2)).toHaveLength(1);
  });
});

it('draws a box over a missed frame without counting it as seen', () => {
  const tracker = new FeedTracker();
  tracker.update([{ x: 100, y: 100, w: 60, h: 40, prob: .9, classId: 2, className: 'car' }], 1, 640, 360);
  expect(seenAt(tracker.boxesAt(1), 1)).toHaveLength(1);
  tracker.update([], 1.2, 640, 360);
  expect(tracker.boxesAt(1.2)).toHaveLength(1);
  expect(seenAt(tracker.boxesAt(1.2), 1.2)).toHaveLength(0);
});

describe('car, truck and bus labels', () => {
  const look = (classId: number, w: number, scores: { car: number; bus: number; truck: number }) => ({
    x: 640, y: 360, w, h: w * .7, prob: Math.max(scores.car, scores.bus, scores.truck), classId,
    className: classId === 2 ? 'car' : classId === 5 ? 'bus' : 'truck', classScores: scores,
  });
  const label = (...looks: ReturnType<typeof look>[]) => {
    const tracker = new FeedTracker();
    looks.forEach((box, i) => tracker.update([box], i * .2, 1280, 720));
    return tracker.boxesAt((looks.length - 1) * .2)[0]?.className;
  };
  const distantBus = (w: number) => look(5, w, { car: 0, bus: .78, truck: .11 });
  const closeTruck = look(7, 110, { car: 0, bus: .01, truck: .83 });

  it('trusts a close view over several distant ones', () => {
    const nearer = look(7, 70, { car: 0, bus: .08, truck: .53 });
    expect(label(distantBus(40), distantBus(48), distantBus(58), nearer, look(7, 88, { car: 0, bus: .01, truck: .83 }),
      closeTruck, closeTruck)).toBe('truck');
  });
  it('keeps a car a car through an unsure truck or bus reading', () => {
    const car = look(2, 90, { car: .8, bus: 0, truck: .1 });
    expect(label(car, look(7, 90, { car: .35, bus: 0, truck: .4 }), car)).toBe('car');
    const unsure = look(7, 90, { car: .4, bus: 0, truck: .45 });
    expect(label(unsure, unsure)).toBe('car');
  });
  it('still names a bus and a lorry', () => {
    expect(label(look(5, 90, { car: .05, bus: .8, truck: .2 }), look(5, 90, { car: .05, bus: .8, truck: .2 }))).toBe('bus');
    expect(label(closeTruck, closeTruck)).toBe('truck');
  });
  it('calls a large vehicle a truck unless it has clearly looked like a bus', () => {
    const either = look(5, 90, { car: .05, bus: .45, truck: .25 });
    expect(label({ ...either, prob: .7 }, { ...either, prob: .7 })).toBe('truck');
  });
  it('never boxes a road sign that faintly reads as a bus and stays put', () => {
    const sign = look(5, 60, { car: .02, bus: .44, truck: .1 });
    expect(label(...Array.from({ length: 12 }, () => sign))).toBeUndefined();
  });
});
