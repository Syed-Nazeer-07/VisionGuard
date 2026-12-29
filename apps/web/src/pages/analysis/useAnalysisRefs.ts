import { useRef } from 'react';
import { FeedTracker } from '../../pipeline/tracker/feedTracker';
import { DelayedView } from '../../monitoring/delayedView';
import { type LiveLabelAnchor } from '../../pipeline/rendering/liveOverlay';
import { type QualityFrame, type QualityInference } from '../../services/qualityTrace';
import { AutomaticIncidentDetector } from '../../services/automaticIncidentDetector';
import { type GrayFrame } from '../../pipeline/tracker/opticalTracking';
import type { Observation } from './shared';

/** Mutable session values that must not cause a render. */
export function useAnalysisRefs(active: boolean) {
  const qualityEnabledRef = useRef(false);
  const qualityFramesRef = useRef<QualityFrame[]>([]);
  const qualityInferencesRef = useRef<QualityInference[]>([]);
  const activeRunRef = useRef('');
  const currentFileRef = useRef<File | null>(null);
  const cloudUploadIdRef = useRef<string | null>(null);
  const cloudUnsubscribeRef = useRef<(() => void) | null>(null);
  const lastPresentedAtRef = useRef(0);
  // The playback clock may be ahead of the last decoded image on screen.
  const presentedMediaTimeRef = useRef<number | null>(null);
  const lastDecodedMediaTimeRef = useRef<number | null>(null);
  const captureErrorRef = useRef(false);
  const captureStalledRef = useRef(false);
  const webcamRef = useRef<MediaStream | null>(null);
  const captureKindRef = useRef<'camera' | 'tab' | null>(null);
  const stopCaptureActionRef = useRef<() => void>(() => {});
  const analysisPausedRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<string | null>(null);
  const restoreTimeRef = useRef(0);
  const uploadGenerationRef = useRef(0);
  const activeRef = useRef(active);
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
  const showBoxesRef = useRef(true);
  const pointerRef = useRef<{x:number; y:number} | null>(null);
  const completionTimesRef = useRef<number[]>([]);
  const qualityRateRef = useRef(1);

  return {
    qualityEnabledRef, qualityFramesRef, qualityInferencesRef, activeRunRef, currentFileRef, cloudUploadIdRef,
    cloudUnsubscribeRef, lastPresentedAtRef, presentedMediaTimeRef, lastDecodedMediaTimeRef, captureErrorRef,
    captureStalledRef, webcamRef, captureKindRef, stopCaptureActionRef, analysisPausedRef, videoRef, playerRef,
    canvasRef, inputRef, urlRef, restoreTimeRef, uploadGenerationRef, activeRef, workerRef, readyRef,
    initTimeoutRef, recoverWithWasmRef, restartDetectorRef, busyRef, inFlightIdRef, inFlightTimeoutRef,
    messageIdRef, inferenceErrorsRef, generationRef, lastCapturedTimeRef, inspectionId, inspectionCache,
    grayCanvasRef, grayRef, trackerRef, viewRef, resultsRef, lastResultMediaRef, autoIncidentDetectorRef,
    lastEstimateSaveAtRef, persistenceQueueRef, firstFrameResolveRef, paintCountRef, labelAnchorsRef,
    primaryInferenceMsRef, detailRequestedRef, providerRef, showBoxesRef, pointerRef, completionTimesRef,
    qualityRateRef,
  };
}

export type AnalysisRefs = ReturnType<typeof useAnalysisRefs>;
