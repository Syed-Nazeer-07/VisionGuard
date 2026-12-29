import { useEffect } from 'react';
import { captureInferenceBitmap } from '../../services/frameCapture';
import { trafficDetailDue } from '../../pipeline/detector/detailCadence';
import { hasAdvancedVideoFrame, isLiveFrameDiscontinuity } from '../../services/streamRecovery';
import { abruptSceneChange, takeGrayFrame } from '../../pipeline/tracker/opticalTracking';
import { MIN_CAPTURE_INTERVAL, MAX_CAPTURE_WIDTH, WORKER_TIMEOUT_MS } from './shared';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** Sends presented video frames to the detector. */
export function useInferenceLoop(refs: AnalysisRefs, state: AnalysisState, { clearInFlight }: {
  clearInFlight: () => void;
}) {
  const { qualityEnabledRef, lastPresentedAtRef, presentedMediaTimeRef, lastDecodedMediaTimeRef,
    captureErrorRef, captureStalledRef, webcamRef, analysisPausedRef, videoRef, activeRef, workerRef, readyRef,
    busyRef, inFlightIdRef, inFlightTimeoutRef, messageIdRef, generationRef, lastCapturedTimeRef, grayCanvasRef,
    grayRef, trackerRef, viewRef, resultsRef, autoIncidentDetectorRef, lastEstimateSaveAtRef,
    primaryInferenceMsRef, detailRequestedRef, providerRef, showBoxesRef } = refs;
  const { setStreamHealth, webcamActive, tabCaptureActive, url, setDetector, setError } = state;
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
  }, [
    url, webcamActive, tabCaptureActive, clearInFlight, trackerRef, lastEstimateSaveAtRef, activeRef,
    lastDecodedMediaTimeRef, lastPresentedAtRef, qualityEnabledRef, primaryInferenceMsRef, busyRef,
    setStreamHealth, analysisPausedRef, showBoxesRef, setError, presentedMediaTimeRef, captureStalledRef,
    providerRef, setDetector, captureErrorRef, viewRef, webcamRef, workerRef, generationRef, inFlightIdRef,
    messageIdRef, inFlightTimeoutRef, resultsRef, videoRef, grayRef, grayCanvasRef, detailRequestedRef,
    readyRef, lastCapturedTimeRef, autoIncidentDetectorRef
  ]);
}
