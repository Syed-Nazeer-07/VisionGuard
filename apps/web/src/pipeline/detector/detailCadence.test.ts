import {describe,expect,it} from 'vitest';
import {trafficDetailDue,updatePrimaryInferenceMs} from './detailCadence';

describe('adaptive detail budget',()=>{
  it('prioritizes first full-frame result, then improves recall on a fast GPU',()=>{
    expect(trafficDetailDue('webgpu',40,1,false)).toBe(false);
    expect(Array.from({length:6},(_,i)=>trafficDetailDue('webgpu',40,i+1,false))).toEqual([false,true,false,true,false,true]);
    expect(Array.from({length:6},(_,i)=>trafficDetailDue('webgpu',95,i+1,false))).toEqual([false,false,true,false,false,true]);
    expect(trafficDetailDue('webgpu',145,5,false)).toBe(true);
    expect(trafficDetailDue('webgpu',180,10,false)).toBe(false);
  });
  it('does not use a double-pass result to mismeasure primary latency',()=>{
    expect(updatePrimaryInferenceMs(Infinity,91,false)).toBe(91);
    expect(updatePrimaryInferenceMs(91,192,true)).toBe(91);
    expect(updatePrimaryInferenceMs(91,111,false)).toBe(96);
    expect(updatePrimaryInferenceMs(91,NaN,false)).toBe(91);
  });
  it('keeps slow CPU devices balanced, with explicit opt-in',()=>{
    expect(trafficDetailDue('wasm',95,3,false)).toBe(false);
    expect(trafficDetailDue('webgpu',Infinity,4,false)).toBe(false);
    expect(trafficDetailDue('wasm',1500,1,true)).toBe(true);
  });
});
