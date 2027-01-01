import type { BoundingBox } from '../pipeline/types';

/**
 * Two cameras in one detector picture. The detector takes a 640 x 640 square and
 * a wide camera fills half of it, so a second camera fits underneath at nearly
 * the same size. Four cameras then need two passes, not four.
 */
export const PAIR_SIZE = 640;
const GAP = 8;
const HALF = (PAIR_SIZE - GAP) / 2;

export type Place = { x: number; y: number; w: number; h: number; scale: number };

export function pairPlace(width: number, height: number, half: 0 | 1): Place {
  const scale = Math.min(PAIR_SIZE / width, HALF / height);
  const w = Math.round(width * scale), h = Math.round(height * scale);
  return { w, h, scale, x: Math.round((PAIR_SIZE - w) / 2), y: half * (HALF + GAP) + Math.round((HALF - h) / 2) };
}

export function drawPair(canvas: HTMLCanvasElement, sources: readonly HTMLCanvasElement[], places: readonly Place[],
  parts: readonly ({ x: number; y: number; w: number; h: number } | undefined)[] = []) {
  if (canvas.width !== PAIR_SIZE) canvas.width = PAIR_SIZE;
  if (canvas.height !== PAIR_SIZE) canvas.height = PAIR_SIZE;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas unavailable.');
  context.fillStyle = 'rgb(114,114,114)';
  context.fillRect(0, 0, PAIR_SIZE, PAIR_SIZE);
  context.imageSmoothingQuality = 'high';
  sources.forEach((source, i) => {
    const part = parts[i], { x, y, w, h } = places[i];
    if (part) context.drawImage(source, part.x, part.y, part.w, part.h, x, y, w, h);
    else context.drawImage(source, x, y, w, h);
  });
}

/** The detections of one camera, in that camera's own pixels. */
export function takeHalf(boxes: readonly BoundingBox[], place: Place, width: number, height: number): BoundingBox[] {
  return boxes.flatMap(box => {
    if (box.x < place.x || box.x > place.x + place.w || box.y < place.y || box.y > place.y + place.h) return [];
    const left = Math.max(0, (box.x - box.w / 2 - place.x) / place.scale);
    const top = Math.max(0, (box.y - box.h / 2 - place.y) / place.scale);
    const right = Math.min(width, (box.x + box.w / 2 - place.x) / place.scale);
    const bottom = Math.min(height, (box.y + box.h / 2 - place.y) / place.scale);
    return right - left < 2 || bottom - top < 2 ? [] :
      [{ ...box, x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top }];
  });
}
