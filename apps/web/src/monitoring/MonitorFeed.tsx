import { useEffect, useRef } from 'react';
import Hls from 'hls.js';
import type { MonitorSource } from './sources';
import { STALL_MS } from './schedule';

export type FeedStatus = 'idle' | 'connecting' | 'live' | 'buffering' | 'offline';
export interface FeedElements { video: HTMLVideoElement; overlay: HTMLCanvasElement }
export type FeedEvent = { status: FeedStatus; message?: string };

interface Props {
  source: MonitorSource;
  enabled: boolean;
  attempt: number;
  register: (elements: FeedElements | null) => void;
  onStatus: (event: FeedEvent) => void;
  onFrame: (mediaTime: number) => void;
}

/** Direct, credential-free HLS playback. No service-side relay or media recording.
 * A real advancing decoded frame, not a manifest or playing event, means live. */
export function MonitorFeed({ source, enabled, attempt, register, onStatus, onFrame }: Props) {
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
    let reconnectTimer = 0, reconnects = 0, connection = 0;
    let triedLiveSeek = false;
    let frameId = 0, raf = 0, loadedAt = performance.now(), lastTime = -1;
    let current: FeedStatus = 'connecting';
    const recentStalls: number[] = [];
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
      }, 5000 * reconnects);
    }
    handlers.current.onStatus({ status: 'connecting' });
    v.addEventListener('waiting', buffering);
    v.addEventListener('stalled', buffering);
    v.addEventListener('error', videoError);
    v.addEventListener('ended', ended);
    v.addEventListener('loadedmetadata', play);
    function connect() {
      const token = ++connection;
      if (Hls.isSupported()) {
        hls = new Hls({
          lowLatencyMode: false, maxBufferLength: 12, maxMaxBufferLength: 20, backBufferLength: 4,
          capLevelToPlayerSize: false,
          // Iowa's 7-fragment window is shorter than Caltrans. Start closer to
          // the live edge so an old segment is less likely to disappear.
          liveSyncDurationCount: source.provider === 'Iowa DOT' ? 2 : 3,
          liveMaxLatencyDurationCount: source.provider === 'Iowa DOT' ? 5 : 8,
          manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 15000, maxLoadTimeMs: 25000,
            timeoutRetry: { maxNumRetry: 1, retryDelayMs: 2000, maxRetryDelayMs: 2000 },
            errorRetry: { maxNumRetry: 1, retryDelayMs: 2000, maxRetryDelayMs: 2000 } } },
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
    connect();
    if (!failed) {
      if ('requestVideoFrameCallback' in v) frameId = v.requestVideoFrameCallback(frame);
      else raf = requestAnimationFrame(fallback);
    }
    const watchdog = window.setInterval(() => {
      if (failed || recovering) return;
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
      if (elapsed > (lastTime < 0 ? 20_000 : STALL_MS)) reconnect('No new decoded frames from the provider.');
    }, 1000);
    return () => {
      closed = true;
      clearInterval(watchdog);
      clearTimeout(reconnectTimer);
      if (frameId) v.cancelVideoFrameCallback(frameId);
      if (raf) cancelAnimationFrame(raf);
      v.removeEventListener('waiting', buffering);
      v.removeEventListener('stalled', buffering);
      v.removeEventListener('error', videoError);
      v.removeEventListener('ended', ended);
      v.removeEventListener('loadedmetadata', play);
      releaseMedia();
    };
  }, [source, enabled, attempt]);

  return <div className="vg-monitor-media">
    <video ref={video} muted playsInline autoPlay crossOrigin="anonymous" aria-label={source.name + ' video'} />
    <canvas ref={overlay} className="vg-monitor-overlay" aria-hidden="true" />
  </div>;
}
