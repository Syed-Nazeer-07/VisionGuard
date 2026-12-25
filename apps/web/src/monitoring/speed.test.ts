import {describe,expect,it} from 'vitest';
import {fastestObservedSpeed} from './speed';
import type {LiveTrack} from '../pipeline/tracker/liveProjection';
const car:LiveTrack={id:1,x:100,y:90,w:40,h:30,className:'car',confidence:.9,vx:0,vy:0,motionPxPerSec:null};

describe('monitoring speed summary',()=>{
  it('only summarizes current valid observed speeds, including real zero',()=>{
    expect(fastestObservedSpeed([{...car,speedKmh:0}])).toBe(0);
    expect(fastestObservedSpeed([{...car,speedKmh:31},{...car,id:2,speedKmh:55},{...car,id:3,speedKmh:120,isPredicted:true}])).toBe(55);
    expect(fastestObservedSpeed([{...car,speedKmh:NaN},{...car,speedKmh:100,provisional:true}])).toBeNull();
  });
});
