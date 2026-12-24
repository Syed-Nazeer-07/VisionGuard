import {describe,expect,it,vi} from 'vitest';
import {paintMonitorTracks} from './paint';
import type {LiveTrack} from '../pipeline/tracker/liveProjection';
const car:LiveTrack={id:6,x:300,y:160,w:24,h:18,className:'car',confidence:.9,vx:0,vy:0,motionPxPerSec:null,speedKmh:63};
const canvas=()=>({save:vi.fn(),restore:vi.fn(),setLineDash:vi.fn(),strokeRect:vi.fn(),
  measureText:vi.fn((label:string)=>({width:label.length*6})),fillRect:vi.fn(),fillText:vi.fn()});
describe('camera speed overlay',()=>{
  it('renders class and approximate speed even on a small tracked vehicle',()=>{
    const ctx=canvas();
    paintMonitorTracks(ctx as unknown as CanvasRenderingContext2D,[car],640,360,'C1');
    expect(ctx.strokeRect).toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalledWith('CAR ≈63 km/h',expect.any(Number),expect.any(Number));
  });
  it('does not show carried speed for prediction-only or tentative boxes',()=>{
    const ctx=canvas();
    paintMonitorTracks(ctx as unknown as CanvasRenderingContext2D,[{...car,isPredicted:true}],640,360,'C1');
    expect(ctx.fillText.mock.calls[0][0]).not.toContain('km/h');
  });
});
