import { describe, expect, it } from 'vitest';
import { vehicleOverlayLabels } from './vehicleOverlayLabels';

describe('vehicle type labels in live detection overlays',()=>{
  it.each(['car','truck','bus','motorcycle','bicycle','bus/truck'])('keeps the %s class at each detail level', className=>{
    const [full,compact,short]=vehicleOverlayLabels({id:42,className,speedKmh:37.4});
    expect(full).toBe('#42 '+className.toUpperCase()+' ≈37 km/h*');
    expect(compact).toBe('#42 '+className.toUpperCase());
    expect(short).toBe(className.toUpperCase());
  });
  it('shows an unobtrusive class and ID when speed is unavailable or unreliable',()=>{
    for(const data of [{speedKmh:null},{speedKmh:90,isPredicted:true},{speedKmh:-1},{speedKmh:161},{speedKmh:NaN}]){
      expect(vehicleOverlayLabels({id:6,className:'car',...data})).toEqual(['#6 CAR','#6 CAR','CAR']);
    }
    expect(vehicleOverlayLabels({id:1,className:'car',speedKmh:0})[0]).toContain('≈0');
  });
});
