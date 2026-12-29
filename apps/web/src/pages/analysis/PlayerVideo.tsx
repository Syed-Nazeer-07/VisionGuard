import { Film, ScanLine, Upload } from 'lucide-react';
import { localAnalysisStorage } from '../../services/localAnalysisStorage';
import { activityLedger } from '../../services/activityLedger';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** The video and overlay canvas, or the empty player. */
export function PlayerVideo({
  refs, state, demo, ownerId, resetTracks, startDetector, syncReviewRate, openSources, onSample
}: {
  refs: AnalysisRefs;
  state: AnalysisState;
  demo: boolean;
  ownerId: string | null;
  resetTracks: () => void;
  startDetector: () => void;
  syncReviewRate: (rate: number) => void;
  openSources: () => void;
  onSample: () => void;
}) {
  const { currentFileRef, captureStalledRef, webcamRef, videoRef, canvasRef, restoreTimeRef, viewRef,
    resultsRef, firstFrameResolveRef, pointerRef, qualityRateRef } = refs;
  const { streamHealth, setStreamHealth, webcamActive, tabCaptureActive, inspecting, setInspecting,
    setInspection, setVehicles, setPerformanceStats, url, readyVideo, setReadyVideo, setDuration, setPlaying,
    setReviewRate, detector, modelProgress, modelCacheHit, usingCpuFallback, setVisibleCount,
    cloudPlaybackActive, setError } = state;

  return (<>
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
                  <button type="button" onClick={onSample} className="vg-secondary"><Film size={16}/> Try sample footage</button>
                </div>
              </div>
            </div>
          )}
  </>);
}
