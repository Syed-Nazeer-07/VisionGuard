import { describe, expect, it } from 'vitest';
import { groundPoint, pathKmh, SAMPLE_ROAD } from './roadPlane';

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

  /** The box of a vehicle driving away at a steady speed, 45 m from the camera at first. */
  const drive = (kmh: number, wobble = 0) => Array.from({ length: 12 }, (_, i) => {
    const along = 45 + kmh / 3.6 * i * .15;
    // Find the picture line that lies this far along the road.
    let near = 540, far = 366;
    for (let n = 0; n < 40; n++) { const mid = (near + far) / 2; if (at(600, mid).along < along) near = mid; else far = mid; }
    return { t: i * .15, x: 600, y: near - 20 + (i % 2 ? wobble : -wobble), w: 50, h: 40 };
  });
  it('recovers the speed of a steady drive, also when the boxes wobble', () => {
    expect(pathKmh(SAMPLE_ROAD, drive(60), 960, 540)).toBeCloseTo(60, 0);
    expect(Math.abs(pathKmh(SAMPLE_ROAD, drive(60, 1), 960, 540)! - 60)).toBeLessThan(6);
  });
  it('gives no speed from too few or too scattered sightings', () => {
    expect(pathKmh(SAMPLE_ROAD, drive(60).slice(0, 3), 960, 540)).toBeNull();
    expect(pathKmh(SAMPLE_ROAD, drive(30, 25), 960, 540)).toBeNull();
  });
});
