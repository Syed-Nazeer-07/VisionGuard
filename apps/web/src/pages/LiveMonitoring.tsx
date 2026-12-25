import { useEffect, useRef, useState } from 'react';
import { CircleAlert, Play, Pause, RefreshCw } from 'lucide-react';
import { MONITOR_SOURCES, availableMonitorSources, CALTRANS_CATALOG, CALTRANS_TERMS, IOWA_CATALOG, IOWA_TERMS } from '../monitoring/sources';
import { visibleSummary } from '../monitoring/speed';
import { FullscreenFeed } from '../monitoring/FullscreenFeed';
import { MonitorFeed, type FeedElements, type FeedEvent, type FeedStatus } from '../monitoring/MonitorFeed';
import { freshMonitorFrame, MIN_SAMPLE_INTERVAL_MS, nextFocusedMonitorSlot, STALL_MS } from '../monitoring/schedule';
import { abruptSceneChange, takeGrayFrame, type GrayFrame } from '../pipeline/tracker/opticalTracking';
import { FeedTracker } from '../pipeline/tracker/feedTracker';
import { DelayedView } from '../monitoring/delayedView';
import { paintMonitorTracks } from '../monitoring/paint';
import { trafficDetailDue, updatePrimaryInferenceMs } from '../pipeline/detector/detailCadence';
import { useModelPath } from '../services/detectorModel';
import { ModelPicker } from '../components/analysis/ModelPicker';
import type { DetectorEvent, DetectorRequest } from '../pipeline/worker/detectorProtocol';
import type { LiveLabelAnchor } from '../pipeline/rendering/liveLabelPlacement';
import type { LiveTrack } from '../pipeline/tracker/liveProjection';
import { useAuthStore } from '../store/auth';
import '../styles/live-monitoring.css';

type Sample = { at: number; mediaTime: number; tracks: LiveTrack[]; detections: number; ms: number; hz: number; classes: Record<string, number>; fastestKmh: number | null };
type TileState = { generation?: number; status: FeedStatus; message?: string; sample?: Sample; aiError?: string };
type Slot = {
  anchors: Map<number, LiveLabelAnchor>;
  captureCanvas?: HTMLCanvasElement; grayCanvas?: HTMLCanvasElement; gray?: GrayFrame;
  lastStatsAt?: number;
  elements: FeedElements | null; generation: number; status: FeedStatus; mediaTime: number;
  frameAt: number; lastSubmitted: number; submittedMedia: number; sample?: Sample;
  lastResultAt: number; failed: boolean; consecutiveErrors: number; captureSize: string;
  tracker: FeedTracker; view: DelayedView; sampleOrdinal: number;
  /** Coordinate space of the tracker: the frame sent to the detector. */
  width: number; height: number;
};
type Pending = { id: number; slot: number; generation: number; at: number; mediaTime: number; width: number; height: number; detail: boolean };
const makeSlots = (): Slot[] => MONITOR_SOURCES.map(() => ({
  anchors: new Map(), elements: null, generation: 0, status: 'idle', mediaTime: -1, frameAt: 0,
  lastSubmitted: -Infinity, submittedMedia: -1, lastResultAt: 0, failed: false, consecutiveErrors: 0, captureSize: '',
  tracker: new FeedTracker(), view: new DelayedView(), sampleOrdinal: 0, width: 0, height: 0
}));
const makeTiles = (): TileState[] => MONITOR_SOURCES.map(() => ({ status: 'idle' }));
const clearCanvas = (canvas?: HTMLCanvasElement | null) => {
  if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
};

export default function LiveMonitoring({ active = true }: { active?: boolean }) {
  const user = useAuthStore(state => state.user?.id);
  return <MonitoringWorkspace key={user ?? 'signed-out'} active={active} />;
}

