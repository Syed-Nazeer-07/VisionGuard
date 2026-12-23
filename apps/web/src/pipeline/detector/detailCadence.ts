/**
 * Time-budgeted detail passes. Estimate the single-pass cost, not the last
 * (possibly double-pass) latency. This prevents detail from switching itself
 * off after an expensive but successful crop. CPU remains opt-in.
 */
export function updatePrimaryInferenceMs(previous: number, measured: number, requestedDetail: boolean): number {
  if (requestedDetail || !Number.isFinite(measured) || measured <= 0) return previous;
  return Number.isFinite(previous) ? previous * .75 + measured * .25 : measured;
}

export function trafficDetailDue(provider: string, primaryMs: number, sample: number, manual: boolean): boolean {
  if (manual) return true;
  if (provider !== 'webgpu' || !Number.isFinite(primaryMs) || primaryMs <= 0 || sample <= 1) return false;
  // Maintain a bounded extra-inference duty cycle. Slow GPUs do not need
  // an additional pass on the same image unless the user explicitly opts in.
  const interval = primaryMs <= 55 ? 2 : primaryMs <= 125 ? 3 : primaryMs <= 170 ? 5 : Infinity;
  return Number.isFinite(interval) && sample % interval === 0;
}
