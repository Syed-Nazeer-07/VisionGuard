import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { LiveTelemetry } from '../components/analysis/LiveTelemetry';
import { CompositePlayer } from '../components/analysis/CompositePlayer';
import { AnalysisSources } from '../components/analysis/AnalysisSources';
import '../styles/analysis-workspace.css';
import { AlertTriangle, ChevronDown, Cloud, Film, HardDrive, Info, RefreshCw, ScanLine, Upload, X } from 'lucide-react';
import { hiddenPagePolicy, shouldResumeSharedTab, keepCaptureAcrossPages } from '../services/captureVisibility';
import { ExpiredLocalVideoPermissionError, localAnalysisStorage, keepsVideo, videoClosed, setVideoClosed } from '../services/localAnalysisStorage';
import { describeCloudVideoFailure } from '../services/cloudVideoFeedback';
import { savedLocalMatchesArchive } from '../services/localVideoRecovery';
import { FeedTracker, seenAt } from '../pipeline/tracker/feedTracker';
import { DelayedView } from '../monitoring/delayedView';
import { isPrimaryVehicle } from '../pipeline/detector/liveVehicles';
import type { BoundingBox } from '../pipeline/types';
import { paintLiveOverlay, type LiveLabelAnchor } from '../pipeline/rendering/liveOverlay';
import { displayedVideoMediaTime, matchesFrameRequest, shouldStopAfterInferenceErrors } from '../pipeline/worker/frameSync';
import type { DetectorEvent as WorkerEvent } from '../pipeline/worker/detectorProtocol';
import { canReanalyzeStoredVideo } from '../lib/videoAssets';
import { uploadManager, type ActiveUpload } from '../services/uploadManager';
import { isB2UploadConfigured, storageProviderFor, uploadStorageProvider } from '../services/videoStorage';
import { supabase } from '../lib/supabase';
import { activityLedger } from '../services/activityLedger';
import { captureInferenceBitmap } from '../services/frameCapture';
import { analysisPaintIntervalMs, shouldPaintAnalysisFrame } from '../services/frameBudget';
import { startupTimeoutMs, shouldRetryStartupOnWasm, shouldUseWasmOnRetry, shouldShowDetectorRetry } from '../services/detectorStartupPolicy';
import { appendQualityFrame, appendQualityInference, serializeQualityTrace, type QualityFrame, type QualityInference } from '../services/qualityTrace';
import { AutomaticIncidentDetector } from '../services/automaticIncidentDetector';
import { SAMPLE_ROAD } from '../pipeline/tracker/roadPlane';
import { trafficDetailDue, updatePrimaryInferenceMs } from '../pipeline/detector/detailCadence';
import { useModelPath } from '../services/detectorModel';
import { ModelPicker } from '../components/analysis/ModelPicker';
import { hasAdvancedVideoFrame, isLiveFrameDiscontinuity, isStreamStalled, shouldPaintLiveOverlay } from '../services/streamRecovery';
import { useAuthStore } from '../store/auth';
import { abruptSceneChange, takeGrayFrame, type GrayFrame } from '../pipeline/tracker/opticalTracking';
import type { PersistentTrack } from '../pipeline/tracker/stableVehicles';
import type { LiveTrack } from '../pipeline/tracker/liveProjection';

// A separate, public HTTPS model host (for example R2) avoids Pages' 25 MiB
// per-asset limit. A local model remains convenient during development.
const MIN_CAPTURE_INTERVAL = 0.065;
const MAX_CAPTURE_WIDTH = 640;
const WORKER_TIMEOUT_MS = 20_000;

type DetectorState = 'idle' | 'downloading' | 'initializing' | 'ready' | 'error';
type StreamHealth = 'idle' | 'connecting' | 'playing' | 'buffering' | 'reconnecting' | 'ended' | 'error';
const STREAM_STALL_MS = 15_000;
const BROWSER_CAMERA_SOURCE = 'visionguard:browser-camera';
const BROWSER_TAB_SOURCE = 'visionguard:shared-browser-tab';

const SAMPLE_URL = '/imagery/motorway-sample.mp4';
const SAMPLE_NAME = 'Sample · A40 motorway';

type Observation = { time: number; tracks: LiveTrack[] };
const asVehicles = (tracks: LiveTrack[], time: number): PersistentTrack[] => tracks.map(track => ({
  ...track, speedKmh: track.speedKmh ?? null, speedIsEstimate: true, lastDetectedAt: track.lastDetectedAt ?? time
}));
const stillBoxes = (boxes: readonly BoundingBox[]): LiveTrack[] => boxes.filter(isPrimaryVehicle).map((box, i) => ({
  id: i + 1, className: box.className, confidence: box.prob, x: box.x, y: box.y, w: box.w, h: box.h,
  vx: 0, vy: 0, motionPxPerSec: null
}));

