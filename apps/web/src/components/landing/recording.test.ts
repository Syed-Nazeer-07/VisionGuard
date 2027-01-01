import { describe, expect, it } from 'vitest';
import shippedText from '../../../public/imagery/motorway-sample-tracks.json?raw';
import { tracksAt, type Recording } from './recording';

describe('recorded detections on the landing page', () => {
  const recording: Recording = { width: 960, height: 540, step: .1,
    tracks: [{ id: 1, type: 'car', from: 2, at: [100, 50, 20, 10, 0, 110, 52, 22, 12, 40] }] };
  it('moves a vehicle evenly between two samples and shows it only while it was seen', () => {
    expect(tracksAt(recording, .1)).toEqual([]);
    const [between] = tracksAt(recording, .25);
    expect(between.x).toBeCloseTo(105);
    expect(between.w).toBeCloseTo(21);
    expect(between.speedKmh).toBeNull();
    expect(tracksAt(recording, .3)[0].speedKmh).toBe(40);
    expect(tracksAt(recording, .45)).toEqual([]);
  });
  it('ships a complete recording of the sample clip', () => {
    const shipped: Recording = JSON.parse(shippedText);
    for (const { at } of shipped.tracks) {
      expect(at.length % 5).toBe(0);
      expect(at.every(Number.isFinite)).toBe(true);
    }
    // The road ends below this line: no box may float in the trees above it.
    for (let time = 0; time < 19; time += .1)
      for (const box of tracksAt(shipped, time)) expect(box.y + box.h / 2).toBeGreaterThan(305);
    for (let time = 1; time < 18; time += 1) expect(tracksAt(shipped, time).length).toBeGreaterThan(3);
  });
});
