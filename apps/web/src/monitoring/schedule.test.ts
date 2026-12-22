import { describe, expect, it } from 'vitest';
import { nextMonitorSlot, freshMonitorFrame, FRAME_MAX_AGE_MS } from './schedule';
import { MONITOR_SOURCES } from './sources';
describe('monitor scheduling and source selection', () => {
  it('visits four eligible feeds fairly without queueing frames', () => {
    let cursor = 0;
    const slots = Array.from({ length: 8 }, () => {
      const next = nextMonitorSlot(cursor, [true,true,true,true])!;
      cursor = (next + 1) % 4;
      return next;
    });
    expect(slots).toEqual([0,1,2,3,0,1,2,3]);
  });
  it('skips offline sources without blocking healthy feeds', () => {
    expect(nextMonitorSlot(1, [true,false,false,true])).toBe(3);
    expect(nextMonitorSlot(3, [true,false,false,false])).toBe(0);
    expect(nextMonitorSlot(0, [false,false,false,false])).toBeNull();
  });
  it('expires stale or future results', () => {
    expect(freshMonitorFrame(100, 100 + FRAME_MAX_AGE_MS)).toBe(true);
    expect(freshMonitorFrame(100, 101 + FRAME_MAX_AGE_MS)).toBe(false);
    expect(freshMonitorFrame(100, 99)).toBe(false);
  });
  it('includes only four distinct official HTTPS HLS catalog sources', () => {
    expect(MONITOR_SOURCES).toHaveLength(4);
    expect(new Set(MONITOR_SOURCES.map(s => s.url)).size).toBe(4);
    for (const s of MONITOR_SOURCES) {
      expect(new URL(s.url).origin).toBe('https://wzmedia.dot.ca.gov');
      expect(s.url).toMatch(/playlist\.m3u8$/);
      expect(new URL(s.catalog).origin).toBe('https://cwwp2.dot.ca.gov');
    }
  });
});
