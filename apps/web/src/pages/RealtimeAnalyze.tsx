import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LiveTelemetry } from '../components/analysis/LiveTelemetry';
import { CompositePlayer } from '../components/analysis/CompositePlayer';
import { UploadArea } from '../components/analysis/UploadArea';
import { AlertTriangle, CloudUpload, Film, RefreshCw, ScanLine, Upload, X } from 'lucide-react';
import { keepsVideo, localAnalysisStorage, setVideoClosed, videoClosed } from '../services/localAnalysisStorage';
import { activityLedger } from '../services/activityLedger';
import { shouldShowDetectorRetry } from '../services/detectorStartupPolicy';
import { serializeQualityTrace } from '../services/qualityTrace';
import { SAMPLE_ROAD } from '../pipeline/tracker/roadPlane';
import { useAuthStore } from '../store/auth';
import '../styles/analysis-workspace.css';
import { useAnalysisRefs } from './analysis/useAnalysisRefs';
import { useAnalysisState } from './analysis/useAnalysisState';
import { useFrameInspection } from './analysis/useFrameInspection';
import { useDetector } from './analysis/useDetector';
import { useCaptureSources } from './analysis/useCaptureSources';
import { useSavedVideo } from './analysis/useSavedVideo';
import { useCloudBackup } from './analysis/useCloudBackup';
import { useLocalRetention } from './analysis/useLocalRetention';
import { useCaptureLifecycle } from './analysis/useCaptureLifecycle';
import { useInferenceLoop } from './analysis/useInferenceLoop';
import { useOverlayPainter } from './analysis/useOverlayPainter';
import { AnalysisHeader } from './analysis/AnalysisHeader';
import { PlayerVideo } from './analysis/PlayerVideo';
import { SAMPLE_URL, SAMPLE_NAME } from './analysis/shared';

