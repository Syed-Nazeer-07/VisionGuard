import type { LiveTrack } from '../pipeline/tracker/liveProjection';

export function visibleSummary(boxes: readonly LiveTrack[]) {
  const tracks = boxes.filter(t => !t.provisional && !t.isPredicted);
  const classes: Record<string,number> = {};
  for (const track of tracks) classes[track.className] = (classes[track.className] ?? 0) + 1;
  return {tracks, classes, stopped: tracks.filter(t => t.motion === 'stopped').length};
}
