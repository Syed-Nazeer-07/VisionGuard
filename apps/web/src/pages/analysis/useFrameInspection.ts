import { useEffect } from 'react';
import { captureInferenceBitmap } from '../../services/frameCapture';
import { WORKER_TIMEOUT_MS } from './shared';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** Reads a paused frame in extra detail, without advancing the tracker. */
export function useFrameInspection(refs: AnalysisRefs, state: AnalysisState, { active, clearInFlight }: {
  active: boolean;
  clearInFlight: () => void;
}) {
  const { videoRef, workerRef, readyRef, busyRef, inFlightIdRef, inFlightTimeoutRef, messageIdRef,
    generationRef, inspectionId, inspectionCache } = refs;
  const { inspectFrames, setInspecting, setInspection, url, filename, readyVideo, playing, detector,
    setDetector, setError, capture } = state;
  // Inspection is read-only. Reuse the existing session and wait for any
  // outstanding playback request, without advancing the tracker or ledger.
  useEffect(() => {
    inspectionCache.current.clear();
  }, [url, filename, inspectionCache]);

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
  }, [
    active, capture, clearInFlight, detector, inspectFrames, playing, readyVideo, url, inspectionId,
    inspectionCache, busyRef, inFlightTimeoutRef, setInspection, readyRef, videoRef, setError, workerRef,
    setDetector, generationRef, setInspecting, inFlightIdRef, messageIdRef
  ]);
}
