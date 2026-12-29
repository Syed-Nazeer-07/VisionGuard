import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MonitoringWorkspace } from './LiveMonitoring';
import { visibleSummary } from '../monitoring/motion';
import type { FeedStatus } from '../monitoring/MonitorFeed';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mocks = vi.hoisted(() => ({ workers: [] as Array<{ terminate: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> }> }));
vi.mock('../monitoring/MonitorFeed', () => ({
  MonitorFeed: ({ source, enabled, onStatus }: { source: { name: string }; enabled: boolean; onStatus: (event: { status: FeedStatus }) => void }) =>
    <div data-player={source.name} data-enabled={String(enabled)}>
      <button onClick={() => onStatus({ status: 'live' })}>Decoded frame</button>
      <button onClick={() => onStatus({ status: 'offline' })}>Feed lost</button>
    </div>,
}));
afterEach(() => { vi.unstubAllGlobals(); mocks.workers.length = 0; });

describe('live monitoring dashboard', () => {
  it('automatically opens four feeds, isolates a failure, and releases the AI worker on stop', () => {
    vi.stubGlobal('Worker', class {
      terminate = vi.fn(); postMessage = vi.fn();
      constructor() { mocks.workers.push(this); }
    });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const click = (name: string) => act(() => {
      Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim() === name)!.click();
    });
    try {
      act(() => root.render(<MonitoringWorkspace />));
      expect(host.querySelectorAll('[data-player]')).toHaveLength(4);
      expect(host.querySelectorAll('[data-enabled="true"]')).toHaveLength(4);
      expect(mocks.workers).toHaveLength(1);
      // Navigation / visibility must not tear down playback or the AI worker.
      const originalPlayers=Array.from(host.querySelectorAll('[data-player]'));
      act(()=>root.render(<MonitoringWorkspace active={false}/>));
      expect(Array.from(host.querySelectorAll('[data-player]'))).toEqual(originalPlayers);
      act(()=>document.dispatchEvent(new Event('visibilitychange')));
      expect(mocks.workers[0].terminate).not.toHaveBeenCalled();
      expect(host.querySelectorAll('[data-enabled="true"]')).toHaveLength(4);
      act(()=>root.render(<MonitoringWorkspace active/>));
      expect(host.querySelectorAll('button[aria-label^="Fullscreen "]')).toHaveLength(4);
      act(() => host.querySelectorAll<HTMLButtonElement>('[data-player] button:first-child').forEach(b => b.click()));
      expect(host.querySelectorAll('.state-live')).toHaveLength(4);
      click('Feed lost');
      expect(host.querySelectorAll('.state-live')).toHaveLength(3);
      expect(host.querySelectorAll('.state-connecting')).toHaveLength(1);
      // Try at most two different vetted alternatives, never retry an exhausted source.
      const firstAlternate = host.querySelector('[data-player]')?.getAttribute('data-player');
      click('Feed lost');
      expect(host.querySelectorAll('.state-connecting')).toHaveLength(1);
      expect(host.querySelector('[data-player]')?.getAttribute('data-player')).not.toBe(firstAlternate);
      click('Feed lost');
      expect(host.querySelectorAll('.state-offline')).toHaveLength(1);
      click('Reconnect');
      expect(host.querySelectorAll('.state-connecting')).toHaveLength(1);
      expect(host.querySelectorAll('.state-live')).toHaveLength(3);
      expect(host.textContent).not.toContain('AI frames');
      expect(host.textContent).not.toContain('Detection overlays enabled');
      expect(host.querySelectorAll('.vg-monitor-card-head select')).toHaveLength(4);
      expect(host.querySelectorAll('.vg-monitor-card-foot')).toHaveLength(4);
      click('Stop all feeds');
      expect(mocks.workers[0].terminate).toHaveBeenCalledTimes(1);
      expect(host.querySelectorAll('[data-enabled="true"]')).toHaveLength(0);
      expect(host.querySelectorAll('.state-idle')).toHaveLength(4);
      // Changing a camera after Stop all must really connect that camera,
      // not leave a permanent Connecting label with the player disabled.
      const select=host.querySelector<HTMLSelectElement>('select')!;
      const replacement=Array.from(select.options).find(o=>o.value!==select.value)!;
      act(()=>{select.value=replacement.value;select.dispatchEvent(new Event('change',{bubbles:true}));});
      expect(host.querySelectorAll('[data-enabled="true"]')).toHaveLength(1);
      expect(host.querySelectorAll('.state-connecting')).toHaveLength(1);
      expect(host.querySelectorAll('.state-idle')).toHaveLength(3);
      expect(mocks.workers).toHaveLength(2);
      click('Start all feeds');
      expect(host.querySelectorAll('[data-enabled="true"]')).toHaveLength(4);
      expect(mocks.workers).toHaveLength(2);
      expect(host.querySelectorAll('button[aria-label="Speed calibration"]')).toHaveLength(0);
      expect(host.textContent).not.toContain('Calibrate speed');
    } finally { act(() => root.unmount()); host.remove(); }
  });
});

it('counts exactly the visible observations in each class',()=>{
  const car={id:1,x:100,y:100,w:60,h:45,vx:0,vy:0,motionPxPerSec:null,confidence:.9,className:'car'};
  const result=visibleSummary([car,{...car,id:2,provisional:true},{...car,id:3,isPredicted:true},{...car,id:4,className:'bus'}]);
  expect(result.tracks).toHaveLength(2);
  expect(result.classes).toEqual({car:1,bus:1});
});
