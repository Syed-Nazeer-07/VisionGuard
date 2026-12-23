import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize, Minimize } from 'lucide-react';

/** Expand the existing player, not a second HLS connection. */
export function FullscreenFeed({ name, active, children, onExpanded }: { name: string; active: boolean; children: ReactNode; onExpanded?: (expanded: boolean) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [fallback, setFallback] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const notify = useRef(onExpanded);
  notify.current = onExpanded;
  useEffect(() => { notify.current?.(active && (expanded || fallback)); return () => notify.current?.(false); }, [active, expanded, fallback]);
  useEffect(() => {
    const change = () => setExpanded(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  useEffect(() => {
    if (active) return;
    setFallback(false);
    if (document.fullscreenElement === root.current) void document.exitFullscreen?.().catch(() => {});
  }, [active]);
  useEffect(() => {
    if (!fallback) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setFallback(false); button.current?.focus(); }
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [fallback]);
  const toggle = async () => {
    if (fallback) { setFallback(false); return; }
    if (document.fullscreenElement === root.current) {
      await document.exitFullscreen?.(); return;
    }
    try {
      if (!root.current?.requestFullscreen) throw new Error('unsupported');
      await root.current.requestFullscreen();
    } catch { setFallback(true); }
  };
  return <div ref={root} className={'vg-monitor-player' + (fallback ? ' vg-monitor-expanded' : '')}>
    {children}
    <button type="button" ref={button} className="vg-monitor-fullscreen" onClick={() => void toggle()}
      aria-label={(expanded || fallback ? 'Exit fullscreen ' : 'Fullscreen ') + name}
      title={expanded || fallback ? 'Exit fullscreen (Esc)' : 'Fullscreen'}>
      {expanded || fallback ? <Minimize size={18}/> : <Maximize size={18}/>}
    </button>
  </div>;
}
