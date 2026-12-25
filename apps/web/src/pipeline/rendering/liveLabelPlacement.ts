/** Vehicle-attached labels. Each vehicle has one spot for its label: just above
 * its box, or just inside the top edge when the box touches the top of the
 * picture. A label that would cover another one is left out; it never moves to
 * a different side, so it cannot jump about as traffic passes.
 */
export interface OverlayRect { x: number; y: number; w: number; h: number }
export interface PlacedLiveLabel { rect: OverlayRect; variant: number; slot: number }
export interface LiveLabelAnchor { slot: number; variant: number }
const GAP = 2;
const HEIGHT = 18;
const overlaps = (a: OverlayRect, b: OverlayRect) =>
  a.x < b.x + b.w + GAP && a.x + a.w + GAP > b.x &&
  a.y < b.y + b.h + GAP && a.y + a.h + GAP > b.y;

function candidate(box: OverlayRect, bounds: OverlayRect, width: number) {
  // The only horizontal adjustment is at the actual video boundary.
  const x = Math.max(bounds.x + 1, Math.min(box.x, bounds.x + bounds.w - width - 1));
  const above = box.y - HEIGHT - 1;
  const slot = above >= bounds.y + 1 ? 0 : 1;
  return { slot, rect: { x, y: slot === 0 ? above : box.y + 1, w: width, h: HEIGHT } };
}
function fits(rect: OverlayRect, bounds: OverlayRect): boolean {
  return rect.x >= bounds.x + 1 && rect.y >= bounds.y + 1 &&
    rect.x + rect.w <= bounds.x + bounds.w - 1 &&
    rect.y + rect.h <= bounds.y + bounds.h - 1;
}

export function placeLiveLabel(
  box: OverlayRect,
  bounds: OverlayRect,
  widths: readonly number[],
  occupied: readonly OverlayRect[],
  previous?: LiveLabelAnchor,
): PlacedLiveLabel | null {
  if (![box.x, box.y, box.w, box.h, bounds.x, bounds.y, bounds.w, bounds.h]
    .every(Number.isFinite) || box.w <= 0 || box.h <= 0 ||
    bounds.w <= 0 || bounds.h <= 0) return null;
  const allowed = (variant: number) => variant >= 0 && variant < widths.length &&
    Number.isFinite(widths[variant]) && widths[variant] > 0 &&
    widths[variant] < bounds.w - 2;

  // Keep the same text as last time when it can be kept.
  const compactFirst = widths.length > 1 && allowed(1) &&
    (!allowed(0) || box.w < widths[0] * .9);
  const variants = [...(previous ? [previous.variant] : []),
    ...(compactFirst ? [1, 0] : [0, 1]), ...widths.slice(2).map((_,i)=>i+2)];
  for (const variant of variants) {
    if (!allowed(variant)) continue;
    const { rect, slot } = candidate(box, bounds, widths[variant]);
    if (fits(rect, bounds) && !occupied.some(other => overlaps(rect, other))) return { rect, variant, slot };
  }
  // The box is still drawn; only its text is left out.
  return null;
}
