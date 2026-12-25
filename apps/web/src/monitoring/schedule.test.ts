import { describe, expect, it } from 'vitest';
import { nextMonitorSlot, nextFocusedMonitorSlot, freshMonitorFrame, FRAME_MAX_AGE_MS } from './schedule';
import { MONITOR_SOURCES, MONITOR_CATALOG, availableMonitorSources } from './sources';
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
  it('samples fullscreen twice as often while all other cameras get fair turns',()=>{
    let cursor=0, previous:number|null=null;
    const order=Array.from({length:12},()=>{
      const pick=nextFocusedMonitorSlot(cursor,[true,true,true,true],2,previous)!;
      cursor=pick.cursor;previous=pick.index;return pick.index;
    });
    expect(order).toEqual([2,0,2,1,2,3,2,0,2,1,2,3]);
    expect(nextFocusedMonitorSlot(2,[true,true,false,true],2,null)?.index).toBe(3);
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
    expect(new Set(MONITOR_CATALOG.map(s => s.id)).size).toBe(MONITOR_CATALOG.length);
    expect(new Set(MONITOR_CATALOG.map(s => s.url)).size).toBe(MONITOR_CATALOG.length);
    const official = {
      'Iowa DOT': ['https://video.iowadot.gov', 'https://www.arcgis.com'],
      'Caltrans': ['https://wzmedia.dot.ca.gov', 'https://cwwp2.dot.ca.gov'],
    };
    for (const s of MONITOR_CATALOG) {
      expect([new URL(s.url).origin, new URL(s.catalog).origin]).toEqual(official[s.provider]);
      expect(s.url).toMatch(/playlist\.m3u8$/);
    }
  });
  it('never offers another active camera as a replacement', () => {
    expect(availableMonitorSources(MONITOR_SOURCES, 0).map(s=>s.id)).not.toContain(MONITOR_SOURCES[1].id);
    expect(availableMonitorSources(MONITOR_SOURCES, 0).map(s=>s.id)).toContain(MONITOR_SOURCES[0].id);
  });
});

it('prioritizes a previously stalled camera with a fresh decoded frame',()=>{
  expect(nextFocusedMonitorSlot(0,[true,true,true,true],null,3,[100,110,15,90])?.index).toBe(2);
  expect(nextFocusedMonitorSlot(1,[true,true,true,true],null,0,[10,10,10,10])?.index).toBe(1);
  expect(MONITOR_CATALOG).toHaveLength(10);
});
