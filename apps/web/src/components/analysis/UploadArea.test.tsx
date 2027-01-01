import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { UploadArea } from './UploadArea';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('opens a dropped video and offers the last one again', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const calls = { onFile: vi.fn(), onBrowse: vi.fn(), onCamera: vi.fn(), onTab: vi.fn(), onSample: vi.fn(), onReopen: vi.fn() };
  try {
    act(() => root.render(<UploadArea {...calls} reopenName="road.mp4" cameraStarting={false} tabStarting={false}/>));
    const button = (text: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.includes(text))!;
    act(() => button('Upload a traffic video').click());
    act(() => button('Reopen road.mp4').click());
    act(() => button('Sample clip').click());
    expect(calls.onBrowse).toHaveBeenCalledOnce();
    expect(calls.onReopen).toHaveBeenCalledOnce();
    expect(calls.onSample).toHaveBeenCalledOnce();
    const file = new File(['x'], 'new.mp4', { type: 'video/mp4' });
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.assign(drop, { dataTransfer: { files: [file] } });
    act(() => { host.querySelector('.vg-upload')!.dispatchEvent(drop); });
    expect(calls.onFile).toHaveBeenCalledWith(file);
    expect(drop.defaultPrevented).toBe(true);
  } finally { act(() => root.unmount()); host.remove(); }
});
