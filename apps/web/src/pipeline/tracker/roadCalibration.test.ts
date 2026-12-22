import { describe, expect, it } from 'vitest';
import { createRoadCalibration, freshCalibratedSpeed, roadGroundPoint, updateCalibratedSpeed } from './roadCalibration';
import type { LiveTrack } from './liveProjection';
const points=[{x:.25,y:.2},{x:.75,y:.2},{x:.9,y:.8},{x:.1,y:.8}];
const track:LiveTrack={id:1,x:500,y:300,w:50,h:40,className:'car',confidence:.9,vx:0,vy:0,motionPxPerSec:null};
describe('measured road-plane speed',()=>{
  it('maps the four perspective corners to known metres, rejects outside points and wrong aspect',()=>{
    const c=createRoadCalibration(points,8,40,2)!;
    expect(roadGroundPoint(c,{...track,x:250,y:80},1000,500)?.x).toBeCloseTo(0);
    expect(roadGroundPoint(c,{...track,x:900,y:380},1000,500)?.y).toBeCloseTo(40);
    expect(roadGroundPoint(c,{...track,x:50},1000,500)).toBeNull();
    expect(roadGroundPoint(c,track,1000,600)).toBeNull();
    expect(roadGroundPoint(c,{...track,isPredicted:true},1000,500)).toBeNull();
  });
  it('refuses crossed and singular rectangles',()=>{
    expect(createRoadCalibration([points[0],points[2],points[1],points[3]],8,40,2)).toBeNull();
    expect(createRoadCalibration(points,NaN,40,2)).toBeNull();
    expect(createRoadCalibration(points.map(p=>({...p,y:.5})),8,40,2)).toBeNull();
  });
  it('recovers 72 km/h from irregular real ground samples, tolerates mild jitter, resets outside region',()=>{
    let history=freshCalibratedSpeed();
    for(const t of [0,.14,.28,.51,.76,1.03,1.15]) history=updateCalibratedSpeed(history,{x:2+(Math.sin(t*17)*.025),y:t*20},t);
    expect(history.kmh).toBeCloseTo(72,0);
    expect(updateCalibratedSpeed(history,null,1.3).kmh).toBeNull();
    expect(updateCalibratedSpeed(history,{x:2,y:400},1.3).kmh).toBeNull();
    expect(updateCalibratedSpeed(history,{x:2,y:2},.2).kmh).toBeNull();
  });
});
