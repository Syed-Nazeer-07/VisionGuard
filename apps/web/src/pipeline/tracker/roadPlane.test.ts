import { describe, expect, it } from 'vitest';
import { groundPoint, SAMPLE_ROAD } from './roadPlane';

const at = (x: number, y: number) => groundPoint(SAMPLE_ROAD, x, y, 960, 540)!;

describe('sample road', () => {
  it('matches the lane markings it was taken from', () => {
    // Near ends of two dashes on the right-hand carriageway: 18 m apart.
    expect(at(551, 434).along - at(578, 493).along).toBeCloseTo(18, 0);
    // A dash on the left-hand carriageway is 6 m long.
    expect(at(150, 465).along - at(150, 488).along).toBeCloseTo(6, 0);
    // Centre line to the edge of that lane.
    expect(at(551, 481).across - at(446, 481).across).toBeCloseTo(3.75, 0);
  });

  it('gives no distance near the horizon', () => {
    expect(groundPoint(SAMPLE_ROAD, 600, 320, 960, 540)).toBeNull();
  });
});
