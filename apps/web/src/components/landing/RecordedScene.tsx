import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { paintLiveOverlay, type LiveLabelAnchor } from '../../pipeline/rendering/liveOverlay';
import { tracksAt, type Recording } from './recording';

const TYPES = [['all', 'All vehicles'], ['car', 'Cars'], ['truck', 'Trucks']] as const;
type Filter = typeof TYPES[number][0];
/** The moment shown to someone who has asked for less motion. */
const STILL_SEC = 9;

/** The sample clip with the boxes VisionGuard drew on it, recorded once so that
 * the page does not have to load the detector. */
export function RecordedScene() {
  const video = useRef<HTMLVideoElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const filterRef = useRef<Filter>('all');
  const redraw = useRef<() => void>(() => {});
  const [filter, setFilter] = useState<Filter>('all');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const v = video.current, c = canvas.current, context = c?.getContext?.('2d');
    if (!v || !c || !context) return;
    const media = v, surface = c, ctx = context, anchors = new Map<number, LiveLabelAnchor>();
    let recording: Recording | null = null, callback = 0, frame = 0, closed = false, visible = true, shown = '', lastTime = 0;
    // Until the clip shows a frame of its own, the poster is on screen: another moment.
    let started = false;

    function draw(time: number) {
      started = true;
      lastTime = time;
      const width = surface.clientWidth, height = surface.clientHeight, dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(width * dpr), h = Math.round(height * dpr);
      if (surface.width !== w) surface.width = w;
      if (surface.height !== h) surface.height = h;
      ctx.clearRect(0, 0, w, h);
      if (!recording || !w || !h) return;
      const all = tracksAt(recording, time), wanted = filterRef.current;
      paintLiveOverlay(ctx, wanted === 'all' ? all : all.filter(track => track.className === wanted), recording,
        { width, height, dpr, fit: 'cover' }, anchors, performance.now(), { boxes: true, labels: true });
      const now: Record<string, number> = { all: all.length };
      for (const track of all) now[track.className] = (now[track.className] ?? 0) + 1;
      const key = JSON.stringify(now);
      if (key !== shown) { shown = key; setCounts(now); }
    }
    // Draw with the frame that is going on screen where the browser says which it is.
    const precise = typeof media.requestVideoFrameCallback === 'function';
    function next() {
      if (closed) return;
      if (precise) callback = media.requestVideoFrameCallback((_, data) => { draw(data.mediaTime); next(); });
      else frame = requestAnimationFrame(() => { if (!media.paused) draw(media.currentTime); next(); });
    }
    next();
    redraw.current = () => { if (started) draw(precise ? lastTime : media.currentTime); };
    void fetch('/imagery/motorway-sample-tracks.json').then(response => response.json()).then((data: Recording) => {
      if (closed) return;
      recording = data;
      redraw.current();
    }).catch(() => { /* The clip still plays without its boxes. */ });

    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let wanted = !still;
    const play = () => { if (wanted && visible) void media.play().catch(() => {}); };
    const onPlay = () => { wanted = true; setPlaying(true); };
    const onPause = () => { if (visible) wanted = false; setPlaying(false); };
    media.addEventListener('play', onPlay);
    media.addEventListener('pause', onPause);
    play();
    // Without motion, show one frame of the clip together with its boxes.
    const showStill = () => { if (media.paused && !media.currentTime) media.currentTime = STILL_SEC; };
    const onSeeked = () => { if (!precise) draw(media.currentTime); };
    media.addEventListener('seeked', onSeeked);
    if (still) {
      if (media.readyState >= 2) showStill();
      else media.addEventListener('loadeddata', showStill, { once: true });
    }
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(() => redraw.current()) : null;
    sizes?.observe(surface);
    const sight = typeof IntersectionObserver === 'function' ? new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) play(); else media.pause();
    }) : null;
    sight?.observe(surface);
    return () => {
      closed = true;
      if (precise) media.cancelVideoFrameCallback(callback);
      cancelAnimationFrame(frame);
      sizes?.disconnect();
      sight?.disconnect();
      media.removeEventListener('play', onPlay);
      media.removeEventListener('pause', onPause);
      media.removeEventListener('seeked', onSeeked);
      media.removeEventListener('loadeddata', showStill);
      redraw.current = () => {};
    };
  }, []);

  function choose(next: Filter) {
    filterRef.current = next;
    setFilter(next);
    redraw.current();
  }

  return <figure className="vgn-hero-demo">
    <div className="vgn-scene">
      <video ref={video} src="/imagery/motorway-sample.mp4" poster="/imagery/motorway-recording-frame.webp"
        muted loop playsInline preload="auto" aria-label="Motorway traffic with a box and a label on each vehicle"/>
      <canvas ref={canvas} aria-hidden="true"/>
    </div>
    <figcaption>
      <div className="vgn-scene-types" role="group" aria-label="Show vehicle type">
        {TYPES.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => choose(id)}>
          {label} <span>{counts[id] ?? 0}</span>
        </button>)}
      </div>
      <p>Recorded in VisionGuard. Speeds are estimated from the lane markings. Footage: <a
        href="https://commons.wikimedia.org/wiki/File:Motorway_A40_-_on_bridge_above_the_traffic.webm">Kathinka Engels, CC BY 4.0</a></p>
      <button type="button" className="vgn-scene-play" aria-label={playing ? 'Pause clip' : 'Play clip'}
        onClick={() => { const v = video.current; if (v) { if (v.paused) void v.play().catch(() => {}); else v.pause(); } }}>
        {playing ? <Pause size={17}/> : <Play size={17}/>}
      </button>
    </figcaption>
  </figure>;
}
