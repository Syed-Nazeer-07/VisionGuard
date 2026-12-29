import {describe,expect,it} from 'vitest';
import {visibleSummary} from './motion';
import type {LiveTrack} from '../pipeline/tracker/liveProjection';
const car:LiveTrack={id:1,x:100,y:90,w:40,h:30,className:'car',confidence:.9,vx:0,vy:0,motionPxPerSec:null};

describe('camera tile summary',()=>{
  it('counts what is on screen and how many are standing',()=>{
    const summary=visibleSummary([{...car,motion:'stopped'},{...car,id:2,motion:'moving'},
      {...car,id:3,className:'truck'},{...car,id:4,motion:'stopped',isPredicted:true}]);
    expect(summary.classes).toEqual({car:2,truck:1});
    expect(summary.stopped).toBe(1);
  });
});
