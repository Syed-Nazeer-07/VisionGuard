/** Keep a speed reading in every available label size when there is real
 * speed evidence. IDs and then class names yield space before speed does. */
export interface VehicleLabelSource {
  id: number;
  className: string;
  speedKmh?: number | null;
  motion?: 'moving' | 'stopped' | null;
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

/** A speed where the road has been measured, otherwise whether it is moving. */
export function vehicleSpeedLabel(track: VehicleLabelSource) {
  if (track.provisional || track.isPredicted) return '';
  if (track.motion === 'stopped') return 'stopped';
  const kmh = track.speedKmh;
  if (kmh != null && Number.isFinite(kmh) && kmh >= 0 && kmh <= 160) return '≈' + Math.round(kmh) + ' km/h';
  return track.motion ?? '';
}
