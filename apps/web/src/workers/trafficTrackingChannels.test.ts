import { describe, expect, it } from 'vitest';
import { TrafficTrackingChannels } from './trafficTrackingChannels';
import type { BoundingBox } from '../pipeline/types';

const car = (x: number): BoundingBox => ({ x, y: 120, w: 70, h: 45, classId: 2, className: 'car', prob: .91 });
const bike = (x: number): BoundingBox => ({ x, y: 90, w: 24, h: 30, classId: 3, className: 'motorcycle', prob: .95 });

describe('monitor tracking isolation', () => {
  it('tracks four independent camera timelines and never matches cars across sources', () => {
    const bank = new TrafficTrackingChannels();
    const channels = [0, 1, 2, 3].map(i => bank.get(i));
    const first = channels.map((c, i) => c.update([car(100)], 10 + i * 100)[0]);
    expect(new Set(first.map(t => t.id)).size).toBe(4);
    channels.forEach((c, i) => {
      const second = c.update([car(104 + i)], 10.2 + i * 100)[0];
      expect(second.id).toBe(first[i].id);
      expect(second.x).toBe(104 + i);
    });
  });
  it('resets only the selected camera and invalidates in-flight state', () => {
    const bank = new TrafficTrackingChannels();
    const a = bank.get(0), b = bank.get(1);
    const before = b.update([car(100)], 1)[0];
    const aBefore = a.update([car(100)], 1)[0];
    bank.reset(0);
    expect(bank.isCurrent(0, a)).toBe(false);
    expect(bank.isCurrent(1, b)).toBe(true);
    expect(bank.get(0).update([car(100)], 1)[0].id).not.toBe(aBefore.id);
    expect(b.update([car(104)], 1.2)[0].id).toBe(before.id);
  });
  it('keeps two-wheelers and local motion observations isolated too', () => {
    const bank = new TrafficTrackingChannels();
    const a = bank.get(0), b = bank.get(1);
    const first = a.update([bike(100)], 1)[0];
    b.update([bike(300)], 1);
    const aNext = a.update([bike(105)], 1.2)[0];
    const bNext = b.update([bike(295)], 1.2)[0];
    expect(aNext.id).toBe(first.id);
    expect(aNext.vx).toBeGreaterThan(0);
    expect(bNext.vx).toBeLessThan(0);
  });
  it('preserves the original single-source reset behavior', () => {
    const bank = new TrafficTrackingChannels();
    const single = bank.get();
    single.update([car(100)], 1);
    bank.reset();
    expect(bank.isCurrent(undefined, single)).toBe(false);
    expect(bank.get().update([car(100)], 1)[0].id).toBe(1);
  });
});

it('recovers a lower-score observation only after the car identity is established', () => {
  const channel=new TrafficTrackingChannels().get(0);
  expect(channel.update([{...car(200),prob:.25}],0)).toHaveLength(0);
  const first=channel.update([car(100)],.2)[0];
  channel.update([car(102)],.4);
  const weak=channel.update([{...car(104),prob:.25}],.6);
  expect(weak).toHaveLength(1);
  expect(weak[0]).toMatchObject({id:first.id,associationConfirmed:true,confidence:.25});
});
