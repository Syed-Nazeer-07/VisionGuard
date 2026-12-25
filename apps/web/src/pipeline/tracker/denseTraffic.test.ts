import { describe, expect, it } from 'vitest';
import { decodeTrafficVehicles, trafficLetterbox, MAX_SELECTED_VEHICLES } from '../detector/liveVehicles';
import { fuseTrafficDetail } from '../detector/trafficDetail';
import { TrafficTrackingChannels } from '../../workers/trafficTrackingChannels';
import { FeedTracker } from './feedTracker';
import { assignNearby } from './matching';

function grid(size: number) {
  const data = new Float32Array(84 * 8400);
  for (let i=0; i<size; i++) {
    data[i] = 20 + 40 * (i % 16);
    data[8400+i] = 18 + 40 * Math.floor(i/16);
    data[16800+i] = 26;
    data[25200+i] = 22;
    data[(4+[2,3,5,7][i%4])*8400+i] = .92;
  }
  return decodeTrafficVehicles(data,trafficLetterbox(640,640),true);
}

describe('dense traffic across detector, worker and presentation', () => {
  it.each([50,100,150,180])('handles %i separate anchors with mixed classes', count=>{
    const expected = Math.min(MAX_SELECTED_VEHICLES,count);
    const detected = grid(count);
    expect(detected).toHaveLength(expected);
    const boxes = fuseTrafficDetail(detected, [], {x:0,y:0,width:640,height:640});
    const channel = new TrafficTrackingChannels().get(0);
    const first = channel.update(boxes, 0);
    const moved = channel.update(boxes.map(box=>({...box,y:box.y+3})).reverse(), .27);
    expect(new Set(moved.map(t=>t.id))).toEqual(new Set(first.map(t=>t.id)));
    const tracker = new FeedTracker();
    tracker.update(boxes, 0, 640, 640);
    const before = tracker.boxesAt(0);
    tracker.update(boxes.map(box=>({...box,y:box.y+3})).reverse(), .27, 640, 640);
    const visible = tracker.boxesAt(.27);
    expect(visible).toHaveLength(expected);
    expect(new Set(visible.map(t=>t.id))).toEqual(new Set(before.map(t=>t.id)));
    expect(new Set(visible.map(t=>t.className)).size).toBe(4);
  });
  it('keeps two valid matches even when a greedy decision would lose one',()=>{
    expect(assignNearby([[0,.3,4],[.2,4,4],[4,4,.2]],4)).toEqual([[0,1],[1,0],[2,2]]);
  });
  it('keeps a truck a truck through one bus-looking frame, and drops it once it has left',()=>{
    const [car] = grid(1);
    const truck = {...car,x:300,y:560,w:60,h:50,classId:7,className:'truck',classScores:{truck:.9,bus:.1}};
    const tracker = new FeedTracker();
    for (let i=0;i<4;i++) tracker.update([{...truck,y:560+i*8}], i*.2, 640, 640);
    tracker.update([{...truck,y:592,classId:5,className:'bus',classScores:{truck:.01,bus:.98}}], .8, 640, 640);
    const [first] = tracker.boxesAt(.2);
    expect(tracker.boxesAt(.8)).toMatchObject([{id:first.id,className:'truck'}]);
    for (let i=5;i<30;i++) tracker.update([], i*.2, 640, 640);
    expect(tracker.boxesAt(5.8)).toEqual([]);
  });
  it('uses elapsed media time across a slower detector turn and expires lost identities',()=>{
    const c = new TrafficTrackingChannels().get(0);
    const [car] = grid(1);
    const [first] = c.update([car],1);
    c.update([{...car,x:25}],1.1);
    expect(c.update([{...car,x:45}],1.5)[0].id).toBe(first.id);
    expect(c.update([{...car,x:45}],3)[0].id).not.toBe(first.id);
  });
});
