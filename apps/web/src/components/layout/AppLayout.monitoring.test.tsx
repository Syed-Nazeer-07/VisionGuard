import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {expect,it,vi} from 'vitest';
import {AppLayout} from './AppLayout';
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
vi.mock('../../pages/LiveMonitoring',()=>({default:({active}:{active:boolean})=><div data-test-monitor data-active={String(active)}><video/></div>}));
it('keeps the monitor mounted under the authenticated layout while navigating and exposes stop control',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 try {
  await act(async()=>root.render(<MemoryRouter initialEntries={['/app/monitor']}><AppLayout/></MemoryRouter>));
  await act(async()=>{await new Promise(r=>setTimeout(r,30));});
  const player=host.querySelector('[data-test-monitor]');expect(player).not.toBeNull();
  act(()=>window.dispatchEvent(new CustomEvent('visionguard:monitor-status',{detail:{active:true}})));
  await act(async()=>host.querySelector<HTMLAnchorElement>('a[aria-label="Overview"]')!.click());
  expect(host.querySelector('[data-test-monitor]')).toBe(player);
  expect(player?.getAttribute('data-active')).toBe('false');
  expect(host.querySelector('button[aria-label="Stop background monitoring"]')).not.toBeNull();
  const stop=vi.fn();window.addEventListener('visionguard:stop-monitoring',stop,{once:true});
  act(()=>host.querySelector<HTMLButtonElement>('button[aria-label="Stop background monitoring"]')!.click());
  expect(stop).toHaveBeenCalledOnce();
  await act(async()=>host.querySelector<HTMLAnchorElement>('a[aria-label="Live monitoring"]')!.click());
  expect(host.querySelector('[data-test-monitor]')).toBe(player);
  expect(player?.getAttribute('data-active')).toBe('true');
 }finally{act(()=>root.unmount());host.remove();}
});
