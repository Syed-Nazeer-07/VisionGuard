import { useCallback, useEffect, useRef } from 'react';
import { seenAt } from '../../pipeline/tracker/feedTracker';
import { pace } from '../../monitoring/delayedView';
import { displayedVideoMediaTime, matchesFrameRequest, shouldStopAfterInferenceErrors } from '../../pipeline/worker/frameSync';
import type { DetectorEvent as WorkerEvent } from '../../pipeline/worker/detectorProtocol';
import { activityLedger } from '../../services/activityLedger';
import { startupTimeoutMs, shouldRetryStartupOnWasm, shouldUseWasmOnRetry } from '../../services/detectorStartupPolicy';
import { appendQualityInference } from '../../services/qualityTrace';
import { updatePrimaryInferenceMs } from '../../pipeline/detector/detailCadence';
import { useModelPath } from '../../services/detectorModel';
import { useAuthStore } from '../../store/auth';
import { asVehicles, stillBoxes } from './shared';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** Owns the detection worker: start-up, results, retry and model changes. */
export function useDetector(refs: AnalysisRefs, state: AnalysisState, { demo, clearInFlight, resetTracks }: {
  demo: boolean;
  clearInFlight: () => void;
  resetTracks: () => void;
}) {
  const { qualityEnabledRef, qualityInferencesRef, activeRunRef, currentFileRef, presentedMediaTimeRef,
    captureErrorRef, videoRef, activeRef, workerRef, readyRef, initTimeoutRef, recoverWithWasmRef,
    restartDetectorRef, inFlightIdRef, inferenceErrorsRef, generationRef, inspectionId, inspectionCache,
    trackerRef, viewRef, resultsRef, lastResultMediaRef, autoIncidentDetectorRef, lastEstimateSaveAtRef,
    primaryInferenceMsRef, detailRequestedRef, providerRef, showBoxesRef, completionTimesRef } = refs;
  const { setInspecting, setInspection, detector, setDetector, setModelProgress, setModelCacheHit,
    setUsingCpuFallback, provider, setProvider, setInferenceMs, setAnalyzedFrames, setDetectionCount,
    setFallbackReason, setError } = state;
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
      worker = new Worker(new URL('../../workers/localTrafficWorker.ts', import.meta.url), { type: 'module' });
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
        const { delay, ahead } = pace(age, Math.min(interval, 2));
        viewRef.current.aim(delay);
        tracker.ahead = ahead;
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
  }, [
    clearInFlight, demo, generationRef, setInspecting, readyRef, setError, setModelProgress, detailRequestedRef,
    setDetectionCount, captureErrorRef, setAnalyzedFrames, recoverWithWasmRef, qualityInferencesRef,
    lastEstimateSaveAtRef, setInferenceMs, primaryInferenceMsRef, setUsingCpuFallback, qualityEnabledRef,
    autoIncidentDetectorRef, restartDetectorRef, showBoxesRef, workerRef, inspectionCache, trackerRef,
    currentFileRef, resultsRef, videoRef, presentedMediaTimeRef, inFlightIdRef, initTimeoutRef,
    setFallbackReason, activeRef, setInspection, activeRunRef, setProvider, lastResultMediaRef, inspectionId,
    viewRef, setModelCacheHit, completionTimesRef, inferenceErrorsRef, setDetector, providerRef
  ]);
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
  }, [modelPath, readyRef, clearInFlight, restartDetectorRef, resetTracks, workerRef]);

  const retryDetector = () => {
    // Never interrupt an active download or initialization. If a running
    // GPU detector failed, retry on CPU without a separate provider control.
    if (detector !== 'error' || workerRef.current) return;
    recoverWithWasmRef.current = shouldUseWasmOnRetry(provider, recoverWithWasmRef.current);
    startDetector();
  };

  return { startDetector, retryDetector };
}
