import { useEffect, useRef, useState } from 'react';
import { Activity, CircleAlert, ExternalLink, Grid2X2, Play, Pause, RefreshCw, ScanLine, Video } from 'lucide-react';
import { MONITOR_SOURCES, availableMonitorSources, CALTRANS_POLICY, CALTRANS_TERMS, IOWA_CATALOG, IOWA_TERMS } from '../monitoring/sources';
import { MonitorFeed, type FeedElements, type FeedEvent, type FeedStatus } from '../monitoring/MonitorFeed';
import { freshMonitorFrame, MIN_SAMPLE_INTERVAL_MS, nextMonitorSlot, STALL_MS } from '../monitoring/schedule';
import { advanceOpticalTracks, type GrayFrame } from '../pipeline/tracker/opticalTracking';
import { bridgeMonitorBoxes, grayFromCanvas, monitorBoxes, MAX_HISTORY, OPTICAL_INTERVAL_SEC, OPTICAL_MAX_AI_AGE_SEC } from '../monitoring/overlay';
import { paintMonitorTracks } from '../monitoring/paint';
import { resolveDeployedModelUrl } from '../services/modelUrl';
import type { DetectorEvent, DetectorRequest } from '../pipeline/worker/detectorProtocol';
import type { LiveTrack } from '../pipeline/tracker/liveProjection';
import { useAuthStore } from '../store/auth';
import '../styles/live-monitoring.css';

const MODEL_PATH = resolveDeployedModelUrl(import.meta.env.VITE_YOLO_MODEL_URL, import.meta.env.PROD);
type Sample = { at: number; mediaTime: number; tracks: LiveTrack[]; detections: number; ms: number; hz: number; classes: Record<string, number> };
type TileState = { status: FeedStatus; message?: string; sample?: Sample; aiError?: string; resolution?: string };
type Slot = {
  elements: FeedElements | null; generation: number; status: FeedStatus; mediaTime: number;
  frameAt: number; lastSubmitted: number; submittedMedia: number; sample?: Sample;
  lastResultAt: number; failed: boolean; consecutiveErrors: number; captureSize: string;
  history: GrayFrame[]; resolution?: string; visualCanvas?: HTMLCanvasElement; grayCanvas?: HTMLCanvasElement;
  optical?: { aiTime: number; frame: GrayFrame; boxes: LiveTrack[] };
};
type Pending = { id: number; slot: number; generation: number; at: number; mediaTime: number; gray: GrayFrame | null };
const makeSlots = (): Slot[] => MONITOR_SOURCES.map(() => ({
  elements: null, generation: 0, status: 'idle', mediaTime: -1, frameAt: 0,
  lastSubmitted: -Infinity, submittedMedia: -1, lastResultAt: 0, failed: false, consecutiveErrors: 0, captureSize: "", history: []
}));
const makeTiles = (): TileState[] => MONITOR_SOURCES.map(() => ({ status: 'idle' }));
const clearCanvas = (canvas?: HTMLCanvasElement | null) => {
  if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
};

export default function LiveMonitoring() {
  const user = useAuthStore(state => state.user?.id);
  return <MonitoringWorkspace key={user ?? 'signed-out'} />;
}

