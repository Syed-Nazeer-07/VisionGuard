import { useEffect, useRef } from 'react';
import { createScene, drawScene, stepScene, type Kind } from './highwayScene';

export type { Kind };


export function Highway({ filter }: { filter: Kind | 'all' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const filterRef = useRef(filter);
  const redraw = useRef<() => void>(() => {});

  useEffect(() => { filterRef.current = filter; redraw.current(); }, [filter]);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext?.('2d');
    if (!canvas || !context) return;
    const ctx = context;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const scene = createScene(still);
    let width = 0, height = 0, last = 0, frame = 0, visible = true, detail = 1280, slow = 0;
    const draw = () => drawScene(ctx, scene, width, height, filterRef.current);

    const tick = (time: number) => {
      // Drop the resolution once if this device keeps missing frames.
      if (detail > 900 && last) {
        slow = Math.max(0, slow + (time - last > 24 ? 1 : -1));
        if (slow > 45) { detail = 900; resize(); }
      }
      stepScene(scene, Math.min(.05, last ? (time - last) / 1000 : 0));
      last = time;
      draw();
      frame = visible ? window.requestAnimationFrame(tick) : 0;
    };

    const resize = () => {
      // The scene is soft by nature, so a capped backing size looks the same and draws far faster.
      const scale = Math.min(window.devicePixelRatio || 1, detail / Math.max(1, canvas.clientWidth));
      width = canvas.clientWidth; height = canvas.clientHeight;
      canvas.width = width * scale; canvas.height = height * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      draw();
    };

    redraw.current = draw;
    resize();
    window.addEventListener('resize', resize);
    let observer: IntersectionObserver | undefined;
    if (!still) {
      frame = window.requestAnimationFrame(tick);
      if ('IntersectionObserver' in window) {
        observer = new IntersectionObserver(([entry]) => {
          visible = entry.isIntersecting;
          if (visible && !frame) { last = 0; frame = window.requestAnimationFrame(tick); }
        });
        observer.observe(canvas);
      }
    }
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      observer?.disconnect();
      redraw.current = () => {};
    };
  }, []);

  return <canvas ref={ref} className="vgn-highway" role="img"
    aria-label="Illustration of a foggy night highway with vehicles outlined and labelled by type"/>;
}
