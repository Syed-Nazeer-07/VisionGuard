import { describe, expect, it } from 'vitest';
import {
  DOWNLOAD_INACTIVITY_TIMEOUT_MS, INITIALIZATION_TIMEOUT_MS,
  startupTimeoutMs, shouldRetryStartupOnWasm, shouldShowDetectorRetry, shouldUseWasmOnRetry
} from './detectorStartupPolicy';

describe('YOLO startup recovery policy', () => {
  it('shows recovery only after failure with an active source', () => {
    for (const state of ['idle', 'downloading', 'initializing', 'ready'] as const) {
      expect(shouldShowDetectorRetry(state, true)).toBe(false);
    }
    expect(shouldShowDetectorRetry('error', false)).toBe(false);
    expect(shouldShowDetectorRetry('error', true)).toBe(true);
  });
  it('preserves CPU recovery on explicit retry after a detector failure', () => {
    expect(shouldUseWasmOnRetry('webgpu', false)).toBe(true);
    expect(shouldUseWasmOnRetry('wasm', false)).toBe(true);
    expect(shouldUseWasmOnRetry('', true)).toBe(true);
    expect(shouldUseWasmOnRetry('', false)).toBe(false);
  });

  it('permits slow downloads while bytes continue arriving', () => {
    expect(startupTimeoutMs('downloading')).toBe(DOWNLOAD_INACTIVITY_TIMEOUT_MS);
    expect(startupTimeoutMs('downloading')).toBeGreaterThan(startupTimeoutMs('initializing'));
  });

  it('limits model initialization and never loops endlessly after switching to WASM', () => {
    expect(startupTimeoutMs('initializing')).toBe(INITIALIZATION_TIMEOUT_MS);
    expect(shouldRetryStartupOnWasm('initializing', false)).toBe(true);
    expect(shouldRetryStartupOnWasm('initializing', true)).toBe(false);
    expect(shouldRetryStartupOnWasm('downloading', false)).toBe(false);
  });
});
