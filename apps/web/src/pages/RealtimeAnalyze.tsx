import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { RoadCalibrationControl } from '../components/analysis/RoadCalibrationControl';
import { freshCalibratedSpeed, updateCalibratedSpeed, roadGroundPoint, type RoadCalibration, type CalibratedSpeedHistory } from '../pipeline/tracker/roadCalibration';
import { LiveTelemetry } from '../components/analysis/LiveTelemetry';
import { CompositePlayer } from '../components/analysis/CompositePlayer';
import { AnalysisSources } from '../components/analysis/AnalysisSources';
import '../styles/analysis-workspace.css';
import { AlertTriangle, ChevronDown, Cloud, Film, HardDrive, Info, RefreshCw, ScanLine, SlidersHorizontal, Upload, X } from 'lucide-react';
import { hiddenPagePolicy, shouldResumeSharedTab, keepCaptureAcrossPages } from '../services/captureVisibility';
import { ExpiredLocalVideoPermissionError, localAnalysisStorage } from '../services/localAnalysisStorage';
import { describeCloudVideoFailure } from '../services/cloudVideoFeedback';
import { savedLocalMatchesArchive } from '../services/localVideoRecovery';
import { LiveBoxSmoother } from '../pipeline/rendering/liveBoxSmoother';
import { paintLiveOverlay, type LiveLabelAnchor } from '../pipeline/rendering/liveOverlay';
import { displayedVideoMediaTime, matchesFrameRequest, shouldStopAfterInferenceErrors } from '../pipeline/worker/frameSync';
import type { DetectorEvent as WorkerEvent } from '../pipeline/worker/detectorProtocol';
import { canReanalyzeStoredVideo } from '../lib/videoAssets';
import { uploadManager, type ActiveUpload } from '../services/uploadManager';
import { isB2UploadConfigured, storageProviderFor, uploadStorageProvider } from '../services/videoStorage';
import { supabase } from '../lib/supabase';
import { activityLedger } from '../services/activityLedger';
import { fastestVisibleEstimate } from '../services/analysisMetrics';
import { captureInferenceBitmap } from '../services/frameCapture';
import { analysisPaintIntervalMs, shouldPaintAnalysisFrame } from '../services/frameBudget';
import { startupTimeoutMs, shouldRetryStartupOnWasm, shouldUseWasmOnRetry, shouldShowDetectorRetry } from '../services/detectorStartupPolicy';
import { appendQualityFrame, appendQualityInference, serializeQualityTrace, type QualityFrame, type QualityInference } from '../services/qualityTrace';
import { AutomaticIncidentDetector } from '../services/automaticIncidentDetector';
import { trafficDetailDue, updatePrimaryInferenceMs } from '../pipeline/detector/detailCadence';
import { resolveDeployedModelUrl } from '../services/modelUrl';
import { hasAdvancedVideoFrame, isLiveFrameDiscontinuity, isStreamStalled, shouldPaintLiveOverlay } from '../services/streamRecovery';
import { useAuthStore } from '../store/auth';
import { monitorBoxes } from '../monitoring/overlay';
import { abruptSceneChange, advanceOpticalTracks, takeGrayFrame, type GrayFrame } from '../pipeline/tracker/opticalTracking';
import { reconcileVehicles, recoverBriefOpticalMisses, updateScreenSpeed, type PersistentTrack, type SpeedHistory } from '../pipeline/tracker/stableVehicles';
import {
  projectLiveTracks, type LiveTrack
} from '../pipeline/tracker/liveProjection';

// A separate, public HTTPS model host (for example R2) avoids Pages' 25 MiB
// per-asset limit. A local model remains convenient during development.
const MODEL_PATH = resolveDeployedModelUrl(import.meta.env.VITE_YOLO_MODEL_URL, import.meta.env.PROD);
const MIN_CAPTURE_INTERVAL = 0.065;
const OPTICAL_INTERVAL = 0.05;
const HISTORY_WINDOW = 3.5;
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

