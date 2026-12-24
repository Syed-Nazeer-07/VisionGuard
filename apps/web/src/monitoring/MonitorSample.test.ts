import { describe, it, expect, vi } from 'vitest';
import { makeMonitorSample } from './MonitorSample';

describe('slow device sample', () => {
  it('copies the submitted image before annotating it in source coordinates', () => {
    const source = document.createElement('canvas');
    const ctx = { drawImage: vi.fn(), strokeRect: vi.fn() };
    const spy = vi.spyOn(HTMLCanvasElement.prototype,'getContext')
      .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    try {
      const sample = makeMonitorSample(source,480,270,[
        {x:150,y:70,w:40,h:20,prob:.85,classId:5,className:'bus'}
      ], 1000)!;
      expect(sample.image).not.toBe(source);
      expect(ctx.drawImage).toHaveBeenCalledWith(source,0,0,480,270);
      expect(ctx.strokeRect).toHaveBeenCalledWith(130,60,40,20);
      expect(sample.counts).toEqual({bus:1});
      expect(sample.takenAt).toBe(1000);
    } finally { spy.mockRestore(); }
  });
});
