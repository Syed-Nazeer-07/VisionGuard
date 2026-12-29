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

/** Speed between two sightings, from where the vehicle meets the road. */
export function roadKmh(road: Road, from: Box, to: Box, seconds: number, width: number, height: number): number | null {
  const a = groundPoint(road, from.x, from.y + from.h / 2, width, height);
  const b = groundPoint(road, to.x, to.y + to.h / 2, width, height);
  return a && b && seconds > 0 ? 3.6 * Math.hypot(b.across - a.across, b.along - a.along) / seconds : null;
}
