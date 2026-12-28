import type { BoundingBox } from '../types';
import { LABELS } from './labels';

export const VEHICLE_CLASS_IDS = new Set([1, 2, 3, 5, 6, 7]);
const NUM_CLASSES = 80;
const ANCHORS = 8400;
// Do not change thresholds for cars, buses or trucks while recovering tiny bikes.
const MOTORCYCLE_CONFIDENCE = 0.28;
const BICYCLE_CONFIDENCE = 0.33;
export const MAX_SELECTED_VEHICLES = 160;
const VEHICLE_CLASSES = [...VEHICLE_CLASS_IDS];
export function vehicleConfidenceThreshold(classId: number) {
  return classId === 3 ? MOTORCYCLE_CONFIDENCE : classId === 1 ? BICYCLE_CONFIDENCE : .43;
}
/** Low scores can recover a previously established identity, never seed a
 * raw overlay, vehicle count, or new track. */
export function isPrimaryVehicle(box: BoundingBox) {
  return box.prob >= vehicleConfidenceThreshold(box.classId);
}

export const YOLO_INPUT_SIZE = 640;
export const YOLO_INPUT_SHAPE = [1, 3, YOLO_INPUT_SIZE, YOLO_INPUT_SIZE] as const;
export const YOLO_OUTPUT_SHAPE = [1, 4 + NUM_CLASSES, ANCHORS] as const;

type TensorMetadata = {
  isTensor: boolean;
  type?: string;
  shape?: readonly (number | string)[];
};

export function matchesYoloTensor(metadata: TensorMetadata, expected: readonly number[]): boolean {
  const shape = metadata.shape;
  return metadata.isTensor && metadata.type === 'float32' &&
    shape?.length === expected.length && expected.every((size, index) => shape[index] === size);
}

export function trafficLetterbox(sourceWidth: number, sourceHeight: number) {
  if (![sourceWidth, sourceHeight].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('Expected positive source video dimensions.');
  }
  const ratio = YOLO_INPUT_SIZE / Math.max(sourceWidth, sourceHeight);
  const width = Math.max(1, Math.round(sourceWidth * ratio));
  const height = Math.max(1, Math.round(sourceHeight * ratio));
  return {
    width, height, sourceWidth, sourceHeight,
    scaleX: width / sourceWidth, scaleY: height / sourceHeight,
    left: Math.floor((YOLO_INPUT_SIZE - width) / 2),
    top: Math.floor((YOLO_INPUT_SIZE - height) / 2)
  };
}

function isTwoWheeler(classId: number) {
  return classId === 1 || classId === 3;
}

function groupOf(classId: number): number {
  return classId === 2 || classId === 5 || classId === 7 ? 2 : classId;
}

function overlap(box: BoundingBox, other: BoundingBox) {
  const ix1 = Math.max(box.x - box.w / 2, other.x - other.w / 2);
  const iy1 = Math.max(box.y - box.h / 2, other.y - other.h / 2);
  const ix2 = Math.min(box.x + box.w / 2, other.x + other.w / 2);
  const iy2 = Math.min(box.y + box.h / 2, other.y + other.h / 2);
  const intersection = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
  const area1 = box.w * box.h;
  const area2 = other.w * other.h;
  return {
    iou: intersection / Math.max(1, area1 + area2 - intersection),
    containment: intersection / Math.max(1, Math.min(area1, area2))
  };
}

/**
 * YOLO11 COCO detection tensor [1,84,8400] (no objectness column).
 * Geometry is returned in ORIGINAL SOURCE VIDEO PIXELS, not model or display
 * coordinates. This is essential for accurate boxes on resized captures.
 */
