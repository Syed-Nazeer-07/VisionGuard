/**
 * Speed without any setup. Vehicles have known typical sizes, so every car seen
 * says how many pixels make a metre at its height in the picture. Fitting those
 * over the whole frame gives one road scale. It is an estimate, not a
 * measurement, and is always shown with "≈".
 */
type Box = { x: number; y: number; w: number; h: number };
type Sample = { y: number; ppm: number };

/** Metres spanned by a box's width, from its shape: end-on to side-on. */
function spanMetres(name: string, box: Box) {
  const [width, length] = name === 'truck' ? [2.5, 9] : name === 'bus' ? [2.55, 11] : [1.85, 4.5];
  const side = Math.max(0, Math.min(1, (box.w / box.h - 1.15) / 1.35));
  return width + (length - width) * side;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];

export class RoadScale {
  private samples: Sample[] = [];

  add(name: string, box: Box) {
    // Cars vary least in size, so they are the reference.
    if (name !== 'car' || box.w < 14 || box.h < 10) return;
    this.samples.push({ y: box.y + box.h / 2, ppm: box.w / spanMetres(name, box) });
    if (this.samples.length > 240) this.samples.shift();
  }

  /** Pixels per metre at a road height, plus how fast it changes with height. */
  at(y: number): { ppm: number; slope: number } | null {
    const samples = this.samples;
    if (samples.length < 6) return null;
    const meanY = samples.reduce((sum, s) => sum + s.y, 0) / samples.length;
    const meanP = samples.reduce((sum, s) => sum + s.ppm, 0) / samples.length;
    let top = 0, bottom = 0;
    for (const s of samples) { top += (s.y - meanY) * (s.ppm - meanP); bottom += (s.y - meanY) ** 2; }
    const spread = Math.sqrt(bottom / samples.length);
    const slope = spread > 25 ? Math.max(0, top / bottom) : 0;
    const values = samples.map(s => s.ppm);
    if (!slope) return { ppm: median(values), slope: 0 };
    const lowest = Math.min(...values), highest = Math.max(...values);
    return { ppm: Math.max(lowest, Math.min(highest, meanP + slope * (y - meanY))), slope };
  }

  speed(from: Box, to: Box, seconds: number, frameWidth: number): number | null {
    const dx = to.x - from.x;
    const fromRoad = from.y + from.h / 2, toRoad = to.y + to.h / 2;
    const dy = toRoad - fromRoad;
    // Less than a tenth of the vehicle's size is box noise: it is standing.
    if (Math.hypot(dx, dy) < Math.max(2, Math.min(to.w, to.h) * .1)) return 0;
    const a = this.at(fromRoad), b = this.at(toRoad);
    if (!a || !b || seconds <= 0) return null;
    let metres: number;
    if (a.slope) {
      // Flat road seen in perspective: each picture point is a place on the
      // ground, so its sideways and forward distance follow from the scale there.
      const centre = frameWidth / 2, focal = frameWidth;
      metres = Math.hypot((to.x - centre) / b.ppm - (from.x - centre) / a.ppm, focal / b.ppm - focal / a.ppm);
    } else {
      // Every vehicle seen so far was at one height: assume forward movement
      // covers twice the road per pixel that sideways movement does.
      metres = Math.hypot(dx, dy * 2) / a.ppm;
    }
    const kmh = 3.6 * metres / seconds;
    return Number.isFinite(kmh) && kmh <= 180 ? kmh : null;
  }
}
