import {describe,expect,it} from 'vitest';
import {CameraSpeedEstimator, fastestObservedSpeed} from './speed';
import type {LiveTrack} from '../pipeline/tracker/liveProjection';
import {createRoadCalibration} from '../pipeline/tracker/roadCalibration';
const car:LiveTrack={id:1,x:100,y:90,w:40,h:30,className:'car',confidence:.9,vx:0,vy:0,motionPxPerSec:null};
const frame=(time:number)=>({time,sourceWidth:640,sourceHeight:360});

describe('monitoring speed from actual observations',()=>{
  it('automatically shows moving and stationary estimates without calibration',()=>{
    const tracker=new CameraSpeedEstimator();
    expect(tracker.attach([car],frame(0),null)[0].speedKmh).toBeNull();
    const [moving, stationary]=tracker.attach([{...car,x:200},{...car,id:2}],frame(.65),null);
    expect(moving.speedKmh).toBeGreaterThan(0);
    expect(stationary.speedKmh).toBeNull();
    expect(tracker.attach([{...car,id:2}],frame(1.3),null)[0].speedKmh).toBe(0);
  });
  it('never treats a provisional or predicted rectangle as a speed observation',()=>{
    const tracker=new CameraSpeedEstimator();
    tracker.attach([car],frame(0),null);
    expect(tracker.attach([{...car,x:180,isPredicted:true,speedKmh:99}],frame(.65),null)[0].speedKmh).toBeNull();
    expect(tracker.attach([{...car,x:180,provisional:true,speedKmh:99}],frame(.7),null)[0].speedKmh).toBeNull();
    expect(tracker.attach([{...car,x:100}],frame(.8),null)[0].speedKmh).toBe(0);
  });
  it('keeps identical vehicle IDs isolated between cameras and clears stale history',()=>{
    const a=new CameraSpeedEstimator(),b=new CameraSpeedEstimator();
    a.attach([car],frame(0),null);
    expect(a.attach([{...car,x:170}],frame(.6),null)[0].speedKmh).toBeGreaterThan(0);
    expect(b.attach([{...car,x:170}],frame(.6),null)[0].speedKmh).toBeNull();
    expect(a.attach([{...car,x:300}],frame(4),null)[0].speedKmh).toBeNull();
    a.clear();
    expect(a.attach([car],frame(4.1),null)[0].speedKmh).toBeNull();
  });
  it('starts fresh after calibration is applied or removed; outside the measured road gives no calibrated speed',()=>{
    const tracker=new CameraSpeedEstimator();
    tracker.attach([car],frame(0),null);
    expect(tracker.attach([{...car,x:170}],frame(.6),null)[0].speedKmh).toBeGreaterThan(0);
    const calibration=createRoadCalibration([{x:.2,y:.2},{x:.8,y:.2},{x:.8,y:.8},{x:.2,y:.8}],8,80,640/360)!;
    const sample={...car,x:320,y:140};
    expect(tracker.attach([sample],frame(1),calibration)[0].speedKmh).toBeNull();
    tracker.attach([{...sample,y:145}],frame(1.2),calibration);
    tracker.attach([{...sample,y:150}],frame(1.4),calibration);
    expect(tracker.attach([{...sample,y:155}],frame(1.6),calibration)[0].speedKmh).toBeGreaterThan(0);
    expect(tracker.attach([{...sample,x:10}],frame(1.8),calibration)[0].speedKmh).toBeNull();
    expect(tracker.attach([sample],frame(2),null)[0].speedKmh).toBeNull();
  });
  it('only summarizes current valid observed speeds, including real zero',()=>{
    expect(fastestObservedSpeed([{...car,speedKmh:0}])).toBe(0);
    expect(fastestObservedSpeed([{...car,speedKmh:31},{...car,id:2,speedKmh:55},{...car,id:3,speedKmh:120,isPredicted:true}])).toBe(55);
    expect(fastestObservedSpeed([{...car,speedKmh:NaN},{...car,speedKmh:100,provisional:true}])).toBeNull();
  });
});
