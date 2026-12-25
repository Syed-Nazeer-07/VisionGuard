import { describe, expect, it } from 'vitest';
import { placeLiveLabel, type OverlayRect } from './liveLabelPlacement';

const bounds = { x: 20, y: 30, w: 420, h: 280 };
const box = (x: number, y: number, w = 90, h = 55): OverlayRect =>
  ({ x, y, w, h });
const collide = (a: OverlayRect, b: OverlayRect) =>
  a.x < b.x+b.w+2 && a.x+a.w+2 > b.x &&
  a.y < b.y+b.h+2 && a.y+a.h+2 > b.y;

describe('stable, speed-preserving vehicle labels', () => {
  it('pins the label just above the box at its left edge', () => {
    const p = placeLiveLabel(box(100, 140), bounds, [90, 60], [])!;
    expect(p).toMatchObject({ variant: 0, slot: 0 });
    expect(p.rect).toMatchObject({ x: 100, y: 121 });
  });
  it('goes just inside the box only when there is no room above', () => {
    const p = placeLiveLabel(box(100, 32), bounds, [90, 60], [])!;
    expect(p).toMatchObject({ slot: 1 });
    expect(p.rect.y).toBe(33);
  });
  it('uses the compact tag for a tiny distant vehicle', () => {
    const p = placeLiveLabel(box(100, 140, 14, 12), bounds, [110, 72], [])!;
    expect(p).toMatchObject({ variant: 1, slot: 0 });
  });
  it('follows its vehicle and is left out, never moved, when another label is there',()=>{
    const first=placeLiveLabel(box(100,140),bounds,[90,60],[])!;
    const next=placeLiveLabel(box(110,140),bounds,[90,60],[],first)!;
    expect(next.slot).toBe(first.slot);
    expect(next.rect.x-first.rect.x).toBe(10);
    expect(placeLiveLabel(box(110,140),bounds,[90,60],[next.rect],first)).toBeNull();
  });
  it('uses a short class-only tag when a longer label will not fit',()=>{
    const p=placeLiveLabel(box(100,140),bounds,[600,550,38],[])!;
    expect(p.variant).toBe(2);
  });
  it('new distant vehicles keep the compact version, which still contains speed text', () => {
    const labels = ['#7 CAR ≈45 km/h', 'CAR ≈45 km/h'];
    const placement = placeLiveLabel(box(200, 130, 18, 17), bounds,
      [119, 80], [])!;
    expect(placement.variant).toBe(1);
    expect(labels[placement.variant]).toContain('km/h');
    expect(labels[placement.variant]).toContain('CAR');
  });
  it('never overlaps two labels', () => {
    const a = placeLiveLabel(box(100,140), bounds, [90,60],[])!;
    const b = placeLiveLabel(box(105,150), bounds,[90,60],[a.rect]);
    expect(b === null || !collide(a.rect,b.rect)).toBe(true);
  });
  it('keeps the tag on its vehicle when right-edge clamp is necessary', () => {
    const p = placeLiveLabel(box(410, 142, 28, 18),bounds,[130,75],[])!;
    expect(p.rect.x+p.rect.w).toBeLessThanOrEqual(439);
  });
  it('suppresses only the label if every candidate overlaps other tags', () => {
    const p = placeLiveLabel(box(100,140),bounds,[120,80],[bounds]);
    expect(p).toBeNull();
  });
  it('rejects unusable geometry safely', () => {
    expect(placeLiveLabel(box(NaN,140),bounds,[90,60],[])).toBeNull();
    expect(placeLiveLabel(box(100,140),bounds,[600,550],[])).toBeNull();
  });
});