// `demo` is the public page: the sample clip only, and nothing is read from or
// written to an account, even if the visitor happens to be signed in.
export default function RealtimeAnalyze({ active = true, demo = false }: { active?: boolean; demo?: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const qualityEnabled = new URLSearchParams(location.search).get('quality') === '1';
  const refs = useAnalysisRefs(active);
  const state = useAnalysisState();
  const { qualityEnabledRef, qualityFramesRef, qualityInferencesRef, activeRunRef, currentFileRef,
    cloudUnsubscribeRef, lastPresentedAtRef, presentedMediaTimeRef, lastDecodedMediaTimeRef, captureErrorRef,
    captureStalledRef, webcamRef, captureKindRef, analysisPausedRef, videoRef, playerRef, inputRef, urlRef,
    restoreTimeRef, uploadGenerationRef, activeRef, workerRef, readyRef, initTimeoutRef, busyRef, inFlightIdRef,
    inFlightTimeoutRef, generationRef, lastCapturedTimeRef, grayRef, trackerRef, viewRef, resultsRef,
    lastResultMediaRef, autoIncidentDetectorRef, lastEstimateSaveAtRef, persistenceQueueRef,
    firstFrameResolveRef, paintCountRef, labelAnchorsRef, showBoxesRef, completionTimesRef, qualityRateRef } = refs;
  const { setStreamHealth, tabCaptureStarting, cameraStarting, analysisPaused, setAnalysisPaused, isFullscreen, setIsFullscreen, inspectFrames, setInspectFrames,
    setInspecting, inspection, setInspection, showBoxes, setShowBoxes, vehicles, setVehicles, performanceStats,
    setPerformanceStats, url, setUrl, filename, setFilename, readyVideo, setReadyVideo, duration, setDuration,
    position, setPosition, playing, setPlaying, reviewRate, setReviewRate, detector, provider, inferenceMs,
    setInferenceMs, visibleCount, setVisibleCount, analyzedFrames, setAnalyzedFrames, detectionCount,
    setDetectionCount, fallbackReason, setCloudPlaybackActive, cloudPlaybackLoading,
    unavailableOriginal, setUnavailableOriginal, error, setError, sampleActive, capture } = state;
  qualityEnabledRef.current = qualityEnabled;
  const userId = useAuthStore(state => state.user?.id ?? null);
  const ownerId = demo ? null : userId;
  activeRef.current = active;
  showBoxesRef.current = showBoxes;
  useEffect(() => { trackerRef.current.road = sampleActive ? SAMPLE_ROAD : null; }, [sampleActive, trackerRef]);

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
  }, [playerRef, setIsFullscreen]);

  const clearInFlight = useCallback(() => {
    if (inFlightTimeoutRef.current !== null) clearTimeout(inFlightTimeoutRef.current);
    inFlightTimeoutRef.current = null;
    inFlightIdRef.current = null;
    busyRef.current = false;
  }, [inFlightTimeoutRef, inFlightIdRef, busyRef]);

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
  }, [
    completionTimesRef, qualityFramesRef, lastEstimateSaveAtRef, setVisibleCount, captureStalledRef,
    setDetectionCount, setInspection, lastDecodedMediaTimeRef, lastResultMediaRef, captureErrorRef, resultsRef,
    grayRef, generationRef, lastPresentedAtRef, trackerRef, paintCountRef, autoIncidentDetectorRef, viewRef,
    setVehicles, setInspecting, qualityInferencesRef, workerRef, labelAnchorsRef, lastCapturedTimeRef,
    presentedMediaTimeRef, setPerformanceStats
  ]);

  useFrameInspection(refs, state, { active, clearInFlight });
  const { startDetector, retryDetector } = useDetector(refs, state, { demo, clearInFlight, resetTracks });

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
  }, [
    resetTracks, demo, setUrl, setPlaying, urlRef, setDetectionCount, setDuration, setReadyVideo, trackerRef,
    setFilename, restoreTimeRef, setInferenceMs, setPosition, activeRunRef, setAnalyzedFrames,
    setCloudPlaybackActive, setError
  ]);

  const { stopWebcam, startTabCapture, startWebcam } = useCaptureSources(refs, state, { ownerId, resetTracks });
  useSavedVideo(refs, state, { active, ownerId, qualityEnabled, attachVideo, resetTracks, stopWebcam });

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
  }, [
    clearInFlight, webcamRef, uploadGenerationRef, cloudUnsubscribeRef, initTimeoutRef, urlRef, workerRef,
    readyRef, firstFrameResolveRef
  ]);

  // Keep the initialized ONNX worker alive while this analysis workspace is
  // mounted, even when its current video is closed. The prior url='' effect
  // terminated it on every source change, forcing a fresh 36 MB model download.
  // resetTracks() already clears per-video tracking state; the unconditional
  // unmount cleanup above still terminates the worker on navigation/sign-out.

  const cloud = useCloudBackup(refs, { ownerId });
  const { resetCloud, setCloudStarting, cloudUpload } = cloud;
  const { acceptFile, chooseVideo, reopenSavedVideo } = useLocalRetention(refs, state,
    { ownerId, qualityEnabled, attachVideo, stopWebcam, resetCloud, setCloudStarting });

  const removeVideo = () => {
    // Closing a source releases playback and capture resources. The kept
    // copy stays until the user turns that off in Settings.
    const localFile = currentFileRef.current;
    const video = videoRef.current;
    if (localFile && ownerId) setVideoClosed(ownerId, true);
    if (localFile && ownerId && keepsVideo(ownerId) && video && Number.isFinite(video.currentTime)) {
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
    resetCloud();
    activeRunRef.current = '';
    setPosition(0);
    setDuration(0);
    setError('');
  };

  useCaptureLifecycle(refs, state, { active, demo, ownerId, removeVideo, resetTracks, stopWebcam });
  useInferenceLoop(refs, state, { clearInFlight });
  useOverlayPainter(refs, state, { active, demo });

  // A video closed earlier is offered again, not opened by itself.
  const [reopenName, setReopenName] = useState('');
  useEffect(() => {
    setReopenName('');
    if (url || !ownerId || !active || !keepsVideo(ownerId) || !videoClosed(ownerId)) return;
    let alive = true;
    localAnalysisStorage.loadVideo(ownerId).then(saved => { if (alive && saved) setReopenName(saved.name); }, () => {});
    return () => { alive = false; };
  }, [url, ownerId, active]);

  function closeSource() {
    removeVideo();
    if (['video', 'local'].some(key => new URLSearchParams(location.search).has(key))) {
      navigate({ pathname: location.pathname, search: qualityEnabled ? '?quality=1' : '' }, { replace: true });
    }
  }

  function useSample() {
    if (sampleActive) {
      seek(0);
      void videoRef.current?.play().catch(() => setError('Could not replay the sample.'));
      return;
    }
    // Preserve any explicitly retained user original. The bundled sample has
    // its own session and never enters the original-video storage workflow.
    removeVideo();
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
      <AnalysisHeader refs={refs} state={state} demo={demo} ownerId={ownerId} qualityEnabled={qualityEnabled}
        onDownloadTrace={downloadQualityTrace}/>

      <input ref={inputRef} type="file" accept="video/*,.mp4,.webm,.mov,.mkv" className="hidden"
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) void acceptFile(file);
          event.target.value = '';
        }}/>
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
          {!capture && currentFileRef.current && cloud.cloudAvailability === 'configured' && (cloudUpload?.status === 'uploaded'
            ? <Link to="/app/archive-videos" className="vg-secondary">Saved to cloud</Link>
            : <button type="button" className="vg-secondary" onClick={() => void cloud.saveCurrentVideoToB2()}
              disabled={cloud.cloudStarting || Boolean(cloudUpload && cloudUpload.status !== 'failed')}>
              <CloudUpload size={16}/> {cloudUpload && cloudUpload.status !== 'failed' ? `Uploading ${cloudUpload.progress}%` : 'Save to cloud'}
            </button>)}
          {!capture && <>
            <button type="button" className="vg-secondary" onClick={chooseVideo}><Upload size={16}/> Change video</button>
            <button type="button" className="vg-secondary" aria-label="Close video" onClick={closeSource}
              title="Close video"><X size={17}/></button>
          </>}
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
      {(error || cloud.cloudError) && <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <AlertTriangle size={18} className="shrink-0" /><span>{error || cloud.cloudError}</span>
      </div>}

      <div className="vg-analysis-grid">
      <section id="vg-analysis-player" className="vg-panel vg-analysis-player-card overflow-hidden" aria-label="Video analysis player" data-detector={detector}>
        <CompositePlayer frameRef={playerRef} videoRef={videoRef} source={url} capture={capture}
          ready={readyVideo} playing={playing} analysisPaused={analysisPaused} position={position} duration={duration}
          rate={reviewRate} fullscreen={isFullscreen} onFullscreen={() => void toggleFullscreen()}
          onSeek={seek} onRateChange={changeReviewRate} onPauseAnalysis={toggleAnalysisPause} onStop={removeVideo} onError={setError}>
          <PlayerVideo refs={refs} state={state} demo={demo} ownerId={ownerId} resetTracks={resetTracks}
            startDetector={startDetector} syncReviewRate={syncReviewRate}
            empty={demo ? null : <UploadArea onFile={file => void acceptFile(file)} onBrowse={chooseVideo}
              onCamera={() => void startWebcam()} onTab={() => void startTabCapture()} onSample={useSample}
              onReopen={reopenName ? () => void reopenSavedVideo() : undefined} reopenName={reopenName}
              cameraStarting={cameraStarting} tabStarting={tabCaptureStarting}/>}/>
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
    </div>
  );
}
