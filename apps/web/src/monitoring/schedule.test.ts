import { describe, expect, it } from 'vitest';
import { nextCloseUps, nextMonitorFeeds, freshMonitorFrame, FRAME_MAX_AGE_MS } from './schedule';
import { MONITOR_SOURCES, MONITOR_CATALOG, availableMonitorSources } from './sources';

const ALL = [true, true, true, true];
/** Run a number of passes; returns which cameras each one looked at. */
function passes(count: number, eligible: readonly boolean[], focus: number | null = null) {
  const submitted = [0, 0, 0, 0];
  return Array.from({ length: count }, (_, turn) => {
    const feeds = nextMonitorFeeds(eligible, submitted, focus, turn);
    feeds.forEach(i => { submitted[i] = turn + 1; });
    return feeds;
  });
}

describe('monitor scheduling and source selection', () => {
  it('looks at all four cameras equally often, two in a pass', () => {
    expect(passes(4, ALL)).toEqual([[0, 1], [2, 3], [0, 1], [2, 3]]);
  });
  it('gives the full-screen camera most passes and never forgets the others', () => {
    const order = passes(12, ALL, 2);
    expect(order.filter(feeds => feeds[0] === 2 && feeds.length === 1)).toHaveLength(9);
    for (const i of [0, 1, 3]) expect(order.some(feeds => feeds.includes(i))).toBe(true);
  });
  it('skips offline cameras without holding up the others', () => {
    expect(nextMonitorFeeds([true, false, false, true], [5, 0, 0, 9])).toEqual([0, 3]);
    expect(nextMonitorFeeds([true, false, false, false], [5, 0, 0, 0])).toEqual([0]);
    expect(nextMonitorFeeds([false, false, false, false], [0, 0, 0, 0])).toEqual([]);
    expect(nextMonitorFeeds([true, true, false, true], [0, 0, 0, 0], 2)).toEqual([0, 1]);
    expect(nextMonitorFeeds([false, false, true, false], [0, 0, 0, 0], 2, 3)).toEqual([2]);
  });
  it('takes the cameras that have waited longest first', () => {
    expect(nextMonitorFeeds(ALL, [100, 110, 15, 90])).toEqual([2, 3]);
    expect(MONITOR_CATALOG).toHaveLength(8);
  });
  it('expires stale or future results', () => {
    expect(freshMonitorFrame(100, 100 + FRAME_MAX_AGE_MS)).toBe(true);
    expect(freshMonitorFrame(100, 101 + FRAME_MAX_AGE_MS)).toBe(false);
    expect(freshMonitorFrame(100, 99)).toBe(false);
  });
  it('includes only four distinct official HTTPS HLS catalog sources', () => {
    expect(MONITOR_SOURCES).toHaveLength(4);
    expect(new Set(MONITOR_SOURCES.map(s => s.url)).size).toBe(4);
    for (const s of MONITOR_CATALOG) {
      expect(new URL(s.url).origin).toBe('https://video.iowadot.gov');
      expect(s.url).toMatch(/playlist\.m3u8$/);
      expect(new URL(s.catalog).origin).toBe('https://www.arcgis.com');
    }
  });
  it('never offers another active camera as a replacement', () => {
    expect(availableMonitorSources(MONITOR_SOURCES, 0).map(s=>s.id)).not.toContain(MONITOR_SOURCES[1].id);
    expect(availableMonitorSources(MONITOR_SOURCES, 0).map(s=>s.id)).toContain(MONITOR_SOURCES[0].id);
  });
});

describe('close-up turns', () => {
  it('takes the two cameras that have waited longest and skips those that are off', () => {
    expect(nextCloseUps(ALL, [5, 1, 9, 3])).toEqual([1, 3]);
    expect(nextCloseUps([true, false, true, true], [5, 1, 9, 3])).toEqual([3, 0]);
    expect(nextCloseUps([false, false, false, false], [0, 0, 0, 0])).toEqual([]);
  });
});
