import { placeLiveLabel, type LiveLabelAnchor, type OverlayRect } from './liveLabelPlacement';
import { vehicleLabel } from './vehicleOverlayLabels';
import type { LiveTrack } from '../tracker/liveProjection';

export type { LiveLabelAnchor };

type Viewport = {
  width: number; height: number; dpr: number;
  /** 'contain' shows the whole picture; 'cover' fills the view and trims the top. */
  fit?: 'contain' | 'cover';
};

/** Where the picture lies in its view, in CSS pixels. */
export function pictureBounds(frame: { width: number; height: number }, view: Viewport): OverlayRect & { scale: number } {
  const across = view.width / frame.width, down = view.height / frame.height;
  const scale = view.fit === 'cover' ? Math.max(across, down) : Math.min(across, down);
  const w = frame.width * scale, h = frame.height * scale;
  return { scale, w, h, x: (view.width - w) / 2, y: view.fit === 'cover' ? view.height - h : (view.height - h) / 2 };
}

/** Draws the boxes and labels of both live pages. Returns the vehicles drawn. */
export function paintLiveOverlay<T extends LiveTrack>(
  context: CanvasRenderingContext2D,
  tracks: readonly T[],
  frame: { width: number; height: number },
  viewport: Viewport,
  anchors: Map<number, LiveLabelAnchor>,
  time: number,
  options: { boxes: boolean; labels: boolean; inspection?: boolean; pointer?: { x: number; y: number } | null },
): T[] {
  const picture = pictureBounds(frame, viewport);
  for (const [id, previous] of anchors) {
    if (time - previous.lastSeenMs > 400) anchors.delete(id);
  }
  if (!Number.isFinite(picture.scale) || picture.scale <= 0) return [];
  const x = Math.max(0, picture.x), y = Math.max(0, picture.y);
  const view = { x, y, w: Math.min(viewport.width, picture.x + picture.w) - x, h: Math.min(viewport.height, picture.y + picture.h) - y };
  const boxes = tracks.map(track => ({
    track, x: picture.x + (track.x - track.w / 2) * picture.scale, y: picture.y + (track.y - track.h / 2) * picture.scale,
    w: track.w * picture.scale, h: track.h * picture.scale
  })).filter(box => [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w >= 4 && box.h >= 4 &&
    // A vehicle in the part that a tile trims off is neither drawn nor counted.
    Math.min(box.y + box.h, view.y + view.h) - Math.max(box.y, view.y) >= box.h * .3);
  if (!options.boxes) return boxes.map(box => box.track);

  context.save();
  context.scale(viewport.dpr, viewport.dpr);
  context.beginPath();
  context.rect(view.x, view.y, view.w, view.h);
  context.clip();
  const point = options.pointer;
  const hovered = point && boxes.filter(b => point.x >= b.x && point.x <= b.x + b.w &&
    point.y >= b.y && point.y <= b.y + b.h).sort((a, b) => a.w * a.h - b.w * b.h)[0];
  const stroke = Math.max(1.5, Math.min(2.5, view.w / 560));
  for (const box of boxes) {
    const uncertain = box.track.isPredicted || (box.track.provisional && !options.inspection);
    context.setLineDash(uncertain ? [4, 3] : []);
    // A dark line under the coloured one keeps the box readable on any road.
    context.lineWidth = stroke + 1.5;
    context.strokeStyle = 'rgba(0,0,0,.35)';
    context.strokeRect(box.x, box.y, box.w, box.h);
    context.lineWidth = stroke;
    context.strokeStyle = box === hovered ? '#fff' : '#3ddc97';
    context.strokeRect(box.x, box.y, box.w, box.h);
  }
  if (options.labels || hovered) {
    const size = Math.max(11, Math.min(14, view.w / 80)), height = Math.round(size * 1.55);
    context.font = '600 ' + size.toFixed(1) + 'px "Segoe UI", system-ui, sans-serif';
    const occupied: OverlayRect[] = [];
    const crowded = boxes.length > 25;
    const order = [...boxes].sort((a, b) => Number(b === hovered) - Number(a === hovered) ||
      Number(anchors.has(b.track.id)) - Number(anchors.has(a.track.id)) || a.track.id - b.track.id);
    for (const box of order) {
      const previous = box.track.provisional ? undefined : anchors.get(box.track.id);
      // On tiny, far vehicles in heavy traffic, text only hides the road.
      const smallest = (crowded ? 32 : 15) - (previous ? 4 : 0);
      if (box !== hovered && (!options.labels || box.w < smallest)) { anchors.delete(box.track.id); continue; }
      const text = vehicleLabel(box.track) + (box === hovered ? ' · ' + Math.round(box.track.confidence * 100) + '%' : '');
      const label = placeLiveLabel(box, view, Math.ceil(context.measureText(text).width) + 10, height, occupied, previous);
      if (!label) { anchors.delete(box.track.id); continue; }
      const { rect, inside } = label;
      if (!box.track.provisional && options.labels) anchors.set(box.track.id, { inside, lastSeenMs: time });
      occupied.push(rect);
      context.fillStyle = 'rgba(9,14,18,.84)';
      context.fillRect(rect.x, rect.y, rect.w, rect.h);
      context.fillStyle = '#fff';
      context.fillText(text, rect.x + 5, rect.y + height * .7);
    }
  }
  context.restore();
  return boxes.map(box => box.track);
}
