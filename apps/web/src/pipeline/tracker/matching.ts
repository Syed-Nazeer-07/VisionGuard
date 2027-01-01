export function getIOU(box1: {x: number, y: number, w: number, h: number}, box2: {x: number, y: number, w: number, h: number}): number {
  if (![box1.x, box1.y, box1.w, box1.h, box2.x, box2.y, box2.w, box2.h].every(Number.isFinite) ||
      box1.w <= 0 || box1.h <= 0 || box2.w <= 0 || box2.h <= 0) return 0;
  const x1 = Math.max(box1.x - box1.w / 2, box2.x - box2.w / 2);
  const y1 = Math.max(box1.y - box1.h / 2, box2.y - box2.h / 2);
  const x2 = Math.min(box1.x + box1.w / 2, box2.x + box2.w / 2);
  const y2 = Math.min(box1.y + box1.h / 2, box2.y + box2.h / 2);

  const w = Math.max(0, x2 - x1);
  const h = Math.max(0, y2 - y1);

  const intersection = w * h;
  const area1 = box1.w * box1.h;
  const area2 = box2.w * box2.h;

  const union = area1 + area2 - intersection;
  return Number.isFinite(union) && union > 0 ? intersection / union : 0;
}

/**
 * COCO classes that detectors routinely confuse frame to frame (car / bus / truck) form one
 * association group. Everything else is its own group, so a person can never take over a car.
 */
export function classGroup(classId: number): number {
  if (classId === 2 || classId === 5 || classId === 7) return 2;
  return classId;
}
