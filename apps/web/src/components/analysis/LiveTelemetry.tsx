import type { LiveTrack } from '../../pipeline/tracker/liveProjection';
import { vehicleSpeedLabel } from '../../pipeline/rendering/vehicleOverlayLabels';

type Diagnostics = {
  frames: number; provider: string; fallbackReason: string; latency: number | null; detections: number | null;
  tracks: number; inferenceFps: number | null; playbackFps: number | null; overlayAgeMs: number | null;
};

const TYPES = ['car', 'truck', 'bus', 'motorcycle'];

/** What is on screen right now: a total, a count per type and each vehicle. */
export function LiveTelemetry({ vehicles, sampled, diagnostics }: {
  vehicles: readonly LiveTrack[]; sampled: boolean; diagnostics?: Diagnostics;
}) {
  const counts: Record<string, number> = {};
  for (const vehicle of vehicles) counts[vehicle.className] = (counts[vehicle.className] ?? 0) + 1;
  const types = [...TYPES, ...Object.keys(counts).filter(name => !TYPES.includes(name)).sort()];
  return (
    <aside className="vg-live-telemetry vg-panel" id="vg-analysis-telemetry" aria-labelledby="vg-telemetry-title">
      <div className="vg-vehicle-total">
        <h2 id="vg-telemetry-title">On screen</h2>
        <strong data-empty={!sampled}>{sampled ? vehicles.length : '—'}</strong>
      </div>
      <dl className="vg-type-counts" aria-label="Vehicles by type">
        {types.map(name => <div key={name}><dt>{name}</dt><dd>{sampled ? counts[name] ?? 0 : '—'}</dd></div>)}
      </dl>
      <ul className="vg-vehicle-list" aria-label="Vehicles in view">
        {vehicles.length ? [...vehicles].sort((a, b) => a.id - b.id).map(vehicle =>
          <li key={vehicle.id}>
            <span>#{vehicle.id}</span><span>{vehicle.className}</span>
            <strong>{vehicleSpeedLabel(vehicle)}</strong>
          </li>) : <li className="vg-vehicle-none">{sampled ? 'No vehicles in view.' : 'Play a video to see vehicles.'}</li>}
      </ul>
      {diagnostics && <details className="vg-live-performance">
        <summary>Diagnostics</summary>
        <dl>
          <div><dt>Runtime</dt><dd>{diagnostics.provider || '—'}</dd></div>
          <div><dt>Detections</dt><dd>{diagnostics.detections ?? '—'}</dd></div>
          <div><dt>Tracks</dt><dd>{diagnostics.tracks}</dd></div>
          <div><dt>Last worker frame</dt><dd>{diagnostics.latency === null ? '—' : diagnostics.latency + ' ms'}</dd></div>
          <div><dt>Inference FPS</dt><dd>{diagnostics.inferenceFps?.toFixed(1) ?? '—'}</dd></div>
          <div><dt>Playback FPS</dt><dd>{diagnostics.playbackFps?.toFixed(1) ?? '—'}</dd></div>
          <div><dt>Overlay source age</dt><dd>{diagnostics.overlayAgeMs === null ? '—' : diagnostics.overlayAgeMs + ' ms'}</dd></div>
          <div><dt>Inference frames</dt><dd>{diagnostics.frames}</dd></div>
        </dl>
        {diagnostics.fallbackReason && <p>WebGPU unavailable. {diagnostics.fallbackReason}</p>}
      </details>}
    </aside>
  );
}
