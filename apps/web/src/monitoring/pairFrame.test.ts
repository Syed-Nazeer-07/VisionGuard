import { describe, expect, it } from 'vitest';
import { PAIR_SIZE, pairPlace, takeHalf } from './pairFrame';

const box = (x: number, y: number, w = 40, h = 30) => ({ x, y, w, h, prob: .8, classId: 2, className: 'car' });

describe('two cameras in one detector picture', () => {
  it.each([[480, 270], [1920, 1080], [640, 480]])('fits two %i x %i pictures without overlap', (width, height) => {
    const top = pairPlace(width, height, 0), bottom = pairPlace(width, height, 1);
    expect(top.y).toBeGreaterThanOrEqual(0);
    expect(top.y + top.h).toBeLessThan(bottom.y);
    expect(bottom.y + bottom.h).toBeLessThanOrEqual(PAIR_SIZE);
    expect(top.w / top.h).toBeCloseTo(width / height, 1);
  });
  it('gives each camera its own vehicles, in its own pixels', () => {
    const places = [pairPlace(480, 270, 0), pairPlace(480, 270, 1)];
    const inPair = places.map((place, i) => box(place.x + (100 + i * 50) * place.scale, place.y + 90 * place.scale,
      40 * place.scale, 30 * place.scale));
    places.forEach((place, i) => {
      const [found, ...rest] = takeHalf(inPair, place, 480, 270);
      expect(rest).toEqual([]);
      expect(found.x).toBeCloseTo(100 + i * 50, 3);
      expect(found.y).toBeCloseTo(90, 3);
      expect(found.w).toBeCloseTo(40, 3);
    });
  });
  it('cuts a box at the edge of its camera', () => {
    const place = pairPlace(480, 270, 0);
    const [found] = takeHalf([box(place.x + 5, place.y + 50)], place, 480, 270);
    expect(found.x - found.w / 2).toBe(0);
  });
});
