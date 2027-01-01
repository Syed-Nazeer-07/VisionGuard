import { describe, expect, it } from 'vitest';
import { placeLiveLabel, type OverlayRect } from './liveLabelPlacement';

const view = { x: 20, y: 30, w: 420, h: 280 };
const box = (x: number, y: number, w = 90, h = 55): OverlayRect => ({ x, y, w, h });
const collide = (a: OverlayRect, b: OverlayRect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe('vehicle label placement', () => {
  it('pins the label on top of the box at its left edge', () => {
    expect(placeLiveLabel(box(100, 140), view, 90, 18, [])).toEqual({ inside: false, rect: { x: 100, y: 122, w: 90, h: 18 } });
  });
  it('goes just inside the box only when there is no room above', () => {
    expect(placeLiveLabel(box(100, 32), view, 90, 18, [])).toMatchObject({ inside: true, rect: { y: 32 } });
  });
  it('does not flip in and out while a box hovers near the top', () => {
    const near = box(100, 50);
    expect(placeLiveLabel(near, view, 90, 18, [])!.inside).toBe(false);
    expect(placeLiveLabel(near, view, 90, 18, [], { inside: true })!.inside).toBe(true);
    expect(placeLiveLabel(box(100, 60), view, 90, 18, [], { inside: true })!.inside).toBe(false);
  });
  it('moves exactly as far as its vehicle does', () => {
    const first = placeLiveLabel(box(100, 140), view, 90, 18, [])!;
    const next = placeLiveLabel(box(110, 143), view, 90, 18, [], first)!;
    expect([next.rect.x - first.rect.x, next.rect.y - first.rect.y]).toEqual([10, 3]);
  });
  it('never puts a new label over another one', () => {
    const a = placeLiveLabel(box(100, 140), view, 90, 18, [])!;
    expect(placeLiveLabel(box(105, 150), view, 90, 18, [a.rect])).toBeNull();
    const clear = placeLiveLabel(box(100, 200), view, 90, 18, [a.rect])!;
    expect(collide(a.rect, clear.rect)).toBe(false);
  });
  it('keeps a shown label through a slight touch, and drops it once mostly covered', () => {
    const shown = { inside: false };
    const other = { x: 160, y: 122, w: 90, h: 18 };
    expect(placeLiveLabel(box(100, 140), view, 90, 18, [other], shown)).not.toBeNull();
    expect(placeLiveLabel(box(100, 140), view, 90, 18, [{ ...other, x: 120 }], shown)).toBeNull();
  });
  it('stays inside the picture at the right edge', () => {
    const { rect } = placeLiveLabel(box(410, 142, 28, 18), view, 130, 18, [])!;
    expect(rect.x + rect.w).toBeLessThanOrEqual(440);
  });
  it('rejects unusable geometry safely', () => {
    expect(placeLiveLabel(box(NaN, 140), view, 90, 18, [])).toBeNull();
    expect(placeLiveLabel(box(100, 140), view, 600, 18, [])).toBeNull();
  });
});
