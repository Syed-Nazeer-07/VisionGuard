// @ts-ignore
import munkres from 'munkres-js';
import type { BoundingBox } from '../types';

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

export function matchDetectionsToTracks(
  detections: BoundingBox[],
  tracks: { getState: () => { cx: number; cy: number; w: number; h: number }; classId?: number }[],
  iouThreshold: number
): { matches: [number, number][]; unmatchedDetections: number[]; unmatchedTracks: number[] } {
  if (tracks.length === 0) {
    return {
      matches: [],
      unmatchedDetections: detections.map((_, i) => i),
      unmatchedTracks: []
    };
  }

  if (detections.length === 0) {
    return {
      matches: [],
      unmatchedDetections: [],
      unmatchedTracks: tracks.map((_, i) => i)
    };
  }

  if (!Number.isFinite(iouThreshold) || iouThreshold < 0 || iouThreshold > 1)
    throw new RangeError('IoU threshold must be between zero and one');
  // Optimize valid association count first, then overlap. A threshold applied
  // only after the Hungarian assignment can sacrifice a second valid match
  // in favor of one perfect match plus an inadmissible one.
  // Rectangular assignment still works: an invalid edge costs more than
  // every possible change in the total of valid edge costs.
  const invalidCost = Math.min(tracks.length, detections.length) + 1;
  const costMatrix: number[][] = [];
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    const trackState = track.getState();
    const row: number[] = [];
    for (let j = 0; j < detections.length; j++) {
      const det = detections[j];
      // Class gating by group: tracks cannot associate with detections of a different object kind
      if (track.classId !== undefined && det.classId !== undefined && classGroup(track.classId) !== classGroup(det.classId)) {
        row.push(invalidCost);
        continue;
      }
      const iou = getIOU(
        { x: trackState.cx, y: trackState.cy, w: trackState.w, h: trackState.h },
        det
      );
      // Cost is 1 - IOU. Munkres minimizes cost.
      row.push(iou > 0 && iou >= iouThreshold ? 1 - iou : invalidCost);
    }
    costMatrix.push(row);
  }

  const assignments = assignNearby(costMatrix, invalidCost);
  const matches: [number, number][] = [];
  const unmatchedTracks = new Set(tracks.map((_, i) => i));
  const unmatchedDetections = new Set(detections.map((_, i) => i));

  for (const [trackIdx, detIdx] of assignments) {
    const cost = costMatrix[trackIdx]?.[detIdx];
    if (cost !== undefined && cost < invalidCost) {
      matches.push([trackIdx, detIdx]);
      unmatchedTracks.delete(trackIdx);
      unmatchedDetections.delete(detIdx);
    }
  }

  return {
    matches,
    unmatchedTracks: Array.from(unmatchedTracks),
    unmatchedDetections: Array.from(unmatchedDetections)
  };
}

/** Solve only connected groups of admissible edges. A distant car with one
 * possible match should never inflate a crowded intersection's cost matrix. */
export function assignNearby(costs: number[][], invalid: number): [number, number][] {
  const byColumn = new Map<number, number[]>();
  const edges = costs.map((row, i) => {
    const columns: number[] = [];
    row.forEach((cost, j) => {
      if (!(cost < invalid)) return;
      columns.push(j);
      const rows = byColumn.get(j) ?? [];
      rows.push(i);
      byColumn.set(j, rows);
    });
    return columns;
  });
  const seen = new Set<number>();
  const pairs: [number, number][] = [];
  for (let i = 0; i < edges.length; i++) {
    if (seen.has(i) || !edges[i].length) continue;
    const rows = [i], columns = new Set<number>();
    seen.add(i);
    for (const row of rows) {
      for (const col of edges[row]) {
        if (columns.has(col)) continue;
        columns.add(col);
        for (const next of byColumn.get(col)!) {
          if (seen.has(next)) continue;
          seen.add(next);
          rows.push(next);
        }
      }
    }
    const cols = Array.from(columns);
    if (rows.length === 1 && cols.length === 1) {
      pairs.push([i, cols[0]]);
      continue;
    }
    const matrix = rows.map(row => cols.map(col => costs[row][col]));
    for (const [r, k] of munkres(matrix)) {
      if (matrix[r]?.[k] < invalid) pairs.push([rows[r], cols[k]]);
    }
  }
  return pairs;
}
