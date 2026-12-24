import { expect, it } from 'vitest';
import { TrafficTrackingChannels } from '../workers/trafficTrackingChannels';
import { LiveBoxSmoother } from '../pipeline/rendering/liveBoxSmoother';
import { projectLiveTracks } from '../pipeline/tracker/liveProjection';
import type { PersistentTrack } from '../pipeline/tracker/stableVehicles';
import { advanceMonitorTracks, correctMonitorTracks } from './overlay';

// A deterministic 10 Hz optical sequence with one detector callback per tick.
// Synthetic candidates isolate association and rendering from model throughput.
const ticks = import.meta.env.VITE_TRACKING_SOAK === '1' ? 18000 : 48;
const classes = ['car', 'truck', 'bus', 'motorcycle'];
const offset = (tick: number) => 12 - Math.abs(12 - tick % 24);

function makeCamera(camera: number) {
  const textures = Array.from({ length: 24 }, (_, tick) => {
    const pixels = new Uint8Array(180 * 100);
    for (let y = 0; y < 100; y++) {
      for (let x = 0; x < 180; x++) {
        const a = x - offset(tick);
        pixels[y*180+x] = (a*311 + y*577 + a*y%67 + camera*17)%209 + 24 + tick%3;
      }
    }
    return pixels;
  });
  return {
    tracks: [] as PersistentTrack[], nextId: 1, assignments: new Map<number, number>(),
    smoother: new LiveBoxSmoother(), identities: new Map<string, number>(),
    frame: (tick: number) => ({ width:180, height:100, sourceWidth:180, sourceHeight:100,
      time:tick / 10, pixels:textures[tick % textures.length] })
  };
}

it('keeps each camera’s four identities through staggered corrections and motion reversals', () => {
  const channels = new TrafficTrackingChannels();
  const cameras = Array.from({length:4}, (_,i) => makeCamera(i));
  let missing = 0, switched = 0, predictions = 0, maxError = 0;
  for (let tick = 0; tick < ticks; tick++) {
    cameras.forEach((camera,index) => {
      const frame = camera.frame(tick);
      if (tick) camera.tracks = advanceMonitorTracks(camera.tracks, camera.frame(tick-1), frame);
      if (tick % cameras.length === index) {
        const boxes = classes.map((className,i) => ({
          x:20 + i*40 + offset(tick), y:21 + i*17, w:22, h:18,
          className, classId:[2,7,5,3][i], prob:.95
        }));
        const fresh = channels.get(index).update(boxes, frame.time);
        const result = correctMonitorTracks(camera.tracks, fresh, frame.time,
          frame.time, camera.nextId, camera.assignments);
        camera.tracks = result.tracks;
        camera.nextId = result.nextId;
        for (const [id,stable] of result.sourceAssignments) camera.assignments.set(id,stable);
      }
      if (tick < index) return;
      const painted = camera.smoother.update(
        projectLiveTracks(camera.tracks, frame.time, frame.time, 180, 100),frame.time);
      missing += Math.abs(classes.length - painted.length);
      for (const track of painted) {
        const previous = camera.identities.get(track.className);
        if (previous !== undefined && previous !== track.id) switched++;
        camera.identities.set(track.className,track.id);
        if (track.isPredicted) predictions++;
        const i = classes.indexOf(track.className);
        maxError = Math.max(maxError,Math.hypot(track.x-(20+i*40+offset(tick)),track.y-(21+i*17)));
      }
    });
  }
  expect({missing, switched, predictions}).toEqual({missing:0, switched:0, predictions:0});
  expect(maxError).toBeLessThan(2);
  for (const camera of cameras) {
    expect(new Set(camera.identities.values()).size).toBe(4);
    expect(camera.nextId).toBe(5);
  }
}, 180_000);
