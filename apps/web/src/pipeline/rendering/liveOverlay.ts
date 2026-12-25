import { placeLiveLabel } from './liveLabelPlacement';
import { vehicleOverlayLabels } from './vehicleOverlayLabels';
import type { PersistentTrack } from '../tracker/stableVehicles';

export type LiveLabelAnchor = { slot: number; variant: number; lastSeenMs: number };

export function paintLiveOverlay(
  context: CanvasRenderingContext2D,
  tracks: readonly PersistentTrack[],
  frame: { width: number; height: number },
  viewport: { width: number; height: number; dpr: number },
  anchors: Map<number, LiveLabelAnchor>,
  time: number,
  options: { boxes: boolean; labels: boolean; ids?: boolean; inspection?: boolean; pointer?: {x:number; y:number} | null },
): PersistentTrack[] {
  const fit = Math.min(viewport.width / frame.width, viewport.height / frame.height);
  const bounds = {
    x: (viewport.width - frame.width * fit) / 2,
    y: (viewport.height - frame.height * fit) / 2,
    w: frame.width * fit,
    h: frame.height * fit
  };
  for (const [id, previous] of anchors) {
    if (time - previous.lastSeenMs > 1500) anchors.delete(id);
  }
  if (!Number.isFinite(fit) || fit <= 0) return [];
  const boxes = tracks.map(track => ({
    track, x: bounds.x + (track.x - track.w / 2) * fit,
    y: bounds.y + (track.y - track.h / 2) * fit, w: track.w * fit, h: track.h * fit
  })).filter(box => [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w >= 4 && box.h >= 4);

  if (!options.boxes) return boxes.map(box => box.track);
  context.save();
  context.scale(viewport.dpr, viewport.dpr);
  context.beginPath();
  context.rect(bounds.x, bounds.y, bounds.w, bounds.h);
  context.clip();
  const point = options.pointer;
  const hovered = point && boxes.filter(b => point.x >= b.x && point.x <= b.x + b.w &&
    point.y >= b.y && point.y <= b.y + b.h).sort((a,b) => a.w*a.h - b.w*b.h)[0];
  context.lineWidth = 1.6;
  for (const { track, x, y, w, h } of boxes) {
    const uncertain = track.isPredicted || (track.provisional && !options.inspection);
    context.strokeStyle = track === hovered?.track ? '#fff' : uncertain ? '#c0d7cf' : '#51f6b5';
    context.setLineDash(uncertain ? [4, 3] : []);
    context.strokeRect(x, y, w, h);
  }
  if (options.labels || hovered) {
    const occupied: Array<{ x: number; y: number; w: number; h: number }> = [];
    // Vehicles that already have a label keep it; newcomers take what is left.
    const crowded = boxes.length > 25;
    boxes.sort((a, b) => Number(b === hovered) - Number(a === hovered) || Number(!!a.track.provisional) - Number(!!b.track.provisional) ||
      Number(anchors.has(b.track.id)) - Number(anchors.has(a.track.id)) || (a.track.id - b.track.id));
    context.font = '600 11px system-ui,sans-serif';
    for (const box of boxes) {
      // In heavy traffic, text on tiny far vehicles only hides the road.
      if (box !== hovered && (!options.labels || (crowded && box.w < 32))) continue;
      const variants = vehicleOverlayLabels(box.track);
      const compact = box.track.speedKmh != null && !box.track.isPredicted ? variants[1] : variants[2];
      const labels = box === hovered ? [variants[0] + ' · ' + Math.round(box.track.confidence * 100) + '%'] :
        options.ids ? variants : [compact, compact, variants[2]];
      const widths = labels.map(label => context.measureText(label).width + 12);
      const placement = placeLiveLabel(box, bounds, widths, occupied, box.track.provisional ? undefined : anchors.get(box.track.id));
      if (!placement) { anchors.delete(box.track.id); continue; }
      const { rect, slot, variant } = placement;
      if (box !== hovered && !box.track.provisional) anchors.set(box.track.id, { slot, variant, lastSeenMs: time });
      occupied.push(rect);
      context.fillStyle = 'rgba(7,16,34,.90)';
      context.fillRect(rect.x, rect.y, rect.w, rect.h);
      context.fillStyle = '#ccffeb';
      context.fillText(labels[variant], rect.x + 6, rect.y + 13);
    }
  }
  context.restore();
  return boxes.map(box => box.track);
}
