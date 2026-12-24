import { useEffect, useRef, useState } from 'react';
import { Activity, CircleAlert, ExternalLink, Grid2X2, Play, Pause, RefreshCw, ScanLine, Video } from 'lucide-react';
import { MONITOR_SOURCES, availableMonitorSources, CALTRANS_POLICY, CALTRANS_TERMS, IOWA_CATALOG, IOWA_TERMS } from '../monitoring/sources';
import { RoadCalibrationControl } from '../components/analysis/RoadCalibrationControl';
import type { RoadCalibration } from '../pipeline/tracker/roadCalibration';
import { CameraSpeedEstimator, fastestObservedSpeed } from '../monitoring/speed';
import { FullscreenFeed } from '../monitoring/FullscreenFeed';
import { MonitorFeed, type FeedElements, type FeedEvent, type FeedStatus } from '../monitoring/MonitorFeed';
import { freshMonitorFrame, MIN_SAMPLE_INTERVAL_MS, nextFocusedMonitorSlot, STALL_MS } from '../monitoring/schedule';
import { abruptSceneChange, type GrayFrame } from '../pipeline/tracker/opticalTracking';
import { advanceMonitorTracks, bridgeMonitorBoxes, correctMonitorTracks, grayFromSource, monitorBoxes, MAX_HISTORY, OPTICAL_INTERVAL_SEC } from '../monitoring/overlay';
import { LiveBoxSmoother } from '../pipeline/rendering/liveBoxSmoother';
import { projectLiveTracks } from '../pipeline/tracker/liveProjection';
import { paintMonitorTracks } from '../monitoring/paint';
import { trafficDetailDue, updatePrimaryInferenceMs } from '../pipeline/detector/detailCadence';
import { resolveDeployedModelUrl } from '../services/modelUrl';
import type { DetectorEvent, DetectorRequest } from '../pipeline/worker/detectorProtocol';
import type { LiveTrack } from '../pipeline/tracker/liveProjection';
import type { PersistentTrack } from '../pipeline/tracker/stableVehicles';
import { useAuthStore } from '../store/auth';
import '../styles/live-monitoring.css';

