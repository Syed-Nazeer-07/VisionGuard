export interface VehicleLabelSource {
  id: number;
  className: string;
  speedKmh?: number | null;
  motion?: 'moving' | 'stopped' | null;
  isPredicted?: boolean;
  provisional?: boolean;
}

const typeName = (className: string) => {
  const name = className.trim().toLowerCase() || 'vehicle';
  return name[0].toUpperCase() + name.slice(1);
};

/** An estimate, and marked as one. Empty where there is none to trust. */
function speedText(track: VehicleLabelSource) {
  const kmh = track.speedKmh;
  if (track.provisional || track.isPredicted || kmh == null || !Number.isFinite(kmh) || kmh < 0 || kmh > 170) return '';
  return track.motion === 'stopped' ? 'stopped' : '≈' + Math.round(kmh) + ' km/h';
}

/** The text on the video: type and number, then speed where the road has been
 * measured. The wording never varies, so a label keeps its size. */
export function vehicleLabel(track: VehicleLabelSource) {
  const type = typeName(track.className);
  if (track.provisional) return type;
  const speed = speedText(track);
  return type + ' ' + track.id + (speed && ' · ' + speed);
}

/** For the list beside the video: a speed, or else whether it is moving. */
export function vehicleSpeedLabel(track: VehicleLabelSource) {
  if (track.provisional || track.isPredicted) return '';
  return speedText(track) || (track.motion ?? '');
}
