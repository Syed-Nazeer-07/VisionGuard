import { useState } from 'react';
import type { LiveTrack } from '../../pipeline/tracker/liveProjection';
import { SAMPLE_URL } from './shared';
import type { DetectorState, StreamHealth, Observation } from './shared';

/** Everything the page shows. Refs for the same session live in useAnalysisRefs. */
export function useAnalysisState() {
  const [saveVideo, setSaveVideo] = useState(false);
  const [streamHealth, setStreamHealth] = useState<StreamHealth>('idle');
  const [keepTabConnected, setKeepTabConnected] = useState(false);
  const [webcamActive, setWebcamActive] = useState(false);
  const [tabCaptureActive, setTabCaptureActive] = useState(false);
  const [tabCaptureStarting, setTabCaptureStarting] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [analysisPaused, setAnalysisPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [inspectFrames, setInspectFrames] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<Observation | null>(null);
  const [showBoxes, setShowBoxes] = useState(true);
  // On a phone the labels would cover the picture, so they start off.
  const [showLabels, setShowLabels] = useState(() => !(window.innerWidth < 700));
  const [vehicles, setVehicles] = useState<LiveTrack[]>([]);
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
  const capture: 'tab' | 'camera' | null = tabCaptureActive ? 'tab' : webcamActive ? 'camera' : null;

  return {
    saveVideo, setSaveVideo, streamHealth, setStreamHealth, keepTabConnected, setKeepTabConnected, webcamActive,
    setWebcamActive, tabCaptureActive, setTabCaptureActive, tabCaptureStarting, setTabCaptureStarting,
    cameraStarting, setCameraStarting, sourcesOpen, setSourcesOpen, analysisPaused, setAnalysisPaused,
    isFullscreen, setIsFullscreen, inspectFrames, setInspectFrames, inspecting, setInspecting, inspection,
    setInspection, showBoxes, setShowBoxes, showLabels, setShowLabels, vehicles, setVehicles, performanceStats,
    setPerformanceStats, url, setUrl, filename, setFilename, readyVideo, setReadyVideo, duration, setDuration,
    position, setPosition, playing, setPlaying, reviewRate, setReviewRate, detector, setDetector, modelProgress,
    setModelProgress, modelCacheHit, setModelCacheHit, usingCpuFallback, setUsingCpuFallback, provider,
    setProvider, inferenceMs, setInferenceMs, visibleCount, setVisibleCount, analyzedFrames, setAnalyzedFrames,
    detectionCount, setDetectionCount, fallbackReason, setFallbackReason, storage, setStorage,
    cloudPlaybackActive, setCloudPlaybackActive, cloudPlaybackLoading, setCloudPlaybackLoading,
    unavailableOriginal, setUnavailableOriginal, error, setError, sampleActive, capture,
  };
}

export type AnalysisState = ReturnType<typeof useAnalysisState>;
