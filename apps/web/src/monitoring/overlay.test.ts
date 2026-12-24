import { describe, expect, it } from 'vitest';
import { bridgeMonitorBoxes, correctMonitorTracks, advanceMonitorTracks, monitorBoxes, OPTICAL_MAX_AI_AGE_SEC } from './overlay';
import type { GrayFrame } from '../pipeline/tracker/opticalTracking';
import type { LiveTrack } from '../pipeline/tracker/liveProjection';
const track: LiveTrack = { id:1, x:50,y:50,w:20,h:20,className:'car',confidence:.85,vx:0,vy:0,motionPxPerSec:null };
const raw = { x:80,y:60,w:15,h:15,className:'truck',classId:7,prob:.71 };
const frame = (time:number):GrayFrame => ({time,width:100,height:100,sourceWidth:100,sourceHeight:100,pixels:new Uint8Array(10000)});
describe('continuous monitor overlays', () => {
  it('shows confirmed IDs and raw detections without assigning invented IDs', () => {
    const boxes = monitorBoxes([track], [{...raw,x:50,y:50,w:20,h:20},raw]);
    expect(boxes).toHaveLength(2);
    expect(boxes[0].id).toBe(1);
    expect(boxes[1]).toMatchObject({id:-1,className:'truck',confidence:.71});
  });
  it('rejects predicted tracks and preserves the real detector box', () => {
    expect(monitorBoxes([{...track,isPredicted:true}],[raw])).toMatchObject([{id:-1,className:'truck'}]);
  });
  it('does not leave stale boxes over a different frame', () => {
    expect(bridgeMonitorBoxes([track],frame(1),[],1.1)).toHaveLength(1);
    expect(bridgeMonitorBoxes([track],frame(1),[],1.4)).toHaveLength(0);
    expect(bridgeMonitorBoxes([track],frame(1),[frame(1.1)],1.1)).toHaveLength(0);
    expect(bridgeMonitorBoxes([track],frame(1),[],1+OPTICAL_MAX_AI_AGE_SEC+.01)).toHaveLength(0);
  });
});

it('retains an independently observed car through one missed AI sample, but not indefinitely',()=>{
  const previous={...track,id:4,lastDetectedAt:1,lastOpticalAt:1.5,speedKmh:null,speedIsEstimate:true};
  const kept=correctMonitorTracks([previous],[],1.5,1.5,5,new Map());
  expect(kept.tracks).toEqual([previous]);
  expect(correctMonitorTracks([previous],[],3,3,5,new Map()).tracks).toEqual([]);
  // Predicted-only or provisional tracks never survive a missed AI frame.
  expect(correctMonitorTracks([{...previous,isPredicted:true}],[],1.5,1.5,5,new Map()).tracks).toEqual([]);
  expect(correctMonitorTracks([{...previous,provisional:true}],[],1.5,1.5,5,new Map()).tracks).toEqual([]);
});
it('uses stable identities across new detector IDs and marks brief optical misses as prediction only',()=>{
  const first=correctMonitorTracks([], [track],1,1,1,new Map());
  const next=correctMonitorTracks(first.tracks,[{...track,id:9,x:51}],1.1,1.1,first.nextId,new Map());
  expect(next.tracks).toHaveLength(1);
  expect(next.tracks[0].id).toBe(first.tracks[0].id);
  const missed=advanceMonitorTracks(next.tracks,frame(1.1),frame(1.2));
  expect(missed[0]).toMatchObject({isPredicted:true,lastOpticalAt:1.1});
  expect(advanceMonitorTracks(missed,frame(1.2),frame(1.3))).toEqual([]);
});

it('reacquires from real pixels across one blank history sample, never across a long gap', () => {
  const textured = (time:number, dx:number) => {
    const result = frame(time);
    for (let y=37; y<63; y++) for (let x=37; x<63; x++)
      result.pixels[y*100+x+dx] = (x*31+y*17)%210+35;
    return result;
  };
  const start = textured(1,0);
  const recovered = bridgeMonitorBoxes([track],start,[frame(1.05),textured(1.1,3)],1.1);
  expect(recovered).toHaveLength(1);
  expect(recovered[0].x).toBeCloseTo(53,0);
  expect(recovered[0].isPredicted).toBe(false);
  expect(bridgeMonitorBoxes([track],start,[frame(1.05),textured(1.25,3)],1.25)).toEqual([]);
});
