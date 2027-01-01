/**
 * Where a vehicle's label goes: on the top-left corner of its box, just above
 * it, or just inside when the box touches the top of the picture. It never
 * moves to another side. Labels that are already shown keep their place; one is
 * only left out when an older label would cover much of it.
 */
export interface OverlayRect { x: number; y: number; w: number; h: number }
/** What is remembered about a vehicle's label between two pictures. */
export interface LiveLabelAnchor { inside: boolean; lastSeenMs: number }

// Room needed above the box before a label inside it moves back out.
const RETURN_ROOM = 8;
// How much of a label already on screen may be covered before it gives way.
const SHARED = .45;

const shared = (a: OverlayRect, b: OverlayRect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

export function placeLiveLabel(
  box: OverlayRect, view: OverlayRect, width: number, height: number,
  occupied: readonly OverlayRect[], previous?: Pick<LiveLabelAnchor, 'inside'>,
): { rect: OverlayRect; inside: boolean } | null {
  if (![box.x, box.y, box.w, box.h, view.x, view.y, view.w, view.h, width, height].every(Number.isFinite) ||
    box.w <= 0 || box.h <= 0 || width <= 0 || width > view.w || height * 2 > view.h) return null;
  const inside = box.y - height < view.y + (previous?.inside ? RETURN_ROOM : 0);
  const rect = {
    // Only the edge of the picture can push a label sideways.
    x: Math.max(view.x, Math.min(box.x, view.x + view.w - width)),
    y: Math.max(view.y, Math.min(inside ? box.y : box.y - height, view.y + view.h - height)),
    w: width, h: height,
  };
  const allowed = previous ? SHARED * width * height : 0;
  return occupied.some(other => shared(rect, other) > allowed) ? null : { rect, inside };
}
