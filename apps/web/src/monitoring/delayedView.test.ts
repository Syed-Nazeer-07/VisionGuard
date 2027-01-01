import { describe, expect, it } from 'vitest';
import { pace } from './delayedView';

describe('how late a feed is shown', () => {
  it.each([[.12, .1], [.3, .22], [.6, .5]])('always has the promised sightings (age %f, interval %f)', (age, interval) => {
    const { delay, ahead } = pace(age, interval);
    // Just before a new result lands, the newest known one is this far behind the live picture.
    const oldest = age + interval;
    expect(delay - oldest).toBeGreaterThanOrEqual(ahead - 1e-9);
  });
  it('stays close to live on a fast device', () => {
    expect(pace(.12, .1).delay).toBeLessThan(.7);
  });
});
