import { describe, expect, it } from 'vitest';
import { calculateMotion, hasFreshOpticalObservation, projectLiveTracks, type LiveTrack } from './liveProjection';

const vehicle: LiveTrack = {
  id: 7, className: 'car', confidence: 0.92,
  x: 100, y: 60, w: 42, h: 28, vx: 50, vy: 0, motionPxPerSec: 50
};

describe('live playback projected vehicle overlays', () => {
  it('projects source-space boxes smoothly at intermediate display frame times', () => {
    const result = projectLiveTracks([vehicle], 2, 2.12, 200, 100);
    expect(result).toHaveLength(1);
    expect(result[0].x).toBeCloseTo(106);
    expect(result[0].w).toBe(42);
  });
  it('hides outward-moving vehicles as soon as their boxes reach the edge', () => {
    const departing = { ...vehicle, x: 179, w: 42, vx: 45 };
    expect(projectLiveTracks([departing], 2, 2, 200, 100)).toEqual([]);
    const approaching = { ...departing, x: 166 };
    expect(projectLiveTracks([approaching], 2, 2, 200, 100)).toHaveLength(1);
  });
  it('expires an orphaned overlay within a fraction of a second', () => {
    expect(projectLiveTracks([vehicle], 2, 2.23, 200, 100)).toEqual([]);
  });
  it('bridges a brief low-motion optical gap without blinking, but still expires', () => {
    const confirmed = { ...vehicle, vx: 15, lastOpticalAt: 2 };
    expect(projectLiveTracks([confirmed], 2, 2.29, 200, 100)).toHaveLength(1);
    expect(projectLiveTracks([confirmed], 2, 2.35, 200, 100)).toEqual([]);
  });
  it('does not prolong high-speed, unconfirmed or predicted ghosts', () => {
    const fast = { ...vehicle, vx: 175, lastOpticalAt: 2 };
    expect(projectLiveTracks([fast], 2, 2.23, 200, 100)).toEqual([]);
    const noOptical = { ...vehicle, lastOpticalAt: undefined };
    expect(projectLiveTracks([noOptical], 2, 2.23, 200, 100)).toEqual([]);
    const predicted = { ...vehicle, vx: 0, isPredicted: true, lastOpticalAt: 2 };
    expect(projectLiveTracks([predicted], 2, 2.23, 200, 100)).toEqual([]);
  });
  it('continues to drop slow optical boxes when they exit the image', () => {
    const leaving = { ...vehicle, x: 193, vx: 15, lastOpticalAt: 2 };
    expect(projectLiveTracks([leaving], 2, 2.28, 200, 100)).toEqual([]);
  });

  it('immediately removes boxes beyond the video edge', () => {
    const leaving = { ...vehicle, x: 203, w: 24, vx: 100 };
    expect(projectLiveTracks([leaving], 2, 2.18, 200, 100)).toEqual([]);
  });
  it('removes a departing vehicle while a clipped ghost would still have been displayed', () => {
    const leaving = { ...vehicle, x: 189, w: 46, vx: 0 };
    // Only 73.9% visible initially (still on screen), but after moving
    // farther off the image boundary less than 60% remains, so hide.
    expect(projectLiveTracks([{ ...leaving, x: 198 }], 2, 2.1, 200, 100)).toEqual([]);
    expect(projectLiveTracks([{ ...leaving, x: 182 }], 2, 2.1, 200, 100)).toHaveLength(1);
  });
  it('does not display a car whose center has already left the source image', () => {
    const leaving = { ...vehicle, x: 201, w: 100, vx: 0 };
    expect(projectLiveTracks([leaving], 2, 2.05, 200, 100)).toEqual([]);
  });
  it('recognizes fresh optical observations during a late detector response', () => {
    expect(hasFreshOpticalObservation(10, 10.10)).toBe(true);
    expect(hasFreshOpticalObservation(10, 10.24)).toBe(false);
    expect(hasFreshOpticalObservation(undefined, 10.1)).toBe(false);
    expect(hasFreshOpticalObservation(10, Number.NaN)).toBe(false);
  });
  it('expires predicted overlays after the last observed pixel match', () => {
    const predicted = { ...vehicle, isPredicted: true, lastOpticalAt: 2 };
    expect(projectLiveTracks([predicted], 2.1, 2.14, 200, 100)).toHaveLength(1);
    expect(projectLiveTracks([predicted], 2.18, 2.18, 200, 100)).toEqual([]);
    expect(projectLiveTracks([{ ...predicted, lastOpticalAt: undefined }],
      2.1, 2.1, 200, 100)).toEqual([]);
  });
  it('suppresses stale boxes rather than leaving them floating on the scene', () => {
    expect(projectLiveTracks([vehicle], 2, 2.56, 200, 100)).toEqual([]);
  });
  it('discards results after a backwards seek', () => {
    expect(projectLiveTracks([vehicle], 3, 2.5, 200, 100)).toEqual([]);
  });
  it('rejects invalid geometry and insufficient detection confidence', () => {
    expect(projectLiveTracks([{ ...vehicle, w: NaN }], 2, 2.1, 200, 100)).toEqual([]);
    expect(projectLiveTracks([{ ...vehicle, confidence: 0.1 }], 2, 2.1, 200, 100)).toEqual([]);
  });
  it('measures source-pixel motion while refusing fake km/h for first sighting', () => {
    expect(calculateMotion(undefined, vehicle, 2).motionPxPerSec).toBeNull();
    const p = calculateMotion({ x: 50, y: 60, h: 28, time: 1, vx: 0, vy: 0 }, vehicle, 2);
    expect(p.motionPxPerSec).toBeCloseTo(30);
  });
});

it('rejects non-finite or out-of-range detection confidence', () => {
  for (const confidence of [NaN, Infinity, 1.01]) {
    expect(projectLiveTracks([{ ...vehicle, confidence }], 2, 2.1, 200, 100)).toEqual([]);
  }
});
it('does not compute motion from a non-finite media timestamp', () => {
  expect(calculateMotion({ x: 50, y: 60, h: 28, time: 1, vx: 0, vy: 0 }, vehicle, NaN).motionPxPerSec).toBeNull();
});

it('does not move the box center merely because the detected vehicle gets taller',()=>{
  const motion=calculateMotion({x:100,y:60,h:28,time:1,vx:0,vy:0},{x:100,y:60,h:42},1.1);
  expect(motion.vx).toBe(0);
  expect(motion.vy).toBe(0);
});
