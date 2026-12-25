import { describe, expect, it } from 'vitest';
import { fastModelPath, isModelHosted, modelFor } from './detectorModel';

describe('detector model choice', () => {
  const standard = '/api/model/yolo11s.onnx';
  it('uses the small model when asked, or automatically without graphics acceleration', () => {
    expect(fastModelPath(standard)).toBe('/api/model/yolo11n.onnx');
    expect(modelFor(standard, 'auto', true, true)).toBe(standard);
    expect(modelFor(standard, 'auto', true, false)).toBe('/api/model/yolo11n.onnx');
    expect(modelFor(standard, 'fast', true, true)).toBe('/api/model/yolo11n.onnx');
    expect(modelFor(standard, 'balanced', true, false)).toBe(standard);
  });
  it('stays on the standard model when the small one is not hosted', async () => {
    expect(modelFor(standard, 'fast', false, false)).toBe(standard);
    const answer = (status: number, type: string) => (async () =>
      new Response(null, { status, headers: { 'content-type': type } })) as typeof fetch;
    expect(await isModelHosted('/a', answer(200, 'application/octet-stream'))).toBe(true);
    expect(await isModelHosted('/a', answer(200, 'text/html'))).toBe(false);
    expect(await isModelHosted('/a', answer(502, 'text/plain'))).toBe(false);
  });
});
