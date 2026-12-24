import type { LiveTrack } from '../pipeline/tracker/liveProjection';
import { freshCalibratedSpeed, roadGroundPoint, updateCalibratedSpeed, type CalibratedSpeedHistory, type RoadCalibration } from '../pipeline/tracker/roadCalibration';
import { updateScreenSpeed, type SpeedHistory } from '../pipeline/tracker/stableVehicles';

/** Each camera owns its own speed history; never mix different sources,
 * calibration geometries, playback discontinuities or vehicle identities. */
export class CameraSpeedEstimator {
  private rough = new Map<number, SpeedHistory>();
  private calibrated = new Map<number, CalibratedSpeedHistory>();
  private calibration: RoadCalibration | null = null;

  clear() {
    this.rough.clear();
    this.calibrated.clear();
  }

  attach<T extends LiveTrack>(tracks: readonly T[], frame: {time:number;sourceWidth:number;sourceHeight:number},
    calibration: RoadCalibration | null): T[] {
    if (this.calibration !== calibration) {
      this.clear();
      this.calibration = calibration;
    }
    const { time, sourceWidth, sourceHeight } = frame;
    for (const map of [this.rough, this.calibrated]) {
      for (const [id,history] of map) {
        const last = history.points.at(-1)?.time;
        if (last === undefined || time < last || time-last > 2.5) map.delete(id);
      }
    }
    return tracks.map(track => {
      // Predictions can bridge drawing, but are not measurements.
      if (track.provisional || track.isPredicted || !Number.isFinite(time) || time < 0 ||
          ![track.x,track.y,track.w,track.h].every(Number.isFinite) || track.w <= 0 || track.h <= 0)
        return {...track,speedKmh:null};
      if (calibration) {
        const history = updateCalibratedSpeed(this.calibrated.get(track.id) ?? freshCalibratedSpeed(),
          roadGroundPoint(calibration, track, sourceWidth, sourceHeight), time);
        this.calibrated.set(track.id, history);
        return {...track,speedKmh:history.kmh};
      }
      const previous = this.rough.get(track.id) ?? {points:[],smoothedKmh:null};
      const last = previous.points.at(-1);
      // The shared estimator compares many point pairs. Sample at most
      // ~8 Hz per camera, rather than every optical paint, for four-feed use.
      if (last && time >= last.time && time-last.time < .12 &&
          previous.scaleClass === track.className) return {...track,speedKmh:previous.smoothedKmh};
      const estimate = updateScreenSpeed(previous, track, time);
      this.rough.set(track.id, estimate.history);
      return {...track,speedKmh:estimate.kmh};
    });
  }
}

export function fastestObservedSpeed(tracks: readonly LiveTrack[]): number | null {
  let fastest: number | null = null;
  for (const track of tracks) {
    const speed = track.speedKmh;
    if (track.provisional || track.isPredicted || speed == null || !Number.isFinite(speed) || speed < 0 || speed > 160) continue;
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
