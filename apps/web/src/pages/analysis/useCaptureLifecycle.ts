import { useEffect, useRef } from 'react';
import { hiddenPagePolicy, shouldResumeSharedTab, keepCaptureAcrossPages } from '../../services/captureVisibility';
import { localAnalysisStorage } from '../../services/localAnalysisStorage';
import { activityLedger } from '../../services/activityLedger';
import { isStreamStalled } from '../../services/streamRecovery';
import { useAuthStore } from '../../store/auth';
import { STREAM_STALL_MS } from './shared';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** Keeps live capture and playback correct across pages, hidden tabs and stalls. */
export function useCaptureLifecycle(refs: AnalysisRefs, state: AnalysisState, {
  active, demo, ownerId, removeVideo, resetTracks, stopWebcam
}: {
  active: boolean;
  demo: boolean;
  ownerId: string | null;
  removeVideo: () => void;
  resetTracks: () => void;
  stopWebcam: () => void;
}) {
  const { currentFileRef, lastPresentedAtRef, captureStalledRef, webcamRef, captureKindRef,
    stopCaptureActionRef, videoRef, urlRef, activeRef } = refs;
  const { setStreamHealth, keepTabConnected, webcamActive, tabCaptureActive, url, setUrl, readyVideo, setError } = state;
  // A video paused only because the page was left plays on when it is back.
  const resumeRef = useRef(false);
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
  }, [stopCaptureActionRef]);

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
  }, [webcamActive, tabCaptureActive, url, webcamRef, setError, videoRef]);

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
  }, [tabCaptureActive, readyVideo, active, webcamRef, setStreamHealth, captureKindRef, setError, videoRef]);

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
  }, [tabCaptureActive, webcamActive, active, setStreamHealth, captureStalledRef, videoRef, lastPresentedAtRef]);

  useEffect(() => {
    if (active) {
      if (captureKindRef.current === 'tab' && webcamRef.current && videoRef.current?.paused) {
        void videoRef.current.play().catch(() => {});
      } else if (resumeRef.current && !captureKindRef.current && !document.hidden) {
        resumeRef.current = false;
        void videoRef.current?.play().catch(() => {});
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
    if (video && !wasCapturing && !video.paused && !video.ended) resumeRef.current = true;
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
  }, [
    active, keepTabConnected, ownerId, resetTracks, webcamRef, setStreamHealth, videoRef, stopWebcam,
    currentFileRef, captureKindRef, setUrl
  ]);

  useEffect(() => {
    const onVisibility = () => {
      const video = videoRef.current;
      if (!document.hidden && video && resumeRef.current && activeRef.current && !captureKindRef.current) {
        resumeRef.current = false;
        void video.play().catch(() => {});
        return;
      }
      if (!document.hidden && video && captureKindRef.current === 'tab' && webcamRef.current) {
        // Some browsers suspend the muted local preview while another tab is
        // focused. Sharing permission remains intact; resume the preview
        // when the user returns rather than leaving an empty analysis panel.
        // Returning to the tab is not evidence that the shared video
        // delivered a fresh decoded frame. Keep overlays hidden until it does.
        if (shouldResumeSharedTab(captureKindRef.current, document.hidden, video.paused)) {
          void video.play().catch(() => {
            setError('The browser paused the shared preview. Stop sharing, then share the tab again.');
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
        if (!webcamRef.current && !video.paused && !video.ended) resumeRef.current = true;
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
  }, [demo, stopWebcam, setError, videoRef, webcamRef, setStreamHealth, urlRef, captureKindRef, resetTracks, setUrl, activeRef]);
  // Another video must not start because the previous one was playing.
  useEffect(() => { resumeRef.current = false; }, [url]);
}
