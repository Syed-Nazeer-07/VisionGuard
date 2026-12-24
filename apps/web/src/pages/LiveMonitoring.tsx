import { useEffect, useRef, useState } from 'react';
import { CircleAlert, Play, Pause, RefreshCw } from 'lucide-react';
import { MONITOR_SOURCES, availableMonitorSources, CALTRANS_POLICY, CALTRANS_TERMS, IOWA_CATALOG, IOWA_TERMS } from '../monitoring/sources';
import { RoadCalibrationControl } from '../components/analysis/RoadCalibrationControl';
import type { RoadCalibration } from '../pipeline/tracker/roadCalibration';
import { CameraSpeedEstimator, visibleSummary } from '../monitoring/speed';
import { makeMonitorSample, MonitorSampleButton, type MonitorSample } from '../monitoring/MonitorSample';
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
import type { LiveLabelAnchor } from '../pipeline/rendering/liveLabelPlacement';
import type { LiveTrack } from '../pipeline/tracker/liveProjection';
import type { PersistentTrack } from '../pipeline/tracker/stableVehicles';
import { useAuthStore } from '../store/auth';
import '../styles/live-monitoring.css';

const MODEL_PATH = resolveDeployedModelUrl(import.meta.env.VITE_YOLO_MODEL_URL, import.meta.env.PROD);
type Sample = { still?: MonitorSample; confirmedEmpty?: boolean; at: number; mediaTime: number; tracks: LiveTrack[]; detections: number; ms: number; hz: number; classes: Record<string, number>; fastestKmh: number | null };
type TileState = { generation?: number; status: FeedStatus; message?: string; sample?: Sample; aiError?: string; resolution?: string };
type Slot = {
  anchors: Map<number, LiveLabelAnchor>;
  captureCanvas?: HTMLCanvasElement;
  lastStatsAt?: number;
  elements: FeedElements | null; generation: number; status: FeedStatus; mediaTime: number;
  frameAt: number; lastSubmitted: number; submittedMedia: number; sample?: Sample;
  lastResultAt: number; failed: boolean; consecutiveErrors: number; captureSize: string;
  history: GrayFrame[]; speedEstimator: CameraSpeedEstimator; smoother: LiveBoxSmoother; opticalCost: number; resolution?: string; grayCanvas?: HTMLCanvasElement;
  optical?: { frame: GrayFrame; boxes: PersistentTrack[] };
  stableId: number; stableAssignments: Map<number, number>; sampleOrdinal: number;
};
type Pending = { id: number; slot: number; generation: number; at: number; mediaTime: number; gray: GrayFrame | null; detail: boolean };
const makeSlots = (): Slot[] => MONITOR_SOURCES.map(() => ({
  anchors:new Map(), elements: null, generation: 0, status: 'idle', mediaTime: -1, frameAt: 0,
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
  useEffect(() => { activeRef.current = active; }, [active]);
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
  const detailRef=useRef(false);
  const [labels,setLabels] = useState(false);
  const labelsRef = useRef(labels);
  useEffect(() => {
    detailRef.current = enhancedDetail;
    labelsRef.current = labels;
  }, [enhancedDetail, labels]);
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
    slot.optical = undefined;
    slot.history = [];
    slot.smoother.clear(); slot.anchors.clear();
    slot.stableAssignments.clear();
    slot.speedEstimator.clear();
    if (calibrationRef.current[i]) setSlotCalibration(i,null);
    slot.opticalCost = 0;
    slot.resolution = undefined;
    clearCanvas(slot.elements?.overlay);
    workerRef.current?.postMessage({ type: 'reset', streamId: i } satisfies DetectorRequest);
    updateTile(i, { generation: slot.generation, status, message, sample: undefined, aiError: undefined, resolution: undefined });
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
    if (!el) return;
    const previous = slot.history.at(-1);
    const foreground = activeRef.current && !document.hidden;
    // Offscreen HLS keeps advancing. Avoid a second worker competing with analysis.
    if (!foreground && location.pathname === '/app/analyze') {
      slot.history.length = 0; slot.optical = undefined;
      return;
    }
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
    const slot = slots.current[i];
    const visible = boxes.filter(t => !t.provisional);
    paintMonitorTracks(ctx, slot.smoother.update(visible, time), width, height, 'C' + (i + 1), labelsRef.current, slot.anchors);
    if (slot.sample && performance.now() - (slot.lastStatsAt ?? -Infinity) >= 250) {
      slot.lastStatsAt = performance.now();
      slot.sample = {...slot.sample, ...visibleSummary(visible)};
      updateTile(i,{sample:slot.sample});
    }
  }

  // Clear the last visual overlay when the page is hidden or switched. Actual
  // playback and inference connections survive, but stale geometry must not
  // flash on screen while the browser resumes decoded-frame presentation.
  useEffect(() => {
    const clear = () => slots.current.forEach(slot => { clearCanvas(slot.elements?.overlay); slot.smoother.clear(); slot.anchors.clear(); });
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
      const classes: Record<string, number> = {};
      const sample: Sample = { at: request.at, mediaTime: request.mediaTime,
        confirmedEmpty: event.detectionCount === 0 && slot.mediaTime - request.mediaTime <= .22,
        tracks: [], detections: event.detectionCount, classes, ms: event.inferenceMs, fastestKmh:null,
        hz: slot.lastResultAt ? 1000 / Math.max(1, now - slot.lastResultAt) : 0 };
      slot.lastResultAt = now;
      slot.sample = sample;
      const el = slot.elements;
      if (el && request.gray) {
        const origin = request.gray;
        // Never overlay an old detector result on a different video frame.
        // The fallback is an explicitly labeled still, separate from live counts.
        if (activeRef.current && !document.hidden && slot.captureCanvas && event.detections &&
            now - request.at > 400) {
          sample.still = makeMonitorSample(slot.captureCanvas, origin.sourceWidth, origin.sourceHeight,
            event.detections, Date.now() - (now - request.at));
        }
        const rawBoxes = bridgeMonitorBoxes(monitorBoxes(event.tracks, []), origin, slot.history, slot.mediaTime);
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
        Object.assign(sample, visibleSummary(visible));
        slot.lastStatsAt = performance.now();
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
        if (slot.sample?.confirmedEmpty && slot.mediaTime - slot.sample.mediaTime > .35) {
          slot.sample = {...slot.sample, confirmedEmpty:false};
          updateTile(i, {sample:slot.sample});
        }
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
        slot.optical = undefined;
        slot.lastResultAt = 0;
        slot.lastStatsAt = undefined;
        slot.stableAssignments.clear();
        slot.speedEstimator.clear();
        slot.smoother.clear(); slot.anchors.clear();
        clearCanvas(slot.elements?.overlay);
        updateTile(i, { sample: undefined });
      }
      slot.captureSize = size;
      const frame = slot.captureCanvas ??= document.createElement('canvas');
      const request: Pending = { id: ++sequence.current, slot: i, generation: slot.generation,
        at: now, mediaTime: slot.mediaTime, gray: null, detail: false };
      slot.lastSubmitted = now;
      slot.submittedMedia = request.mediaTime;
      captureBusy = true;
      capturedStarted = now;
      let bitmap: ImageBitmap | null = null;
      try {
        const peers = slots.current.filter(s => s.status === 'live');
        const budget = primaryModelMs * peers.length;
        const detail = activeRef.current && !document.hidden && trafficDetailDue(gpu?'webgpu':'wasm', primaryModelMs, ++slot.sampleOrdinal,
          detailRef.current) && (detailRef.current || budget <= 360 || focus === i);
        request.detail = detail;
        const scale = Math.min(1,(detail ? 1280 : 640)/Math.max(video.videoWidth,video.videoHeight));
        const w = Math.round(video.videoWidth*scale), h = Math.round(video.videoHeight*scale);
        if (frame.width !== w) frame.width = w;
        if (frame.height !== h) frame.height = h;
        const ctx = frame.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable.');
        ctx.drawImage(video,0,0,w,h);
        request.gray = grayFromSource(frame,width,height,request.mediaTime,slot.grayCanvas ??= document.createElement('canvas'));
        bitmap = await createImageBitmap(frame);
        if (disposed || !worker || slot.generation !== request.generation || slot.status !== 'live') return;
        pending = request;
        worker.postMessage({ type: 'frame', bitmap, mediaTime: request.mediaTime,
          generation: request.generation, sourceWidth: width, sourceHeight: height,
          requestId: request.id, streamId: i, diagnostics: !gpu || primaryModelMs > 300, detail } satisfies DetectorRequest, [bitmap]);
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
    const interval = window.setInterval(() => void tick(), 40);
    return () => {
      disposed = true;
      clearInterval(interval);
      worker?.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    };
  }, [running, engineAttempt]);

  const liveCount = tiles.filter(t => t.status === 'live').length;
  const samples = tiles.filter(t => t.status === 'live' && t.sample);
  const verified = samples.filter(t => t.sample?.tracks.length || t.sample?.confirmedEmpty);
  const tracked = verified.reduce((sum, t) => sum + (t.sample?.tracks.length ?? 0), 0);
  const detected = samples.reduce((sum, t) => sum + (t.sample?.detections ?? 0), 0);
  const rate = samples.reduce((sum, t) => sum + (t.sample?.hz ?? 0), 0);
  return <section className="vg-monitor">
    <header className="vg-monitor-head">
      <h1>Live monitoring</h1>
      <div className="vg-monitor-actions">
        <label><input type="checkbox" checked={labels} onChange={e=>setLabels(e.target.checked)}/> Labels</label>
        <label title="Extra detection pass for small vehicles. May lower the sample rate."><input type="checkbox" checked={enhancedDetail} onChange={e=>setEnhancedDetail(e.target.checked)}/> Extra detail</label>
        {running && enabled.some(on => !on) && <button type="button" onClick={startAll}><Play size={15}/> Start all feeds</button>}
        <button type="button" className="vg-monitor-primary" onClick={running ? stopAll : startAll}>
          {running ? <Pause size={15}/> : <Play size={15}/>} {running ? 'Stop all feeds' : 'Start monitoring'}
        </button>
      </div>
    </header>
    {engineError && <div className="vg-monitor-warning" role="alert">
      <CircleAlert size={17}/><span>{engineError} Video playback remains independent.</span>
      <button type="button" onClick={() => setEngineAttempt(n => n + 1)}><RefreshCw size={15}/> Retry AI</button>
    </div>}
    <div className="vg-monitor-grid">
      {sources.map((source, i) => {
        const tile = tiles[i], sample = tile.status === 'live' ? tile.sample : undefined;
        const fallback = sample && !sample.tracks.length && !sample.confirmedEmpty ? sample.still : undefined;
        return <article className="vg-monitor-card" key={i}>
          <div className="vg-monitor-card-head">
            <span className={'vg-monitor-state state-' + tile.status} role="img" aria-label={tile.status} title={tile.status}><i/></span>
            <select aria-label={'Camera ' + (i+1) + ' source'} value={source.id} title={source.name + ' · ' + source.location}
              onChange={e => changeSource(i, e.target.value)}>
              {availableMonitorSources(sources, i).map(s => <option key={s.id} value={s.id}>{s.name} · {s.location}</option>)}
            </select>
            <RoadCalibrationControl key={source.id+':'+(tile.generation ?? 0)} video={()=>slots.current[i].elements?.video??null}
              value={calibrations[i]} onChange={value=>setSlotCalibration(i,value)} disabled={tile.status!=='live'}/>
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
            <MonitorSampleButton key={source.id} name={source.name} sample={fallback} active={active && tile.status === 'live'}/>
            {!fallback && <strong>{sample && (sample.tracks.length || sample.confirmedEmpty) ? sample.tracks.length + (sample.tracks.length === 1 ? ' vehicle' : ' vehicles') : '—'}</strong>}
            <span className="vg-class-line">{fallback && !sample?.detections ? '0 vehicles' : sample && Object.entries(fallback?.counts ?? sample.classes).map(([name,count]) =>
              count + ' ' + name + (count === 1 ? '' : name === 'bus' ? 'es' : 's')).join('  ·  ')}</span>
            {sample?.fastestKmh != null && <span title="Highest visible speed estimate">≈{Math.round(sample.fastestKmh)} km/h</span>}
          </div>
          {tile.aiError && <p className="vg-monitor-tile-error" role="status">{tile.aiError}</p>}
        </article>;
      })}
    </div>
    <details className="vg-monitor-disclaimer">
      <summary>Camera details &amp; performance</summary>
      <div className="vg-monitor-summary">
        {liveCount}/4 playing · {samples.length}/4 analyzed · {verified.length ? tracked : '—'} visible · {detected} last detections · {rate ? rate.toFixed(1) : '—'} combined FPS · {engine}
      </div>
      {sources.map((source,i) => <p key={source.id}>
        <a href={source.catalog} target="_blank" rel="noreferrer">{source.name} · {source.provider}</a>
        {tiles[i].resolution && ' · ' + tiles[i].resolution}
        {tiles[i].sample && ' · ' + Math.round(tiles[i].sample!.ms) + ' ms · ' + tiles[i].sample!.hz.toFixed(1) + ' FPS'}
      </p>)}
      <p>Speeds are estimates. Uncalibrated cameras use apparent motion. Public views can move or go offline. For traffic research only.</p>
      <p><a href={CALTRANS_POLICY} target="_blank" rel="noreferrer">Caltrans policy</a> · <a href={CALTRANS_TERMS} target="_blank" rel="noreferrer">Conditions</a> · <a href={IOWA_CATALOG} target="_blank" rel="noreferrer">Iowa DOT CC BY 4.0</a> · <a href={IOWA_TERMS} target="_blank" rel="noreferrer">Terms</a></p>
    </details>
  </section>;
}
