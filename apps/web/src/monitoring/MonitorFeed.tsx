import { useEffect, useRef } from 'react';
import Hls from 'hls.js';
import type { MonitorSource } from './sources';
import { STALL_MS } from './schedule';

export type FeedStatus = 'idle' | 'connecting' | 'live' | 'buffering' | 'offline';
export interface FeedElements { video: HTMLVideoElement; overlay: HTMLCanvasElement }
export type FeedEvent = { status: FeedStatus; message?: string };

const SLEEP_AFTER_MS = 180_000;

interface Props {
  source: MonitorSource;
  enabled: boolean;
  active?: boolean;
  attempt: number;
  /** Shown until the first live picture arrives. */
  poster?: string;
  register: (elements: FeedElements | null) => void;
  onStatus: (event: FeedEvent) => void;
  onFrame: (mediaTime: number) => void;
}

/** Direct, credential-free HLS playback. No service-side relay or media recording.
 * A real advancing decoded frame, not a manifest or playing event, means live. */
export function MonitorFeed({ source, enabled, active = true, attempt, poster, register, onStatus, onFrame }: Props) {
  const activeRef = useRef(active);
  activeRef.current = active;
  const visibility = useRef<() => void>(() => {});
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const handlers = useRef({ register, onStatus, onFrame });
  useEffect(() => { handlers.current = { register, onStatus, onFrame }; }, [register, onStatus, onFrame]);

  useEffect(() => {
    const v = video.current!, over = overlay.current!;
    handlers.current.register({ video: v, overlay: over });
    return () => handlers.current.register(null);
  }, []);

  useEffect(() => {
    const v = video.current!;
    if (!enabled) return;
    let closed = false, failed = false, recovering = false, hls: Hls | null = null;
    let reconnectTimer = 0, reconnects = 0, connection = 0, connectedAt = 0;
    let triedLiveSeek = false;
    let backgroundProgress = -1, backgroundFrames = -1, background = document.hidden || !activeRef.current;
    let frameId = 0, raf = 0, loadedAt = performance.now(), lastTime = -1;
    let current: FeedStatus = 'connecting';
    const recentStalls: number[] = [];
    // Off screen for a few minutes: stop downloading video nobody sees.
    let hiddenSince = background ? performance.now() : 0, asleep = false;
    function sleep() {
      asleep = true;
      hls?.stopLoad();
      v.pause();
    }
    function wake() {
      asleep = false;
      hls?.startLoad(-1);
      if (hls && Number.isFinite(hls.liveSyncPosition)) v.currentTime = hls.liveSyncPosition!;
    }
    function report(status: FeedStatus, message?: string) {
      if (closed || (current === status && !message)) return;
      if (status === 'buffering' && current === 'live' && !recovering) recentStalls.push(performance.now());
      current = status;
      handlers.current.onStatus({ status, message });
    }
    function releaseMedia() {
      connection++;
      hls?.destroy();
      hls = null;
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
    function fail(message: string) {
      if (closed || failed) return;
      failed = true;
      report('offline', message);
      releaseMedia();
    }
    function decoded(mediaTime: number) {
      if (closed || failed || recovering || v.paused || v.seeking || v.readyState < 2 || !Number.isFinite(mediaTime)) return;
      if (Math.abs(mediaTime - lastTime) < .001) return;
      lastTime = mediaTime;
      // A camera that has played well since its last reconnect gets another.
      if (reconnects && performance.now() - connectedAt > 30_000) reconnects = 0;
      loadedAt = performance.now();
      triedLiveSeek = false;
      report('live');
      handlers.current.onFrame(mediaTime);
    }
    function frame(_now: number, metadata: VideoFrameCallbackMetadata) {
      decoded(metadata.mediaTime);
      if (!closed && !failed) frameId = v.requestVideoFrameCallback(frame);
    }
    function fallback() {
      decoded(v.currentTime);
      if (!closed && !failed) raf = requestAnimationFrame(fallback);
    }
    function play() {
      const token = connection;
      void v.play().catch(() => { if (!closed && !recovering && token === connection) reconnect('Playback could not start.'); });
    }
    function buffering() {
      // HLS may emit waiting at every fragment boundary. A short gap should
      // not conceal the decoded image or reset the independent tracker.
      if (!failed && current === 'live' && performance.now() - loadedAt > 1500) report('buffering');
    }
    function videoError() { if (!recovering && !failed) reconnect('The browser could not decode this source.'); }
    function ended() { if (!recovering) fail('The source ended; a continuous feed is not available.'); }
    function reconnect(message: string) {
      if (closed || failed || recovering) return;
      if (reconnects >= 1) { fail(message + ' Trying an alternate camera when available.'); return; }
      recovering = true;
      reconnects++;
      recentStalls.length = 0;
      report('buffering', message + ' Reconnecting…');
      releaseMedia();
      lastTime = -1;
      triedLiveSeek = false;
      reconnectTimer = window.setTimeout(() => {
        if (closed || failed) return;
        recovering = false;
        loadedAt = performance.now();
        connect();
      }, 1500 * reconnects);
    }
    handlers.current.onStatus({ status: 'connecting' });
    v.addEventListener('waiting', buffering);
    v.addEventListener('stalled', buffering);
    v.addEventListener('error', videoError);
    v.addEventListener('ended', ended);
    v.addEventListener('loadedmetadata', play);
    function connect() {
      const token = ++connection;
      connectedAt = performance.now();
      if (Hls.isSupported()) {
        hls = new Hls({
          lowLatencyMode: false, startFragPrefetch: true, maxBufferLength: 30, maxMaxBufferLength: 40, backBufferLength: 3,
          capLevelToPlayerSize: false,
          // About 12 seconds behind live, so a slow piece is absorbed
          // without a pause.
          liveSyncDurationCount: 4,
          liveMaxLatencyDurationCount: 6,
          manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 12000, maxLoadTimeMs: 15000,
            timeoutRetry: { maxNumRetry: 1, retryDelayMs: 500, maxRetryDelayMs: 1000 },
            errorRetry: { maxNumRetry: 1, retryDelayMs: 500, maxRetryDelayMs: 1000 } } },
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (token !== connection) return;
          if (data.fatal) reconnect('Stream unavailable (' + data.details + ').');
          else if (data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR && data.response?.code === 404 && hls &&
              Number.isFinite(hls.liveSyncPosition) && v.readyState >= 1 && !triedLiveSeek) {
            triedLiveSeek = true;
            v.currentTime = hls.liveSyncPosition!;
          }
        });
        hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
          if (token === connection && !data.details.live) fail('Provider returned a recording, not an ongoing live stream.');
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => { if (token === connection) play(); });
        hls.attachMedia(v);
        hls.loadSource(source.url);
      } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = source.url;
      } else {
        fail('HLS is not supported by this browser.');
      }
    }
    // A discarded StrictMode mount must not open a second manifest request.
    queueMicrotask(() => { if (!closed) connect(); });
    if (!failed) {
      if ('requestVideoFrameCallback' in v) frameId = v.requestVideoFrameCallback(frame);
      else raf = requestAnimationFrame(fallback);
    }
    // rVFC is a presentation callback and may be suspended on hidden tabs
    // or an offscreen route even while media keeps downloading. Only submit an
    // offscreen sample when the browser reports newly decoded frames; keep
    // the HLS connection otherwise and recover on return.
    function backgroundTick() {
      const nowHidden = document.hidden || !activeRef.current;
      if (nowHidden && !background) hiddenSince = performance.now();
      if (background && !nowHidden) {
        if (asleep) wake();
        loadedAt = performance.now();
        triedLiveSeek = false;
        recentStalls.length = 0;
        if (v.paused) play();
      }
      background = nowHidden;
      if (!nowHidden || failed || recovering || v.readyState < 2) return;
      const quality = v.getVideoPlaybackQuality?.();
      const count = quality ? quality.totalVideoFrames - quality.droppedVideoFrames : -1;
      if (count > backgroundFrames && count > 0 && v.currentTime !== backgroundProgress) {
        backgroundFrames = count;
        backgroundProgress = v.currentTime;
        decoded(v.currentTime);
      }
    }
    visibility.current = backgroundTick;
    v.addEventListener('timeupdate', backgroundTick);
    document.addEventListener('visibilitychange', backgroundTick);
    const watchdog = window.setInterval(() => {
      if (failed || recovering) return;
      backgroundTick();
      if (background) {
        if (asleep) return;
        if (performance.now() - hiddenSince > SLEEP_AFTER_MS && v.readyState >= 2) { sleep(); return; }
        // Never reconnect just because the OS/browser suppresses presentation.
        if (v.paused && !v.ended && v.readyState >= 2) play();
        return;
      }
      const now = performance.now();
      const elapsed = now - loadedAt;
      while (recentStalls.length && now - recentStalls[0] > 45_000) recentStalls.shift();
      if (recentStalls.length >= 3) { reconnect('Repeated playback stalls.'); return; }
      if (!triedLiveSeek && elapsed > 8_000 && hls && Number.isFinite(hls.liveSyncPosition) && v.readyState >= 1) {
        triedLiveSeek = true;
        v.currentTime = hls.liveSyncPosition!;
        play();
      }
      if (lastTime >= 0 && elapsed > 2500 && current === 'live') report('buffering');
      // Starting over throws away what has arrived, so allow a slow first piece.
      if (elapsed > (lastTime < 0 ? 30_000 : STALL_MS)) reconnect('No new decoded frames from the provider.');
    }, 1000);
    return () => {
      closed = true;
      visibility.current = () => {};
      clearInterval(watchdog);
      clearTimeout(reconnectTimer);
      if (frameId) v.cancelVideoFrameCallback(frameId);
      if (raf) cancelAnimationFrame(raf);
      v.removeEventListener('timeupdate', backgroundTick);
      document.removeEventListener('visibilitychange', backgroundTick);
      v.removeEventListener('waiting', buffering);
      v.removeEventListener('stalled', buffering);
      v.removeEventListener('error', videoError);
      v.removeEventListener('ended', ended);
      v.removeEventListener('loadedmetadata', play);
      releaseMedia();
    };
  }, [source, enabled, attempt]);
  // Coming back to the page resumes at once, not at the next check.
  useEffect(() => { visibility.current(); }, [active]);

  return <div className="vg-monitor-media">
    <video ref={video} muted playsInline autoPlay preload="auto" poster={poster} crossOrigin="anonymous" aria-label={source.name + ' video'} />
    <canvas ref={overlay} className="vg-monitor-overlay" aria-hidden="true" />
  </div>;
}
