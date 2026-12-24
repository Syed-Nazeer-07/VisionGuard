/** Round-robin across eligible sources, with no queue of old video frames. */
export function nextMonitorSlot(cursor: number, eligible: readonly boolean[]): number | null {
  for (let offset = 0; offset < eligible.length; offset++) {
    const index = (cursor + offset) % eligible.length;
    if (eligible[index]) return index;
  }
  return null;
}
export const FRAME_MAX_AGE_MS = 12_000;
export const LIVE_BOX_MAX_AGE = 0.22;
export const MIN_SAMPLE_INTERVAL_MS = 100;
export const STALL_MS = 15_000;
export function freshMonitorFrame(capturedAt: number, now: number): boolean {
  return Number.isFinite(capturedAt) && now >= capturedAt && now - capturedAt <= FRAME_MAX_AGE_MS;
}

/** While a camera is expanded, alternate extra fresh samples with ordinary
 * round robin across the others. Never starve the other live feeds. */
export function nextFocusedMonitorSlot(cursor: number, eligible: readonly boolean[],
  focus: number | null, previous: number | null, submitted?: readonly number[]): { index: number; cursor: number } | null {
  if (focus !== null && eligible[focus] && previous !== focus) return { index: focus, cursor };
  const others = focus === null ? eligible : eligible.map((on, i) => on && i !== focus);
  // Keep round-robin ties deterministic, but serve newly connected or
  // previously stalled cameras first once they have a fresh frame.
  const pool = others.some(Boolean) ? others : eligible;
  const oldest = submitted ? Math.min(...submitted.filter((_,i) => pool[i])) : 0;
  const index = nextMonitorSlot(cursor, submitted ? pool.map((on,i)=>on && submitted[i] === oldest) : pool);
  return index === null ? null : { index, cursor: (index + 1) % eligible.length };
}
