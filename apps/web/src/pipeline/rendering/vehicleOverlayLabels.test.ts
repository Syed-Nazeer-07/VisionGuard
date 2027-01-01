import { describe, expect, it } from 'vitest';
import { vehicleLabel, vehicleSpeedLabel } from './vehicleOverlayLabels';

describe('vehicle type and speed labels', () => {
  it.each(['car', 'truck', 'bus', 'motorcycle', 'bicycle'])('names a %s with its number and estimated speed', className => {
    const name = className[0].toUpperCase() + className.slice(1);
    expect(vehicleLabel({ id: 42, className, speedKmh: 37.4 })).toBe(name + ' 42 · ≈37 km/h');
  });
  it('shows type and number on the video where there is no speed, and the motion in the list', () => {
    const moving = { id: 7, className: 'car', speedKmh: null, motion: 'moving' as const };
    expect(vehicleLabel(moving)).toBe('Car 7');
    expect(vehicleSpeedLabel(moving)).toBe('moving');
    expect(vehicleSpeedLabel({ ...moving, speedKmh: 64 })).toBe('≈64 km/h');
    expect(vehicleSpeedLabel({ ...moving, speedKmh: 0, motion: 'stopped' })).toBe('stopped');
  });
  it('never shows a speed that is missing, guessed or impossible', () => {
    for (const data of [{ speedKmh: null }, { speedKmh: 90, isPredicted: true }, { speedKmh: -1 }, { speedKmh: 171 }, { speedKmh: NaN }]) {
      expect(vehicleLabel({ id: 6, className: 'car', ...data })).toBe('Car 6');
      expect(vehicleSpeedLabel({ id: 6, className: 'car', ...data })).toBe('');
    }
    expect(vehicleLabel({ id: 1, className: 'car', speedKmh: 70, provisional: true })).toBe('Car');
  });
});
