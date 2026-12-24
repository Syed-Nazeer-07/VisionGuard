import { useEffect, useRef } from 'react';
import { ScanLine, X } from 'lucide-react';
import type { BoundingBox } from '../pipeline/types';

export type MonitorSample = {
  image: HTMLCanvasElement;
  counts: Record<string, number>;
  takenAt: number;
};

/** Only used on slow devices. The shared worker is single-flight, so the
 * submitted canvas still holds the exact decoded pixels when its result
 * arrives. Copy once, then keep the annotated result in memory only. */
export function makeMonitorSample(source: HTMLCanvasElement, width: number, height: number,
  detections: readonly BoundingBox[], takenAt: number): MonitorSample | undefined {
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  const ctx = image.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(source, 0, 0, width, height);
  ctx.strokeStyle = '#51f6b5';
  ctx.lineWidth = 1.5;
  const counts: Record<string, number> = {};
  for (const box of detections) {
    ctx.strokeRect(box.x - box.w/2, box.y - box.h/2, box.w, box.h);
    counts[box.className] = (counts[box.className] ?? 0) + 1;
  }
  return { image, counts, takenAt };
}

export function MonitorSampleButton({ sample, name, active }: {
  sample?: MonitorSample; name: string; active: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stamp = useRef<HTMLTimeElement>(null);
  useEffect(() => { if (!active) dialog.current?.close(); }, [active]);
  const open = () => {
    const target = canvas.current;
    if (!sample || !target || !stamp.current) return;
    target.width = sample.image.width;
    target.height = sample.image.height;
    target.getContext('2d')?.drawImage(sample.image,0,0);
    stamp.current.textContent = new Date(sample.takenAt).toLocaleTimeString();
    dialog.current?.showModal();
  };
  return <>
    {sample && <button type="button" className="vg-sample-button" onClick={open}
      title="Inspect the last analyzed frame" aria-label={'Last sample from ' + name}>
      <ScanLine size={14}/> Last sample
    </button>}
    <dialog ref={dialog} className="vg-monitor-sample" aria-label={'Analyzed frame from ' + name}>
      <header><strong>{name}</strong><time ref={stamp}/>
        <button type="button" aria-label="Close sample" onClick={() => dialog.current?.close()}><X size={18}/></button>
      </header>
      <canvas ref={canvas} aria-label="Sampled frame with vehicle detections"/>
    </dialog>
  </>;
}
