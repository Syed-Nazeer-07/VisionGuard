import type { Point } from '../types';
import { computeHomography, projectPoint } from './homography';
import type { LiveTrack } from './liveProjection';

export interface RoadCalibration {
  /** Coordinates normalized to the original image (not the CSS viewport). */
  points: Point[];
  matrix: number[];
  widthMeters: number;
  lengthMeters: number;
  aspect: number;
}
export interface CalibratedSpeedHistory {
  points: Array<Point & { time: number }>;
  kmh: number | null;
}
export const freshCalibratedSpeed = (): CalibratedSpeedHistory => ({ points: [], kmh: null });
const cross = (a: Point, b: Point, p: Point) => (b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);
function median(values: number[]) {
  const sorted = [...values].sort((a,b) => a-b);
  const mid = Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
}
export function createRoadCalibration(points: Point[], widthMeters: number, lengthMeters: number, aspect: number): RoadCalibration | null {
  if (points.length !== 4 || !points.every(p => [p.x,p.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) ||
      ![widthMeters,lengthMeters,aspect].every(v => Number.isFinite(v) && v > 0) ||
      widthMeters < 1 || widthMeters > 50 || lengthMeters < 2 || lengthMeters > 500) return null;
  // Four ordered convex corners of a known road-plane rectangle. Reject
  // crossed, nearly collinear and tiny quadrilaterals before projecting.
  const turns = points.map((p,i) => cross(p, points[(i+1)%4], points[(i+2)%4]));
  if (!turns.every(t => t > .0005) && !turns.every(t => t < -.0005)) return null;
  const dst = [{x:0,y:0},{x:widthMeters,y:0},{x:widthMeters,y:lengthMeters},{x:0,y:lengthMeters}];
  const matrix = computeHomography(points,dst);
  if (!matrix || !matrix.every(Number.isFinite)) return null;
  const denominators = points.map(p => matrix[6]*p.x+matrix[7]*p.y+matrix[8]);
  if (Math.min(...denominators.map(Math.abs)) < 1e-6 ||
      !denominators.every(v => Math.sign(v) === Math.sign(denominators[0]))) return null;
  if (points.some((p,i) => {
    const world = projectPoint(matrix,p);
    return !Number.isFinite(world.x) || !Number.isFinite(world.y) ||
      Math.hypot(world.x-dst[i].x,world.y-dst[i].y) > .01;
  })) return null;
  return {points: points.map(p=>({...p})),matrix,widthMeters,lengthMeters,aspect};
}

export function roadGroundPoint(calibration: RoadCalibration, track: LiveTrack, width: number, height: number): Point | null {
  if (!(width > 0 && height > 0) || Math.abs(width/height/calibration.aspect-1) > .015 ||
      track.isPredicted || track.provisional) return null;
  const foot = {x:track.x/width,y:(track.y+track.h/2)/height};
  if (!Number.isFinite(foot.x) || !Number.isFinite(foot.y)) return null;
  const signs = calibration.points.map((p,i) => cross(p,calibration.points[(i+1)%4],foot));
  if (!signs.every(v=>v>=-1e-8) && !signs.every(v=>v<=1e-8)) return null;
  const projected = projectPoint(calibration.matrix,foot);
  if (![projected.x,projected.y].every(Number.isFinite)) return null;
  return projected;
}

/** Robust velocity from actual timestamped ground points only; no extrapolated
 * boxes, arbitrary vehicle widths, or estimates beyond the measured polygon. */
export function updateCalibratedSpeed(history: CalibratedSpeedHistory, point: Point | null, time: number): CalibratedSpeedHistory {
  if (!point || ![point.x,point.y,time].every(Number.isFinite) || time < 0) return freshCalibratedSpeed();
  const last = history.points.at(-1);
  if (last && (time < last.time || time-last.time > 1.5)) return {points:[{...point,time}],kmh:null};
  if (last && time-last.time < .035) return history;
  // Reject extreme single-step jumps; losing identity is not speeding.
  if (last && Math.hypot(point.x-last.x,point.y-last.y)/(time-last.time) > 70)
    return {points:[{...point,time}],kmh:null};
  const points = [...history.points.filter(p=>time-p.time<=1.8),{...point,time}].slice(-32);
  if (points.length<3 || time-points[0].time<.55) return {points,kmh:null};
  const vx:number[]=[],vy:number[]=[];
  for (let i=0;i<points.length;i++) for(let j=i+1;j<points.length;j++) {
    const dt=points[j].time-points[i].time;
    if(dt<.35)continue;
    vx.push((points[j].x-points[i].x)/dt); vy.push((points[j].y-points[i].y)/dt);
  }
  if(vx.length<2)return {points,kmh:null};
  const x=median(vx),y=median(vy);
  const speed=Math.hypot(x,y)*3.6;
  const scatter=median(vx.map((v,i)=>Math.hypot(v-x,vy[i]-y)*3.6));
  if(!Number.isFinite(speed)||speed>160||scatter>Math.max(6,speed*.30))return {points,kmh:null};
  const kmh=speed<2?0:history.kmh===null?speed:history.kmh*.35+speed*.65;
  return {points,kmh};
}
