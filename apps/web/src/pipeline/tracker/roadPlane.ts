/**
 * Distances on a road whose geometry has been measured. Speed needs this: a
 * picture alone cannot say how far away anything is. Only the sample clip has
 * it; the live cameras can be re-aimed and uploaded video is unknown.
 */
export type Road = {
  /** Where the road's lines meet, as fractions of the picture's width and height. */
  vanishX: number; horizonY: number;
  /** A point `drop` picture-heights below the horizon is `depth / drop` metres away. */
  depth: number;
  /** Camera height above the road in metres, for sideways distance. */
  cameraHeight: number;
};

/** The sample clip, measured from its own lane markings in a 960 x 540 frame:
 * 6 m dashes repeating every 12 m and 18 m, in lanes 3.75 m wide. */
export const SAMPLE_ROAD: Road = { vanishX: 655 / 960, horizonY: 275 / 540, depth: 10500 / 540, cameraHeight: 7.4 };

// Further up the picture than this, one pixel is several metres of road.
const MIN_DROP = 90 / 540;

/** Where on the road a picture point lies, in metres; null if too far to tell. */
export function groundPoint(road: Road, x: number, y: number, width: number, height: number) {
  const drop = y / height - road.horizonY;
  if (!(drop >= MIN_DROP)) return null;
  return { across: road.cameraHeight * (x - road.vanishX * width) / (drop * height), along: road.depth / drop };
}

type Box = { x: number; y: number; w: number; h: number };

// Past this a box is too small to say where the wheels touch the road.
const FARTHEST = 95;

/**
 * Speed along a vehicle's path, from where it meets the road in each sighting.
 * All sightings count, the near ones most, so one loose box cannot make the
 * reading jump. Null while the sightings are too few or too scattered.
 */
export function pathKmh(road: Road, path: readonly (Box & { t: number })[], width: number, height: number): number | null {
  const points = path.flatMap(box => {
    const point = groundPoint(road, box.x, box.y + box.h / 2, width, height);
    // One pixel is more road the further away it is.
    return point && point.along <= FARTHEST ? [{ ...point, t: box.t, weight: 1 / point.along ** 4 }] : [];
  });
  const first = points[0], last = points[points.length - 1];
  if (points.length < 4 || last.t - first.t < .9) return null;
  const total = points.reduce((sum, p) => sum + p.weight, 0);
  const mean = (value: (p: typeof first) => number) => points.reduce((sum, p) => sum + p.weight * value(p), 0) / total;
  const t = mean(p => p.t), across = mean(p => p.across), along = mean(p => p.along);
  const spread = mean(p => (p.t - t) ** 2);
  if (spread < .01) return null;
  const vx = mean(p => (p.t - t) * (p.across - across)) / spread;
  const vz = mean(p => (p.t - t) * (p.along - along)) / spread;
  // How far the sightings lie from the fitted path decides whether to believe it.
  const scatter = Math.sqrt(mean(p => (p.along - along - vz * (p.t - t)) ** 2));
  const doubt = 3.6 * scatter / Math.sqrt(spread * points.length);
  const kmh = 3.6 * Math.hypot(vx, vz);
  return doubt <= Math.max(4, kmh * .1) && kmh <= 170 ? kmh : null;
}
