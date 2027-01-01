import { describe, expect, it, vi } from 'vitest';
import { paintLiveOverlay, pictureBounds } from './liveOverlay';
import type { LiveTrack } from '../tracker/liveProjection';

const track: LiveTrack = {
  id: 4, className: 'car', confidence: .9, x: 200, y: 400, w: 100, h: 200,
  vx: 0, vy: 0, motionPxPerSec: null, lastDetectedAt: 1, speedKmh: null
};
function canvas() {
  return {
    save: vi.fn(), restore: vi.fn(), scale: vi.fn(), beginPath: vi.fn(),
    rect: vi.fn(), clip: vi.fn(), setLineDash: vi.fn(), strokeRect: vi.fn(),
    measureText: vi.fn((label:string)=>({width:label.length*6})),fillRect:vi.fn(),fillText:vi.fn()
  };
}
const frame = { width: 400, height: 800 };
const viewport = { width: 800, height: 450, dpr: 2 };

describe('live overlay renderer', () => {
  it('matches a portrait video’s contain geometry and distinguishes predicted boxes', () => {
    const context = canvas();
    paintLiveOverlay(context as unknown as CanvasRenderingContext2D, [{ ...track, isPredicted: true }],
      frame, viewport, new Map(), 1000, { boxes: true, labels: false });
    expect(context.scale).toHaveBeenCalledWith(2, 2);
    expect(context.rect).toHaveBeenCalledWith(287.5, 0, 225, 450);
    expect(context.strokeRect).toHaveBeenCalledWith(371.875, 168.75, 56.25, 112.5);
    expect(context.setLineDash).toHaveBeenCalledWith([4, 3]);
  });

  it('keeps visual observations available to telemetry while boxes are hidden', () => {
    const context = canvas();
    const seen = paintLiveOverlay(context as unknown as CanvasRenderingContext2D,
      [track], frame, viewport, new Map(), 1000, { boxes: false, labels: false });
    expect(seen).toEqual([track]);
    expect(context.strokeRect).not.toHaveBeenCalled();
  });
});

it('keeps the whole label, speed included, on a distant vehicle', () => {
  const context = canvas();
  const distant = { ...track, w: 30, h: 24, speedKmh: 42 };
  const anchors = new Map([[distant.id, { inside: false, lastSeenMs: 990 }]]);
  paintLiveOverlay(context as unknown as CanvasRenderingContext2D, [distant], frame, viewport, anchors, 1000, { boxes: true, labels: true });
  expect(context.fillText).toHaveBeenCalledWith('Car 4 · ≈42 km/h', expect.any(Number), expect.any(Number));
});

it('fills a tile from the bottom up, so the road nearest the camera is never cut off', () => {
  expect(pictureBounds({ width: 400, height: 300 }, { width: 400, height: 200, dpr: 1, fit: 'cover' }))
    .toEqual({ scale: 1, x: 0, y: -100, w: 400, h: 300 });
});

it('reveals only the pointed vehicle when labels are off, accounting for letterboxing', () => {
  const context = canvas();
  const tracks = [track, {...track, id:5, y:120}];
  paintLiveOverlay(context as unknown as CanvasRenderingContext2D, tracks, frame, viewport, new Map(), 0,
    {boxes:true,labels:false,pointer:{x:400,y:220}});
  expect(context.fillText).toHaveBeenCalledTimes(1);
  expect(context.fillText).toHaveBeenCalledWith('Car 4 · 90%', expect.any(Number), expect.any(Number));
});

it('leaves out a vehicle in the part of the picture that a tile trims off', () => {
  const near = { ...track, id: 1, x: 200, y: 250, w: 60, h: 40 }, trimmed = { ...near, id: 2, y: 60 };
  const seen = paintLiveOverlay(canvas() as unknown as CanvasRenderingContext2D, [near, trimmed], { width: 400, height: 300 },
    { width: 400, height: 200, dpr: 1, fit: 'cover' }, new Map(), 0, { boxes: true, labels: true });
  expect(seen.map(vehicle => vehicle.id)).toEqual([1]);
});
