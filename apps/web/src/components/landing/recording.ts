import type { LiveTrack } from '../../pipeline/tracker/liveProjection';

/** What the tracker drew on a clip, sampled every `step` seconds. */
export type Recording = {
  width: number; height: number; step: number;
  /** `at` holds centre x, centre y, width, height and km/h (0: not known) per sample, from sample `from` on. */
  tracks: { id: number; type: string; from: number; at: number[] }[];
};
const FIELDS = 5;

/** The vehicles in the picture at `time`, moved along between two samples. */
export function tracksAt(recording: Recording, time: number): LiveTrack[] {
  const place = time / recording.step + 1e-6;
  return recording.tracks.flatMap(({ id, type, from, at }) => {
    const index = Math.floor(place) - from, last = at.length / FIELDS - 1;
    if (index < 0 || index > last) return [];
    const share = place - Math.floor(place), a = index * FIELDS, b = Math.min(index + 1, last) * FIELDS;
    const [x, y, w, h] = [0, 1, 2, 3].map(i => at[a + i] + (at[b + i] - at[a + i]) * share);
    return [{ id, className: type, confidence: 1, x, y, w, h, vx: 0, vy: 0, motionPxPerSec: 0,
      associationConfirmed: true, isPredicted: false, lastDetectedAt: time,
      speedKmh: at[a + 4] || null, motion: 'moving' as const }];
  });
}
