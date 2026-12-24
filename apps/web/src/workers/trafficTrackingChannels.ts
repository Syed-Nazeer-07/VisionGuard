import { Track } from '../pipeline/tracker/basetrack';
import { chooseHeavyVehicleLabel } from '../pipeline/tracker/stableVehicles';
import { ByteTracker } from '../pipeline/tracker/bytetrack';
import { calculateMotion, type LiveTrack } from '../pipeline/tracker/liveProjection';
import { TwoWheelerAssociator } from '../pipeline/tracker/twoWheelerAssociator';
import type { BoundingBox } from '../pipeline/types';

class TrafficTrackingChannel {
  readonly tracker = new ByteTracker();
  private readonly twoWheelers = new TwoWheelerAssociator();
  private readonly motorIds = new Map<number, {id: number; time: number}>();
  private readonly heavyVotes = new Map<number, { className: string; classVotes: Record<string,number>; confidence: number; time: number }>();
  private readonly observations = new Map<number, {
    x: number; y: number; h: number; time: number; vx: number; vy: number
  }>();
  constructor() {
    this.tracker.trackThreshold = 0.43;
    this.tracker.maxTimeLost = 3;
  }
  update(boxes: BoundingBox[], mediaTime: number): LiveTrack[] {
    const motorTracks = this.twoWheelers.update(boxes, mediaTime).map(track => {
      const old = this.motorIds.get(track.id);
      const id = old?.id ?? Track.nextId++;
      this.motorIds.set(track.id, {id, time: mediaTime});
      return {...track, id, associationConfirmed: true};
    });
    const tracks = this.tracker.update(boxes.filter(box => box.classId !== 1 && box.classId !== 3), mediaTime)
      .filter(track => track.observationType === 'detection').map(track => {
        const velocity = calculateMotion(this.observations.get(track.trackId), track, mediaTime);
        this.observations.set(track.trackId, {
          x: track.x, y: track.y, h: track.h, time: mediaTime, vx: velocity.vx, vy: velocity.vy
        });
        const previous = this.heavyVotes.get(track.trackId);
        const heavy = track.classScores ? chooseHeavyVehicleLabel(track.classScores, previous) : null;
        if (heavy) this.heavyVotes.set(track.trackId, {
          className: heavy.label, classVotes: heavy.votes, confidence: track.prob, time: mediaTime
        });
        return { id: track.trackId, className: heavy?.label ?? track.className, classScores: track.classScores,
          associationConfirmed: track.state === 'Confirmed',
          confidence: track.prob, x: track.x, y: track.y, w: track.w, h: track.h,
          vx: velocity.vx, vy: velocity.vy, motionPxPerSec: velocity.motionPxPerSec };
      });
    for (const [id, observation] of this.observations) {
      if (mediaTime - observation.time > 2) this.observations.delete(id);
    }
    for (const [id, value] of this.motorIds) if (mediaTime - value.time > 3) this.motorIds.delete(id);
    for (const [id, value] of this.heavyVotes) if (mediaTime - value.time > 3) this.heavyVotes.delete(id);
    return [...tracks, ...motorTracks];
  }
}

/** One YOLO runtime, but separate tracker, motion, and two-wheeler state per
 * camera. Replacing a channel invalidates only that channel's pending result.
 * Monitor resets must not reset ByteTracker's process-wide ID allocator. */
export class TrafficTrackingChannels {
  private readonly channels = new Map<number | 'single', TrafficTrackingChannel>();
  private key(streamId?: number) {
    return Number.isInteger(streamId) && streamId! >= 0 && streamId! < 4 ? streamId! : 'single';
  }
  get(streamId?: number) {
    const key = this.key(streamId);
    if (!this.channels.has(key)) this.channels.set(key, new TrafficTrackingChannel());
    return this.channels.get(key)!;
  }
  isCurrent(streamId: number | undefined, channel: TrafficTrackingChannel) {
    return this.channels.get(this.key(streamId)) === channel;
  }
  reset(streamId?: number) {
    const key = this.key(streamId);
    if (key === 'single') this.channels.get(key)?.tracker.reset();
    this.channels.delete(key);
  }
}