export function decodeTrafficVehicles(
  data: Float32Array,
  transform: ReturnType<typeof trafficLetterbox>,
  associationCandidates = false,
  scene: 'mixed' | 'street' = 'mixed',
): BoundingBox[] {
  if (data.length !== YOLO_OUTPUT_SHAPE[1] * ANCHORS) {
    throw new Error('Expected YOLO11 COCO output [1,84,8400].');
  }
  const { sourceWidth, sourceHeight, scaleX, scaleY, left, top } = transform;
  const candidates: BoundingBox[] = [];
  for (let i = 0; i < ANCHORS; i++) {
    let bestClass = -1;
    let best = -Infinity;
    // Screen just the six supported classes first. Background anchors
    // that cannot meet a vehicle threshold need no full COCO class scan.
    for (const c of VEHICLE_CLASSES) {
      const confidence = data[(4 + c) * ANCHORS + i];
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) continue;
      if (confidence > best) {
        best = confidence;
        bestClass = c;
      }
    }
    // The road grid has no rail approaches. Reject train anchors before
    // suppression and tracking, without inventing a truck from a weak score.
    if (bestClass < 0 || (scene === 'street' && bestClass === 6)) continue;
    const required = associationCandidates && !isTwoWheeler(bestClass) ? .20 : vehicleConfidenceThreshold(bestClass);
    if (best < required) continue;
    // Verify the overall winning class only for viable vehicle candidates.
    // A non-probability score invalidates the anchor rather than masking a
    // corrupted or incompatible model output.
    let topClass = -1;
    let topScore = -Infinity;
    let validScores = true;
    for (let c = 0; c < NUM_CLASSES; c++) {
      const confidence = data[(4 + c) * ANCHORS + i];
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
        validScores = false;
        break;
      }
      if (confidence > topScore) { topScore = confidence; topClass = c; }
    }
    if (!validScores) continue;
    // Don't turn pedestrians into motorcycles. Permit ambiguity with a rider
    // only when the two-wheeler score closely competes with the person score.
    if (topClass !== bestClass) {
      // Riders can score higher as PERSON than as MOTORCYCLE.
      // Never accept a very weak two-wheeler logit on a clear pedestrian.
      const riderOverlap = (bestClass === 3 || bestClass === 1) && topClass === 0 &&
        best >= 0.36 && best >= topScore * 0.48;
      if (!riderOverlap) continue;
    }
    const centerX = data[i];
    const centerY = data[ANCHORS + i];
    const width = data[2 * ANCHORS + i];
    const height = data[3 * ANCHORS + i];
    if (![centerX, centerY, width, height].every(Number.isFinite)) continue;
    if (width <= 0 || height <= 0) continue;
    // Undo the EXACT letterbox transform and clip to the physical video image.
    const x1 = Math.max(0, (centerX - width / 2 - left) / scaleX);
    const y1 = Math.max(0, (centerY - height / 2 - top) / scaleY);
    const x2 = Math.min(sourceWidth, (centerX + width / 2 - left) / scaleX);
    const y2 = Math.min(sourceHeight, (centerY + height / 2 - top) / scaleY);
    const w = x2 - x1;
    const h = y2 - y1;
    const smallVehicle = isTwoWheeler(bestClass);
    const minimumSize = smallVehicle ? 4 : 6;
    if (w < minimumSize || h < minimumSize || w * scaleX < 3 || h * scaleY < 3 || w > sourceWidth * 0.93 ||
        h > sourceHeight * 0.93) continue;
    const aspect = w / h;
    if (aspect < (smallVehicle ? 0.12 : 0.18) ||
        aspect > (smallVehicle ? 9 : 7)) continue;

    candidates.push({
      x: (x1 + x2) / 2, y: (y1 + y2) / 2,
      w, h, prob: best, classId: bestClass, className: LABELS[bestClass],
      classScores: (bestClass === 5 || bestClass === 7)
        ? { car: data[(4 + 2) * ANCHORS + i], bus: data[(4 + 5) * ANCHORS + i], truck: data[(4 + 7) * ANCHORS + i] }
        : undefined
    });
  }
  // Apply the output budget AFTER suppression, not to raw overlapping
  // anchors. A single object can otherwise exhaust the candidate budget
  // before a distinct vehicle of the same class is considered. This loop
  // remains bounded by 8400 anchors × MAX_SELECTED_VEHICLES accepted vehicles.
  candidates.sort((a, b) => b.prob - a.prob);
  const selected: BoundingBox[] = [];
  for (const candidate of candidates) {
    if (selected.some(existing => {
      const sameGroup = groupOf(existing.classId) === groupOf(candidate.classId);
      const competingTwoWheelers = isTwoWheeler(existing.classId) && isTwoWheeler(candidate.classId);
      if (!sameGroup && !competingTwoWheelers) return false;
      const o = overlap(candidate, existing);
      // Distinct bicycles and motorcycles often overlap in traffic. Suppress
      // cross-class duplicates only when the two geometries closely agree.
      const comparableSize = Math.min(candidate.w * candidate.h, existing.w * existing.h) /
        Math.max(candidate.w * candidate.h, existing.w * existing.h) >= .55;
      return sameGroup ? o.iou >= .55 || (o.containment >= .88 && comparableSize) : o.iou >= .72;
    })) continue;
    selected.push(candidate);
    if (selected.length >= MAX_SELECTED_VEHICLES) break;
  }
  return selected;
}
