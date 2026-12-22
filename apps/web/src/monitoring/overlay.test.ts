import { describe, expect, it } from 'vitest';
import { bridgeMonitorBoxes, monitorBoxes, OPTICAL_MAX_AI_AGE_SEC } from './overlay';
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