export default function RealtimeAnalyze({ active = true }: { active?: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const qualityEnabled = new URLSearchParams(location.search).get('quality') === '1';
  const qualityEnabledRef = useRef(false);
  qualityEnabledRef.current = qualityEnabled;
  const qualityFramesRef = useRef<QualityFrame[]>([]);
  const qualityInferencesRef = useRef<QualityInference[]>([]);
  const ownerId = useAuthStore(state => state.user?.id ?? null);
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
  const latestRef = useRef<Observation | null>(null);
  const grayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const grayHistoryRef = useRef<GrayFrame[]>([]);
  const flowTracksRef = useRef<PersistentTrack[]>([]);
  const boxSmootherRef = useRef(new LiveBoxSmoother());
  const nextStableIdRef = useRef(1);
  const detectorToStableIdRef = useRef<Map<number, number>>(new Map());
  const [roadCalibration, setRoadCalibration] = useState<RoadCalibration | null>(null);
  const roadCalibrationRef = useRef<RoadCalibration | null>(null);
  const calibratedHistoryRef = useRef(new Map<number, CalibratedSpeedHistory>());
  function changeCalibration(calibration: RoadCalibration | null) {
    roadCalibrationRef.current = calibration;
    setRoadCalibration(calibration);
    calibratedHistoryRef.current.clear();
    speedHistoryRef.current.clear();
    flowTracksRef.current = flowTracksRef.current.map(t => ({...t, speedKmh:null}));
    if (latestRef.current) latestRef.current = {...latestRef.current, tracks:flowTracksRef.current};
    setLiveMaxSpeed(null);
  }
  function estimateTrackSpeed(track: PersistentTrack, time: number, video: HTMLVideoElement): PersistentTrack {
    if (track.provisional || track.isPredicted) return {...track, speedKmh:null};
    const calibration = roadCalibrationRef.current;
    if (calibration) {
      const value = updateCalibratedSpeed(calibratedHistoryRef.current.get(track.id) ?? freshCalibratedSpeed(),
        roadGroundPoint(calibration,track,video.videoWidth,video.videoHeight),time);
      calibratedHistoryRef.current.set(track.id,value);
      return {...track,speedKmh:value.kmh,speedIsEstimate:true};
    }
    const previous = speedHistoryRef.current.get(track.id) ?? {points:[],smoothedKmh:null};
    const last = previous.points.at(-1);
    if (last && time >= last.time && time - last.time < .11 && previous.scaleClass === track.className)
      return {...track,speedKmh:previous.smoothedKmh,speedIsEstimate:true};
    const estimate = updateScreenSpeed(previous,track,time);
    speedHistoryRef.current.set(track.id,estimate.history);
    return {...track,speedKmh:estimate.kmh,speedIsEstimate:true};
  }
  const speedHistoryRef = useRef<Map<number, SpeedHistory>>(new Map());
  const autoIncidentDetectorRef = useRef(new AutomaticIncidentDetector());
  const lastOpticalSampleRef = useRef(-Infinity);
  const lastEstimateSaveAtRef = useRef(-Infinity);
  const persistenceQueueRef = useRef<Promise<void>>(Promise.resolve());
  const firstFrameResolveRef = useRef<(() => void) | null>(null);
  const paintCountRef = useRef(0);
  const classCountsKeyRef = useRef('');
  // One anchor/label format per persistent vehicle ID. No per-frame
  // candidate reshuffling, disappearing speed text or floating labels.
  const labelAnchorsRef = useRef(new Map<number, LiveLabelAnchor>());
  const [enhancedDetail,setEnhancedDetail]=useState(false);
  const detailRef=useRef(false);detailRef.current=enhancedDetail;
  const primaryInferenceMsRef=useRef(Infinity);
  const detailRequestedRef=useRef(false);
  const providerRef=useRef('');
  const [showBoxes, setShowBoxes] = useState(true);
  const showBoxesRef = useRef(true);
  showBoxesRef.current = showBoxes;
  const [showIds, setShowIds] = useState(false);
  const pointerRef = useRef<{x:number; y:number} | null>(null);
  const [showLabels, setShowLabels] = useState(false);
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [visibleClasses, setVisibleClasses] = useState<Record<string, number>>({});
  const completionTimesRef = useRef<number[]>([]);
  const [performanceStats, setPerformanceStats] = useState<{
    playbackFps: number | null; inferenceFps: number | null; overlayAgeMs: number | null;
  }>({ playbackFps: null, inferenceFps: null, overlayAgeMs: null });

  const [url, setUrl] = useState('');
  const [filename, setFilename] = useState('');
  useEffect(() => { changeCalibration(null); }, [url, filename]);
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
  const [liveMaxSpeed, setLiveMaxSpeed] = useState<number | null>(null);
  const [analyzedFrames, setAnalyzedFrames] = useState(0);
  const [detectionCount, setDetectionCount] = useState<number | null>(null);
  const [fallbackReason, setFallbackReason] = useState('');
  const [storage, setStorage] = useState<'idle' | 'saving' | 'saved' | 'error' | 'not-saved'>('idle');
  const [cloudPlaybackActive, setCloudPlaybackActive] = useState(false);
  const [cloudPlaybackLoading, setCloudPlaybackLoading] = useState(false);
  const [unavailableOriginal, setUnavailableOriginal] = useState<string | null>(null);
  const [error, setError] = useState('');
  const sampleActive = url === SAMPLE_URL;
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
    latestRef.current = null;
    captureErrorRef.current = false;
    flowTracksRef.current = [];
    boxSmootherRef.current.clear();
    labelAnchorsRef.current.clear();
    speedHistoryRef.current.clear();
    calibratedHistoryRef.current.clear();
    autoIncidentDetectorRef.current.reset();
    qualityFramesRef.current = []; // A seek/source change invalidates timestamp alignment.
    qualityInferencesRef.current = [];
    detectorToStableIdRef.current.clear();
    // Preserve increasing stable IDs within this run. A seek/reconnect must
    // not reuse #1 for an entirely different vehicle in the saved ledger.
    grayHistoryRef.current = [];
    lastOpticalSampleRef.current = -Infinity;
    lastEstimateSaveAtRef.current = -Infinity;
    lastCapturedTimeRef.current = -Infinity;
    paintCountRef.current = 0;
    classCountsKeyRef.current = '';
    setVisibleCount(0);
    setVisibleClasses({});
    completionTimesRef.current = [];
    setPerformanceStats({ playbackFps: null, inferenceFps: null, overlayAgeMs: null });
    setLiveMaxSpeed(null);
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
        const result = { time: message.mediaTime, tracks: monitorBoxes([], message.detections ?? []) };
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
        const history = grayHistoryRef.current;
        let anchor = -1;
        let closestDistance = Infinity;
        for (let i = 0; i < history.length; i++) {
          const distance = Math.abs(history[i].time - message.mediaTime);
          if (distance < closestDistance) {
            anchor = i;
            closestDistance = distance;
          }
        }
        if (qualityEnabledRef.current && currentFileRef.current && showBoxesRef.current) {
          const displayedTime = displayedVideoMediaTime(
            video.currentTime, presentedMediaTimeRef.current, video.paused, video.seeking
          );
          appendQualityInference(qualityInferencesRef.current, {
            mediaTime: message.mediaTime, inferenceMs: message.inferenceMs,
            resultAgeMs: Number.isFinite(displayedTime) ? Math.max(0, (displayedTime - message.mediaTime) * 1000) : null,
            provider: message.provider, detectionCount: message.detectionCount,
            replayAnchorAvailable: anchor >= 0 && closestDistance <= .14,
            sourceWidth: video.videoWidth, sourceHeight: video.videoHeight,
            preprocessMs: message.preprocessMs, modelRunMs: message.modelRunMs,
            postprocessMs: message.postprocessMs, detections: message.detections ?? null
          });
        }
        if (anchor < 0 || closestDistance > 0.14 || history[history.length-1].time - message.mediaTime > 2.4) {
          // One late inference result must not erase newer optically matched
          // vehicles. Expire genuinely stale overlays as before.
          // Do not clear a currently visible, image-confirmed track merely
          // because an unrelated YOLO result arrived after its history anchor
          // expired. Reuse the SAME age, velocity and edge guards as canvas
          // rendering, so there is no extra ghost-retention policy here.
          const latest = latestRef.current;
          const displayedTime = displayedVideoMediaTime(
            video.currentTime, presentedMediaTimeRef.current, video.paused, video.seeking
          );
          const hasProjectableEvidence = latest !== null &&
            projectLiveTracks(
              latest.tracks, latest.time, displayedTime,
              video.videoWidth, video.videoHeight
            ).length > 0;
          if (!hasProjectableEvidence) {
            flowTracksRef.current = [];
            latestRef.current = null;
          }
          return;
        }
        // Catch delayed YOLO results up to the present video frame. One weak
        // optical sample must not delete the entire vehicle trajectory.
        let corrected: PersistentTrack[] = monitorBoxes(message.tracks, []).map(t => ({
          ...t, lastDetectedAt: message.mediaTime, lastOpticalAt: message.mediaTime,
          speedKmh: null, speedIsEstimate: true
        }));
        for (let i = anchor + 1; i < history.length && corrected.length; i++) {
          const advanced = advanceOpticalTracks(corrected, history[i - 1], history[i]);
          corrected = recoverBriefOpticalMisses(
            corrected, advanced, history[i - 1].time, history[i].time,
            history[i].sourceWidth, history[i].sourceHeight
          );
        }
        const latestTime = history[history.length - 1].time;
        const merged = reconcileVehicles(
          flowTracksRef.current.filter(t => !t.provisional), corrected.filter(t => !t.provisional), latestTime, nextStableIdRef.current,
          detectorToStableIdRef.current, message.mediaTime
        );
        nextStableIdRef.current = merged.nextId;
        const assignments = detectorToStableIdRef.current;
        for (const [sourceId, stableId] of merged.sourceAssignments) {
          assignments.delete(sourceId);
          assignments.set(sourceId, stableId);
        }
        // Worker IDs only recover recent matches. Do not keep every ID for
        // the lifetime of an open-ended traffic capture.
        for (const sourceId of assignments.keys()) {
          if (assignments.size <= 2048) break;
          assignments.delete(sourceId);
        }
        // Real detector-corrected positions also refresh optical speed.
        // Do not derive speed from a prediction-only bridge.
        const updatedIds = new Set(merged.sourceAssignments.values());
        const enriched = merged.tracks.map(track => {
          // An unmatched old track was merely retained; do not pretend YOLO
          // just measured that vehicle's position at the new timestamp.
          if (track.isPredicted || !updatedIds.has(track.id)) return track;
          return estimateTrackSpeed(track, latestTime, video);
        });
        flowTracksRef.current = enriched;
        latestRef.current = { time: latestTime, tracks: flowTracksRef.current };
        const account = useAuthStore.getState().user?.id;
        if (account && activeRunRef.current) {
          // Predicted-only bridges are not confirmed vehicle observations.
          activityLedger.observe(account, activeRunRef.current, latestTime,
            enriched.filter(track => !track.isPredicted && updatedIds.has(track.id)));
        }
      } else if (message.type === 'error') {
        inferenceErrorsRef.current += 1;
        if (shouldStopAfterInferenceErrors(inferenceErrorsRef.current)) {
          worker.terminate();
          workerRef.current = null;
          readyRef.current = false;
          latestRef.current = null;
          flowTracksRef.current = [];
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
    worker.postMessage({ type: 'init', modelPath: MODEL_PATH,
      provider: recoverWithWasmRef.current ? 'wasm' : 'auto' });
  }, [clearInFlight]);
  restartDetectorRef.current = startDetector;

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
    const accountForRestore = useAuthStore.getState().user?.id;
    if (restoredRunId && accountForRestore) {
      const restored = activityLedger.snapshot(accountForRestore).records
        .find(run => run.id === restoredRunId);
      nextStableIdRef.current = restored
        ? Object.values(restored.vehicles).reduce((latest, track) => Math.max(latest, track.id), 0) + 1
        : 1;
    } else nextStableIdRef.current = 1;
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
    const account = useAuthStore.getState().user?.id;
    if (account) {
      // A newly selected file starts its own session, even if the user
      // previously analyzed a file with the same name/size. Reloading a
      // saved video resumes the *same* session using the stored run ID.
      const runId = restoredRunId || (typeof file === 'string' ? 'sample:' : 'video:') + crypto.randomUUID();
      activeRunRef.current = runId;
      if (typeof file !== 'string') localStorage.setItem('visionguard:video-run:' + account, runId);
      activityLedger.begin(account, runId, name, 'uploaded-video');
    } else activeRunRef.current = '';
  }, [resetTracks]);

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
      nextStableIdRef.current = 1;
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
      nextStableIdRef.current = 1;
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
    setSaveVideo(ownerId ? localStorage.getItem('visionguard:save-video:' + ownerId) === 'yes' : false);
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
    if (!ownerId || parameters.has('video') || localStorage.getItem('visionguard:save-video:' + ownerId) !== 'yes') return;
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
          if (localStorage.getItem('visionguard:save-video:' + ownerId) === 'yes') {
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
      nextStableIdRef.current = 1;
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
    // Video is never retained unless the user explicitly opted in.
    const shouldSave = ownerId && localStorage.getItem('visionguard:save-video:' + ownerId) === 'yes';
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
        const account = useAuthStore.getState().user?.id;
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
  }, []);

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
    let opticalCost = 0;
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
          // Lost frames or a restarted stream clock: discard stale optical
          // trajectories, previous speed estimates and incident streaks.
          // Preserve the session and monotonically assigned vehicle IDs.
          generationRef.current += 1;
          latestRef.current = null;
          flowTracksRef.current = [];
          boxSmootherRef.current.clear();
          grayHistoryRef.current = [];
          speedHistoryRef.current.clear();
          if (roadCalibrationRef.current) changeCalibration(null);
          autoIncidentDetectorRef.current.reset();
          detectorToStableIdRef.current.clear();
          lastOpticalSampleRef.current = -Infinity;
          lastEstimateSaveAtRef.current = -Infinity;
          // A rebased media clock may start back at 0. Do not make inference
          // wait until the previous stream's high timestamp is reached.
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
      // Sample the exact media frame submitted to the worker as well as
      // intermediate frames. This avoids replaying detections on a neighboring
      // image when the detector and optical cadences do not line up.
      if (readyRef.current && (canInfer || mediaTime - lastOpticalSampleRef.current >= Math.max(OPTICAL_INTERVAL, Math.min(.11, opticalCost * .0025)))) {
        lastOpticalSampleRef.current = mediaTime;
        if (!grayCanvasRef.current) grayCanvasRef.current = document.createElement('canvas');
        const opticalStarted = performance.now();
        try {
          const current = takeGrayFrame(video, mediaTime, grayCanvasRef.current);
          if (current) {
            const history = grayHistoryRef.current;
            const previous = history[history.length - 1];
            if (previous && abruptSceneChange(previous,current)) {
              generationRef.current++;
              workerRef.current?.postMessage({type:'reset'});
              flowTracksRef.current=[]; latestRef.current=null; history.length=0;
              boxSmootherRef.current.clear(); detectorToStableIdRef.current.clear();
              speedHistoryRef.current.clear(); calibratedHistoryRef.current.clear();
              autoIncidentDetectorRef.current.reset();
              if (roadCalibrationRef.current) changeCalibration(null);
            }
            if (previous && flowTracksRef.current.length) {
              const recentTracks = flowTracksRef.current.filter(t => current.time-t.lastDetectedAt<=2.4);
              const advanced = advanceOpticalTracks(recentTracks, previous, current);
              const continuous = recoverBriefOpticalMisses(
                recentTracks, advanced, previous.time, current.time,
                current.sourceWidth, current.sourceHeight
              );
              flowTracksRef.current = continuous.map(track => {
                // Predicted positions are display-only; don't generate artificial
                // km/h readings from movement we haven't observed.
                if (track.isPredicted || track.provisional) return track;
                return estimateTrackSpeed(track, current.time, video);
              });
              const activeIds = new Set(flowTracksRef.current.map(t => t.id));
              // A one-frame feature miss must not erase a vehicle's velocity
              // window. Retire history only after sustained absence.
              for (const [id, history] of speedHistoryRef.current) {
                const lastPoint = history.points[history.points.length - 1];
                if (!activeIds.has(id) &&
                    (!lastPoint || current.time - lastPoint.time > 2.5)) {
                  speedHistoryRef.current.delete(id);
                }
              }
              for (const [id, value] of calibratedHistoryRef.current) {
                if (!activeIds.has(id) && current.time-(value.points.at(-1)?.time ?? -Infinity)>2.5)
                  calibratedHistoryRef.current.delete(id);
              }
              latestRef.current = { time: current.time, tracks: flowTracksRef.current };
              const account = useAuthStore.getState().user?.id;
              if (account && activeRunRef.current && !roadCalibrationRef.current) {
                // Only optically confirmed, repeated observations qualify.
                // Deterministic event IDs prevent duplicates on replay/reload.
                for (const incident of autoIncidentDetectorRef.current.ingest(flowTracksRef.current.filter(t => !t.provisional), current.time)) {
                  activityLedger.addReviewedViolation(account, activeRunRef.current, {
                    id: 'auto:' + incident.type + ':' + incident.trackId,
                    trackId: incident.trackId,
                    type: incident.type,
                    observedAt: Date.now(),
                    status: 'pending_review',
                    evidenceNote: incident.evidenceNote
                  });
                }
              }
              // Save the estimates seen on screen, not just the first sparse
              // YOLO result (which may have no optical speed yet). Rate limit
              // to keep IndexedDB/cloud history efficient.
              if (current.time - lastEstimateSaveAtRef.current >= 1) {
                lastEstimateSaveAtRef.current = current.time;
                const account = useAuthStore.getState().user?.id;
                if (account && activeRunRef.current) {
                  activityLedger.updateSpeedEstimates(
                    account, activeRunRef.current, flowTracksRef.current
                  );
                }
              }
            }
            history.push(current);
            while (history.length && mediaTime - history[0].time > HISTORY_WINDOW) history.shift();
          }
        } catch (e) {
          // Cross-origin cameras without CORS can play visibly, but cannot
          // expose image pixels for AI. Report once; avoid a render storm.
          captureErrorRef.current = true;
          setError('Video playback works, but the browser cannot read frames for detection. ' +
            'The stream must allow cross-origin image access (CORS). Details: ' + String(e));
          if (webcamRef.current) setStreamHealth('error');
        } finally { opticalCost = opticalCost * .8 + (performance.now() - opticalStarted) * .2; }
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
      const detail=trafficDetailDue(providerRef.current,primaryInferenceMsRef.current,requestId,detailRef.current);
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
          latestRef.current = null;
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

  // Paint each display frame using optical positions from the most recent
  // decoded video frame; hide boxes immediately when tracking loses them.
  useEffect(() => {
    // Keep live capture mounted across routes, but don't paint invisible video.
    if (!active) return;
    let animation = 0;
    let lastPaint = 0;
    let lastUI = 0;
    let lastSaved = 0;
    let lastPerformance = 0;
    let pausedFrame: { pointer: typeof pointerRef.current; time: number; observation: Observation | null; width: number; height: number; dpr: number } | null = null;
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
        const observation = reviewing ? inspection : latestRef.current;
        if (staticFrame && pausedFrame?.time === video.currentTime && pausedFrame.observation === observation && pausedFrame.pointer === pointerRef.current &&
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
        let projected: LiveTrack[] = [];
        let visibleTracks: PersistentTrack[] = [];
        let overlayAgeMs: number | null = null;
        if (context) {
          context.clearRect(0, 0, canvas.width, canvas.height);
          if (observation && video.videoWidth && video.videoHeight &&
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
            const tracks = projectLiveTracks(
              observation.tracks, observation.time, displayedTime, frameWidth, frameHeight
            ) as PersistentTrack[];
            // A pause can advance currentTime without presenting new pixels.
            projected = tracks;
            const boxTime = presentedMediaTimeRef.current ?? displayedTime;
            const displayTracks = reviewing ? tracks : boxSmootherRef.current.update(tracks.filter(t => !t.provisional), boxTime);
            visibleTracks = paintLiveOverlay(context, displayTracks,
              { width: frameWidth, height: frameHeight }, { width, height, dpr },
              labelAnchorsRef.current, time, { boxes: showBoxes, labels: showLabels, ids: showIds, inspection: reviewing, pointer: pointerRef.current });
            if (showBoxes && visibleTracks.length) overlayAgeMs = Math.round(Math.max(0, displayedTime - observation.time) * 1000);
          }
        }
        if (!visibleTracks.length) boxSmootherRef.current.clear();
        // Include empty video frames as well as tracked ones: these are vital
        // for measuring false positives and ghost boxes after scene exits.
        if (qualityEnabledRef.current && currentFileRef.current && readyRef.current &&
            video.videoWidth > 0 && video.videoHeight > 0 &&
            !video.paused && !video.ended && !video.seeking) {
          appendQualityFrame(qualityFramesRef.current,
            presentedMediaTimeRef.current ?? video.currentTime,
            video.videoWidth, video.videoHeight, visibleTracks, overlayAgeMs, showBoxes,
            {tracked: observation?.tracks ?? [], projected});
        }
        if (time - lastUI > 250) {
          lastUI = time;
          if (staticFrame) pausedFrame = { pointer: pointerRef.current, time: video.currentTime, observation, width, height, dpr };
          setPosition(video.currentTime);
          const latestSpeed = fastestVisibleEstimate(visibleTracks);
          setLiveMaxSpeed(previous => previous === latestSpeed ? previous : latestSpeed);
          const observed = visibleTracks.filter(track => !track.isPredicted && !track.provisional);
          if (paintCountRef.current !== observed.length) {
            paintCountRef.current = observed.length;
            setVisibleCount(observed.length);
          }
          const classes: Record<string, number> = {};
          for (const track of observed) classes[track.className] = (classes[track.className] ?? 0) + 1;
          const key = JSON.stringify(Object.entries(classes).sort(([a], [b]) => a.localeCompare(b)));
          if (classCountsKeyRef.current !== key) {
            classCountsKeyRef.current = key;
            setVisibleClasses(classes);
          }
        }
        if (time - lastPerformance >= 1000 && showTelemetry) {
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
          const account = useAuthStore.getState().user?.id;
          if (account) void localAnalysisStorage.savePosition(video.currentTime, account).catch(() => {});
        }
      }
      animation = requestAnimationFrame(render);
    };
    animation = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animation);
  }, [active, showBoxes, showLabels, showIds, showTelemetry, url, inspection, inspectFrames]);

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

  const settingsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: Event) => {
      const panel = settingsRef.current;
      if (panel?.open && event.target instanceof Node && !panel.contains(event.target)) panel.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, []);

  return (
    <div className="vg-page vg-analyze-page">
      <header className="vg-page-header vg-analysis-header">
        <div className="vg-analysis-heading">
          <h1>Live analysis</h1>
        </div>
        <details className="vg-analysis-advanced" ref={settingsRef}
          onKeyDown={event => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }
          }}>
          <summary aria-label="Analysis settings" title="Analysis settings"><SlidersHorizontal size={16} aria-hidden="true"/> Analysis settings <ChevronDown size={14} aria-hidden="true"/></summary>
          <fieldset className="vg-analysis-display">
            <legend className="sr-only">Display preferences</legend>
            <label title="Additional model pass over small vehicle clusters, using the same decoded frame. Can reduce inference FPS."><input type="checkbox" checked={enhancedDetail} onChange={e=>setEnhancedDetail(e.target.checked)}/> Extra detail</label>
            <label><input type="checkbox" checked={showBoxes} onChange={event => {
              if (qualityEnabledRef.current) {
                // A visibility change splits the evaluated segment. Never let a
                // deliberately hidden overlay masquerade as a detector failure.
                qualityFramesRef.current = [];
                qualityInferencesRef.current = [];
              }
              setShowBoxes(event.target.checked);
            }}/> Boxes</label>
            <label><input type="checkbox" checked={showLabels} disabled={!showBoxes} onChange={event => setShowLabels(event.target.checked)}/> Labels</label>
            {showLabels && <label><input type="checkbox" checked={showIds} disabled={!showBoxes} onChange={event => setShowIds(event.target.checked)}/> Track IDs</label>}
            <label><input type="checkbox" checked={showTelemetry} onChange={event => setShowTelemetry(event.target.checked)}/> Telemetry</label>
            {showBoxes && <small>Dashed boxes indicate predicted positions.</small>}
            {qualityEnabled && <small>{showBoxes ? 'QA trace: keep boxes enabled for a continuous sample.' : 'QA trace paused: enable boxes to start a new sample.'}</small>}
            {qualityEnabled && !!currentFileRef.current && !!qualityFramesRef.current.length &&
              <button type="button" onClick={downloadQualityTrace} className="vg-secondary">
                Download QA trace ({qualityFramesRef.current.length})
              </button>}
            {tabCaptureActive && <label>
              <input type="checkbox" checked={keepTabConnected} onChange={event => {
                const enabled = event.target.checked;
                setKeepTabConnected(enabled);
                if (ownerId) localStorage.setItem('visionguard:keep-tab-on-navigation:' + ownerId, enabled ? 'yes' : 'no');
              }}/> Keep tab sharing on other workspace pages
            </label>}
          </fieldset>
        </details>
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
      {url && <div className="vg-analysis-sourcebar">
        <span className="vg-active-source" title={filename}><Film size={16} aria-hidden="true"/><strong>{filename}</strong></span>
        <div className="vg-analysis-source-actions">
          <RoadCalibrationControl key={url+':'+filename+':'+generationRef.current} video={() => videoRef.current}
          value={roadCalibration} onChange={changeCalibration} disabled={!readyVideo}/>
          {!capture && <button type="button" className="vg-secondary vg-inspect-toggle" aria-label="Scan paused frames"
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

      <div className={'vg-analysis-grid' + (showTelemetry ? '' : ' vg-analysis-grid-wide')}>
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
                autoPlay muted playsInline preload="auto"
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
                  latestRef.current = null;
                  setVisibleCount(0);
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
                  <button type="button" onClick={openSources} className="vg-primary"><Upload size={16}/> Choose source</button>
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

      {showTelemetry && <LiveTelemetry frameClasses={inspectFrames && !playing ? inspection?.tracks.map(t => t.className) : undefined} detections={detectionCount} tracks={visibleCount}
        classes={visibleClasses} calibrated={Boolean(roadCalibration)} fastest={liveMaxSpeed} frames={analyzedFrames}
        provider={provider} fallbackReason={fallbackReason} latency={inferenceMs} {...performanceStats}/>}
      </div>

      <details id="vg-analysis-details" className="vg-analysis-details vg-storage-disclosure">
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
            <p><strong>About detection accuracy</strong>
              {roadCalibration ? 'Speed estimates use the selected measured road rectangle. Recalibrate after any camera movement.' : 'Speed estimates use image motion and are uncalibrated.'}
              {' '}Potential high-speed and stationary-vehicle events require human review.
              Crash, helmet and signal violations cannot be verified by this vehicle model.
            </p>
          </div>
        </div>
      </details>
    </div>
  );
}
