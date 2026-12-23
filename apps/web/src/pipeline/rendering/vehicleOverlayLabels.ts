/** Full label for a clear vehicle box; compact class tag for crowded scenes.
 * Missing speed is not a fault. Do not add a placeholder to every vehicle. */
export interface VehicleLabelSource {
  id: number;
  className: string;
  speedKmh: number | null;
  isPredicted?: boolean;
  provisional?: boolean;
}

export function vehicleOverlayLabels(track: VehicleLabelSource): readonly [string, string, string] {
  const vehicleClass = track.className.trim().toUpperCase() || 'VEHICLE';
  if (track.provisional) return [vehicleClass, vehicleClass, vehicleClass];
  const identity = '#' + track.id + ' ' + vehicleClass;
  const speed = !track.isPredicted && track.speedKmh !== null && Number.isFinite(track.speedKmh) &&
    track.speedKmh >= 0 && track.speedKmh <= 160 ? ' ≈' + Math.round(track.speedKmh) + ' km/h*' : '';
  return [identity + speed, identity, vehicleClass];
}
