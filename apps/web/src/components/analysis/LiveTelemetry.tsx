type LiveTelemetryProps = {
  frameClasses?: string[];
  detections: number | null;
  tracks: number;
  classes: Record<string, number>;
  fastest: number | null;
  calibrated?: boolean;
  frames: number;
  provider: string;
  fallbackReason: string;
  latency: number | null;
  inferenceFps: number | null;
  playbackFps: number | null;
  overlayAgeMs: number | null;
};

export function LiveTelemetry({
  frameClasses, detections, tracks, classes, fastest, calibrated = false, frames, provider, fallbackReason, latency,
  inferenceFps, playbackFps, overlayAgeMs
}: LiveTelemetryProps) {
  if (frameClasses) {
    classes = {};
    for (const name of frameClasses) classes[name] = (classes[name] ?? 0) + 1;
  }
  // Keep the same row under the user's eye through brief detection gaps.
  const primary = ['car', 'truck', 'bus', 'motorcycle'];
  const extra = Object.keys(classes).filter(label => !primary.includes(label)).sort();
  const entries = [...primary, ...extra].map(label => [label, classes[label] ?? 0] as const);
  const sampled = !!frameClasses || detections !== null || tracks > 0;
  const total = entries.reduce((sum, [, count]) => sum + Math.max(0, count), 0);
  return (
    <aside className="vg-live-telemetry vg-panel" id="vg-analysis-telemetry" aria-labelledby="vg-telemetry-title">
      <div className="vg-section-head"><h2 id="vg-telemetry-title">{frameClasses ? 'Frame inspection' : 'Live observations'}</h2></div>
      <dl className="vg-live-counts">
        <div><dt>Detections</dt><dd>{frameClasses?.length ?? detections ?? '—'}</dd></div>
        {!frameClasses && <div><dt>Observed tracks</dt><dd>{detections === null && !tracks ? '—' : tracks}</dd></div>}
      </dl>
      <section className="vg-live-classes" aria-label="Visible vehicle classes">
        <h3>Vehicle classes</h3>
        <ul>{entries.map(([label, count]) => (
          <li key={label} className="vg-class-observation">
            <span>{label}</span>
            <div className="vg-class-meter" aria-hidden="true">
              <span style={{width: (total > 0 ? count / total * 100 : 0) + '%'}}/>
            </div>
            <strong>{sampled ? count : '—'}</strong>
          </li>
        ))}</ul>
      </section>
      {!frameClasses && <div className="vg-live-speed">
        <span>Top speed</span>
        <strong>{fastest === null ? '—' : '≈' + Math.round(fastest) + ' km/h'}</strong>
        <small>{calibrated ? 'Estimated on the calibrated road area' : 'Uncalibrated estimate'}</small>
      </div>}
      <details className="vg-live-performance">
        <summary>Performance {provider && <span>{provider === 'wasm' ? 'WASM' : 'WebGPU'}</span>}</summary>
        <dl>
          <div><dt>Last worker frame</dt><dd>{latency === null ? '—' : latency + ' ms'}</dd></div>
          <div><dt>Inference FPS</dt><dd>{inferenceFps?.toFixed(1) ?? '—'}</dd></div>
          <div><dt>Playback FPS</dt><dd>{playbackFps?.toFixed(1) ?? '—'}</dd></div>
          <div><dt>Overlay source age</dt><dd>{overlayAgeMs === null ? '—' : overlayAgeMs + ' ms'}</dd></div>
          <div><dt>Inference frames</dt><dd>{frames}</dd></div>
        </dl>
        {fallbackReason && <p>WebGPU unavailable in this session. {fallbackReason}</p>}
      </details>
    </aside>
  );
}