// `demo` is the public page: the sample clip only, and nothing is read from or
// written to an account, even if the visitor happens to be signed in.
export default function RealtimeAnalyze({ active = true, demo = false }: { active?: boolean; demo?: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const qualityEnabled = new URLSearchParams(location.search).get('quality') === '1';
  const qualityEnabledRef = useRef(false);
  qualityEnabledRef.current = qualityEnabled;
  const qualityFramesRef = useRef<QualityFrame[]>([]);
  const qualityInferencesRef = useRef<QualityInference[]>([]);
  const userId = useAuthStore(state => state.user?.id ?? null);
  const ownerId = demo ? null : userId;
  const activeRunRef = useRef('');
  const currentFileRef = useRef<File | null>(null);
  const [saveVideo, setSaveVideo] = useState(false);
  const cloudUploadIdRef = useRef<string | null>(null);
  const cloudUnsubscribeRef = useRef<(() => void) | null>(null);
  const [cloudUpload, setCloudUpload] = useState<ActiveUpload | null>(null);
  const [cloudStarting, setCloudStarting] = useState(false);
  const [cloudError, setCloudError] = useState('');
  const [cloudUnavailable, setCloudUnavailable] = useState(false);
  const [cloudAvailability, setCloudAvailability] = useState<'checking' | 'configured' | 'unconfigured' | 'error'>('checking');
  const [streamHealth, setStreamHealth] = useState<StreamHealth>('idle');
  const [keepTabConnected, setKeepTabConnected] = useState(false);
  const lastPresentedAtRef = useRef(0);
  // The playback clock may be ahead of the last decoded image on screen.
  const presentedMediaTimeRef = useRef<number | null>(null);
  const lastDecodedMediaTimeRef = useRef<number | null>(null);
  const captureErrorRef = useRef(false);
  const captureStalledRef = useRef(false);
  const webcamRef = useRef<MediaStream | null>(null);
  const captureKindRef = useRef<'camera' | 'tab' | null>(null);
  const [webcamActive, setWebcamActive] = useState(false);
  const [tabCaptureActive, setTabCaptureActive] = useState(false);
  const stopCaptureActionRef = useRef<() => void>(() => {});
  const [tabCaptureStarting, setTabCaptureStarting] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [analysisPaused, setAnalysisPaused] = useState(false);
  const analysisPausedRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<string | null>(null);
  const restoreTimeRef = useRef(0);
  const uploadGenerationRef = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;

  const workerRef = useRef<Worker | null>(null);
  const readyRef = useRef(false);
  const initTimeoutRef = useRef<number | null>(null);
  const recoverWithWasmRef = useRef(false);
  const restartDetectorRef = useRef<() => void>(() => {});
  const busyRef = useRef(false);
  const inFlightIdRef = useRef<number | null>(null);
  const inFlightTimeoutRef = useRef<number | null>(null);
  const messageIdRef = useRef(0);
  const inferenceErrorsRef = useRef(0);
  const generationRef = useRef(0);
  const lastCapturedTimeRef = useRef(-Infinity);
  const [inspectFrames, setInspectFrames] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<Observation | null>(null);
  const inspectionId = useRef<number | null>(null);
  const inspectionCache = useRef(new Map<number, Observation>());
  const grayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const grayRef = useRef<GrayFrame | null>(null);
  const trackerRef = useRef(new FeedTracker());
  const viewRef = useRef(new DelayedView());
  /** Bumped on every detector result; zero until there is something to draw. */
  const resultsRef = useRef(0);
  const lastResultMediaRef = useRef<number | null>(null);
  const autoIncidentDetectorRef = useRef(new AutomaticIncidentDetector());
  const lastEstimateSaveAtRef = useRef(-Infinity);
  const persistenceQueueRef = useRef<Promise<void>>(Promise.resolve());
  const firstFrameResolveRef = useRef<(() => void) | null>(null);
  const paintCountRef = useRef(0);
  // One anchor/label format per persistent vehicle ID. No per-frame
  // candidate reshuffling, disappearing speed text or floating labels.
  const labelAnchorsRef = useRef(new Map<number, LiveLabelAnchor>());
  const primaryInferenceMsRef=useRef(Infinity);
  const detailRequestedRef=useRef(false);
  const providerRef=useRef('');
  const [showBoxes, setShowBoxes] = useState(true);
  const showBoxesRef = useRef(true);
  showBoxesRef.current = showBoxes;
  const pointerRef = useRef<{x:number; y:number} | null>(null);
  // On a phone the labels would cover the picture, so they start off.
  const [showLabels, setShowLabels] = useState(() => !(window.innerWidth < 700));
  const [vehicles, setVehicles] = useState<LiveTrack[]>([]);
  const completionTimesRef = useRef<number[]>([]);
  const [performanceStats, setPerformanceStats] = useState<{
    playbackFps: number | null; inferenceFps: number | null; overlayAgeMs: number | null;
  }>({ playbackFps: null, inferenceFps: null, overlayAgeMs: null });

  const [url, setUrl] = useState('');
  const [filename, setFilename] = useState('');
  const [readyVideo, setReadyVideo] = useState(false);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [reviewRate, setReviewRate] = useState(1);
  const qualityRateRef = useRef(1);
  const [detector, setDetector] = useState<DetectorState>('idle');
  const [modelProgress, setModelProgress] = useState<{ receivedBytes: number; totalBytes: number | null } | null>(null);
  const [modelCacheHit, setModelCacheHit] = useState(false);
  const [usingCpuFallback, setUsingCpuFallback] = useState(false);
  const [provider, setProvider] = useState('');
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [visibleCount, setVisibleCount] = useState(0);
  const [analyzedFrames, setAnalyzedFrames] = useState(0);
  const [detectionCount, setDetectionCount] = useState<number | null>(null);
  const [fallbackReason, setFallbackReason] = useState('');
  const [storage, setStorage] = useState<'idle' | 'saving' | 'saved' | 'error' | 'not-saved'>('idle');
  const [cloudPlaybackActive, setCloudPlaybackActive] = useState(false);
  const [cloudPlaybackLoading, setCloudPlaybackLoading] = useState(false);
  const [unavailableOriginal, setUnavailableOriginal] = useState<string | null>(null);
  const [error, setError] = useState('');
  const sampleActive = url === SAMPLE_URL;
  useEffect(() => { trackerRef.current.road = sampleActive ? SAMPLE_ROAD : null; }, [sampleActive]);
  const capture = tabCaptureActive ? 'tab' : webcamActive ? 'camera' : null;

  const downloadQualityTrace = () => {
    const frames = qualityFramesRef.current;
    if (!frames.length || !currentFileRef.current) return;
    const blob = new Blob([serializeQualityTrace(frames, qualityInferencesRef.current, qualityRateRef.current)], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = 'visionguard-browser-tracking-unannotated.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 3000);
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (playerRef.current) {
        if (!document.fullscreenEnabled || !playerRef.current.requestFullscreen) {
          setError('Fullscreen is unavailable in this browser. Open VisionGuard directly in Edge or Chrome, outside an embedded preview.');
          return;
        }
        // Fullscreen the composite player, NEVER just <video>; otherwise
        // the native fullscreen control hides all vehicle-box overlays.
        await playerRef.current.requestFullscreen();
      }
    } catch (error) {
      setError('Could not enter fullscreen: ' + (error instanceof Error ? error.message : String(error)));
    }
  };

  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === playerRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const clearInFlight = useCallback(() => {
    if (inFlightTimeoutRef.current !== null) clearTimeout(inFlightTimeoutRef.current);
    inFlightTimeoutRef.current = null;
    inFlightIdRef.current = null;
    busyRef.current = false;
  }, []);

  const resetTracks = useCallback(() => {
    generationRef.current += 1;
    setInspection(null);
    setInspecting(false);
    lastDecodedMediaTimeRef.current = null;
    presentedMediaTimeRef.current = null;
    lastPresentedAtRef.current = 0;
    captureStalledRef.current = false;
    captureErrorRef.current = false;
    trackerRef.current.reset();
    viewRef.current.clear();
    resultsRef.current = 0;
    lastResultMediaRef.current = null;
    grayRef.current = null;
    labelAnchorsRef.current.clear();
    setVehicles([]);
    autoIncidentDetectorRef.current.reset();
    qualityFramesRef.current = []; // A seek/source change invalidates timestamp alignment.
    qualityInferencesRef.current = [];
    lastEstimateSaveAtRef.current = -Infinity;
    lastCapturedTimeRef.current = -Infinity;
    paintCountRef.current = 0;
    setVisibleCount(0);
    completionTimesRef.current = [];
    setPerformanceStats({ playbackFps: null, inferenceFps: null, overlayAgeMs: null });
    setDetectionCount(null);
    // Do not release an in-flight request here. It must finish or time out;
    // otherwise two GPU sessions could infer concurrently on different frames.
    workerRef.current?.postMessage({ type: 'reset' });
  }, []);

  // Inspection is read-only. Reuse the existing session and wait for any
  // outstanding playback request, without advancing the tracker or ledger.
  useEffect(() => {
    inspectionCache.current.clear();
  }, [url, filename]);

  useEffect(() => {
    const video = videoRef.current, worker = workerRef.current;
    if (!video || !worker || !active || !inspectFrames || !readyVideo || playing ||
        capture || detector !== 'ready' || !url) return;
    let cancelled = false, timer = 0;
    const scan = async () => {
      if (cancelled || !video.paused || video.seeking || video.ended || worker !== workerRef.current) return;
      const mediaTime = video.currentTime, generation = generationRef.current;
      const cached = inspectionCache.current.get(mediaTime);
      if (cached) { setInspection(cached); setInspecting(false); return; }
      setInspecting(true);
      if (busyRef.current) { timer = window.setTimeout(scan, 60); return; }
      const requestId = ++messageIdRef.current;
      busyRef.current = true;
      inspectionId.current = inFlightIdRef.current = requestId;
      let bitmap: ImageBitmap | undefined;
      try {
        bitmap = await captureInferenceBitmap(video, 1600);
        if (cancelled || !video.paused || video.seeking || video.currentTime !== mediaTime ||
            generation !== generationRef.current || worker !== workerRef.current) {
          bitmap.close();
          if (inFlightIdRef.current === requestId) clearInFlight();
          return;
        }
        worker.postMessage({ type: 'frame', bitmap, requestId, generation, mediaTime,
          sourceWidth: video.videoWidth, sourceHeight: video.videoHeight, preview: true, tiled: true }, [bitmap]);
        inFlightTimeoutRef.current = window.setTimeout(() => {
          if (inFlightIdRef.current !== requestId) return;
          clearInFlight();
          worker.terminate();
          if (workerRef.current === worker) workerRef.current = null;
          readyRef.current = false;
          setDetector('error');
          setError('Frame review timed out. Retry the detector.');
        }, WORKER_TIMEOUT_MS * 2);
      } catch {
        bitmap?.close();
        if (inFlightIdRef.current === requestId) clearInFlight();
        if (!cancelled) { setInspecting(false); setError('Could not read this video frame.'); }
      }
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(scan, 160);
    };
    schedule();
    video.addEventListener('seeked', schedule);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      video.removeEventListener('seeked', schedule);
      if (inspectionId.current !== null && inFlightIdRef.current === inspectionId.current)
        worker.postMessage({ type: 'reset' });
    };
  }, [active, capture, clearInFlight, detector, inspectFrames, playing, readyVideo, url]);

  const modelPath = useModelPath();
  const modelPathRef = useRef(modelPath);

  const startDetector = useCallback(() => {
    if (workerRef.current) return;
    inferenceErrorsRef.current = 0;
    captureErrorRef.current = false;
    readyRef.current = false;
    setDetector('downloading');
    setModelProgress(null);
    setModelCacheHit(false);
    setUsingCpuFallback(recoverWithWasmRef.current);
    setProvider('');
    setFallbackReason('');
    setError('');
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/localTrafficWorker.ts', import.meta.url), { type: 'module' });
    } catch (e) {
      setDetector('error');
      setError('Unable to create YOLO detection worker: ' + String(e));
      return;
    }
    workerRef.current = worker;
    // Separate network/model-download timeout from ONNX runtime initialization.
    // On browsers whose WebGPU initialization stalls (including some ARM
    // systems), automatically retry once with the CPU/WASM execution provider.
    let startupStage: 'downloading' | 'initializing' = 'downloading';
    const stopStartupTimer = () => {
      if (initTimeoutRef.current !== null) window.clearTimeout(initTimeoutRef.current);
      initTimeoutRef.current = null;
    };
    const armStartupTimeout = (stage: 'downloading' | 'initializing') => {
      startupStage = stage;
      stopStartupTimer();
      initTimeoutRef.current = window.setTimeout(() => {
        if (workerRef.current !== worker || readyRef.current) return;
        worker.terminate();
        workerRef.current = null;
        clearInFlight();
        initTimeoutRef.current = null;
        if (shouldRetryStartupOnWasm(stage, recoverWithWasmRef.current)) {
          recoverWithWasmRef.current = true;
          restartDetectorRef.current();
          return;
        }
        setDetector('error');
        setError(stage === 'downloading'
          ? 'YOLO model download did not finish. Check your connection and retry.'
          : 'YOLO initialization timed out even with CPU/WASM. Retry or check browser console errors.');
      }, startupTimeoutMs(stage));
    };
    armStartupTimeout('downloading');

    worker.onmessage = (event: MessageEvent<WorkerEvent>) => {
      if (workerRef.current !== worker) return;
      const message = event.data;
      if (message.type === 'loading') {
        setDetector(message.stage);
        if (message.stage !== startupStage) armStartupTimeout(message.stage);
        return;
      }
      if (message.type === 'cache-hit') {
        setModelCacheHit(true);
        return;
      }
      if (message.type === 'progress') {
        setModelProgress({ receivedBytes: message.receivedBytes, totalBytes: message.totalBytes });
        // Only abort a download after *no* progress, not while it is slowly
        // transferring. The model is tens of megabytes on first visit.
        if (startupStage === 'downloading') armStartupTimeout('downloading');
        return;
      }
      if (message.type === 'ready') {
        stopStartupTimer();
        setModelProgress(null);
        readyRef.current = true;
        setDetector('ready');
        setProvider(message.provider);
        providerRef.current=message.provider;
        primaryInferenceMsRef.current=Infinity;
        detailRequestedRef.current=false;
        setFallbackReason(message.fallbackReason || '');
        return;
      }
      if (message.type === 'error' && message.requestId === -1) {
        stopStartupTimer();
        worker.terminate();
        workerRef.current = null;
        readyRef.current = false;
        clearInFlight();
        setDetector('error');
        setError('YOLO11s could not start: ' + message.message);
        return;
      }
      if (!('requestId' in message) || !matchesFrameRequest(inFlightIdRef.current, message.requestId)) return;
      clearInFlight();
      if (message.requestId === inspectionId.current) {
        inspectionId.current = null;
        setInspecting(false);
        if (message.generation !== generationRef.current || !activeRef.current) return;
        const video = videoRef.current;
        if (!video?.paused || video.seeking) return;
        if (message.type === 'error') setError('Frame review failed. Try another frame.');
        if (message.type !== 'result' || video.currentTime !== message.mediaTime) return;
        const result = { time: message.mediaTime, tracks: stillBoxes(message.detections ?? []) };
        const cache = inspectionCache.current;
        if (cache.size >= 120) cache.delete(cache.keys().next().value!);
        cache.set(result.time, result);
        setInspection(result);
        return;
      }
      if (message.generation !== generationRef.current) return;
      if (message.type === 'result') {
        inferenceErrorsRef.current = 0;
        setError(previous => previous.startsWith('Frame inference error:') ? '' : previous);
        const video = videoRef.current;
        if (!video || video.seeking || !activeRef.current) return;
        // Results belong to the exact original media time, not wall-clock time.
        const completions = completionTimesRef.current;
        completions.push(performance.now());
        if (completions.length > 20) completions.shift();
        setInferenceMs(Math.round(message.inferenceMs));
        primaryInferenceMsRef.current=updatePrimaryInferenceMs(primaryInferenceMsRef.current,message.modelRunMs,detailRequestedRef.current);
        setDetectionCount(message.detectionCount);
        setAnalyzedFrames(count => count + 1);

        // The detection corresponds to a PAST decoded frame. Replaying cheap
        // optical tracking over cached displayed frames catches those boxes up
        // to the video that the user is seeing NOW. We never paint a raw
        // 900ms-old detection onto a later video frame.
        const displayedTime = displayedVideoMediaTime(
          video.currentTime, presentedMediaTimeRef.current, video.paused, video.seeking
        );
        const age = Number.isFinite(displayedTime) ? Math.max(0, displayedTime - message.mediaTime) : 0;
        if (qualityEnabledRef.current && currentFileRef.current && showBoxesRef.current) {
          appendQualityInference(qualityInferencesRef.current, {
            mediaTime: message.mediaTime, inferenceMs: message.inferenceMs, resultAgeMs: age * 1000,
            provider: message.provider, detectionCount: message.detectionCount,
            replayAnchorAvailable: true,
            sourceWidth: video.videoWidth, sourceHeight: video.videoHeight,
            preprocessMs: message.preprocessMs, modelRunMs: message.modelRunMs,
            postprocessMs: message.postprocessMs, detections: message.detections ?? null
          });
        }
        const tracker = trackerRef.current;
        tracker.update(message.candidates ?? message.detections ?? [], message.mediaTime,
          video.videoWidth, video.videoHeight);
        resultsRef.current += 1;
        const interval = lastResultMediaRef.current === null ? 0 :
          Math.max(0, message.mediaTime - lastResultMediaRef.current);
        lastResultMediaRef.current = message.mediaTime;
        // Hold the picture just long enough for detection to reach it.
        viewRef.current.aim(age + Math.min(interval, 2) * 2 + .1);
        const seen = asVehicles(seenAt(tracker.boxesAt(message.mediaTime), message.mediaTime), message.mediaTime);
        const account = (demo ? undefined : useAuthStore.getState().user?.id);
        if (account && activeRunRef.current) {
          activityLedger.observe(account, activeRunRef.current, message.mediaTime, seen);
          for (const incident of autoIncidentDetectorRef.current.ingest(seen, message.mediaTime)) {
            activityLedger.addReviewedViolation(account, activeRunRef.current, {
              id: 'auto:' + incident.type + ':' + incident.trackId,
              trackId: incident.trackId,
              type: incident.type,
              observedAt: Date.now(),
              status: 'pending_review',
              evidenceNote: incident.evidenceNote
            });
          }
          if (Math.abs(message.mediaTime - lastEstimateSaveAtRef.current) >= 1) {
            lastEstimateSaveAtRef.current = message.mediaTime;
            activityLedger.updateSpeedEstimates(account, activeRunRef.current, seen);
          }
        }
      } else if (message.type === 'error') {
        inferenceErrorsRef.current += 1;
        if (shouldStopAfterInferenceErrors(inferenceErrorsRef.current)) {
          worker.terminate();
          workerRef.current = null;
          readyRef.current = false;
          resultsRef.current = 0;
          setDetector('error');
        }
        setError('Frame inference error: ' + message.message);
      }
    };
    worker.onerror = event => {
      stopStartupTimer();
      if (workerRef.current !== worker) return;
      worker.terminate();
      workerRef.current = null;
      readyRef.current = false;
      clearInFlight();
      setDetector('error');
      setError('Detector worker crashed: ' + (event.message || 'unknown error'));
    };
    worker.postMessage({ type: 'init', modelPath: modelPathRef.current,
      provider: recoverWithWasmRef.current ? 'wasm' : 'auto' });
  }, [clearInFlight, demo]);
  restartDetectorRef.current = startDetector;

  // Another model was chosen: start the detector again with it.
  useEffect(() => {
    if (modelPathRef.current === modelPath) return;
    modelPathRef.current = modelPath;
    if (!workerRef.current) return;
    workerRef.current.terminate();
    workerRef.current = null;
    readyRef.current = false;
    clearInFlight();
    resetTracks();
    restartDetectorRef.current();
  }, [modelPath]);

  const retryDetector = () => {
    // Never interrupt an active download or initialization. If a running
    // GPU detector failed, retry on CPU without a separate provider control.
    if (detector !== 'error' || workerRef.current) return;
    recoverWithWasmRef.current = shouldUseWasmOnRetry(provider, recoverWithWasmRef.current);
    startDetector();
  };

  const attachVideo = useCallback((
    file: Blob | string, name: string, savedPosition = 0, restoredRunId?: string
  ) => {
    resetTracks();
    setCloudPlaybackActive(false);
    const accountForRestore = (demo ? undefined : useAuthStore.getState().user?.id);
    if (restoredRunId && accountForRestore) {
      const restored = activityLedger.snapshot(accountForRestore).records
        .find(run => run.id === restoredRunId);
      trackerRef.current.startIdsAt(restored
        ? Object.values(restored.vehicles).reduce((latest, track) => Math.max(latest, track.id), 0) + 1
        : 1);
    } else trackerRef.current.startIdsAt(1);
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const nextUrl = typeof file === 'string' ? file : URL.createObjectURL(file);
    urlRef.current = typeof file === 'string' ? null : nextUrl;
    restoreTimeRef.current = savedPosition;
    setFilename(name);
    setReadyVideo(false);
    setPlaying(false);
    setDuration(0);
    setPosition(0);
    setError('');
    setAnalyzedFrames(0);
    setDetectionCount(null);
    setInferenceMs(null);
    setUrl(nextUrl);
    const account = (demo ? undefined : useAuthStore.getState().user?.id);
    if (account) {
      // A newly selected file starts its own session, even if the user
      // previously analyzed a file with the same name/size. Reloading a
      // saved video resumes the *same* session using the stored run ID.
      const runId = restoredRunId || (typeof file === 'string' ? 'sample:' : 'video:') + crypto.randomUUID();
      activeRunRef.current = runId;
      if (typeof file !== 'string') localStorage.setItem('visionguard:video-run:' + account, runId);
      activityLedger.begin(account, runId, name, 'uploaded-video');
    } else activeRunRef.current = '';
  }, [resetTracks, demo]);

  // Both the camera and tab capture are permission-based MediaStreams.
  // Releasing the current stream must stop all captured tracks, not just
  // disconnect the preview element.
  const stopWebcam = () => {
    const active = webcamRef.current;
    webcamRef.current = null;
    captureKindRef.current = null;
    analysisPausedRef.current = false;
    setAnalysisPaused(false);
    if (active && videoRef.current?.srcObject === active) videoRef.current.srcObject = null;
    active?.getTracks().forEach(track => track.stop());
    setWebcamActive(false);
    setTabCaptureActive(false);
  };

  const startTabCapture = async () => {
    if (tabCaptureStarting) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setError('Browser tab capture requires Edge/Chrome on localhost or HTTPS.');
      return;
    }
    // Must be invoked directly from the button click. No network calls or
    // async work can precede the browser's capture-permission prompt.
    setTabCaptureStarting(true);
    setError('');
    const request = ++uploadGenerationRef.current;
    try {
      // Chrome/Edge can otherwise focus the captured tab when sharing starts.
      // Keep VisionGuard in focus when CaptureController is available; the
      // underlying video stream must survive either focus choice.
      const Controller = (window as unknown as {
        CaptureController?: new () => { setFocusBehavior?: (value: 'no-focus-change') => void }
      }).CaptureController;
      const controller = Controller ? new Controller() : undefined;
      const options = {
        video: { displaySurface: 'browser', frameRate: { ideal: 24, max: 30 } },
        audio: false,
        // Chromium hints favour a YouTube tab and allow swapping tabs without
        // stopping the active capture; they are not a security guarantee.
        monitorTypeSurfaces: 'exclude',
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'include',
        ...(controller ? { controller } : {}),
      } as DisplayMediaStreamOptions;
      const capture = await navigator.mediaDevices.getDisplayMedia(options);
      try { controller?.setFocusBehavior?.('no-focus-change'); } catch { /* not supported on all platforms */ }
      if (request !== uploadGenerationRef.current || !activeRef.current) {
        // Switching to the selected YouTube tab is NORMAL for getDisplayMedia.
        // A hidden VisionGuard tab is not a reason to discard permission.
        capture.getTracks().forEach(track => track.stop());
        return;
      }
      const track = capture.getVideoTracks()[0] as (MediaStreamTrack & {
        getCaptureHandle?: () => { handle?: string } | null;
      }) | undefined;
      if (track?.getSettings().displaySurface !== 'browser' || track.getCaptureHandle?.()?.handle === 'visionguard') {
        capture.getTracks().forEach(item => item.stop());
        setError('Choose the tab playing your footage. VisionGuard tabs, app windows and entire screens cannot be used.');
        return;
      }
      setSourcesOpen(false);
      videoRef.current?.pause();
      stopWebcam();
      resetTracks();
      setCloudPlaybackActive(false);
      trackerRef.current.startIdsAt(1);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
      currentFileRef.current = null;
      webcamRef.current = capture;
      captureKindRef.current = 'tab';
      setTabCaptureActive(true);
      setWebcamActive(false);
      setUrl(BROWSER_TAB_SOURCE);
      setFilename('Shared browser tab · live');
      setReadyVideo(false);
      setPlaying(false);
        setStreamHealth('connecting');
      setStorage('not-saved');
      setDuration(0);
      setPosition(0);
        if (ownerId) {
        activeRunRef.current = 'tab:' + crypto.randomUUID();
        activityLedger.begin(ownerId, activeRunRef.current, 'Shared browser tab', 'live-stream');
      } else activeRunRef.current = '';
      for (const track of capture.getVideoTracks()) {
        track.onmute = () => {
          if (webcamRef.current === capture) {
            captureStalledRef.current = true;
            setStreamHealth('buffering');
          }
        };
        track.onunmute = () => {
          if (webcamRef.current === capture) {
            // Don't show LIVE until a real frame has advanced.
            captureStalledRef.current = true;
            // Do not label the feed fresh until the next decoded frame.
            setStreamHealth('buffering');
          }
        };
        track.onended = () => {
          if (webcamRef.current !== capture) return;
          stopWebcam();
          resetTracks();
          setUrl('');
          setStreamHealth('idle');
          setError('Tab sharing ended. Choose a new source to share the video tab again.');
          if (ownerId) void activityLedger.flush(ownerId).catch(console.warn);
        };
      }
    } catch (error) {
      if (request !== uploadGenerationRef.current || !activeRef.current) return;
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        setError('Tab sharing was cancelled. Choose the video tab when you are ready.');
      } else {
        setError('Could not capture tab: ' + (error instanceof Error ? error.message : String(error)));
      }
    } finally {
      setTabCaptureStarting(false);
    }
  };

  const startWebcam = async () => {
    if (cameraStarting) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access requires a supported browser on HTTPS or localhost.');
      return;
    }
    setCameraStarting(true);
    setError('');
    // Invalidate any file/stream restoration that may still be in flight.
    const request = ++uploadGenerationRef.current;
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (request !== uploadGenerationRef.current || !activeRef.current ||
          document.hidden) {
        // Camera permission can finish after navigating away or hiding
        // the tab; never start a background capture from a late response.
        camera.getTracks().forEach(track => track.stop());
        return;
      }
      setSourcesOpen(false);
      videoRef.current?.pause();
      stopWebcam();
      resetTracks();
      setCloudPlaybackActive(false);
      trackerRef.current.startIdsAt(1);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
      currentFileRef.current = null;
      webcamRef.current = camera;
      captureKindRef.current = 'camera';
      setWebcamActive(true);
      setUrl(BROWSER_CAMERA_SOURCE);
      setFilename('Browser camera · live');
      setReadyVideo(false);
      setPlaying(false);
        setStreamHealth('connecting');
      setStorage('not-saved');
      setDuration(0);
      setPosition(0);
        if (ownerId) {
        activeRunRef.current = 'camera:' + new Date().toISOString() + ':' + request;
        activityLedger.begin(ownerId, activeRunRef.current, 'Browser camera', 'live-stream');
      } else activeRunRef.current = '';
      // If permission is revoked, stop retaining the stream in the background.
      for (const track of camera.getVideoTracks()) {
        track.onended = () => {
          if (webcamRef.current !== camera) return;
          setError('Camera disconnected or permission revoked. Select Camera to reconnect.');
          stopWebcam();
          resetTracks();
          setUrl('');
          setStreamHealth('error');
        };
      }
    } catch (error) {
      if (request !== uploadGenerationRef.current || !activeRef.current) return;
      setError('Could not open camera: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setCameraStarting(false);
    }
  };

  useEffect(() => {
    setSaveVideo(ownerId ? keepsVideo(ownerId) : false);
    setKeepTabConnected(ownerId
      ? localStorage.getItem('visionguard:keep-tab-on-navigation:' + ownerId) === 'yes' : false);
  }, [ownerId]);

  useEffect(() => {
    let alive = true;
    // A request for a specific cloud archive ID takes precedence over the
    // generic most-recent local video. Otherwise unrelated footage can appear
    // behind the archive failure and look like a successful recovery.
    const parameters = new URLSearchParams(location.search);
    const requestedRun = parameters.get('local');
    if (!ownerId || parameters.has('video') || !keepsVideo(ownerId) || (!requestedRun && videoClosed(ownerId))) return;
    if (requestedRun ? activeRunRef.current === requestedRun && currentFileRef.current :
        currentFileRef.current || urlRef.current || activeRunRef.current.startsWith('sample:')) return;
    const generation = requestedRun ? ++uploadGenerationRef.current : uploadGenerationRef.current;
    void Promise.all([
      localAnalysisStorage.loadVideo(ownerId ?? undefined),
      localAnalysisStorage.loadPosition(ownerId ?? undefined)
    ]).then(async ([saved, savedPosition]) => {
      if (!alive || generation !== uploadGenerationRef.current) return;
      if (!saved || (requestedRun && saved.runId !== requestedRun)) {
        if (requestedRun) setError('The original for this session is no longer retained on this device.');
        return;
      }
      await activityLedger.load(ownerId);
      if (!alive || generation !== uploadGenerationRef.current) return;
      const file = saved.file instanceof File
        ? saved.file
        : new File([saved.file], saved.name, { type: saved.file.type || 'video/mp4' });
      if (requestedRun) {
        videoRef.current?.pause();
        stopWebcam();
        setStreamHealth('idle');
      }
      currentFileRef.current = file;
      const savedRunId = saved.runId || localStorage.getItem('visionguard:video-run:' + ownerId) || undefined;
      attachVideo(file, saved.name, savedPosition, savedRunId);
      setStorage('saved');
    }).catch(e => {
      if (alive && generation === uploadGenerationRef.current) {
        setError(e instanceof ExpiredLocalVideoPermissionError ? e.message :
          'Could not restore your retained video. Choose the original again: ' + String(e));
      }
    });
    return () => { alive = false; };
  }, [attachVideo, ownerId, location.search]);

  // Deep links from the B2 archive must really open the stored video,
  // not silently discard ?video=<id> and show the previous local clip.
  useEffect(() => {
    const videoId = new URLSearchParams(location.search).get('video');
    if (!active || !ownerId || !videoId) return;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(videoId)) {
      setError('The saved-video link is invalid.');
      return;
    }
    let alive = true;
    const request = ++uploadGenerationRef.current;
    setCloudPlaybackLoading(true);
    setUnavailableOriginal(null);
    setError('');
    void (async () => {
      const { data, error: queryError } = await supabase.from('video_assets')
        .select('id,filename,file_size,metadata,storage_path,storage_provider,uploaded_by')
        .eq('id',videoId).eq('uploaded_by',ownerId).maybeSingle();
      if (queryError) throw queryError;
      if (!data) throw Error('Saved video not found in your account.');

      if (!canReanalyzeStoredVideo(data)) {
        // Analysis metadata does not contain video pixels. The only automatic
        // recovery permitted is an opted-in local original matching both its
        // filename and exact byte length. Never play a different local file.
        let retained: Awaited<ReturnType<typeof localAnalysisStorage.loadVideo>>;
        try {
          if (keepsVideo(ownerId)) {
            retained = await localAnalysisStorage.loadVideo(ownerId);
          }
        } catch (error) {
          console.warn('Retained video is inaccessible; choose the original file:', error);
        }
        if (!alive || request !== uploadGenerationRef.current || !activeRef.current) return;
        if (retained && savedLocalMatchesArchive(data, retained)) {
          const file = retained.file instanceof File ? retained.file :
            new File([retained.file], retained.name, {
              type: retained.file.type || 'video/mp4',
            });
          videoRef.current?.pause();
          stopWebcam();
          currentFileRef.current = file;
          attachVideo(file, retained.name);
          setStorage('saved');
          setUnavailableOriginal(null);
          setError('The cloud original was not uploaded. Opened the matching video retained on this device instead.');
          setCloudPlaybackLoading(false);
          // The cloud query no longer represents the source being played.
          // Remove it so a re-render cannot retry the missing B2 object.
          navigate({
            pathname: location.pathname,
            search: qualityEnabled ? '?quality=1' : '',
          }, { replace: true });
          return;
        }
        // Do not leave an unrelated previously opened video visible behind
        // a "cloud original missing" notice. Preserve retained files in
        // IndexedDB; clear only the currently displayed media source.
        videoRef.current?.pause();
        stopWebcam();
        resetTracks();
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
        currentFileRef.current = null;
        setUrl('');
        setReadyVideo(false);
        setPlaying(false);
        setCloudPlaybackActive(false);
        setFilename(data.filename);
        setUnavailableOriginal(data.filename);
        // Show a usable file-picker action, not a dead-end backend exception.
        setError('');
        return;
      }
      const videoUrl = await storageProviderFor(data).getVideoUrl({
        id:data.id, storage_path:data.storage_path
      });
      if (!alive || request !== uploadGenerationRef.current || !activeRef.current) return;
      videoRef.current?.pause();
      stopWebcam();
      resetTracks();
      trackerRef.current.startIdsAt(1);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
      currentFileRef.current = null;
      setCloudPlaybackActive(true);
      setUnavailableOriginal(null);
      setStorage('not-saved');
      setFilename(data.filename);
        setReadyVideo(false);
      setPlaying(false);
      setDuration(0);
      setPosition(0);
      setAnalyzedFrames(0);
      setDetectionCount(null);
        setUrl(videoUrl);
      activeRunRef.current = 'b2:' + crypto.randomUUID();
      activityLedger.begin(ownerId, activeRunRef.current, data.filename, 'uploaded-video');
    })().catch(error => {
      if (alive && request === uploadGenerationRef.current) {
        setUnavailableOriginal(null);
        setError('Could not open the cloud video. The signed link or storage connection may be unavailable: ' +
          (error instanceof Error ? error.message : String(error)) +
          '. You can choose the original file above and analyze it locally.');
      }
    }).finally(() => {
      if (alive) setCloudPlaybackLoading(false);
    });
    return () => { alive = false; };
  }, [location.search, location.pathname, active, ownerId, resetTracks, attachVideo, navigate, qualityEnabled]);

  // This cleanup must be unconditional. The saved-video restoration effect
  // above can return early when local retention is disabled or a stream is
  // selected; previously that skipped camera/worker teardown on unmount.
  useEffect(() => () => {
    uploadGenerationRef.current += 1;
    clearInFlight();
    if (initTimeoutRef.current !== null) clearTimeout(initTimeoutRef.current);
    initTimeoutRef.current = null;
    workerRef.current?.terminate();
    workerRef.current = null;
    readyRef.current = false;
    firstFrameResolveRef.current?.();
    firstFrameResolveRef.current = null;
    webcamRef.current?.getTracks().forEach(track => track.stop());
    webcamRef.current = null;
    cloudUnsubscribeRef.current?.();
    cloudUnsubscribeRef.current = null;
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, [clearInFlight]);

  // Keep the initialized ONNX worker alive while this analysis workspace is
  // mounted, even when its current video is closed. The prior url='' effect
  // terminated it on every source change, forcing a fresh 36 MB model download.
  // resetTracks() already clears per-video tracking state; the unconditional
  // unmount cleanup above still terminates the worker on navigation/sign-out.

  const acceptFile = async (file: File) => {
    if (!/\.(mp4|m4v|webm|mov|mkv)$/i.test(file.name) && !file.type.startsWith('video/')) {
      setError('Choose a valid video file. H.264 MP4 provides the broadest Edge compatibility.');
      return;
    }
    uploadGenerationRef.current += 1;
    setUnavailableOriginal(null);
    // A file deliberately chosen in response to an archive-recovery link is
    // a NEW local analysis, not a remotely stored video or the old session.
    if (['video', 'local'].some(key => new URLSearchParams(location.search).has(key))) {
      navigate({
        pathname: location.pathname,
        search: qualityEnabled ? '?quality=1' : '',
      }, { replace: true });
    }
    stopWebcam();
    setStreamHealth('idle');
    currentFileRef.current = file;
    cloudUnsubscribeRef.current?.();
    cloudUnsubscribeRef.current = null;
    cloudUploadIdRef.current = null;
    setCloudUpload(null);
    setCloudError('');
    setCloudStarting(false);
    const generation = uploadGenerationRef.current;
    attachVideo(file, file.name);
    const runId = activeRunRef.current;
    if (ownerId) setVideoClosed(ownerId, false);
    const shouldSave = ownerId && keepsVideo(ownerId);
    setStorage(shouldSave ? 'saving' : 'not-saved');
    persistenceQueueRef.current = persistenceQueueRef.current.catch(() => {}).then(async () => {
      if (generation !== uploadGenerationRef.current) return;
      if (!shouldSave) {
        await localAnalysisStorage.clearVideo(ownerId ?? undefined);
      } else {
        // Real opt-in file snapshot, not a revocable Edge file-system handle.
        await localAnalysisStorage.saveVideo(file, file.name, ownerId ?? undefined, runId);
      }
      if (generation !== uploadGenerationRef.current) return;
      await localAnalysisStorage.clearAnalysis(ownerId ?? undefined);
      await localAnalysisStorage.savePosition(0, ownerId ?? undefined);
      setStorage(shouldSave ? 'saved' : 'not-saved');
    });
    void persistenceQueueRef.current.catch(e => {
      if (generation !== uploadGenerationRef.current) return;
      setStorage('error');
      setError('Local video retention failed (check available browser storage). The video can still play: ' + String(e));
    });
  };

  useEffect(() => {
    if (!ownerId) {
      setCloudAvailability('unconfigured');
      return;
    }
    let cancelled = false;
    setCloudAvailability('checking');
    void isB2UploadConfigured()
      .then(configured => {
        if (cancelled) return;
        setCloudAvailability(configured ? 'configured' : 'unconfigured');
        if (!configured) setCloudUnavailable(true);
      })
      .catch(error => {
        if (cancelled) return;
        console.warn('Cloud backup preflight failed:', error);
        setCloudAvailability('error');
      });
    return () => { cancelled = true; };
  }, [ownerId]);

  const reportCloudUploadFailure = (error: unknown) => {
    const failure = describeCloudVideoFailure(error);
    setCloudError(failure.message);
    if (failure.kind === 'not_configured') {
      setCloudUnavailable(true);
      setCloudAvailability('unconfigured');
    }
  };

  const saveCurrentVideoToB2 = async () => {
    const file = currentFileRef.current;
    if (!file || !ownerId || cloudStarting || cloudUnavailable ||
        cloudAvailability !== 'configured' || cloudUploadIdRef.current) return;
    setCloudStarting(true);
    setCloudError('');
    const request = uploadGenerationRef.current;
    const analysisRunId = activeRunRef.current;
    try {
      if (uploadStorageProvider().id !== 'b2') {
        throw new Error('Cloud video saving is restricted to Backblaze B2.');
      }
      // Recheck before creating a video_assets row: server configuration
      // might have changed since this page was opened.
      if (!await isB2UploadConfigured()) {
        setCloudAvailability('unconfigured');
        throw new Error('Video storage is not configured on the server.');
      }
      // The existing UploadManager writes a metadata row and uses the
      // authenticated B2 signing function. File bytes go directly to B2.
      // No upload occurs unless the user clicks this button.
      if (request !== uploadGenerationRef.current) return;
      const { videoId } = await uploadManager.startUpload(file, undefined, { keepPreview: false, analysisRunId });
      if (request !== uploadGenerationRef.current) return;
      cloudUploadIdRef.current = videoId;
      cloudUnsubscribeRef.current?.();
      cloudUnsubscribeRef.current = uploadManager.subscribe(videoId, upload => {
        setCloudUpload(upload);
        if (upload.status === 'failed') reportCloudUploadFailure(upload.error || 'B2 upload failed.');
      });
    } catch (error) {
      if (request === uploadGenerationRef.current) reportCloudUploadFailure(error);
    } finally {
      setCloudStarting(false);
    }
  };

  const chooseVideo = () => {
    // Do not depend on revocable FileSystemFileHandle permissions.
    // A user-picked File can be copied to IndexedDB only when opted in.
    inputRef.current?.click();
  };

  const reopenSavedVideo = async () => {
    if (!ownerId) return;
    const request = ++uploadGenerationRef.current;
    try {
      const [saved, savedPosition] = await Promise.all([
        localAnalysisStorage.loadVideo(ownerId),
        localAnalysisStorage.loadPosition(ownerId),
      ]);
      if (request !== uploadGenerationRef.current || !activeRef.current) return;
      if (!saved) {
        setError('The previous file cannot be reopened automatically. Choose the original again; with local retention enabled, VisionGuard now stores a real file copy instead of an expiring file permission.');
        return;
      }
      await activityLedger.load(ownerId);
      if (request !== uploadGenerationRef.current || !activeRef.current) return;
      videoRef.current?.pause();
      stopWebcam();
      setStreamHealth('idle');
      const file = saved.file instanceof File
        ? saved.file : new File([saved.file], saved.name, { type: saved.file.type || 'video/mp4' });
      currentFileRef.current = file;
      setVideoClosed(ownerId, false);
      attachVideo(file, saved.name, savedPosition,
        saved.runId || localStorage.getItem('visionguard:video-run:' + ownerId) || undefined);
      setStorage('saved');
    } catch (error) {
      if (request !== uploadGenerationRef.current || !activeRef.current) return;
      setError(error instanceof ExpiredLocalVideoPermissionError ? error.message :
        'Cannot reopen saved video. Choose the original file again: ' +
          (error instanceof Error ? error.message : String(error)));
    }
  };

  const removeVideo = () => {
    // Closing a source releases playback and capture resources. Retained
    // originals stay available until the user disables local retention.
    const localFile = currentFileRef.current;
    const video = videoRef.current;
    if (localFile && ownerId) setVideoClosed(ownerId, true);
    if (localFile && ownerId && saveVideo && video && Number.isFinite(video.currentTime)) {
      const position = video.currentTime;
      persistenceQueueRef.current = persistenceQueueRef.current.catch(() => {}).then(() =>
        localAnalysisStorage.savePosition(position, ownerId));
      void persistenceQueueRef.current.catch(error => setError('Could not save playback position: ' + String(error)));
    }
    video?.pause();
    if (ownerId && activeRunRef.current) void activityLedger.flush(ownerId).catch(console.warn);
    uploadGenerationRef.current += 1;
    resetTracks();
    firstFrameResolveRef.current?.();
    firstFrameResolveRef.current = null;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setUrl('');
    setFilename('');
    setReadyVideo(false);
    setPlaying(false);
    setCloudPlaybackActive(false);
    stopWebcam();
    setStreamHealth('idle');
    currentFileRef.current = null;
    cloudUnsubscribeRef.current?.();
    cloudUnsubscribeRef.current = null;
    cloudUploadIdRef.current = null;
    setCloudUpload(null);
    setCloudError('');
    activeRunRef.current = '';
    setStorage(current => current === 'saved' && saveVideo ? current : 'idle');
    setPosition(0);
    setDuration(0);
    setError('');

  };

  // The app shell remains visible while Live Analysis is hidden. Keep a
  // persistent, accessible stop-sharing button whenever tab capture is live.
  stopCaptureActionRef.current = () => {
    if (captureKindRef.current === 'tab') removeVideo();
  };
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('visionguard:tab-capture-status', {
      detail: { active: tabCaptureActive }
    }));
    return () => {
      window.dispatchEvent(new CustomEvent('visionguard:tab-capture-status', {
        detail: { active: false }
      }));
    };
  }, [tabCaptureActive]);
  useEffect(() => {
    const stop = () => stopCaptureActionRef.current();
    window.addEventListener('visionguard:stop-tab-capture', stop);
    return () => window.removeEventListener('visionguard:stop-tab-capture', stop);
  }, []);

  useEffect(() => {
    if (!webcamActive && !tabCaptureActive) return;
    const camera = webcamRef.current;
    const video = videoRef.current;
    if (!camera || !video) return;
    video.srcObject = camera;
    void video.play().catch(() => {
      setError('The browser could not start the live preview. Reopen the source to retry.');
    });
    return () => {
      if (video.srcObject === camera) video.srcObject = null;
    };
  }, [webcamActive, tabCaptureActive, url]);

  useEffect(() => {
    if (!tabCaptureActive || readyVideo || !active) return;
    const timeout = window.setTimeout(() => {
      const video = videoRef.current;
      if (captureKindRef.current !== 'tab' || !webcamRef.current ||
          (video && video.readyState >= 2)) return;
      setStreamHealth('buffering');
      setError('Sharing is approved, but no video frames have arrived. Confirm the YouTube video is playing in the selected tab; if necessary, stop and share the tab again.');
    }, 12_000);
    return () => window.clearTimeout(timeout);
  }, [tabCaptureActive, readyVideo, active]);

  useEffect(() => {
    if (!(tabCaptureActive || webcamActive) || !active) return;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (video && isStreamStalled(
        performance.now(), lastPresentedAtRef.current,
        { paused: video.paused, ended: video.ended, seeking: video.seeking },
        STREAM_STALL_MS
      )) {
        captureStalledRef.current = true;
        setStreamHealth('buffering');
      }
    }, 2_000);
    return () => window.clearInterval(timer);
  }, [tabCaptureActive, webcamActive, active]);

  useEffect(() => {
    if (active) {
      if (captureKindRef.current === 'tab' && webcamRef.current && videoRef.current?.paused) {
        void videoRef.current.play().catch(() => {});
      }
      return;
    }
    const video = videoRef.current;
    const wasCapturing = !!webcamRef.current;
    if (wasCapturing && keepCaptureAcrossPages(captureKindRef.current, keepTabConnected)) {
      // Capture stays connected, but AI inference is suspended off this route.
      if (ownerId) void activityLedger.flush(ownerId).catch(console.warn);
      return;
    }
    video?.pause();
    if (wasCapturing) {
      // Camera and user-approved tab capture are released on navigation.
      stopWebcam();
      setUrl('');
      setStreamHealth('idle');
      resetTracks();
    }
    // Never overwrite a saved file's position with a now-closed camera or
    // YouTube tab capture timestamp.
    if (video && !wasCapturing && currentFileRef.current && ownerId &&
        Number.isFinite(video.currentTime)) {
      void localAnalysisStorage.savePosition(video.currentTime, ownerId).catch(() => {});
    }
  }, [active, keepTabConnected, ownerId, resetTracks]);

  useEffect(() => {
    const onVisibility = () => {
      const video = videoRef.current;
      if (!document.hidden && video && captureKindRef.current === 'tab' && webcamRef.current) {
        // Some browsers suspend the muted local preview while another tab is
        // focused. Sharing permission remains intact; resume the preview
        // when the user returns rather than leaving an empty analysis panel.
        // Returning to the tab is not evidence that the shared video
        // delivered a fresh decoded frame. Keep overlays hidden until it does.
        if (shouldResumeSharedTab(captureKindRef.current, document.hidden, video.paused)) {
          void video.play().catch(() => {
            setError('The browser paused the shared preview. Use Change source to reopen the tab.');
          });
        }
        return;
      }
      if (document.hidden && video) {
        const account = (demo ? undefined : useAuthStore.getState().user?.id);
        if (account) void activityLedger.flush(account).catch(console.warn);
        const policy = hiddenPagePolicy(captureKindRef.current);
        // The browser often focuses YouTube after sharing. Tab captures must
        // remain active; only device cameras are stopped when the app hides.
        if (!policy.pauseMedia) return;
        video.pause();
        if (policy.releaseCapture && webcamRef.current) {
          // Unlike a shared tab, the device camera is released on hide.
          stopWebcam();
          setUrl('');
          setStreamHealth('idle');
          resetTracks();
        } else if (account && !!urlRef.current) {
          // Cloud B2 playback should not overwrite the saved position of a
          // different video retained locally for this account.
          void localAnalysisStorage.savePosition(video.currentTime, account).catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [demo]);

  const changeSaveVideo = (checked: boolean) => {
    if (!ownerId) return;
    setSaveVideo(checked);
    localStorage.setItem('visionguard:save-video:' + ownerId, checked ? 'yes' : 'no');
    const file = currentFileRef.current;
    const runId = activeRunRef.current;
    setStorage(checked && file ? 'saving' : 'not-saved');
    persistenceQueueRef.current = persistenceQueueRef.current.catch(() => {}).then(async () => {
      if (!checked) {
        await localAnalysisStorage.clearVideo(ownerId);
        await localAnalysisStorage.clearPosition(ownerId);
        localStorage.removeItem('visionguard:video-run:' + ownerId);
      } else if (file) {
        await localAnalysisStorage.saveVideo(file, file.name, ownerId, runId);
      }
    });
    void persistenceQueueRef.current.then(() => setStorage(checked && file ? 'saved' : 'not-saved'))
      .catch(e => { setStorage('error'); setError('Could not save video locally: ' + String(e)); });
  };

  // Video advances at native speed. Grayscale visual tracking updates between
  // sparse YOLO observations, so slow WASM results are applied to the CURRENT
  // image instead of disappearing before they can be rendered.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;
    let stopped = false;
    let presentedId: number | null = null;
    let fallbackId: number | null = null;

    const maybeInfer = (mediaTime: number) => {
      if (stopped || !activeRef.current || analysisPausedRef.current) return;
      if (webcamRef.current && !video.paused && !video.ended && video.readyState >= 2) {
        const now = performance.now();
        const discontinuity = isLiveFrameDiscontinuity(
          lastDecodedMediaTimeRef.current, mediaTime, lastPresentedAtRef.current, now
        );
        if (discontinuity) {
          generationRef.current += 1;
          trackerRef.current.reset();
          viewRef.current.clear();
          resultsRef.current = 0;
          grayRef.current = null;
          autoIncidentDetectorRef.current.reset();
          lastEstimateSaveAtRef.current = -Infinity;
          lastCapturedTimeRef.current = -Infinity;
          workerRef.current?.postMessage({ type: 'reset' });
        }
        if (discontinuity || hasAdvancedVideoFrame(lastDecodedMediaTimeRef.current, mediaTime)) {
          lastDecodedMediaTimeRef.current = mediaTime;
          lastPresentedAtRef.current = now;
          captureStalledRef.current = false;
          setStreamHealth('playing');
        }
      }
      if (captureErrorRef.current) return;
      if (stopped || !activeRef.current ||
          !video.videoWidth || !video.videoHeight || video.paused || video.seeking ||
          video.ended || video.readyState < 2 || !Number.isFinite(mediaTime)) return;

      const canInfer = readyRef.current && !busyRef.current &&
        mediaTime - lastCapturedTimeRef.current >= MIN_CAPTURE_INTERVAL;
      try {
        // A cut or a different view: forget the vehicles of the old one.
        const previous = grayRef.current;
        if (readyRef.current && (!previous || Math.abs(mediaTime - previous.time) >= .2)) {
          const current = takeGrayFrame(video, mediaTime, grayCanvasRef.current ??= document.createElement('canvas'));
          if (current && previous && abruptSceneChange(previous, current)) {
            generationRef.current++;
            workerRef.current?.postMessage({ type: 'reset' });
            trackerRef.current.reset();
            viewRef.current.clear();
            resultsRef.current = 0;
            autoIncidentDetectorRef.current.reset();
          }
          grayRef.current = current;
        }
        if (resultsRef.current && showBoxesRef.current) {
          viewRef.current.push(video, video.videoWidth, video.videoHeight, mediaTime,
            document.fullscreenElement ? 1280 : 960);
        }
      } catch (e) {
        captureErrorRef.current = true;
        setError('Video playback works, but the browser cannot read frames for detection. ' +
          'The stream must allow cross-origin image access (CORS). Details: ' + String(e));
        if (webcamRef.current) setStreamHealth('error');
      }
      if (!canInfer || captureErrorRef.current) return;
      lastCapturedTimeRef.current = mediaTime;
      const worker = workerRef.current;
      if (!worker) return;
      busyRef.current = true;
      const generation = generationRef.current;
      const requestId = ++messageIdRef.current;
      inFlightIdRef.current = requestId;
      const sourceWidth = video.videoWidth;
      const sourceHeight = video.videoHeight;
      const detail=trafficDetailDue(providerRef.current,primaryInferenceMsRef.current,requestId,false);
      detailRequestedRef.current=detail;
      void captureInferenceBitmap(video, detail ? 1280 : MAX_CAPTURE_WIDTH).then(bitmap => {
        if (stopped || generation !== generationRef.current || video.seeking ||
            !activeRef.current || video.paused || workerRef.current !== worker) {
          bitmap.close();
          if (inFlightIdRef.current === requestId) clearInFlight();
          return;
        }
        inFlightTimeoutRef.current = window.setTimeout(() => {
          if (inFlightIdRef.current !== requestId) return;
          clearInFlight();
          worker.terminate();
          if (workerRef.current === worker) workerRef.current = null;
          readyRef.current = false;
          setDetector('error');
          resultsRef.current = 0;
          setError('Detector stalled for 20 seconds. Playback continues; use Retry detector.');
        }, WORKER_TIMEOUT_MS);
        try {
          worker.postMessage({
            type: 'frame', bitmap, requestId, generation, mediaTime, sourceWidth, sourceHeight,
            diagnostics: qualityEnabledRef.current, detail
          }, [bitmap]);
        } catch (error) {
          bitmap.close();
          throw error;
        }
      }).catch(error => {
        if (inFlightIdRef.current !== requestId) return;
        clearInFlight();
        captureErrorRef.current = true;
        setError('Could not capture a decoded video frame for AI: ' + String(error));
        if (webcamRef.current) setStreamHealth('error');
      });
    };

    const schedule = () => {
      if (stopped) return;
      if (typeof video.requestVideoFrameCallback === 'function') {
        presentedId = video.requestVideoFrameCallback((_, metadata) => {
          presentedMediaTimeRef.current = metadata.mediaTime;
          maybeInfer(metadata.mediaTime);
          schedule();
        });
      } else {
        fallbackId = requestAnimationFrame(() => {
          presentedMediaTimeRef.current = video.currentTime;
          maybeInfer(video.currentTime);
          schedule();
        });
      }
    };
    schedule();
    return () => {
      stopped = true;
      if (presentedId !== null) video.cancelVideoFrameCallback(presentedId);
      if (fallbackId !== null) cancelAnimationFrame(fallbackId);
    };
  // Rebind callbacks when the media element is recreated for a HLS retry or
  // a different saved source with the same URL. Otherwise AI continues
  // sampling an orphaned video node while the new video plays untracked.
  }, [url, webcamActive, tabCaptureActive, clearInFlight]);

  // Paint the held frame together with the boxes that belong to it.
  useEffect(() => {
    // Keep live capture mounted across routes, but don't paint invisible video.
    if (!active) return;
    let animation = 0;
    let lastPaint = 0;
    let lastUI = 0;
    let lastSaved = 0;
    let lastPerformance = 0;
    let pausedFrame: { pointer: typeof pointerRef.current; time: number; observation: Observation | null; version: number; width: number; height: number; dpr: number } | null = null;
    let playbackSample: { time: number; frames: number } | null = null;
    const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const render = (time: number) => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const paintInterval = analysisPaintIntervalMs(window.innerWidth, coarsePointer);
      if (video && canvas && activeRef.current && !document.hidden &&
          shouldPaintAnalysisFrame(time, lastPaint, paintInterval)) {
        lastPaint = time;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const staticFrame = video.paused && !video.seeking && !captureKindRef.current;
        const reviewing = staticFrame && inspectFrames && inspection?.time === video.currentTime;
        const observation = reviewing ? inspection : null;
        const version = resultsRef.current;
        if (staticFrame && pausedFrame?.time === video.currentTime && pausedFrame.observation === observation && pausedFrame.version === version && pausedFrame.pointer === pointerRef.current &&
            pausedFrame.width === width && pausedFrame.height === height && pausedFrame.dpr === dpr) {
          animation = requestAnimationFrame(render);
          return;
        }
        if (!staticFrame) pausedFrame = null;
        const imageWidth = Math.round(width * dpr);
        const imageHeight = Math.round(height * dpr);
        if (imageWidth && imageHeight && (canvas.width !== imageWidth || canvas.height !== imageHeight)) {
          canvas.width = imageWidth;
          canvas.height = imageHeight;
        }
        const context = canvas.getContext('2d');
        let visibleTracks: PersistentTrack[] = [];
        let drawnTime: number | null = null;
        let overlayAgeMs: number | null = null;
        if (context) {
          context.clearRect(0, 0, canvas.width, canvas.height);
          if ((observation || version) && video.videoWidth && video.videoHeight &&
              !video.seeking && !video.ended &&
              shouldPaintLiveOverlay(
                captureKindRef.current, time, lastPresentedAtRef.current,
                { paused: video.paused, ended: video.ended, seeking: video.seeking },
                captureStalledRef.current
              )) {
            const frameWidth = video.videoWidth;
            const frameHeight = video.videoHeight;
            const displayedTime = displayedVideoMediaTime(
              video.currentTime, presentedMediaTimeRef.current, video.paused, video.seeking
            );
            const held = !staticFrame && !video.paused && showBoxes ? viewRef.current.frame(displayedTime) : undefined;
            if (held) {
              const fit = Math.min(canvas.width / frameWidth, canvas.height / frameHeight);
              context.fillStyle = '#000';
              context.fillRect(0, 0, canvas.width, canvas.height);
              context.drawImage(held.canvas, (canvas.width - frameWidth * fit) / 2,
                (canvas.height - frameHeight * fit) / 2, frameWidth * fit, frameHeight * fit);
            }
            drawnTime = held?.time ?? displayedTime;
            const tracks = observation ? asVehicles(observation.tracks, observation.time) :
              asVehicles(trackerRef.current.boxesAt(drawnTime), drawnTime);
            visibleTracks = paintLiveOverlay(context, tracks,
              { width: frameWidth, height: frameHeight }, { width, height, dpr },
              labelAnchorsRef.current, time, { boxes: showBoxes, labels: showLabels, inspection: reviewing, pointer: pointerRef.current });
            if (showBoxes && visibleTracks.length) overlayAgeMs = Math.round(Math.max(0, displayedTime - drawnTime) * 1000);
          }
        }
        // Include empty video frames as well as tracked ones: these are vital
        // for measuring false positives and ghost boxes after scene exits.
        if (qualityEnabledRef.current && currentFileRef.current && readyRef.current &&
            video.videoWidth > 0 && video.videoHeight > 0 &&
            !video.paused && !video.ended && !video.seeking) {
          appendQualityFrame(qualityFramesRef.current,
            drawnTime ?? video.currentTime,
            video.videoWidth, video.videoHeight, visibleTracks, overlayAgeMs, showBoxes,
            {tracked: visibleTracks, projected: visibleTracks});
        }
        if (time - lastUI > 250) {
          lastUI = time;
          if (staticFrame) pausedFrame = { pointer: pointerRef.current, time: video.currentTime, observation, version, width, height, dpr };
          setPosition(video.currentTime);
          const observed = visibleTracks.filter(track => !track.provisional);
          setVehicles(observed);
          if (paintCountRef.current !== observed.length) {
            paintCountRef.current = observed.length;
            setVisibleCount(observed.length);
          }
        }
        if (time - lastPerformance >= 1000 && qualityEnabledRef.current) {
          lastPerformance = time;
          const quality = video.getVideoPlaybackQuality?.();
          const renderedFrames = quality ? quality.totalVideoFrames - quality.droppedVideoFrames : null;
          const playbackFps = renderedFrames !== null && playbackSample && renderedFrames >= playbackSample.frames && !video.paused
            ? (renderedFrames - playbackSample.frames) * 1000 / (time - playbackSample.time) : null;
          playbackSample = renderedFrames !== null ? { time, frames: renderedFrames } : null;
          const completions = completionTimesRef.current.filter(at => time - at <= 3500);
          const interval = (completions.at(-1) ?? 0) - (completions[0] ?? 0);
          const inferenceFps = completions.length > 1 && interval > 0 && !video.paused
            ? (completions.length - 1) * 1000 / interval : null;
          setPerformanceStats({ playbackFps, inferenceFps, overlayAgeMs });
        }
        if (urlRef.current && time - lastSaved > 2000 && !video.paused && Number.isFinite(video.currentTime)) {
          lastSaved = time;
          const account = (demo ? undefined : useAuthStore.getState().user?.id);
          if (account) void localAnalysisStorage.savePosition(video.currentTime, account).catch(() => {});
        }
      }
      animation = requestAnimationFrame(render);
    };
    animation = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animation);
  }, [active, showBoxes, showLabels, url, inspection, inspectFrames, demo]);

  function openSources() {
    setError('');
    setSourcesOpen(true);
  }

  function closeSource() {
    removeVideo();
    if (['video', 'local'].some(key => new URLSearchParams(location.search).has(key))) {
      navigate({ pathname: location.pathname, search: qualityEnabled ? '?quality=1' : '' }, { replace: true });
    }
  }

  function useSample() {
    if (sampleActive) {
      setSourcesOpen(false);
      seek(0);
      void videoRef.current?.play().catch(() => setError('Could not replay the sample.'));
      return;
    }
    // Preserve any explicitly retained user original. The bundled sample has
    // its own session and never enters the original-video storage workflow.
    removeVideo();
    setSourcesOpen(false);
    setUnavailableOriginal(null);
    if (['video', 'local'].some(key => new URLSearchParams(location.search).has(key))) {
      navigate({ pathname: location.pathname, search: qualityEnabled ? '?quality=1' : '' }, { replace: true });
    }
    attachVideo(SAMPLE_URL, SAMPLE_NAME);
  }

  useEffect(() => { if (demo) attachVideo(SAMPLE_URL, SAMPLE_NAME); }, [demo, attachVideo]);

  function syncReviewRate(rate: number) {
    if (!Number.isFinite(rate) || rate <= 0) return;
    if (qualityRateRef.current !== rate) {
      qualityFramesRef.current = [];
      qualityInferencesRef.current = [];
      qualityRateRef.current = rate;
    }
    setReviewRate(rate);
  }

  function changeReviewRate(rate: number) {
    const video = videoRef.current;
    if (!video || captureKindRef.current) return;
    try {
      video.playbackRate = rate;
      syncReviewRate(video.playbackRate);
    } catch {
      setError('Your browser does not support this playback speed.');
    }
  }

  function seek(seconds: number) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    video.currentTime = Math.min(video.duration, Math.max(0, seconds));
    setPosition(video.currentTime);
  }

  function toggleAnalysisPause() {
    const paused = !analysisPausedRef.current;
    analysisPausedRef.current = paused;
    setAnalysisPaused(paused);
    resetTracks();
    if (paused && ownerId) void activityLedger.flush(ownerId).catch(console.warn);
  }

  return (
    <div className="vg-page vg-analyze-page">
      <header className="vg-page-header vg-analysis-header">
        <div className="vg-analysis-heading">
          <h1>Live analysis</h1>
          {demo && <p className="vg-demo-note">Sample footage, analysed on your device. Nothing is saved.</p>}
        </div>
        <div className="vg-analysis-tools">
          <ModelPicker/>
          <label className="vg-switch"><input type="checkbox" checked={showBoxes} onChange={event => {
            if (qualityEnabledRef.current) {
              // Hidden boxes must never look like a detector failure in a trace.
              qualityFramesRef.current = [];
              qualityInferencesRef.current = [];
            }
            setShowBoxes(event.target.checked);
          }}/> Boxes</label>
          <label className="vg-switch"><input type="checkbox" checked={showLabels} disabled={!showBoxes} onChange={event => setShowLabels(event.target.checked)}/> Labels</label>
          {tabCaptureActive && <label className="vg-switch">
            <input type="checkbox" checked={keepTabConnected} onChange={event => {
              const enabled = event.target.checked;
              setKeepTabConnected(enabled);
              if (ownerId) localStorage.setItem('visionguard:keep-tab-on-navigation:' + ownerId, enabled ? 'yes' : 'no');
            }}/> Keep sharing on other pages
          </label>}
          {qualityEnabled && !!currentFileRef.current && !!qualityFramesRef.current.length &&
            <button type="button" onClick={downloadQualityTrace} className="vg-secondary">
              Download QA trace ({qualityFramesRef.current.length})
            </button>}
        </div>
      </header>

      <input ref={inputRef} type="file" accept="video/*,.mp4,.webm,.mov,.mkv" className="hidden"
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) void acceptFile(file);
          event.target.value = '';
        }}/>
      {sourcesOpen && <AnalysisSources onDismiss={() => {
        if (cameraStarting || tabCaptureStarting) uploadGenerationRef.current += 1;
        setSourcesOpen(false);
      }} onUpload={() => { flushSync(() => setSourcesOpen(false)); chooseVideo(); }}
        onCamera={() => void startWebcam()} onTab={() => void startTabCapture()} onSample={useSample}
        onRestore={saveVideo ? () => { setSourcesOpen(false); void reopenSavedVideo(); } : undefined}
        cameraStarting={cameraStarting} tabStarting={tabCaptureStarting} error={error}/>}
      {url && !demo && <div className="vg-analysis-sourcebar">
        <span className="vg-active-source" title={filename}><Film size={16} aria-hidden="true"/><strong>{filename}</strong></span>
        <div className="vg-analysis-source-actions">
          {qualityEnabled && !capture && <button type="button" className="vg-secondary vg-inspect-toggle" aria-label="Scan paused frames"
            aria-pressed={inspectFrames} title="Scan paused frames with extra detail"
            onClick={() => {
              if (!inspectFrames) { videoRef.current?.pause(); setShowBoxes(true); }
              else { setInspecting(false); setInspection(null); }
              setInspectFrames(v => !v);
            }}>
            <ScanLine size={16}/><span>Inspect</span></button>}
          <button type="button" className="vg-secondary" onClick={openSources}>Change source</button>
          {!capture && <button type="button" className="vg-secondary" aria-label="Close current source" onClick={closeSource}
            title="Close current video"><X size={17}/></button>}
        </div>
      </div>}

      {cloudPlaybackLoading && <p role="status" className="vg-panel px-4 py-3 text-sm text-slate-600">
        Checking the saved video…
      </p>}
      {unavailableOriginal && !cloudPlaybackLoading && <div role="status"
        className="vg-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-800">Original video not saved to cloud</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            {unavailableOriginal} · Analysis history is saved, but footage was not uploaded.
            Choose the original file on this device to analyze it again.
          </p>
        </div>
        <button type="button" onClick={() => void chooseVideo()}
          className="vg-primary"><Upload size={15}/> Choose original video</button>
      </div>}
      {error && !sourcesOpen && <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <AlertTriangle size={18} className="shrink-0" /><span>{error}</span>
      </div>}

      <div className="vg-analysis-grid">
      <section id="vg-analysis-player" className="vg-panel vg-analysis-player-card overflow-hidden" aria-label="Video analysis player" data-detector={detector}>
        <CompositePlayer frameRef={playerRef} videoRef={videoRef} source={url} capture={capture}
          ready={readyVideo} playing={playing} analysisPaused={analysisPaused} position={position} duration={duration}
          rate={reviewRate} fullscreen={isFullscreen} onFullscreen={() => void toggleFullscreen()}
          onSeek={seek} onRateChange={changeReviewRate} onPauseAnalysis={toggleAnalysisPause} onStop={removeVideo} onError={setError}>
          {url ? (
            <>
              <video key={tabCaptureActive ? 'shared-browser-tab' : webcamActive ? 'browser-camera' : 'uploaded-file'}
                ref={videoRef} src={tabCaptureActive || webcamActive ? undefined : url}
                crossOrigin={cloudPlaybackActive ? 'anonymous' : undefined}
                autoPlay muted playsInline preload="auto" loop={demo}
                onPointerMove={event => {
                  const canvas = canvasRef.current;
                  if (!canvas) return;
                  const rect = canvas.getBoundingClientRect();
                  pointerRef.current = {x:(event.clientX - rect.left)*canvas.clientWidth/rect.width,
                    y:(event.clientY - rect.top)*canvas.clientHeight/rect.height};
                }}
                onPointerLeave={() => { pointerRef.current = null; }}
                className="h-full w-full object-contain"
                onLoadedMetadata={event => {
                  setDuration(event.currentTarget.duration);
                  event.currentTarget.playbackRate = 1;
                  setReviewRate(1);
                  qualityRateRef.current = 1;
                }}
                onLoadedData={event => {
                  setReadyVideo(true);
                  setError(previous => previous.startsWith('Sharing is approved, but no video frames')
                    ? '' : previous);
                  firstFrameResolveRef.current?.();
                  firstFrameResolveRef.current = null;
                  if (restoreTimeRef.current > 0) {
                    const t = restoreTimeRef.current;
                    restoreTimeRef.current = 0;
                    const v = event.currentTarget;
                    if (Number.isFinite(v.duration)) v.currentTime = Math.min(t, Math.max(0, v.duration - 0.05));
                  }
                  startDetector();
                }}
                onRateChange={event => syncReviewRate(event.currentTarget.playbackRate)}
                onPlay={() => {
                  setInspection(null);
                  setInspecting(false);
                  setPlaying(true);
                  startDetector();
                }}
                onPlaying={() => {
                  setPlaying(true);
                  if (webcamRef.current) {
                    // onPlaying fires before actual pixels arrive; only
                    // maybeInfer may mark this live feed as playing.
                    setStreamHealth('buffering');
                  }
                }}
                onWaiting={() => {
                  if (webcamRef.current) {
                    captureStalledRef.current = true;
                    setStreamHealth('buffering');
                  }
                }}
                onStalled={() => {
                  if (webcamRef.current) {
                    captureStalledRef.current = true;
                    setStreamHealth('buffering');
                  }
                }}
                onPause={event => {
                  setPlaying(false);
                  setPerformanceStats(previous => ({ ...previous, inferenceFps: null, playbackFps: null }));
                  if (currentFileRef.current && ownerId)
                    void localAnalysisStorage.savePosition(event.currentTarget.currentTime, ownerId).catch(() => {});
                  if (ownerId) void activityLedger.flush(ownerId).catch(console.warn);
                }}
                onResize={() => { if (readyVideo) resetTracks(); }}
                onSeeking={resetTracks}
                onEnded={() => {
                  setPlaying(false);
                  resultsRef.current = 0;
                  viewRef.current.clear();
                  setVisibleCount(0);
                  setVehicles([]);
                  if (ownerId) void activityLedger.flush(ownerId).catch(console.warn);
                }}
                onError={() => {
                  if (webcamRef.current) setStreamHealth('error');
                  firstFrameResolveRef.current?.();
                  firstFrameResolveRef.current = null;
                  setError(webcamRef.current ? 'The shared camera or browser tab was interrupted.'
                    : cloudPlaybackActive
                      ? 'This saved video could not be played in the browser. Check the B2 object, signed URL and cross-origin GET permissions.'
                      : 'The browser cannot decode this video. Try converting it to H.264 MP4.');
                }}
              />
              <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
              {(inspecting || detector === 'downloading' || detector === 'initializing' || streamHealth === 'buffering') &&
                <progress className="vg-inference-loading" aria-label={inspecting ? 'Scanning frame' : streamHealth === 'buffering' ? 'Buffering' :
                  detector === 'downloading' ? 'Loading vehicle detector' : usingCpuFallback ? 'Starting CPU detector' :
                    modelCacheHit ? 'Starting cached detector' : 'Starting detector'}
                  value={detector === 'downloading' && modelProgress?.totalBytes ? modelProgress.receivedBytes / modelProgress.totalBytes : undefined}/>}
            </>
          ) : (
            <div className="vg-player-welcome">
              <div>
                <ScanLine size={30} strokeWidth={1.4} aria-hidden="true"/>
                <h2>Open a traffic scene</h2>
                <p>Start with a recording, live camera or shared browser tab.</p>
                <div>
                  {!demo && <button type="button" onClick={openSources} className="vg-primary"><Upload size={16}/> Choose source</button>}
                  <button type="button" onClick={useSample} className="vg-secondary"><Film size={16}/> Try sample footage</button>
                </div>
              </div>
            </div>
          )}
        </CompositePlayer>
        {shouldShowDetectorRetry(detector, Boolean(url)) &&
          <div className="vg-analysis-recovery-actions">
            <button type="button" onClick={retryDetector} className="vg-secondary"><RefreshCw size={14}/> Retry detector</button>
          </div>}
        {sampleActive && <p className="vg-sample-credit">Sample footage by Kathinka Engels · <a href="https://commons.wikimedia.org/wiki/File:Motorway_A40_-_on_bridge_above_the_traffic.webm">CC BY 4.0</a></p>}
      </section>

      <LiveTelemetry vehicles={inspectFrames && !playing ? inspection?.tracks ?? [] : vehicles}
        sampled={resultsRef.current > 0 || Boolean(inspection)}
        diagnostics={qualityEnabled ? { frames: analyzedFrames, provider, fallbackReason, latency: inferenceMs,
          detections: detectionCount, tracks: visibleCount, ...performanceStats } : undefined}/>
      </div>

      {!demo && <details id="vg-analysis-details" className="vg-analysis-details vg-storage-disclosure">
        <summary className="vg-storage-summary">
          <span className="vg-storage-summary-lead">
            <span className="vg-storage-summary-icon"><HardDrive size={18} aria-hidden="true"/></span>
            <span className="vg-storage-summary-copy">
              <strong>Storage &amp; privacy</strong>
            </span>
          </span>
          <span className="vg-storage-summary-meta">
            {!webcamActive && !tabCaptureActive && !cloudPlaybackActive && !sampleActive &&
              <span className="vg-storage-mini-status">{saveVideo ? 'Local retention on' : 'Local retention off'}</span>}
            {cloudError && <span className="vg-storage-mini-status vg-storage-mini-error" role="alert">Cloud upload issue</span>}
            <span className="vg-storage-manage"><ChevronDown size={16} aria-hidden="true"/></span>
          </span>
        </summary>
        <div className="vg-storage-content">
          <div className="vg-storage-intro">{sampleActive ? 'Sample analysis history is saved to your account.' : 'Choose whether to keep the original video alongside your analysis history.'}</div>
          <div className="vg-storage-grid">
            {!webcamActive && !tabCaptureActive && !cloudPlaybackActive && !sampleActive &&
              <label className="vg-storage-tile vg-storage-device">
                <span className="vg-storage-tile-icon"><HardDrive size={19} aria-hidden="true"/></span>
                <span className="vg-storage-tile-text">
                  <strong>Save on this device</strong>
                  <span>Keep the latest original video for later replay.</span>
                  <span className="vg-storage-tile-status" role="status">
                    {storage === 'saving' ? 'Saving original…' :
                      storage === 'saved' ? 'Original saved locally' :
                      storage === 'error' ? 'Unable to save locally' :
                      saveVideo ? 'Local retention enabled' : 'Local retention disabled'}
                  </span>
                </span>
                <input type="checkbox" checked={saveVideo}
                  onChange={event => changeSaveVideo(event.target.checked)}
                  disabled={!ownerId} className="vg-storage-switch"
                  aria-label="Keep this video on this device" />
              </label>}
            {!webcamActive && !tabCaptureActive && currentFileRef.current && (
              <div className="vg-storage-tile vg-storage-cloud">
                <span className="vg-storage-tile-icon"><Cloud size={19} aria-hidden="true"/></span>
                <div className="vg-storage-tile-text">
                  <div className="vg-storage-cloud-title">
                    <strong>Cloud backup</strong>
                    <span className="vg-storage-cloud-badge" data-status={
                      cloudUnavailable || cloudAvailability === 'unconfigured' ? 'unavailable' :
                      cloudAvailability === 'configured' ? 'ready' : 'pending'
                    }>
                      {cloudUnavailable || cloudAvailability === 'unconfigured' ? 'Unavailable' :
                        cloudAvailability === 'configured' ? 'Available' :
                        cloudAvailability === 'checking' ? 'Checking' : 'Status unknown'}
                    </span>
                  </div>
                  <span>
                    {cloudAvailability === 'unconfigured' || cloudUnavailable ?
                      'Backblaze B2 is not configured. No file was uploaded.' :
                      cloudAvailability === 'error' ?
                      'Cloud availability could not be verified. Uploads are disabled.' :
                      cloudAvailability === 'checking' ?
                      'Checking secure cloud storage…' :
                      'Optional cloud copy. Upload only when you choose to.'}
                  </span>
                  {!cloudUpload && !cloudUnavailable && cloudAvailability === 'configured' &&
                    <button type="button" onClick={() => void saveCurrentVideoToB2()}
                      disabled={cloudStarting} className="vg-storage-upload">
                      <Upload size={15} aria-hidden="true"/>
                      {cloudStarting ? 'Preparing upload…' : 'Upload original to B2'}
                    </button>}
                  {cloudUpload && <div className="vg-storage-progress">
                    <div className="vg-storage-progress-head">
                      <span>{cloudUpload.status === 'uploaded' ? 'Saved to Backblaze B2' :
                        cloudUpload.status === 'failed' ? 'Cloud upload failed' : 'Uploading…'}</span>
                      {cloudUpload.status !== 'failed' && <span>{cloudUpload.progress}%</span>}
                    </div>
                    {cloudUpload.status !== 'failed' && <div className="vg-storage-progress-track">
                      <div style={{ width: Math.max(0, Math.min(100, cloudUpload.progress)) + '%' }} />
                    </div>}
                    {cloudUpload.status === 'uploaded' &&
                      <a href="/app/archive-videos" className="vg-storage-archive">View cloud archive</a>}
                  </div>}
                  {cloudError && <div className="vg-storage-error" role="alert">
                    <p>{cloudError}</p>
                    {(!saveVideo || storage === 'error') && <button type="button"
                      disabled={storage === 'saving'} onClick={() => changeSaveVideo(true)}
                      className="vg-storage-upload"><HardDrive size={15}/> Keep locally instead</button>}
                  </div>}
                </div>
              </div>
            )}
          </div>
          <div className="vg-storage-notice">
            <Info size={17} aria-hidden="true" />
            <p>Speed is shown only for the sample clip, estimated from its lane markings. Other video shows moving or stopped. Flags need your review.
            </p>
          </div>
        </div>
      </details>}
    </div>
  );
}
