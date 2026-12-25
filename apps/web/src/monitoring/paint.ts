import type { LiveTrack } from '../pipeline/tracker/liveProjection';
import { vehicleSpeedLabel } from '../pipeline/rendering/vehicleOverlayLabels';
import { placeLiveLabel, type LiveLabelAnchor, type OverlayRect } from '../pipeline/rendering/liveLabelPlacement';

/** Coordinates originate in the exact bounded frame submitted to YOLO. */
export function paintMonitorTracks(ctx: CanvasRenderingContext2D, tracks: readonly LiveTrack[],
  width: number, height: number, showLabels = true, anchors?: Map<number, LiveLabelAnchor>) {
  const bounds = { x: 0, y: 0, w: width, h: height };
  const occupied: OverlayRect[] = [];
  if (anchors?.size) {
    const ids = new Set(tracks.map(t => t.id));
    for (const id of anchors.keys()) if (!ids.has(id)) anchors.delete(id);
  }
  ctx.save();
  ctx.lineWidth = 2;
  ctx.font = '600 11px system-ui,sans-serif';
  ctx.strokeStyle = '#50edb1';
  // Vehicles that already have a label keep it; newcomers take what is left.
  const crowded = tracks.length > 25;
  for (const t of [...tracks].sort((a,b)=>Number(!!anchors?.has(b.id))-Number(!!anchors?.has(a.id))||a.id-b.id)) {
    const x = t.x - t.w / 2, y = t.y - t.h / 2;
    if (![x, y, t.w, t.h].every(Number.isFinite) || t.w < 4 || t.h < 4) continue;
    ctx.strokeStyle = t.provisional || t.isPredicted ? '#c0d7cf' : '#50edb1';
    ctx.setLineDash(t.provisional || t.isPredicted ? [4, 3] : []);
    ctx.strokeRect(x, y, t.w, t.h);
    // In heavy traffic, text on tiny far vehicles only hides the road.
    if (!showLabels || t.isPredicted || t.provisional || (crowded && t.w < 32)) continue;
    // One consistent label format, independent of the box width. The
    // camera header already gives context and IDs change on reacquisition.
    const speed = vehicleSpeedLabel(t);
    const label = t.className.toUpperCase() + (speed ? ' ' + speed : '');
    const placement = placeLiveLabel({ x, y, w: t.w, h: t.h }, bounds,
      [ctx.measureText(label).width + 10],
      occupied, anchors?.get(t.id));
    if (!placement) { anchors?.delete(t.id); continue; }
    const { rect } = placement;
    anchors?.set(t.id, { slot: placement.slot, variant: placement.variant });
    occupied.push(rect);
    ctx.fillStyle = '#10221e';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.fillStyle = '#b8ffe1';
    ctx.fillText(label, rect.x + 5, rect.y + 13);
  }
  ctx.restore();
}
