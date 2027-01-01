import { describe, expect, it } from 'vitest';
import type { BoundingBox } from '../pipeline/types';
import { closeUpPlace, closeUpRegions, nextRegion, takeCloseUp } from './closeUp';
import { pairPlace } from './pairFrame';

const regions = closeUpRegions(480, 270);
const box = (x: number, y: number, w: number, h: number): BoundingBox => ({ x, y, w, h, prob: .6, classId: 2, className: 'car' });

describe('close-ups', () => {
  it('shows a part of the picture about twice as large as the shared picture does', () => {
    expect(closeUpPlace(regions[0], 0).scale / pairPlace(480, 270, 0).scale).toBeGreaterThan(2);
  });

  it('fits every small vehicle outside the lowest part whole into at least one of them', () => {
    for (let x = 14; x <= 466; x += 4) for (let y = 14; y <= 210; y += 4) {
      expect(regions.some(r => x - 12 >= r.x && x + 12 <= r.x + r.w && y - 12 >= r.y && y + 12 <= r.y + r.h), x + ',' + y).toBe(true);
    }
  });

  it('visits every part in turn, sooner where a vehicle is in doubt', () => {
    const looked: number[] = [];
    for (let turn = 0; turn < regions.length; turn++) looked[nextRegion(regions, [], looked, turn)] = turn;
    expect(looked.slice().sort()).toEqual(regions.map((_, i) => i));
    // The part looked at a moment ago comes round again at once for a vehicle
    // that only a close-up has found.
    const r = regions[looked.indexOf(regions.length - 1)];
    const doubt = { x: r.x + r.w / 2, y: r.y + r.h / 2, w: 20, h: 12, urgent: true };
    const chosen = regions[nextRegion(regions, [doubt], looked, regions.length)];
    expect(doubt.x > chosen.x && doubt.x < chosen.x + chosen.w && doubt.y > chosen.y && doubt.y < chosen.y + chosen.h).toBe(true);
  });

  it('puts detections back where they are in the camera picture', () => {
    const region = regions[3], place = closeUpPlace(region, 1);
    const inPair = box(place.x + 100 * place.scale, place.y + 60 * place.scale, 24 * place.scale, 12 * place.scale);
    const [found] = takeCloseUp([inPair], place, region, 480, 270);
    expect(found.x).toBeCloseTo(region.x + 100, 0);
    expect(found.y).toBeCloseTo(region.y + 60, 0);
    expect(found.w).toBeCloseTo(24, 0);
  });

  it('leaves out a vehicle that the close-up cuts off, but not one the camera cuts off', () => {
    const region = regions[0], place = closeUpPlace(region, 0);
    const at = (x: number) => box(place.x + x * place.scale, place.y + 60 * place.scale, 30 * place.scale, 14 * place.scale);
    expect(takeCloseUp([at(region.w - 10)], place, region, 480, 270)).toHaveLength(0);
    expect(takeCloseUp([at(12)], place, region, 480, 270)).toHaveLength(1);
  });
});
