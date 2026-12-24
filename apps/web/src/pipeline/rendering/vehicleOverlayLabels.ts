/** Keep a speed reading in every available label size when there is real
 * speed evidence. IDs and then class names yield space before speed does. */
export interface VehicleLabelSource {
  id: number;
  className: string;
  speedKmh?: number | null;
  isPredicted?: boolean;
  provisional?: boolean;
}

export function vehicleOverlayLabels(track: VehicleLabelSource, idPrefix = '#'): readonly [string, string, string] {
  const vehicleClass = track.className.trim().toUpperCase() || 'VEHICLE';
  if (track.provisional) return [vehicleClass, vehicleClass, vehicleClass];
  const identity = idPrefix + track.id + ' ' + vehicleClass;
  const speed = vehicleSpeedLabel(track);
  return speed ? [identity + ' ' + speed, vehicleClass + ' ' + speed, speed] : [identity, identity, vehicleClass];
}

export function vehicleSpeedLabel(track: VehicleLabelSource) {
  return !track.provisional && !track.isPredicted && track.speedKmh != null && Number.isFinite(track.speedKmh) &&
    track.speedKmh >= 0 && track.speedKmh <= 160 ? '≈' + Math.round(track.speedKmh) + ' km/h' : '';
}
