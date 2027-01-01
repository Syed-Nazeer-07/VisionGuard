import type { BoundingBox } from '../pipeline/types';
import type { Doubt } from '../pipeline/tracker/feedTracker';
import { pairPlace, takeHalf, type Place } from './pairFrame';

/**
 * A closer look at part of a camera's picture, for vehicles that are too small
 * or too hidden in the whole one. A part about half as wide and half as high
 * fills its share of the detector picture at twice the size, so one pass holds
 * close-ups of two cameras.
 */
export type Region = { x: number; y: number; w: number; h: number };

const WIDE = .55, HIGH = .48;
// The lowest part is left out: vehicles there are close and large already. The
// parts overlap, so a vehicle cut off in one lies well inside another.
const COLUMNS = [0, .45], ROWS = [0, .18, .36];
/** A vehicle in doubt counts as much as this many turns of waiting. */
const DOUBT = 3, URGENT = 20;

export function closeUpRegions(width: number, height: number): Region[] {
  const w = Math.round(width * WIDE), h = Math.round(height * HIGH);
  return ROWS.flatMap(y => COLUMNS.map(x => ({
    x: Math.min(width - w, Math.round(x * width)), y: Math.round(y * height), w, h
  })));
}

const holds = (region: Region, box: Doubt) =>
  box.x - box.w / 2 >= region.x && box.x + box.w / 2 <= region.x + region.w &&
  box.y - box.h / 2 >= region.y && box.y + box.h / 2 <= region.y + region.h;

/** The part to look at next: where vehicles are in doubt, or that has waited longest. */
export function nextRegion(regions: readonly Region[], doubts: readonly Doubt[], lookedAt: readonly number[], turn: number): number {
  let best = 0, most = -Infinity;
  regions.forEach((region, i) => {
    const waited = Math.min(regions.length * 2, turn - (lookedAt[i] ?? -Infinity));
    const score = doubts.reduce((sum, box) => holds(region, box) ? sum + (box.urgent ? URGENT : DOUBT) : sum, waited);
    if (score > most) { most = score; best = i; }
  });
  return best;
}

/** Where a close-up lies in the shared picture. */
export const closeUpPlace = (region: Region, half: 0 | 1): Place => pairPlace(region.w, region.h, half);

/** The detections of one close-up, in the camera's own pixels. What the
 * close-up cuts off is left out, unless the camera's picture ends there too. */
export function takeCloseUp(boxes: readonly BoundingBox[], place: Place, region: Region, width: number, height: number): BoundingBox[] {
  const edge = 2;
  return takeHalf(boxes, place, region.w, region.h).flatMap(box => {
    if ((region.x > 0 && box.x - box.w / 2 < edge) || (region.y > 0 && box.y - box.h / 2 < edge) ||
      (region.x + region.w < width && box.x + box.w / 2 > region.w - edge) ||
      (region.y + region.h < height && box.y + box.h / 2 > region.h - edge)) return [];
    return [{ ...box, x: box.x + region.x, y: box.y + region.y }];
  });
}
