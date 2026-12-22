import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe,it,expect,vi } from 'vitest';
import { FullscreenFeed } from './FullscreenFeed';
Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
describe('individual camera fullscreen',()=>{
 it('uses fullscreen on the existing player and preserves the video node',async()=>{
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  const render=(active:boolean)=>root.render(<FullscreenFeed name="Test road" active={active}><video/></FullscreenFeed>);
  try {
   await act(async()=>render(true));
   const player=host.querySelector('.vg-monitor-player') as HTMLElement;
   const video=player.querySelector('video');
   const request=vi.fn().mockRejectedValue(new Error('no native fullscreen'));
   Object.defineProperty(player,'requestFullscreen',{value:request,configurable:true});
   await act(async()=>host.querySelector<HTMLButtonElement>('button')!.click());
   expect(request).toHaveBeenCalledTimes(1);
   expect(player.classList.contains('vg-monitor-expanded')).toBe(true);
   expect(player.querySelector('video')).toBe(video);
   await act(async()=>render(false));
   expect(player.classList.contains('vg-monitor-expanded')).toBe(false);
   expect(player.querySelector('video')).toBe(video);
  } finally {act(()=>root.unmount());host.remove();}
 });
});
