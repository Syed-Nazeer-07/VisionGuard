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
export const MIN_SAMPLE_INTERVAL_MS = 500;
export const STALL_MS = 15_000;
export function freshMonitorFrame(capturedAt: number, now: number): boolean {
  return Number.isFinite(capturedAt) && now >= capturedAt && now - capturedAt <= FRAME_MAX_AGE_MS;
}
