import { useEffect, useRef, useState } from 'react';
import { Activity, CircleAlert, ExternalLink, Grid2X2, Play, Pause, RefreshCw, ScanLine, Video } from 'lucide-react';
import { MONITOR_SOURCES, CALTRANS_POLICY, CALTRANS_TERMS } from '../monitoring/sources';
import { MonitorFeed, type FeedElements, type FeedEvent, type FeedStatus } from '../monitoring/MonitorFeed';
import { freshMonitorFrame, LIVE_BOX_MAX_AGE, MIN_SAMPLE_INTERVAL_MS, nextMonitorSlot, STALL_MS } from '../monitoring/schedule';
import { paintMonitorTracks } from '../monitoring/paint';
import { resolveDeployedModelUrl } from '../services/modelUrl';
import type { DetectorEvent, DetectorRequest } from '../pipeline/worker/detectorProtocol';
import type { LiveTrack } from '../pipeline/tracker/liveProjection';
import { useAuthStore } from '../store/auth';
import '../styles/live-monitoring.css';

const MODEL_PATH = resolveDeployedModelUrl(import.meta.env.VITE_YOLO_MODEL_URL, import.meta.env.PROD);
type Sample = { at: number; mediaTime: number; tracks: LiveTrack[]; detections: number; ms: number; hz: number };
type TileState = { status: FeedStatus; message?: string; sample?: Sample; aiError?: string };
type Slot = {
  elements: FeedElements | null; generation: number; status: FeedStatus; mediaTime: number;
  frameAt: number; lastSubmitted: number; submittedMedia: number; sample?: Sample;
  lastResultAt: number; failed: boolean; consecutiveErrors: number; overlayDrawn: boolean; captureSize: string;
};
type Pending = { id: number; slot: number; generation: number; at: number; mediaTime: number; frame: HTMLCanvasElement };
const makeSlots = (): Slot[] => MONITOR_SOURCES.map(() => ({
  elements: null, generation: 0, status: 'idle', mediaTime: -1, frameAt: 0,
  lastSubmitted: -Infinity, submittedMedia: -1, lastResultAt: 0, failed: false, consecutiveErrors: 0, overlayDrawn: false, captureSize: ""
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
  const [running, setRunning] = useState(false);
  const [enabled, setEnabled] = useState(MONITOR_SOURCES.map(() => true));
  const [attempts, setAttempts] = useState(MONITOR_SOURCES.map(() => 0));
  const [tiles, setTiles] = useState(makeTiles);
  const [analyzedView, setAnalyzedView] = useState(false);
  const [engine, setEngine] = useState('Standby');
  const [engineError, setEngineError] = useState('');
  const [engineAttempt, setEngineAttempt] = useState(0);
  const [notice, setNotice] = useState('');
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
    slot.overlayDrawn = false;
    clearCanvas(slot.elements?.snapshot);
    clearCanvas(slot.elements?.overlay);
    workerRef.current?.postMessage({ type: 'reset', streamId: i } satisfies DetectorRequest);
    updateTile(i, { status, message, sample: undefined, aiError: undefined });
  }

  function stopAll(reason = '') {
    setRunning(false);
    setEngine("Standby");
    setEngineError("");
    slots.current.forEach((_, i) => resetSlot(i, 'idle'));
    setNotice(reason);
  }

  function startAll() {
    slots.current.forEach((_, i) => resetSlot(i, 'connecting'));
    setEnabled(MONITOR_SOURCES.map(() => true));
    setAttempts(current => current.map(n => n + 1));
    setNotice('');
    setRunning(true);
  }

  function retry(i: number) {
    resetSlot(i, 'connecting');
    setEnabled(current => current.map((value, n) => n === i ? true : value));
    setAttempts(current => current.map((value, n) => n === i ? value + 1 : value));
  }

  function pause(i: number) {
    resetSlot(i, 'idle');
    setEnabled(current => current.map((value, n) => n === i ? false : value));
  }

  function feedStatus(i: number, event: FeedEvent) {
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
    const result = slot.sample;
    if (slot.overlayDrawn && (!result || time - result.mediaTime > LIVE_BOX_MAX_AGE || time < result.mediaTime - .03)) {
      clearCanvas(slot.elements?.overlay);
      slot.overlayDrawn = false;
    }
  }

  // Stop streaming in hidden tabs rather than consume bandwidth and inference
  // resources in the background. Remount/sign-out also destroys all players.
  useEffect(() => {
    const onVisibility = () => { if (document.hidden && running) stopAll('Monitoring stopped while this tab was hidden. Start it again when ready.'); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [running]);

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
        slot.overlayDrawn = false;
        clearCanvas(slot.elements?.snapshot);
        clearCanvas(slot.elements?.overlay);
        updateTile(i, { sample: undefined });
      });
    }
    function failSlot(i: number, message: string) {
      const slot = slots.current[i];
      slot.failed = true;
      slot.sample = undefined;
      slot.overlayDrawn = false;
      clearCanvas(slot.elements?.snapshot);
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
        slot.overlayDrawn = false;
        clearCanvas(slot.elements?.snapshot);
        clearCanvas(slot.elements?.overlay);
        updateTile(request.slot, { sample: undefined, aiError: 'Inference result was too old; sampling again.' });
        return;
      }
      slot.consecutiveErrors = 0;
      const now = performance.now();
      const sample: Sample = { at: request.at, mediaTime: request.mediaTime,
        tracks: event.tracks, detections: event.detectionCount, ms: event.inferenceMs,
        hz: slot.lastResultAt ? 1000 / Math.max(1, now - slot.lastResultAt) : 0 };
      slot.lastResultAt = now;
      slot.sample = sample;
      const el = slot.elements;
      if (el) {
        const { width, height } = request.frame;
        el.snapshot.width = width; el.snapshot.height = height;
        const ctx = el.snapshot.getContext('2d');
        if (ctx) {
          ctx.drawImage(request.frame, 0, 0);
          paintMonitorTracks(ctx, sample.tracks, width, height, 'C' + (request.slot + 1));
        }
        // Display live boxes only if the observation is genuinely recent.
        const age = slot.mediaTime - request.mediaTime;
        clearCanvas(el.overlay);
        slot.overlayDrawn = false;
        if (age >= -.03 && age <= LIVE_BOX_MAX_AGE) {
          el.overlay.width = width; el.overlay.height = height;
          const ctx = el.overlay.getContext('2d');
          if (ctx) {
            paintMonitorTracks(ctx, sample.tracks, width, height, 'C' + (request.slot + 1));
            slot.overlayDrawn = true;
          }
        }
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
          slot.overlayDrawn = false;
          clearCanvas(slot.elements?.snapshot);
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
        slot.overlayDrawn = false;
        slot.lastResultAt = 0;
        clearCanvas(slot.elements?.snapshot);
        clearCanvas(slot.elements?.overlay);
        updateTile(i, { sample: undefined });
      }
      slot.captureSize = size;
      const frame = document.createElement('canvas');
      frame.width = width; frame.height = height;
      const request: Pending = { id: ++sequence.current, slot: i, generation: slot.generation,
        at: now, mediaTime: slot.mediaTime, frame };
      slot.lastSubmitted = now;
      slot.submittedMedia = request.mediaTime;
      captureBusy = true;
      capturedStarted = now;
      let bitmap: ImageBitmap | null = null;
      try {
        const ctx = frame.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable.');
        ctx.drawImage(video, 0, 0, width, height);
        bitmap = await createImageBitmap(frame);
        if (disposed || !worker || slot.generation !== request.generation || slot.status !== 'live') return;
        pending = request;
        worker.postMessage({ type: 'frame', bitmap, mediaTime: request.mediaTime,
          generation: request.generation, sourceWidth: width, sourceHeight: height,
          requestId: request.id, streamId: i } satisfies DetectorRequest, [bitmap]);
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
      slot.sample = undefined; slot.overlayDrawn = false; slot.failed = false; slot.consecutiveErrors = 0;
      slot.submittedMedia = -1; slot.captureSize = ""; slot.lastResultAt = 0;
      clearCanvas(slot.elements?.snapshot); clearCanvas(slot.elements?.overlay);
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
  const rate = samples.reduce((sum, t) => sum + (t.sample?.hz ?? 0), 0);
  return <section className="vg-monitor">
    <header className="vg-monitor-head">
      <div><h1>Live monitoring</h1><p>Observe four public highway feeds with independent vehicle tracking.</p></div>
      <div className="vg-monitor-actions">
        <button type="button" className="vg-monitor-primary" onClick={running ? () => stopAll() : startAll}>
          {running ? <Pause size={16}/> : <Play size={16}/>} {running ? 'Stop all feeds' : 'Start monitoring'}
        </button>
      </div>
    </header>
    <div className="vg-monitor-summary">
      <div><span><Video size={15}/> Live feeds</span><strong>{liveCount}<small> / 4</small></strong><small>Advancing decoded video</small></div>
      <div><span><ScanLine size={15}/> Tracked vehicles</span><strong>{samples.length ? tracked : '—'}</strong><small>Latest valid samples · {samples.length}/4 feeds</small></div>
      <div><span><Activity size={15}/> Detection rate</span><strong>{rate ? rate.toFixed(1) : '—'}<small> FPS</small></strong><small>Combined sampled frames / second</small></div>
      <div><span><Grid2X2 size={15}/> AI engine</span><strong className="vg-monitor-engine">{engine}</strong><small>YOLO11s · local inference</small></div>
    </div>
    {notice && <p className="vg-monitor-notice" role="status">{notice}</p>}
    {engineError && <div className="vg-monitor-warning" role="alert">
      <CircleAlert size={17}/><span>{engineError} Video playback remains independent.</span>
      <button type="button" onClick={() => setEngineAttempt(n => n + 1)}><RefreshCw size={15}/> Retry AI</button>
    </div>}
    <div className="vg-monitor-toolbar">
      <div><h2>Traffic camera grid</h2><p>Caltrans · California, United States</p></div>
      <div className="vg-monitor-view" aria-label="Video display mode">
        <button type="button" aria-pressed={!analyzedView} onClick={() => setAnalyzedView(false)}><Video size={15}/> Live video</button>
        <button type="button" aria-pressed={analyzedView} onClick={() => setAnalyzedView(true)}><ScanLine size={15}/> AI frames</button>
      </div>
    </div>
    <div className="vg-monitor-grid">
      {MONITOR_SOURCES.map((source, i) => {
        const tile = tiles[i], sample = tile.sample;
        return <article className="vg-monitor-card" key={source.id}>
          <div className="vg-monitor-card-head">
            <div><h3>{source.name}</h3><p>{source.location} · District {source.id}</p></div>
            <span className={'vg-monitor-state state-' + tile.status}><i/>{tile.status === 'live' ? 'Live' : tile.status === 'idle' ? 'Stopped' : tile.status === 'offline' ? 'Offline' : tile.status === 'buffering' ? 'Buffering' : 'Connecting'}</span>
          </div>
          <div className="vg-monitor-player">
            <MonitorFeed source={source} enabled={running && enabled[i]} attempt={attempts[i]} analyzedView={analyzedView}
              register={elements => { slots.current[i].elements = elements; }}
              onStatus={event => feedStatus(i, event)} onFrame={time => feedFrame(i, time)}/>
            {tile.status !== 'live' && <div className="vg-monitor-empty">
              <Video size={26} strokeWidth={1.3}/><strong>{tile.status === 'offline' ? 'Feed unavailable' : tile.status === 'connecting' ? 'Connecting to Caltrans' : tile.status === 'buffering' ? 'Waiting for video' : 'Camera stopped'}</strong>
              <span>{tile.message || (tile.status === 'idle' ? 'Start monitoring to connect.' : 'Waiting for an advancing decoded frame.')}</span>
            </div>}
            {tile.status === 'live' && analyzedView && !sample && <div className="vg-monitor-empty"><ScanLine size={25}/><strong>Waiting for inference</strong><span>{tile.aiError || 'No analyzed frame available yet.'}</span></div>}
            {tile.status === 'live' && analyzedView && sample && <span className="vg-monitor-sample-tag">Latest sampled frame</span>}
          </div>
          <div className="vg-monitor-card-metrics">
            <div><small>Detections</small><strong>{sample?.detections ?? '—'}</strong></div>
            <div><small>Tracks</small><strong>{sample?.tracks.length ?? '—'}</strong></div>
            <div><small>AI latency</small><strong>{sample ? Math.round(sample.ms) + ' ms' : '—'}</strong></div>
            <div><small>Sample rate</small><strong>{sample?.hz ? sample.hz.toFixed(1) + ' FPS' : '—'}</strong></div>
          </div>
          {tile.aiError && <p className="vg-monitor-tile-error" role="status">{tile.aiError}</p>}
          <div className="vg-monitor-card-foot">
            <a href={source.catalog} target="_blank" rel="noreferrer">Caltrans source <ExternalLink size={12}/></a>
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
      <p>Streams play directly from Caltrans CWWP2. No media is uploaded, recorded, or relayed by VisionGuard. The public feeds may be interrupted or repositioned. Use for traffic information and research; do not use for identifying individuals or enforcement. <a href={CALTRANS_POLICY} target="_blank" rel="noreferrer">Fair-use policy</a> · <a href={CALTRANS_TERMS} target="_blank" rel="noreferrer">Conditions of use</a>.</p>
      <p>AI frames show the exact sampled image with vehicle IDs and confidence. Live video stays continuous; boxes appear only when a result is recent. Rates depend on this device, stream quality and model availability. Counts are per sample, not unique vehicle totals.</p>
    </footer>
  </section>;
}
