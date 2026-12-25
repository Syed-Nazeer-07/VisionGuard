import type { LiveTrack } from '../pipeline/tracker/liveProjection';

export function fastestObservedSpeed(tracks: readonly LiveTrack[]): number | null {
  let fastest: number | null = null;
  for (const track of tracks) {
    const speed = track.speedKmh;
    if (track.provisional || track.isPredicted || speed == null || !Number.isFinite(speed) || speed < 0 || speed > 180) continue;
    fastest = fastest === null ? speed : Math.max(fastest,speed);
  }
  return fastest;
}

export function visibleSummary(boxes: readonly LiveTrack[]) {
  const tracks = boxes.filter(t => !t.provisional && !t.isPredicted);
  const classes: Record<string,number> = {};
  for (const track of tracks) classes[track.className] = (classes[track.className] ?? 0) + 1;
  return {tracks, classes, fastestKmh: fastestObservedSpeed(tracks)};
}
