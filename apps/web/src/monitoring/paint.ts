import type { LiveTrack } from '../pipeline/tracker/liveProjection';
import { placeLiveLabel, type OverlayRect } from '../pipeline/rendering/liveLabelPlacement';

/** Coordinates originate in the exact bounded frame submitted to YOLO. */
export function paintMonitorTracks(ctx: CanvasRenderingContext2D, tracks: readonly LiveTrack[],
  width: number, height: number, prefix: string) {
  const bounds = { x: 0, y: 0, w: width, h: height };
  const occupied: OverlayRect[] = [];
  ctx.save();
  ctx.lineWidth = 2;
  ctx.font = '600 11px system-ui,sans-serif';
  ctx.strokeStyle = '#50edb1';
  for (const t of tracks) {
    const x = t.x - t.w / 2, y = t.y - t.h / 2;
    if (![x, y, t.w, t.h].every(Number.isFinite) || t.w < 4 || t.h < 4) continue;
    ctx.strokeRect(x, y, t.w, t.h);
    const label = prefix + '-' + t.id + ' ' + t.className.toUpperCase() + ' ' + Math.round(t.confidence * 100) + '%';
    const compact = prefix + '-' + t.id + ' ' + t.className.toUpperCase();
    const labels = [label, compact];
    const placement = placeLiveLabel({ x, y, w: t.w, h: t.h }, bounds,
      labels.map(l => ctx.measureText(l).width + 10), occupied);
    if (!placement) continue;
    const { rect, variant } = placement;
    occupied.push(rect);
    ctx.fillStyle = '#10221e';
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.fillStyle = '#b8ffe1';
    ctx.fillText(labels[variant], rect.x + 5, rect.y + 13);
  }
  ctx.restore();
}
