import { useCallback } from 'react';
import { activityLedger } from '../../services/activityLedger';
import { BROWSER_CAMERA_SOURCE, BROWSER_TAB_SOURCE } from './shared';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** Starts and stops the device camera and shared-tab streams. */
export function useCaptureSources(refs: AnalysisRefs, state: AnalysisState, { ownerId, resetTracks }: {
  ownerId: string | null;
  resetTracks: () => void;
}) {
  const { activeRunRef, currentFileRef, captureStalledRef, webcamRef, captureKindRef, analysisPausedRef,
    videoRef, urlRef, uploadGenerationRef, activeRef, trackerRef } = refs;
  const { setStreamHealth, setWebcamActive, setTabCaptureActive, tabCaptureStarting, setTabCaptureStarting,
    cameraStarting, setCameraStarting, setSourcesOpen, setAnalysisPaused, setUrl, setFilename, setReadyVideo,
    setDuration, setPosition, setPlaying, setStorage, setCloudPlaybackActive, setError } = state;
  // Both the camera and tab capture are permission-based MediaStreams.
  // Releasing the current stream must stop all captured tracks, not just
  // disconnect the preview element.
  const stopWebcam = useCallback(() => {
    const active = webcamRef.current;
    webcamRef.current = null;
    captureKindRef.current = null;
    analysisPausedRef.current = false;
    setAnalysisPaused(false);
    if (active && videoRef.current?.srcObject === active) videoRef.current.srcObject = null;
    active?.getTracks().forEach(track => track.stop());
    setWebcamActive(false);
    setTabCaptureActive(false);
  }, [
    videoRef, setTabCaptureActive, captureKindRef, webcamRef, setWebcamActive, analysisPausedRef,
    setAnalysisPaused
  ]);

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

  return { stopWebcam, startTabCapture, startWebcam };
}
