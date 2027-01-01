import { useEffect } from 'react';
import type { LiveTrack } from '../../pipeline/tracker/liveProjection';
import { localAnalysisStorage } from '../../services/localAnalysisStorage';
import { paintLiveOverlay } from '../../pipeline/rendering/liveOverlay';
import { displayedVideoMediaTime } from '../../pipeline/worker/frameSync';
import { analysisPaintIntervalMs, shouldPaintAnalysisFrame } from '../../services/frameBudget';
import { appendQualityFrame } from '../../services/qualityTrace';
import { shouldPaintLiveOverlay } from '../../services/streamRecovery';
import { useAuthStore } from '../../store/auth';
import { asVehicles } from './shared';
import type { Observation } from './shared';
import type { AnalysisRefs } from './useAnalysisRefs';
import type { AnalysisState } from './useAnalysisState';

/** Paints the held frame and its boxes, and publishes what is on screen. */
export function useOverlayPainter(refs: AnalysisRefs, state: AnalysisState, { active, demo }: {
  active: boolean;
  demo: boolean;
}) {
  const { qualityEnabledRef, qualityFramesRef, currentFileRef, lastPresentedAtRef, presentedMediaTimeRef,
    captureStalledRef, captureKindRef, videoRef, canvasRef, urlRef, activeRef, readyRef, trackerRef, viewRef,
    resultsRef, paintCountRef, labelAnchorsRef, pointerRef, completionTimesRef } = refs;
  const { inspectFrames, inspection, showBoxes, showLabels, setVehicles, setPerformanceStats, url, setPosition,
    setVisibleCount } = state;
  // Paint the held frame together with the boxes that belong to it.
  useEffect(() => {
    // Keep live capture mounted across routes, but don't paint invisible video.
    if (!active) return;
    let animation = 0;
    let lastPaint = 0;
    let lastUI = 0;
    let lastSaved = 0;
    let lastPerformance = 0;
    let pausedFrame: { pointer: typeof pointerRef.current; time: number; observation: Observation | null; version: number; width: number; height: number; dpr: number } | null = null;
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
        const observation = reviewing ? inspection : null;
        const version = resultsRef.current;
        if (staticFrame && pausedFrame?.time === video.currentTime && pausedFrame.observation === observation && pausedFrame.version === version && pausedFrame.pointer === pointerRef.current &&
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
        let visibleTracks: LiveTrack[] = [];
        let drawnTime: number | null = null;
        let overlayAgeMs: number | null = null;
        if (context) {
          context.clearRect(0, 0, canvas.width, canvas.height);
          if ((observation || version) && video.videoWidth && video.videoHeight &&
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
            // Pausing keeps the held picture, so neither it nor its boxes jump.
            const held = !showBoxes || observation ? undefined
              : video.paused ? viewRef.current.current() : viewRef.current.frame(displayedTime);
            if (held) {
              const fit = Math.min(canvas.width / frameWidth, canvas.height / frameHeight);
              context.fillStyle = '#000';
              context.fillRect(0, 0, canvas.width, canvas.height);
              context.drawImage(held.canvas, (canvas.width - frameWidth * fit) / 2,
                (canvas.height - frameHeight * fit) / 2, frameWidth * fit, frameHeight * fit);
            }
            drawnTime = held?.time ?? displayedTime;
            const tracks = observation ? asVehicles(observation.tracks, observation.time) :
              asVehicles(trackerRef.current.draw(drawnTime), drawnTime);
            visibleTracks = paintLiveOverlay(context, tracks,
              { width: frameWidth, height: frameHeight }, { width, height, dpr },
              labelAnchorsRef.current, time, { boxes: showBoxes, labels: showLabels, inspection: reviewing, pointer: pointerRef.current });
            if (showBoxes && visibleTracks.length) overlayAgeMs = Math.round(Math.max(0, displayedTime - drawnTime) * 1000);
          }
        }
        // Include empty video frames as well as tracked ones: these are vital
        // for measuring false positives and ghost boxes after scene exits.
        if (qualityEnabledRef.current && currentFileRef.current && readyRef.current &&
            video.videoWidth > 0 && video.videoHeight > 0 &&
            !video.paused && !video.ended && !video.seeking) {
          appendQualityFrame(qualityFramesRef.current,
            drawnTime ?? video.currentTime,
            video.videoWidth, video.videoHeight, visibleTracks, overlayAgeMs, showBoxes,
            {tracked: visibleTracks, projected: visibleTracks});
        }
        if (time - lastUI > 250) {
          lastUI = time;
          if (staticFrame) pausedFrame = { pointer: pointerRef.current, time: video.currentTime, observation, version, width, height, dpr };
          setPosition(video.currentTime);
          const observed = visibleTracks.filter(track => !track.provisional);
          setVehicles(observed);
          if (paintCountRef.current !== observed.length) {
            paintCountRef.current = observed.length;
            setVisibleCount(observed.length);
          }
        }
        if (time - lastPerformance >= 1000 && qualityEnabledRef.current) {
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
          const account = (demo ? undefined : useAuthStore.getState().user?.id);
          if (account) void localAnalysisStorage.savePosition(video.currentTime, account).catch(() => {});
        }
      }
      animation = requestAnimationFrame(render);
    };
    animation = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animation);
  }, [
    active, showBoxes, showLabels, url, inspection, inspectFrames, demo, canvasRef, captureKindRef,
    presentedMediaTimeRef, videoRef, qualityFramesRef, setVehicles, labelAnchorsRef, viewRef,
    completionTimesRef, activeRef, setPerformanceStats, setVisibleCount, captureStalledRef, resultsRef,
    paintCountRef, setPosition, readyRef, urlRef, pointerRef, qualityEnabledRef, currentFileRef,
    lastPresentedAtRef, trackerRef
  ]);
}
