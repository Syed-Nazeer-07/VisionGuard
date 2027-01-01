export const FRAME_MAX_AGE_MS = 12_000;
export const MIN_SAMPLE_INTERVAL_MS = 90;
export const STALL_MS = 15_000;
export function freshMonitorFrame(capturedAt: number, now: number): boolean {
  return Number.isFinite(capturedAt) && now >= capturedAt && now - capturedAt <= FRAME_MAX_AGE_MS;
}

/**
 * The cameras to look at next: the two that have waited longest, which share
 * one detector pass. All four are therefore seen equally often. A camera that is
 * open full screen gets a pass to itself, and the hidden ones every fourth turn.
 */
export function nextMonitorFeeds(eligible: readonly boolean[], submitted: readonly number[],
  focus: number | null = null, turn = 0): number[] {
  if (focus !== null && eligible[focus] && turn % 4 !== 3) return [focus];
  const waiting = eligible.flatMap((on, i) => on && i !== focus ? [i] : []);
  if (!waiting.length) return focus !== null && eligible[focus] ? [focus] : [];
  return waiting.sort((a, b) => submitted[a] - submitted[b] || a - b).slice(0, 2).sort((a, b) => a - b);
}

/** One pass in this many is a close-up of parts of two cameras. */
export const CLOSE_UP_EVERY = 4;
/** The two cameras that have waited longest for a close-up. */
export function nextCloseUps(eligible: readonly boolean[], lookedAt: readonly number[]): number[] {
  return eligible.flatMap((on, i) => on ? [i] : []).sort((a, b) => lookedAt[a] - lookedAt[b] || a - b).slice(0, 2);
}
