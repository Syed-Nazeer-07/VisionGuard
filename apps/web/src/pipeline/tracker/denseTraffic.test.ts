import { describe, expect, it } from 'vitest';
import { decodeTrafficVehicles, trafficLetterbox, MAX_SELECTED_VEHICLES } from '../detector/liveVehicles';
import { fuseTrafficDetail } from '../detector/trafficDetail';
import { monitorBoxes } from '../../monitoring/overlay';
import { TrafficTrackingChannels } from '../../workers/trafficTrackingChannels';
import { LiveBoxSmoother } from '../rendering/liveBoxSmoother';
import { reconcileVehicles, recoverBriefOpticalMisses } from './stableVehicles';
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
    const visible = monitorBoxes(moved, []);
    expect(visible).toHaveLength(expected);
    expect(new Set(visible.map(t=>t.id))).toEqual(new Set(first.map(t=>t.id)));
    expect(new Set(visible.map(t=>t.className)).size).toBe(4);
    expect(reconcileVehicles([],visible,.27,1).tracks).toHaveLength(expected);
  });
  it('keeps two valid matches even when a greedy decision would lose one',()=>{
    expect(assignNearby([[0,.3,4],[.2,4,4],[4,4,.2]],4)).toEqual([[0,1],[1,0],[2,2]]);
  });
  it('replays old evidence without changing its age or dropping a same-frame correction',()=>{
    const [car] = new TrafficTrackingChannels().get().update(grid(1),20);
    const first = reconcileVehicles([], [car], 20.55, 1, new Map(), 20);
    expect(first.tracks[0]).toMatchObject({lastDetectedAt:20,lastOpticalAt:20.55,sourceTrackId:car.id});
    const smoother = new LiveBoxSmoother();
    smoother.update(first.tracks,20.55);
    const correction = {...first.tracks[0],x:28,lastDetectedAt:20.5};
    expect(smoother.update([correction],20.55)[0].x).toBe(28);
    expect(smoother.update([correction],20.55)[0].x).toBe(28);
  });
  it('suppresses an isolated truck-to-bus flip and drops an exit immediately',()=>{
    const [car] = new TrafficTrackingChannels().get().update(grid(1),1);
    const truck = {...car,className:'truck',classScores:{truck:.55,bus:.1}};
    const first = reconcileVehicles([], [truck],1,1);
    const next = reconcileVehicles(first.tracks,[{...truck,className:'bus',classScores:{truck:.01,bus:.98}}],1.1,2);
    expect(next.tracks[0]).toMatchObject({id:first.tracks[0].id,className:'truck'});
    expect(recoverBriefOpticalMisses([{...next.tracks[0],y:625,vy:22}],[],1.1,1.15,640,640)).toEqual([]);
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