export function MonitoringWorkspace({ active = true }: { active?: boolean }) {
  const activeRef = useRef(active);
  useEffect(() => { activeRef.current = active; }, [active]);
  const stopRef = useRef<() => void>(() => {});
  const [sources, setSources] = useState(() => [...MONITOR_SOURCES]);
  const sourceRef = useRef(sources);
  const triedSources = useRef(MONITOR_SOURCES.map(() => new Set<string>()));
  const [enabled, setEnabled] = useState(MONITOR_SOURCES.map(() => true));
  const running = enabled.some(Boolean);
  const focusRef = useRef<number | null>(null);
  const [attempts, setAttempts] = useState(MONITOR_SOURCES.map(() => 0));
  const [tiles, setTiles] = useState(makeTiles);
  const [labels,setLabels] = useState(true);
  const modelPath = useModelPath();
  const labelsRef = useRef(labels);
  useEffect(() => { labelsRef.current = labels; }, [labels]);
  const [engine, setEngine] = useState('Standby');
  const [engineError, setEngineError] = useState('');
  const [engineAttempt, setEngineAttempt] = useState(0);
  const [channels] = useState(makeSlots);
  const slots = useRef(channels);
  function registerFeed(i: number, elements: FeedElements | null) {
    slots.current[i].elements = elements;
  }
  const workerRef = useRef<Worker | null>(null);
  const sequence = useRef(0);
  const updateTile = (i: number, patch: Partial<TileState>) =>
    setTiles(items => items.map((item, n) => n === i ? { ...item, ...patch } : item));

  function forget(slot: Slot) {
    slot.tracker.reset();
    slot.view.clear();
    slot.anchors.clear();
    slot.gray = undefined;
    clearCanvas(slot.elements?.overlay);
  }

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
    slot.lastStatsAt = undefined;
    slot.sampleOrdinal = 0;
    slot.sample = undefined;
    slot.failed = false;
    slot.consecutiveErrors = 0;
    forget(slot);
    workerRef.current?.postMessage({ type: 'reset', streamId: i } satisfies DetectorRequest);
    updateTile(i, { generation: slot.generation, status, message, sample: undefined, aiError: undefined });
  }

  function stopAll() {
    setEnabled(MONITOR_SOURCES.map(() => false));
    setEngine("Standby");
    setEngineError("");
    slots.current.forEach((_, i) => resetSlot(i, 'idle'));
  }

  function startAll() {
    enabled.forEach((on,i) => { if (!on) { triedSources.current[i].clear(); resetSlot(i, 'connecting'); } });
    setEnabled(MONITOR_SOURCES.map(() => true));
    setAttempts(current => current.map((n,i) => enabled[i] ? n : n + 1));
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
      const next = alternatives[0];
      if (next) { changeSource(i, next.id, true); return; }
    }
    if (event.status === 'buffering') {
      const slot = slots.current[i];
      slot.status = 'buffering';
      clearCanvas(slot.elements?.overlay);
      updateTile(i, event);
    } else if (event.status !== 'live') resetSlot(i, event.status, event.message);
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
    if (!el || !activeRef.current || document.hidden) return;
    const video = el.video;
    if (!video.videoWidth || !video.videoHeight) return;
    try {
      // The same address can switch to a different view; old vehicles must go.
      if (!slot.gray || time - slot.gray.time >= .2) {
        const gray = takeGrayFrame(video, time, slot.grayCanvas ??= document.createElement('canvas'));
        if (gray && slot.gray && abruptSceneChange(slot.gray, gray)) forget(slot);
        slot.gray = gray ?? undefined;
      }
      // Until detection has started, the video itself is shown, with no delay.
      if (!slot.sample || !slot.width) return;
      const large = focusRef.current === i;
      slot.view.push(video, video.videoWidth, video.videoHeight, time, large ? 1280 : 640);
      const held = slot.view.frame(time);
      if (!held) return;
      const overlay = el.overlay;
      if (overlay.width !== held.canvas.width) overlay.width = held.canvas.width;
      if (overlay.height !== held.canvas.height) overlay.height = held.canvas.height;
      const ctx = overlay.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(held.canvas, 0, 0);
      const boxes = slot.tracker.boxesAt(held.time);
      ctx.setTransform(overlay.width / slot.width, 0, 0, overlay.height / slot.height, 0, 0);
      paintMonitorTracks(ctx, boxes, slot.width, slot.height, labelsRef.current, slot.anchors);
      if (now - (slot.lastStatsAt ?? -Infinity) >= 300) {
        slot.lastStatsAt = now;
        slot.sample = { ...slot.sample, ...visibleSummary(boxes.map(box => ({ ...box, isPredicted: false }))) };
        updateTile(i, { sample: slot.sample });
      }
    } catch {
      // Video stays visible if its pixels cannot be read.
      clearCanvas(el.overlay);
    }
  }

  // Clear the last visual overlay when the page is hidden or switched. Actual
  // playback and inference connections survive, but stale geometry must not
  // flash on screen while the browser resumes decoded-frame presentation.
  useEffect(() => {
    const clear = () => slots.current.forEach(slot => { clearCanvas(slot.elements?.overlay); slot.view.clear(); slot.anchors.clear(); });
    clear();
    document.addEventListener('visibilitychange', clear);
    return () => document.removeEventListener('visibilitychange', clear);
  }, [active]);
  // Retain connections and worker across tabs and workspace routes. Browser
  // background throttling is external; stale evidence is never painted as live.
  useEffect(() => { stopRef.current = stopAll; });
  useEffect(() => {
    const stop = () => stopRef.current();
    window.addEventListener('visionguard:stop-monitoring', stop);
    return () => window.removeEventListener('visionguard:stop-monitoring', stop);
  }, []);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('visionguard:monitor-status', { detail: { active: running } }));
    return () => { window.dispatchEvent(new CustomEvent('visionguard:monitor-status', { detail: { active: false } })); };
  }, [running]);

  useEffect(() => {
    if (!running) { setEngine('Standby'); setEngineError(''); return; }
    let disposed = false, ready = false, worker: Worker | null = null;
    let pending: Pending | null = null, captureBusy = false, capturedStarted = 0, cursor = 0, previousPick: number | null = null;
    let startupAt = performance.now(), initSent = false, gpu = false, primaryModelMs = Infinity;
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
        forget(slot);
        updateTile(i, { sample: undefined });
      });
    }
    function failSlot(i: number, message: string) {
      const slot = slots.current[i];
      slot.failed = true;
      slot.sample = undefined;
      forget(slot);
      updateTile(i, { aiError: message, sample: undefined });
    }
    function accept(event: DetectorEvent) {
      if (disposed) return;
      if (event.type === 'ready') {
        ready = true;
        gpu=event.provider==='webgpu';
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
        forget(slot);
        updateTile(request.slot, { sample: undefined, aiError: 'Detection is running slowly on this device.' });
        return;
      }
      slot.consecutiveErrors = 0;
      primaryModelMs=updatePrimaryInferenceMs(primaryModelMs,event.modelRunMs,request.detail);
      const now = performance.now();
      const interval = slot.lastResultAt ? (now - slot.lastResultAt) / 1000 : 0;
      slot.lastResultAt = now;
      slot.width = request.width;
      slot.height = request.height;
      slot.tracker.update(event.candidates ?? event.detections ?? [], request.mediaTime, request.width, request.height);
      // Hold the picture just long enough for detection to reach it.
      slot.view.aim((now - request.at) / 1000 + interval * .6 + .08);
      slot.sample = { at: request.at, mediaTime: request.mediaTime, tracks: slot.sample?.tracks ?? [],
        classes: slot.sample?.classes ?? {}, fastestKmh: slot.sample?.fastestKmh ?? null,
        detections: event.detectionCount, ms: event.inferenceMs, hz: interval ? 1 / interval : 0 };
      updateTile(request.slot, { sample: slot.sample, aiError: undefined });
      // Avoid waiting another full polling interval when GPU work has finished.
      queueMicrotask(() => void tick());
    }

    async function tick() {
      if (disposed) return;
      const now = performance.now();
      for (let i = 0; i < slots.current.length; i++) {
        const slot = slots.current[i];
        if (slot.sample && (!freshMonitorFrame(slot.sample.at, now) || now - slot.frameAt > STALL_MS)) {
          slot.sample = undefined;
          forget(slot);
          updateTile(i, { sample: undefined });
        }
      }
      if (!worker) return;
      if (!initSent && (now - startupAt >= 1000 || slots.current.some(slot => slot.status === 'live'))) {
        initSent = true;
        startupAt = now;
        worker.postMessage({ type: 'init', modelPath, provider: 'auto' } satisfies DetectorRequest);
      }
      if (!ready && now - startupAt > 120_000) { failEngine('Model startup timed out.'); return; }
      if ((pending && now - pending.at > 25_000) || (captureBusy && now - capturedStarted > 25_000)) { failEngine('Inference timed out. Press Retry.'); return; }
      if (!ready || !worker || pending || captureBusy || (!activeRef.current && location.pathname === '/app/analyze')) return;
      const eligible = slots.current.map(slot => slot.status === 'live' && !slot.failed &&
        slot.elements && !slot.elements.video.paused && !slot.elements.video.seeking &&
        slot.elements.video.readyState >= 2 && now - slot.frameAt < 2500 &&
        slot.mediaTime > slot.submittedMedia + .001 && now - slot.lastSubmitted >= (activeRef.current && !document.hidden ? MIN_SAMPLE_INTERVAL_MS : 1250));
      const focus = activeRef.current && !document.hidden ? focusRef.current : null;
      const pick = nextFocusedMonitorSlot(cursor, eligible.map(Boolean), focus, previousPick, slots.current.map(s=>s.lastSubmitted));
      if (pick === null) return;
      const { index: i, cursor: nextCursor } = pick;
      cursor = nextCursor;
      previousPick = i;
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
        slot.lastResultAt = 0;
        slot.lastStatsAt = undefined;
        forget(slot);
        updateTile(i, { sample: undefined });
      }
      slot.captureSize = size;
      const frame = slot.captureCanvas ??= document.createElement('canvas');
      const request: Pending = { id: ++sequence.current, slot: i, generation: slot.generation,
        at: now, mediaTime: slot.mediaTime, width, height, detail: false };
      slot.lastSubmitted = now;
      slot.submittedMedia = request.mediaTime;
      captureBusy = true;
      capturedStarted = now;
      let bitmap: ImageBitmap | null = null;
      try {
        const peers = slots.current.filter(s => s.status === 'live');
        const budget = primaryModelMs * peers.length;
        // A second, closer pass for small vehicles whenever the device has time.
        const detail = activeRef.current && !document.hidden && trafficDetailDue(gpu?'webgpu':'wasm', primaryModelMs, ++slot.sampleOrdinal,
          false) && (budget <= 360 || focus === i);
        request.detail = detail;
        const scale = Math.min(1,(detail ? 1280 : 640)/Math.max(video.videoWidth,video.videoHeight));
        const w = Math.round(video.videoWidth*scale), h = Math.round(video.videoHeight*scale);
        if (frame.width !== w) frame.width = w;
        if (frame.height !== h) frame.height = h;
        const ctx = frame.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable.');
        ctx.drawImage(video,0,0,w,h);
        bitmap = await createImageBitmap(frame);
        if (disposed || !worker || slot.generation !== request.generation || slot.status !== 'live') return;
        pending = request;
        worker.postMessage({ type: 'frame', bitmap, mediaTime: request.mediaTime,
          generation: request.generation, sourceWidth: width, sourceHeight: height,
          requestId: request.id, streamId: i, detail } satisfies DetectorRequest, [bitmap]);
        bitmap = null; // worker owns the bitmap
      } catch (error) {
        if (!disposed && slot.generation === request.generation) {
          pending = null;
          failSlot(i, 'Frame capture failed. Check browser support and source CORS. ' + String(error));
        }
      } finally { bitmap?.close(); captureBusy = false; }
    }

    setEngine('Preparing cameras');
    setEngineError('');
    slots.current.forEach((slot, i) => {
      slot.sample = undefined; slot.failed = false; slot.consecutiveErrors = 0;
      slot.submittedMedia = -1; slot.captureSize = ''; slot.lastResultAt = 0; slot.sampleOrdinal = 0;
      forget(slot);
      updateTile(i, { sample: undefined, aiError: undefined });
    });
    try {
      worker = new Worker(new URL('../workers/localTrafficWorker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;
      worker.onmessage = (event: MessageEvent<DetectorEvent>) => accept(event.data);
      worker.onerror = () => failEngine('The detector crashed. Press Retry.');
      worker.onmessageerror = () => failEngine('The detector returned an unreadable message.');
      startupAt = performance.now();
    } catch (error) { failEngine(String(error)); }
    const interval = window.setInterval(() => void tick(), 40);
    return () => {
      disposed = true;
      clearInterval(interval);
      worker?.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    };
  }, [running, engineAttempt, modelPath]);

  return <section className="vg-monitor">
    <header className="vg-monitor-head">
      <h1>Live monitoring</h1>
      <div className="vg-monitor-actions">
        <label><input type="checkbox" checked={labels} onChange={e=>setLabels(e.target.checked)}/> Labels</label>
        <ModelPicker/>
        {running && enabled.some(on => !on) && <button type="button" onClick={startAll}><Play size={15}/> Start all feeds</button>}
        <button type="button" className="vg-monitor-primary" onClick={running ? stopAll : startAll}>
          {running ? <Pause size={15}/> : <Play size={15}/>} {running ? 'Stop all feeds' : 'Start monitoring'}
        </button>
      </div>
    </header>
    {engineError && <div className="vg-monitor-warning" role="alert">
      <CircleAlert size={17}/><span>{engineError} Cameras keep playing.</span>
      <button type="button" onClick={() => setEngineAttempt(n => n + 1)}><RefreshCw size={15}/> Retry</button>
    </div>}
    <div className="vg-monitor-grid">
      {sources.map((source, i) => {
        const tile = tiles[i], sample = tile.status === 'live' ? tile.sample : undefined;
        return <article className="vg-monitor-card" key={i}>
          <div className="vg-monitor-card-head">
            <span className={'vg-monitor-state state-' + tile.status} role="img" aria-label={tile.status} title={tile.status}><i/></span>
            <select aria-label={'Camera ' + (i+1) + ' source'} value={source.id} title={source.name + ' · ' + source.location}
              onChange={e => changeSource(i, e.target.value)}>
              {availableMonitorSources(sources, i).map(s => <option key={s.id} value={s.id}>{s.name} · {s.location}</option>)}
            </select>
            <button type="button" className="vg-feed-action"
              aria-label={!enabled[i] ? 'Start feed' : tile.status === 'offline' || tile.aiError ? 'Reconnect' : 'Stop feed'}
              title={!enabled[i] ? 'Start feed' : tile.status === 'offline' || tile.aiError ? 'Reconnect' : 'Stop feed'}
              onClick={() => tile.status === 'offline' || !enabled[i] || tile.aiError ? retry(i) : pause(i)}>
              {!enabled[i] ? <Play size={15}/> : tile.status === 'offline' || tile.aiError ? <RefreshCw size={15}/> : <Pause size={15}/>}
              <span className="sr-only">{!enabled[i] ? 'Start feed' : tile.status === 'offline' || tile.aiError ? 'Reconnect' : 'Stop feed'}</span>
            </button>
          </div>
          <FullscreenFeed name={source.name} active={active} onExpanded={expanded => { if (expanded) focusRef.current=i; else if (focusRef.current===i) focusRef.current=null; }}>
            <MonitorFeed source={source} enabled={running && enabled[i]} attempt={attempts[i]}
              active={active} register={elements => registerFeed(i, elements)}
              onStatus={event => feedStatus(i, event)} onFrame={time => feedFrame(i, time)}/>
            {tile.status !== 'live' && <div className={'vg-monitor-empty' + (tile.status === 'buffering' ? ' vg-monitor-buffering' : '')}>
              {tile.status === 'connecting' || tile.status === 'buffering'
                ? <span className="vg-feed-spinner" role="status" aria-label="Connecting to camera"/>
                : <strong>{tile.status === 'offline' ? 'Feed unavailable' : 'Camera stopped'}</strong>}
              {tile.status === 'offline' && tile.message && <span>{tile.message}</span>}
            </div>}
          </FullscreenFeed>
          <div className="vg-monitor-card-foot">
            <strong>{sample ? sample.tracks.length + (sample.tracks.length === 1 ? ' vehicle' : ' vehicles') : '—'}</strong>
            <span className="vg-class-line">{sample && Object.entries(sample.classes).map(([name,count]) =>
              count + ' ' + name + (count === 1 ? '' : name === 'bus' ? 'es' : 's')).join(', ')}</span>
            {sample?.fastestKmh ? <span title="Fastest estimate in view">≈{Math.round(sample.fastestKmh)} km/h</span> : null}
          </div>
          {tile.aiError && <p className="vg-monitor-tile-error" role="status">{tile.aiError}</p>}
        </article>;
      })}
    </div>
    <p className="vg-monitor-disclaimer">Speeds are estimates. Cameras: <a href={CALTRANS_CATALOG} target="_blank" rel="noreferrer">Caltrans</a> (<a href={CALTRANS_TERMS} target="_blank" rel="noreferrer">terms</a>) and <a href={IOWA_CATALOG} target="_blank" rel="noreferrer">Iowa DOT, CC BY 4.0</a> (<a href={IOWA_TERMS} target="_blank" rel="noreferrer">terms</a>). Night, weather and outages affect detection.{engine !== 'Standby' && ' Detector: ' + engine + '.'}</p>
  </section>;
}
