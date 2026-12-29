import { describe, expect, it } from 'vitest';
import { vehicleOverlayLabels } from './vehicleOverlayLabels';

describe('vehicle type and speed labels',()=>{
  it.each(['car','truck','bus','motorcycle','bicycle','bus/truck'])('keeps speed even when the %s label needs to be shortened', className=>{
    const [full,compact,short]=vehicleOverlayLabels({id:42,className,speedKmh:37.4});
    expect(full).toBe('#42 '+className.toUpperCase()+' ≈37 km/h');
    expect(compact).toBe(className.toUpperCase()+' ≈37 km/h');
    expect(short).toBe('≈37 km/h');
  });
  it('says moving or stopped where there is no measured speed',()=>{
    expect(vehicleOverlayLabels({id:7,className:'car',speedKmh:null,motion:'moving'})).toEqual(['#7 CAR moving','CAR moving','moving']);
    expect(vehicleOverlayLabels({id:7,className:'car',speedKmh:0,motion:'stopped'})[1]).toBe('CAR stopped');
    expect(vehicleOverlayLabels({id:7,className:'car',speedKmh:64,motion:'moving'})[1]).toBe('CAR ≈64 km/h');
    expect(vehicleOverlayLabels({id:7,className:'car',motion:'moving',isPredicted:true})[1]).toBe('#7 CAR');
  });
  it('shows an unobtrusive class and ID when speed is unavailable or unreliable',()=>{
    for(const data of [{speedKmh:null},{speedKmh:90,isPredicted:true},{speedKmh:-1},{speedKmh:161},{speedKmh:NaN}]){
      expect(vehicleOverlayLabels({id:6,className:'car',...data})).toEqual(['#6 CAR','#6 CAR','CAR']);
    }
    expect(vehicleOverlayLabels({id:1,className:'car',speedKmh:0})).toEqual(['#1 CAR ≈0 km/h','CAR ≈0 km/h','≈0 km/h']);
    expect(vehicleOverlayLabels({id:1,className:'car',speedKmh:70,provisional:true})).toEqual(['CAR','CAR','CAR']);
    expect(vehicleOverlayLabels({id:42,className:'truck',speedKmh:42},'C2-')[0]).toBe('C2-42 TRUCK ≈42 km/h');
  });
});