const MODEL_PATH = resolveDeployedModelUrl(import.meta.env.VITE_YOLO_MODEL_URL, import.meta.env.PROD);
type Sample = { at: number; mediaTime: number; tracks: LiveTrack[]; detections: number; ms: number; hz: number; classes: Record<string, number>; fastestKmh: number | null };
type TileState = { status: FeedStatus; message?: string; sample?: Sample; aiError?: string; resolution?: string };
type Slot = {
  elements: FeedElements | null; generation: number; status: FeedStatus; mediaTime: number;
  frameAt: number; lastSubmitted: number; submittedMedia: number; sample?: Sample;
  lastResultAt: number; failed: boolean; consecutiveErrors: number; captureSize: string;
  history: GrayFrame[]; speedEstimator: CameraSpeedEstimator; smoother: LiveBoxSmoother; opticalCost: number; resolution?: string; grayCanvas?: HTMLCanvasElement;
  optical?: { frame: GrayFrame; boxes: PersistentTrack[] };
  stableId: number; stableAssignments: Map<number, number>; sampleOrdinal: number;
};
type Pending = { id: number; slot: number; generation: number; at: number; mediaTime: number; gray: GrayFrame | null; detail: boolean };
const makeSlots = (): Slot[] => MONITOR_SOURCES.map(() => ({
  elements: null, generation: 0, status: 'idle', mediaTime: -1, frameAt: 0,
  lastSubmitted: -Infinity, submittedMedia: -1, lastResultAt: 0, failed: false, consecutiveErrors: 0, captureSize: "", history: [], speedEstimator: new CameraSpeedEstimator(), smoother: new LiveBoxSmoother(), opticalCost: 0, stableId: 1, stableAssignments: new Map(), sampleOrdinal: 0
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
  activeRef.current = active;
  const stopRef = useRef<() => void>(() => {});
  const [sources, setSources] = useState(() => [...MONITOR_SOURCES]);
  const sourceRef = useRef(sources);
  const triedSources = useRef(MONITOR_SOURCES.map(() => new Set<string>()));
  const [enabled, setEnabled] = useState(MONITOR_SOURCES.map(() => true));
  const running = enabled.some(Boolean);
  const focusRef = useRef<number | null>(null);
  const [attempts, setAttempts] = useState(MONITOR_SOURCES.map(() => 0));
  const [calibrations, setCalibrations] = useState<(RoadCalibration|null)[]>(MONITOR_SOURCES.map(()=>null));
  const calibrationRef = useRef(calibrations);
  function setSlotCalibration(i:number,value:RoadCalibration|null) {
    const next=calibrationRef.current.map((old,n)=>n===i?value:old);
    calibrationRef.current=next;setCalibrations(next);
    const slot=slots.current[i];
    slot.speedEstimator.clear();
    if(slot.optical)slot.optical.boxes=slot.optical.boxes.map(t=>({...t,speedKmh:null}));
    if(slot.sample){slot.sample={...slot.sample,fastestKmh:null};updateTile(i,{sample:slot.sample});}
  }
  function attachSpeeds<T extends LiveTrack>(i:number,boxes:T[],frame:GrayFrame):T[] {
    return slots.current[i].speedEstimator.attach(boxes,frame,calibrationRef.current[i]);
  }
  const [tiles, setTiles] = useState(makeTiles);
  const [enhancedDetail,setEnhancedDetail]=useState(false);
  const detailRef=useRef(false);detailRef.current=enhancedDetail;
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
    slot.sampleOrdinal = 0;
    slot.sample = undefined;
    slot.failed = false;
    slot.consecutiveErrors = 0;
    slot.optical = undefined;
    slot.history = [];
    slot.smoother.clear();
    slot.stableAssignments.clear();
    slot.speedEstimator.clear();
    if (calibrationRef.current[i]) setSlotCalibration(i,null);
    slot.opticalCost = 0;
    slot.resolution = undefined;
    clearCanvas(slot.elements?.overlay);
    workerRef.current?.postMessage({ type: 'reset', streamId: i } satisfies DetectorRequest);
    updateTile(i, { status, message, sample: undefined, aiError: undefined, resolution: undefined });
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
      const next = alternatives.find(s => s.provider === 'Caltrans') ?? alternatives[0];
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
    if (!el) return;
    const previous = slot.history.at(-1);
    const foreground = activeRef.current && !document.hidden;
    const targetInterval = foreground ? Math.max(OPTICAL_INTERVAL_SEC, Math.min(.12, slot.opticalCost * .003)) : .18;
    if (previous && time - previous.time < targetInterval) {
      const optical = slot.optical;
      if (foreground && optical) {
        const boxes = projectLiveTracks(optical.boxes, optical.frame.time, time, optical.frame.sourceWidth, optical.frame.sourceHeight);
        drawOverlay(i, boxes, optical.frame.sourceWidth, optical.frame.sourceHeight, time);
      }
      return;
    }
    const opticalStarted = performance.now();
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
      const gray = grayFromSource(video,w,h,time,slot.grayCanvas ??= document.createElement('canvas'));
      if (!gray) return;
      if (previous && abruptSceneChange(previous,gray)) {
        // New scene, same public URL. Do not reuse IDs or calibrated distance.
        resetSlot(i,'live');
        slot.mediaTime=time; slot.frameAt=now;
      }
      slot.history.push(gray);
      if (slot.history.length > MAX_HISTORY) slot.history.shift();
      const optical = slot.optical;
      if (!optical) return;
      if (time < optical.frame.time) {
        slot.optical = undefined; clearCanvas(el.overlay); return;
      }
      optical.boxes = attachSpeeds(i,advanceMonitorTracks(optical.boxes, optical.frame, gray),gray);
      optical.frame = gray;
      drawOverlay(i, optical.boxes, gray.sourceWidth, gray.sourceHeight, time);
    } catch {
      // Video remains visible if pixels cannot be accessed. Worker frame capture
      // independently reports the CORS/codec error rather than faking an overlay.
      slot.optical = undefined;
      clearCanvas(el.overlay);
    } finally { slot.opticalCost = slot.opticalCost * .8 + (performance.now() - opticalStarted) * .2; }
  }

  function drawOverlay(i: number, boxes: LiveTrack[], width: number, height: number, time = slots.current[i].mediaTime) {
    if (!activeRef.current || document.hidden) return;
    const overlay = slots.current[i].elements?.overlay;
    if (!overlay) return;
    if (overlay.width !== width) overlay.width = width;
    if (overlay.height !== height) overlay.height = height;
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    paintMonitorTracks(ctx, slots.current[i].smoother.update(boxes, time), width, height, 'C' + (i + 1));
  }

  // Clear the last visual overlay when the page is hidden or switched. Actual
  // playback and inference connections survive, but stale geometry must not
  // flash on screen while the browser resumes decoded-frame presentation.
  useEffect(() => {
    const clear = () => slots.current.forEach(slot => { clearCanvas(slot.elements?.overlay); slot.smoother.clear(); });
    clear();
    document.addEventListener('visibilitychange', clear);
    return () => document.removeEventListener('visibilitychange', clear);
  }, [active]);
  // Retain connections and worker across tabs and workspace routes. Browser
  // background throttling is external; stale evidence is never painted as live.
  stopRef.current = stopAll;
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
        slot.optical = undefined;
        clearCanvas(slot.elements?.overlay);
        updateTile(request.slot, { sample: undefined, aiError: 'Inference result was too old; sampling again.' });
        return;
      }
      slot.consecutiveErrors = 0;
      primaryModelMs=updatePrimaryInferenceMs(primaryModelMs,event.modelRunMs,request.detail);
      const now = performance.now();
      const detections = event.detections ?? [];
      const classes: Record<string, number> = {};
      for (const b of monitorBoxes(event.tracks, detections)) classes[b.className] = (classes[b.className] ?? 0) + 1;
      const sample: Sample = { at: request.at, mediaTime: request.mediaTime,
        tracks: event.tracks, detections: event.detectionCount, classes, ms: event.inferenceMs, fastestKmh:null,
        hz: slot.lastResultAt ? 1000 / Math.max(1, now - slot.lastResultAt) : 0 };
      slot.lastResultAt = now;
      slot.sample = sample;
      const el = slot.elements;
      if (el && request.gray) {
        const origin = request.gray;
        const rawBoxes = bridgeMonitorBoxes(monitorBoxes(event.tracks, detections), origin, slot.history, slot.mediaTime);
        const current = slot.history.filter(f => f.time > origin.time + .025 && f.time <= slot.mediaTime + .03).at(-1) ?? origin;
        const previous = slot.optical;
        const existing = previous && Math.abs(previous.frame.time-current.time)<=.025 ? previous.boxes : [];
        const corrected = correctMonitorTracks(existing, rawBoxes, origin.time, current.time, slot.stableId, slot.stableAssignments);
        slot.stableId = corrected.nextId;
        for (const [sourceId, stableId] of corrected.sourceAssignments) {
          slot.stableAssignments.delete(sourceId);
          slot.stableAssignments.set(sourceId, stableId);
        }
        for (const id of slot.stableAssignments.keys()) {
          if (slot.stableAssignments.size <= 512) break;
          slot.stableAssignments.delete(id);
        }
        const boxes=attachSpeeds(request.slot,corrected.tracks,current);
        slot.optical = boxes.length ? { frame: current, boxes } : undefined;
        const visible = projectLiveTracks(boxes,current.time,slot.mediaTime,origin.sourceWidth,origin.sourceHeight);
        sample.fastestKmh = fastestObservedSpeed(visible);
        drawOverlay(request.slot, visible,origin.sourceWidth,origin.sourceHeight);
      }
      updateTile(request.slot, { sample, aiError: undefined });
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
          slot.optical = undefined;
            clearCanvas(slot.elements?.overlay);
          updateTile(i, { sample: undefined });
        }
      }
      if (!worker) return;
      if (!initSent && (now - startupAt >= 1000 || slots.current.some(slot => slot.status === 'live'))) {
        initSent = true;
        startupAt = now;
        worker.postMessage({ type: 'init', modelPath: MODEL_PATH, provider: 'auto' } satisfies DetectorRequest);
      }
      if (!ready && now - startupAt > 120_000) { failEngine('Model startup timed out.'); return; }
      if ((pending && now - pending.at > 25_000) || (captureBusy && now - capturedStarted > 25_000)) { failEngine('Inference timed out. Retry the shared AI engine.'); return; }
      if (!ready || !worker || pending || captureBusy) return;
      const eligible = slots.current.map(slot => slot.status === 'live' && !slot.failed &&
        slot.elements && !slot.elements.video.paused && !slot.elements.video.seeking &&
        slot.elements.video.readyState >= 2 && now - slot.frameAt < 2500 &&
        slot.mediaTime > slot.submittedMedia + .001 && now - slot.lastSubmitted >= (activeRef.current && !document.hidden ? MIN_SAMPLE_INTERVAL_MS : 1250));
      const focus = activeRef.current && !document.hidden ? focusRef.current : null;
      const pick = nextFocusedMonitorSlot(cursor, eligible.map(Boolean), focus, previousPick);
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
        slot.optical = undefined;
        slot.lastResultAt = 0;
        slot.stableAssignments.clear();
        slot.speedEstimator.clear();
        slot.smoother.clear();
        clearCanvas(slot.elements?.overlay);
        updateTile(i, { sample: undefined });
      }
      slot.captureSize = size;
      const frame = document.createElement('canvas');
      frame.width = width; frame.height = height;
      const request: Pending = { id: ++sequence.current, slot: i, generation: slot.generation,
        at: now, mediaTime: slot.mediaTime, gray: null, detail: false };
      slot.lastSubmitted = now;
      slot.submittedMedia = request.mediaTime;
      captureBusy = true;
      capturedStarted = now;
      let bitmap: ImageBitmap | null = null;
      try {
        const ctx = frame.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable.');
        const detail=activeRef.current && !document.hidden && trafficDetailDue(gpu?'webgpu':'wasm',primaryModelMs,++slot.sampleOrdinal,detailRef.current);
        request.detail = detail;
        let input=frame;
        if(detail && Math.max(video.videoWidth,video.videoHeight)>640){
          const scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));
          input=document.createElement('canvas');input.width=Math.round(video.videoWidth*scale);input.height=Math.round(video.videoHeight*scale);
          input.getContext('2d')!.drawImage(video,0,0,input.width,input.height);
          ctx.drawImage(input,0,0,width,height);
        }else ctx.drawImage(video, 0, 0, width, height);
        request.gray = grayFromSource(input,width,height,request.mediaTime,slot.grayCanvas ??= document.createElement('canvas'));
        bitmap = await createImageBitmap(input);
        if (disposed || !worker || slot.generation !== request.generation || slot.status !== 'live') return;
        pending = request;
        worker.postMessage({ type: 'frame', bitmap, mediaTime: request.mediaTime,
          generation: request.generation, sourceWidth: width, sourceHeight: height,
          requestId: request.id, streamId: i, diagnostics: true, detail } satisfies DetectorRequest, [bitmap]);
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
      slot.sample = undefined; slot.optical = undefined; slot.history = []; slot.stableAssignments.clear(); slot.speedEstimator.clear(); slot.failed = false; slot.consecutiveErrors = 0;
      slot.submittedMedia = -1; slot.captureSize = ""; slot.lastResultAt = 0; slot.sampleOrdinal = 0;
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
    } catch (error) { failEngine(String(error)); }
    const interval = window.setInterval(() => void tick(), 12);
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
        {running && enabled.some(on => !on) && <button type="button" onClick={startAll}><Play size={15}/> Start all feeds</button>}
        <button type="button" className="vg-monitor-primary" onClick={running ? stopAll : startAll}>
          {running ? <Pause size={16}/> : <Play size={16}/>} {running ? 'Stop all feeds' : 'Start monitoring'}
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
      <div className="vg-monitor-quality"><span className="vg-monitor-inline-status"><ScanLine size={15}/> Detection overlays enabled</span>
        <label title="Extra inference on small distant vehicles. May lower inference FPS."><input type="checkbox" checked={enhancedDetail} onChange={e=>setEnhancedDetail(e.target.checked)}/> Enhanced vehicle detail</label></div>
    </div>
    <div className="vg-monitor-grid">
      {sources.map((source, i) => {
        const tile = tiles[i], sample = tile.sample;
        return <article className="vg-monitor-card" key={i}>
          <div className="vg-monitor-card-head">
            <div><h3>{source.name}</h3><p>{source.location} · {source.provider}{tile.resolution ? " · " + tile.resolution : ""}</p></div>
            <span className={'vg-monitor-state state-' + tile.status}><i/>{tile.status === 'live' ? 'Live' : tile.status === 'idle' ? 'Stopped' : tile.status === 'offline' ? 'Offline' : tile.status === 'buffering' ? 'Buffering' : 'Connecting'}</span>
          </div>
          <FullscreenFeed name={source.name} active={active} onExpanded={expanded => { if (expanded) focusRef.current=i; else if (focusRef.current===i) focusRef.current=null; }}>
            <MonitorFeed source={source} enabled={running && enabled[i]} attempt={attempts[i]}
              active={active} register={elements => { slots.current[i].elements = elements; }}
              onStatus={event => feedStatus(i, event)} onFrame={time => feedFrame(i, time)}/>
            {tile.status !== 'live' && <div className={'vg-monitor-empty' + (tile.status === 'buffering' ? ' vg-monitor-buffering' : '')}>
              <Video size={26} strokeWidth={1.3}/><strong>{tile.status === 'offline' ? 'Feed unavailable' : tile.status === 'connecting' ? 'Connecting to ' + source.provider : tile.status === 'buffering' ? 'Waiting for video' : 'Camera stopped'}</strong>
              <span>{tile.message || (tile.status === 'idle' ? 'Select a source or start this feed.' : 'Waiting for an advancing decoded frame.')}</span>
            </div>}
            {tile.status === 'live' && <span className="vg-monitor-sample-tag">
              {tile.aiError ? 'AI unavailable' : !sample ? 'Initializing analysis' : sample.detections === 0 ? 'AI · No vehicles detected' : 'AI · ' + sample.detections + ' detected'}
            </span>}
          </FullscreenFeed>
          <div className="vg-monitor-card-metrics">
            <div><small>Detections</small><strong>{sample?.detections ?? '—'}</strong></div>
            <div><small>Tracks</small><strong>{sample?.tracks.length ?? '—'}</strong></div>
            <div><small>AI latency</small><strong>{sample ? Math.round(sample.ms) + ' ms' : '—'}</strong></div>
            <div><small>Sample rate</small><strong>{sample?.hz ? sample.hz.toFixed(1) + ' FPS' : '—'}</strong></div>
          </div>
          {sample && (Object.keys(sample.classes).length > 0 || sample.fastestKmh !== null) && <div className="vg-monitor-classes" aria-label="Detected vehicle types and estimated speed">{Object.entries(sample.classes).map(([name, count]) => <span key={name}>{count} {name}{count !== 1 ? 's' : ''}</span>)}{tile.status === 'live' && sample.fastestKmh !== null && <span className="vg-monitor-speed" title={calibrations[i] ? 'Estimated maximum within measured road area' : 'Approximate maximum from observed vehicle motion, not an enforcement measurement'}>Max ≈{Math.round(sample.fastestKmh)} km/h</span>}</div>}
          {tile.aiError && <p className="vg-monitor-tile-error" role="status">{tile.aiError}</p>}
          <div className="vg-monitor-card-foot">
            <div className="vg-monitor-source-control"><select aria-label={'Camera ' + (i+1) + ' source'} value={source.id} onChange={e => changeSource(i, e.target.value)}>
              {availableMonitorSources(sources, i).map(s => <option key={s.id} value={s.id}>{s.name} · {s.location}</option>)}
            </select><a href={source.catalog} aria-label={source.provider + ' source catalog'} title={source.provider + ' source catalog'} target="_blank" rel="noreferrer"><ExternalLink size={14}/></a></div>
            <RoadCalibrationControl key={source.id+':'+slots.current[i].generation} video={()=>slots.current[i].elements?.video??null}
              value={calibrations[i]} onChange={value=>setSlotCalibration(i,value)} disabled={tile.status!=='live'}/>
            <button type="button" onClick={() => tile.status === 'offline' || !enabled[i] || tile.aiError ? retry(i) : pause(i)}>
              {tile.status === 'offline' || !enabled[i] || tile.aiError ? <RefreshCw size={14}/> : <Pause size={14}/>}
              {!enabled[i] ? 'Start feed' : tile.status === 'offline' || tile.aiError ? 'Reconnect' : 'Stop feed'}
            </button>
          </div>
        </article>;
      })}
    </div>
    <footer className="vg-monitor-disclaimer">
      <strong>Source and processing</strong>
      <p>Streams play directly from Caltrans CWWP2 and Iowa DOT 511. No media is uploaded, recorded, or relayed by VisionGuard. The public feeds may be interrupted or repositioned. Use for traffic information and research; do not use for identifying individuals or enforcement. <a href={CALTRANS_POLICY} target="_blank" rel="noreferrer">Fair-use policy</a> · <a href={CALTRANS_TERMS} target="_blank" rel="noreferrer">Caltrans conditions</a> · <a href={IOWA_CATALOG} target="_blank" rel="noreferrer">Iowa DOT CC BY 4.0 catalog</a> · <a href={IOWA_TERMS} target="_blank" rel="noreferrer">Iowa DOT terms</a>.</p>
      <p>AI marks detected vehicles directly on the continuous video. Confirmed tracks show an ID; other detections show their class and confidence. Boxes expire if pixel matching loses the vehicle or AI evidence becomes stale. Rates depend on this device, stream quality and model availability. Counts are per sample, not unique vehicle totals. Speed labels (≈ km/h) are rough estimates from actual image motion and typical vehicle widths, not enforcement measurements. Optional road calibration improves the distance scale within its measured area. Recalibrate after changes to the camera view.</p>
    </footer>
  </section>;
}