export function MonitoringWorkspace() {
  const [requested, setRequested] = useState(true);
  const [visible, setVisible] = useState(() => !document.hidden);
  const running = requested && visible;
  const [sources, setSources] = useState(() => [...MONITOR_SOURCES]);
  const sourceRef = useRef(sources);
  const triedSources = useRef(MONITOR_SOURCES.map(() => new Set<string>()));
  const [enabled, setEnabled] = useState(MONITOR_SOURCES.map(() => true));
  const [attempts, setAttempts] = useState(MONITOR_SOURCES.map(() => 0));
  const [tiles, setTiles] = useState(makeTiles);
  const [engine, setEngine] = useState('Standby');
  const [engineError, setEngineError] = useState('');
  const [engineAttempt, setEngineAttempt] = useState(0);
  const slots = useRef(makeSlots());
  const workerRef = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const updateTile = (i: number, patch: Partial<TileState>) =>
    setTiles(items => items.map((item, n) => n === i ? { ...item, ...patch } : item));

  function resetSlot(i: number, status: FeedStatus = slots.current[i].status, message?: string) {
    const slot = slots.current[i];
    slot.generation++;
    slot.status = status;
    slot.mediaTime = -1;
    slot.frameAt = 0;
    slot.lastSubmitted = -Infinity;
    slot.submittedMedia = -1;
    slot.captureSize = "";
    slot.lastResultAt = 0;
    slot.sample = undefined;
    slot.failed = false;
    slot.consecutiveErrors = 0;
    slot.optical = undefined;
    slot.history = [];
    slot.resolution = undefined;
    clearCanvas(slot.elements?.overlay);
    workerRef.current?.postMessage({ type: 'reset', streamId: i } satisfies DetectorRequest);
    updateTile(i, { status, message, sample: undefined, aiError: undefined, resolution: undefined });
  }

  function stopAll() {
    setRequested(false);
    setEngine("Standby");
    setEngineError("");
    slots.current.forEach((_, i) => resetSlot(i, 'idle'));
  }

  function startAll() {
    triedSources.current.forEach(set => set.clear());
    slots.current.forEach((_, i) => resetSlot(i, 'connecting'));
    setEnabled(MONITOR_SOURCES.map(() => true));
    setAttempts(current => current.map(n => n + 1));
    setRequested(true);
  }

  function retry(i: number) {
    triedSources.current[i].clear();
    resetSlot(i, 'connecting');
    setEnabled(current => current.map((value, n) => n === i ? true : value));
    setAttempts(current => current.map((value, n) => n === i ? value + 1 : value));
  }

  function pause(i: number) {
    resetSlot(i, 'idle');
    setEnabled(current => current.map((value, n) => n === i ? false : value));
  }

  function changeSource(i: number, id: string, fallback = false) {
    const current = sourceRef.current;
    const source = availableMonitorSources(current, i).find(candidate => candidate.id === id);
    if (!source || current[i].id === source.id) return;
    if (fallback) triedSources.current[i].add(current[i].id);
    else triedSources.current[i].clear();
    resetSlot(i, 'connecting');
    const next = current.map((item,n) => n === i ? source : item);
    sourceRef.current = next;
    setSources(next);
    setEnabled(items => items.map((value,n) => n === i ? true : value));
    setAttempts(items => items.map((value,n) => n === i ? value + 1 : value));
  }

  function feedStatus(i: number, event: FeedEvent) {
    if (event.status === 'offline' && triedSources.current[i].size < 2) {
      const current = sourceRef.current;
      const alternatives = availableMonitorSources(current, i).filter(s => s.id !== current[i].id && !triedSources.current[i].has(s.id));
      const next = alternatives.find(s => s.provider === 'Caltrans') ?? alternatives[0];
      if (next) { changeSource(i, next.id, true); return; }
    }
    if (event.status !== 'live') resetSlot(i, event.status, event.message);
    else {
      slots.current[i].status = 'live';
      updateTile(i, { status: 'live', message: undefined });
    }
  }

  function feedFrame(i: number, time: number) {
    const slot = slots.current[i];
    const now = performance.now();
    if (slot.mediaTime >= 0 && (time < slot.mediaTime - .5 || time - slot.mediaTime > 2.5 || now - slot.frameAt > 8000)) {
      resetSlot(i, 'live');
    }
    slot.mediaTime = time;
    slot.frameAt = now;
    const el = slot.elements;
    if (!el) return;
    const previous = slot.history.at(-1);
    if (previous && time - previous.time < OPTICAL_INTERVAL_SEC) return;
    try {
      const video = el.video;
      const resolution = video.videoWidth + '×' + video.videoHeight;
      if (video.videoWidth && video.videoHeight && slot.resolution !== resolution) {
        slot.resolution = resolution;
        updateTile(i, { resolution });
      }
      const ratio = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      const w = Math.round(video.videoWidth * ratio), h = Math.round(video.videoHeight * ratio);
      if (w < 2 || h < 2) return;
      const canvas = slot.visualCanvas ??= document.createElement('canvas');
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      canvas.getContext('2d')?.drawImage(video, 0, 0, w, h);
      const gray = grayFromCanvas(canvas, time, slot.grayCanvas ??= document.createElement('canvas'));
      if (!gray) return;
      slot.history.push(gray);
      if (slot.history.length > MAX_HISTORY) slot.history.shift();
      const optical = slot.optical;
      if (!optical) return;
      if (time - optical.aiTime > OPTICAL_MAX_AI_AGE_SEC || time < optical.frame.time) {
        slot.optical = undefined; clearCanvas(el.overlay); return;
      }
      optical.boxes = advanceOpticalTracks(optical.boxes, optical.frame, gray);
      optical.frame = gray;
      drawOverlay(i, optical.boxes, gray.sourceWidth, gray.sourceHeight);
    } catch {
      // Video remains visible if pixels cannot be accessed. Worker frame capture
      // independently reports the CORS/codec error rather than faking an overlay.
      slot.optical = undefined;
      clearCanvas(el.overlay);
    }
  }

  function drawOverlay(i: number, boxes: LiveTrack[], width: number, height: number) {
    const overlay = slots.current[i].elements?.overlay;
    if (!overlay) return;
    if (overlay.width !== width) overlay.width = width;
    if (overlay.height !== height) overlay.height = height;
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    paintMonitorTracks(ctx, boxes, width, height, 'C' + (i + 1));
  }

  // Suspend on hidden tabs; resume automatically if the user has not stopped.
  useEffect(() => {
    const onVisibility = () => {
      const isVisible = !document.hidden;
      setVisible(isVisible);
      if (!isVisible) {
        slots.current.forEach((_, i) => resetSlot(i, 'idle'));
        setEngine('Standby');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (!running) return;
    let disposed = false, ready = false, worker: Worker | null = null;
    let pending: Pending | null = null, captureBusy = false, capturedStarted = 0, cursor = 0;
    let startupAt = performance.now();
    function failEngine(message: string) {
      if (disposed) return;
      ready = false;
      worker?.terminate();
      worker = null;
      workerRef.current = null;
      pending = null;
      captureBusy = false;
      setEngine('Unavailable');
      setEngineError(message);
      slots.current.forEach((slot, i) => {
        slot.sample = undefined;
        slot.optical = undefined;
        clearCanvas(slot.elements?.overlay);
        updateTile(i, { sample: undefined });
      });
    }
    function failSlot(i: number, message: string) {
      const slot = slots.current[i];
      slot.failed = true;
      slot.sample = undefined;
      slot.optical = undefined;
        clearCanvas(slot.elements?.overlay);
      updateTile(i, { aiError: message, sample: undefined });
    }
    function accept(event: DetectorEvent) {
      if (disposed) return;
      if (event.type === 'ready') {
        ready = true;
        setEngine(event.provider === 'webgpu' ? 'WebGPU' : 'WASM / CPU');
        return;
      }
      if (event.type === 'loading') {
        setEngine(event.stage === 'downloading' ? 'Downloading model' : 'Initializing model');
        return;
      }
      if (event.type === 'progress') {
        setEngine('Downloading ' + Math.round(event.receivedBytes / 1048576) + ' MB');
        return;
      }
      if (event.type === 'error' && event.requestId === -1) { failEngine(event.message); return; }
      if (event.type !== 'error' && event.type !== 'result' && event.type !== 'skipped') return;
      if (!pending || event.requestId !== pending.id || event.generation !== pending.generation) return;
      const request = pending;
      pending = null;
      const slot = slots.current[request.slot];
      if (request.generation !== slot.generation || slot.status !== 'live') return;
      if (event.type === 'skipped') return;
      if (event.type === 'error') {
        if (++slot.consecutiveErrors >= 3) failSlot(request.slot, event.message);
        else updateTile(request.slot, { aiError: 'Inference failed; retrying: ' + event.message });
        return;
      }
      if (!freshMonitorFrame(request.at, performance.now())) {
        slot.sample = undefined;
        slot.optical = undefined;
        clearCanvas(slot.elements?.overlay);
        updateTile(request.slot, { sample: undefined, aiError: 'Inference result was too old; sampling again.' });
        return;
      }
      slot.consecutiveErrors = 0;
      const now = performance.now();
      const detections = event.detections ?? [];
      const classes: Record<string, number> = {};
      for (const b of detections) classes[b.className] = (classes[b.className] ?? 0) + 1;
      const sample: Sample = { at: request.at, mediaTime: request.mediaTime,
        tracks: event.tracks, detections: event.detectionCount, classes, ms: event.inferenceMs,
        hz: slot.lastResultAt ? 1000 / Math.max(1, now - slot.lastResultAt) : 0 };
      slot.lastResultAt = now;
      slot.sample = sample;
      const el = slot.elements;
      if (el && request.gray) {
        const origin = request.gray;
        const boxes = bridgeMonitorBoxes(monitorBoxes(event.tracks, detections), origin, slot.history, slot.mediaTime);
        const current = slot.history.filter(f => f.time > origin.time + .025 && f.time <= slot.mediaTime + .03).at(-1) ?? origin;
        slot.optical = boxes.length ? { aiTime: origin.time, frame: current, boxes } : undefined;
        drawOverlay(request.slot, boxes, origin.sourceWidth, origin.sourceHeight);
      }
      updateTile(request.slot, { sample, aiError: undefined });
    }

    async function tick() {
      if (disposed) return;
      const now = performance.now();
      for (let i = 0; i < slots.current.length; i++) {
        const slot = slots.current[i];
        if (slot.sample && (!freshMonitorFrame(slot.sample.at, now) || now - slot.frameAt > STALL_MS)) {
          slot.sample = undefined;
          slot.optical = undefined;
            clearCanvas(slot.elements?.overlay);
          updateTile(i, { sample: undefined });
        }
      }
      if (!worker) return;
      if (!ready && now - startupAt > 120_000) { failEngine('Model startup timed out.'); return; }
      if ((pending && now - pending.at > 25_000) || (captureBusy && now - capturedStarted > 25_000)) { failEngine('Inference timed out. Retry the shared AI engine.'); return; }
      if (!ready || !worker || pending || captureBusy) return;
      const eligible = slots.current.map(slot => slot.status === 'live' && !slot.failed &&
        slot.elements && !slot.elements.video.paused && !slot.elements.video.seeking &&
        slot.elements.video.readyState >= 2 && now - slot.frameAt < 2500 &&
        slot.mediaTime > slot.submittedMedia + .001 && now - slot.lastSubmitted >= MIN_SAMPLE_INTERVAL_MS);
      const i = nextMonitorSlot(cursor, eligible.map(Boolean));
      if (i === null) return;
      cursor = (i + 1) % slots.current.length;
      const slot = slots.current[i], video = slot.elements!.video;
      // Do not match tracks across a long sampling gap; keep other channels intact.
      if (slot.submittedMedia >= 0 && slot.mediaTime - slot.submittedMedia > 5) {
        worker.postMessage({ type: 'reset', streamId: i } satisfies DetectorRequest);
      }
      const ratio = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      const width = Math.max(1, Math.round(video.videoWidth * ratio));
      const height = Math.max(1, Math.round(video.videoHeight * ratio));
      if (width < 2 || height < 2) return;
      const size = width + 'x' + height;
      if (slot.captureSize && slot.captureSize !== size) {
        worker.postMessage({ type: 'reset', streamId: i } satisfies DetectorRequest);
        slot.sample = undefined;
        slot.optical = undefined;
        slot.lastResultAt = 0;
        clearCanvas(slot.elements?.overlay);
        updateTile(i, { sample: undefined });
      }
      slot.captureSize = size;
      const frame = document.createElement('canvas');
      frame.width = width; frame.height = height;
      const request: Pending = { id: ++sequence.current, slot: i, generation: slot.generation,
        at: now, mediaTime: slot.mediaTime, gray: null };
      slot.lastSubmitted = now;
      slot.submittedMedia = request.mediaTime;
      captureBusy = true;
      capturedStarted = now;
      let bitmap: ImageBitmap | null = null;
      try {
        const ctx = frame.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable.');
        ctx.drawImage(video, 0, 0, width, height);
        request.gray = grayFromCanvas(frame, request.mediaTime, slot.grayCanvas ??= document.createElement('canvas'));
        bitmap = await createImageBitmap(frame);
        if (disposed || !worker || slot.generation !== request.generation || slot.status !== 'live') return;
        pending = request;
        worker.postMessage({ type: 'frame', bitmap, mediaTime: request.mediaTime,
          generation: request.generation, sourceWidth: width, sourceHeight: height,
          requestId: request.id, streamId: i, diagnostics: true } satisfies DetectorRequest, [bitmap]);
        bitmap = null; // worker owns the bitmap
      } catch (error) {
        if (!disposed && slot.generation === request.generation) {
          pending = null;
          failSlot(i, 'Frame capture failed. Check browser support and source CORS. ' + String(error));
        }
      } finally { bitmap?.close(); captureBusy = false; }
    }

    setEngine('Starting model');
    setEngineError('');
    slots.current.forEach((slot, i) => {
      slot.sample = undefined; slot.optical = undefined; slot.history = []; slot.failed = false; slot.consecutiveErrors = 0;
      slot.submittedMedia = -1; slot.captureSize = ""; slot.lastResultAt = 0;
      clearCanvas(slot.elements?.overlay);
      updateTile(i, { sample: undefined, aiError: undefined });
    });
    try {
      worker = new Worker(new URL('../workers/localTrafficWorker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;
      worker.onmessage = (event: MessageEvent<DetectorEvent>) => accept(event.data);
      worker.onerror = () => failEngine('The AI worker crashed. Retry the AI engine.');
      worker.onmessageerror = () => failEngine('The AI worker returned an unreadable message.');
      startupAt = performance.now();
      worker.postMessage({ type: 'init', modelPath: MODEL_PATH, provider: 'auto' } satisfies DetectorRequest);
    } catch (error) { failEngine(String(error)); }
    const interval = window.setInterval(() => void tick(), 60);
    return () => {
      disposed = true;
      clearInterval(interval);
      worker?.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    };
  }, [running, engineAttempt]);

  const liveCount = tiles.filter(t => t.status === 'live').length;
  const samples = tiles.filter(t => t.status === 'live' && t.sample);
  const tracked = samples.reduce((sum, t) => sum + (t.sample?.tracks.length ?? 0), 0);
  const detected = samples.reduce((sum, t) => sum + (t.sample?.detections ?? 0), 0);
  const rate = samples.reduce((sum, t) => sum + (t.sample?.hz ?? 0), 0);
  return <section className="vg-monitor">
    <header className="vg-monitor-head">
      <div><h1>Live monitoring</h1><p>Observe four public highway feeds with independent vehicle tracking.</p></div>
      <div className="vg-monitor-actions">
        <button type="button" className="vg-monitor-primary" onClick={requested ? () => stopAll() : startAll}>
          {requested ? <Pause size={16}/> : <Play size={16}/>} {requested ? 'Stop all feeds' : 'Start monitoring'}
        </button>
      </div>
    </header>
    <div className="vg-monitor-summary">
      <div><span><Video size={15}/> Live feeds</span><strong>{liveCount}<small> / 4</small></strong><small>Advancing decoded video</small></div>
      <div><span><ScanLine size={15}/> Tracked vehicles</span><strong>{samples.length ? tracked : '—'}</strong><small>{samples.length ? detected + ' detected · ' + samples.length + '/4 analyzed' : 'Waiting for analysis'}</small></div>
      <div><span><Activity size={15}/> Detection rate</span><strong>{rate ? rate.toFixed(1) : '—'}<small> FPS</small></strong><small>Combined sampled frames / second</small></div>
      <div><span><Grid2X2 size={15}/> AI engine</span><strong className="vg-monitor-engine">{engine}</strong><small>YOLO11s · local inference</small></div>
    </div>
    {engineError && <div className="vg-monitor-warning" role="alert">
      <CircleAlert size={17}/><span>{engineError} Video playback remains independent.</span>
      <button type="button" onClick={() => setEngineAttempt(n => n + 1)}><RefreshCw size={15}/> Retry AI</button>
    </div>}
    <div className="vg-monitor-toolbar">
      <div><h2>Traffic camera grid</h2><p>Caltrans & Iowa DOT · United States</p></div>
      <span className="vg-monitor-inline-status"><ScanLine size={15}/> Detection overlays enabled</span>
    </div>
    <div className="vg-monitor-grid">
      {sources.map((source, i) => {
        const tile = tiles[i], sample = tile.sample;
        return <article className="vg-monitor-card" key={i}>
          <div className="vg-monitor-card-head">
            <div><h3>{source.name}</h3><p>{source.location} · {source.provider}{tile.resolution ? " · " + tile.resolution : ""}</p></div>
            <span className={'vg-monitor-state state-' + tile.status}><i/>{tile.status === 'live' ? 'Live' : tile.status === 'idle' ? 'Stopped' : tile.status === 'offline' ? 'Offline' : tile.status === 'buffering' ? 'Buffering' : 'Connecting'}</span>
          </div>
          <div className="vg-monitor-player">
            <MonitorFeed source={source} enabled={running && enabled[i]} attempt={attempts[i]}
              register={elements => { slots.current[i].elements = elements; }}
              onStatus={event => feedStatus(i, event)} onFrame={time => feedFrame(i, time)}/>
            {tile.status !== 'live' && <div className={'vg-monitor-empty' + (tile.status === 'buffering' ? ' vg-monitor-buffering' : '')}>
              <Video size={26} strokeWidth={1.3}/><strong>{tile.status === 'offline' ? 'Feed unavailable' : tile.status === 'connecting' ? 'Connecting to ' + source.provider : tile.status === 'buffering' ? 'Waiting for video' : 'Camera stopped'}</strong>
              <span>{tile.message || (tile.status === 'idle' ? 'Start monitoring to connect.' : 'Waiting for an advancing decoded frame.')}</span>
            </div>}
            {tile.status === 'live' && <span className="vg-monitor-sample-tag">
              {tile.aiError ? 'AI unavailable' : !sample ? 'Initializing analysis' : sample.detections === 0 ? 'AI · No vehicles detected' : 'AI · ' + sample.detections + ' detected'}
            </span>}
          </div>
          <div className="vg-monitor-card-metrics">
            <div><small>Detections</small><strong>{sample?.detections ?? '—'}</strong></div>
            <div><small>Tracks</small><strong>{sample?.tracks.length ?? '—'}</strong></div>
            <div><small>AI latency</small><strong>{sample ? Math.round(sample.ms) + ' ms' : '—'}</strong></div>
            <div><small>Sample rate</small><strong>{sample?.hz ? sample.hz.toFixed(1) + ' FPS' : '—'}</strong></div>
          </div>
          {sample && Object.keys(sample.classes).length > 0 && <div className="vg-monitor-classes" aria-label="Detected vehicle types">{Object.entries(sample.classes).map(([name, count]) => <span key={name}>{count} {name}{count !== 1 ? 's' : ''}</span>)}</div>}
          {tile.aiError && <p className="vg-monitor-tile-error" role="status">{tile.aiError}</p>}
          <div className="vg-monitor-card-foot">
            <div className="vg-monitor-source-control"><select aria-label={'Camera ' + (i+1) + ' source'} value={source.id} onChange={e => changeSource(i, e.target.value)}>
              {availableMonitorSources(sources, i).map(s => <option key={s.id} value={s.id}>{s.name} · {s.location}</option>)}
            </select><a href={source.catalog} aria-label={source.provider + ' source catalog'} title={source.provider + ' source catalog'} target="_blank" rel="noreferrer"><ExternalLink size={14}/></a></div>
            {running && <button type="button" onClick={() => tile.status === 'offline' || !enabled[i] || tile.aiError ? retry(i) : pause(i)}>
              {tile.status === 'offline' || !enabled[i] || tile.aiError ? <RefreshCw size={14}/> : <Pause size={14}/>}
              {tile.status === 'offline' || !enabled[i] || tile.aiError ? 'Reconnect' : 'Stop feed'}
            </button>}
          </div>
        </article>;
      })}
    </div>
    <footer className="vg-monitor-disclaimer">
      <strong>Source and processing</strong>
      <p>Streams play directly from Caltrans CWWP2 and Iowa DOT 511. No media is uploaded, recorded, or relayed by VisionGuard. The public feeds may be interrupted or repositioned. Use for traffic information and research; do not use for identifying individuals or enforcement. <a href={CALTRANS_POLICY} target="_blank" rel="noreferrer">Fair-use policy</a> · <a href={CALTRANS_TERMS} target="_blank" rel="noreferrer">Caltrans conditions</a> · <a href={IOWA_CATALOG} target="_blank" rel="noreferrer">Iowa DOT CC BY 4.0 catalog</a> · <a href={IOWA_TERMS} target="_blank" rel="noreferrer">Iowa DOT terms</a>.</p>
      <p>AI marks detected vehicles directly on the continuous video. Confirmed tracks show an ID; other detections show their class and confidence. Boxes expire if pixel matching loses the vehicle or AI evidence becomes stale. Rates depend on this device, stream quality and model availability. Counts are per sample, not unique vehicle totals.</p>
    </footer>
  </section>;
}
