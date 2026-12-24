import { hasExitedVideoFrame, type LiveTrack } from './liveProjection';

export interface GrayFrame {
  time: number;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  pixels: Uint8Array;
}

/** Small preview of a decoded video frame. No seeking or file copy. */
export function takeGrayFrame(
  video: HTMLVideoElement,
  time: number,
  canvas: HTMLCanvasElement
): GrayFrame | null {
  if (![video.videoWidth, video.videoHeight, time].every(Number.isFinite) ||
      video.videoWidth <= 0 || video.videoHeight <= 0 || time < 0) return null;
  // 448px preserves distant motorcycles that become <7 pixels at 320px.
  const factor = Math.min(448 / video.videoWidth, 896 / video.videoHeight);
  const width = Math.max(1, Math.round(video.videoWidth * factor));
  const height = Math.max(1, Math.round(video.videoHeight * factor));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const pixels = new Uint8Array(width * height);
  for (let i = 0; i < pixels.length; i++) {
    const j = i * 4;
    pixels[i] = ((77 * rgba[j] + 150 * rgba[j + 1] + 29 * rgba[j + 2]) >>> 8);
  }
  return { time, width, height, sourceWidth: video.videoWidth, sourceHeight: video.videoHeight, pixels };
}


/** Detect abrupt scene cuts/repositioning before reusing a road calibration or
 * matching unrelated texture. This is a conservative cut guard, not a PTZ
 * pose estimator: gradual zoom/pan still requires manual recalibration. */
export function abruptSceneChange(previous: GrayFrame, current: GrayFrame): boolean {
  if (previous.width !== current.width || previous.height !== current.height ||
      previous.sourceWidth !== current.sourceWidth || previous.sourceHeight !== current.sourceHeight) return true;
  let changed = 0, total = 0;
  for (let y = 2; y < current.height - 2; y += Math.max(2, Math.floor(current.height / 13))) {
    for (let x = 2; x < current.width - 2; x += Math.max(2, Math.floor(current.width / 19))) {
      const offset = y * current.width + x;
      if (Math.abs(previous.pixels[offset] - current.pixels[offset]) > 42) changed++;
      total++;
    }
  }
  return total > 0 && changed / total > .63;
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

type MotionMatch = { dx: number; dy: number; x: number; y: number; error: number };

const FEATURE_OFFSETS = [
  [0, 0], [-.19, -.19], [.19, -.19], [-.19, .19], [.19, .19], [0, -.24], [0, .24]
];
const EDGE_OFFSETS = [
  [-.34, -.34], [.34, -.34], [-.34, .34], [.34, .34], [0, -.38], [0, .38]
];

/** Fit uniform expansion to agreeing, spatially separated image patches.
 * Pixel rounding and local motion can imitate small changes. Keep translation
 * alone when zoom fails to explain the patches substantially better. */
function measuredScale(matches: readonly MotionMatch[], dt: number): number {
  if (matches.length < 4) return 1;
  const sum = matches.reduce((result, match) => ({
    x: result.x + match.x, y: result.y + match.y,
    dx: result.dx + match.dx, dy: result.dy + match.dy
  }), { x: 0, y: 0, dx: 0, dy: 0 });
  const n = matches.length;
  let spread = 0, covariance = 0, translationError = 0;
  for (const match of matches) {
    const x = match.x - sum.x / n, y = match.y - sum.y / n;
    const dx = match.dx - sum.dx / n, dy = match.dy - sum.dy / n;
    spread += x * x + y * y;
    covariance += x * dx + y * dy;
    translationError += dx * dx + dy * dy;
  }
  if (spread < 24 * n || translationError < 1) return 1;
  const improvement = covariance * covariance / spread;
  const delta = covariance / spread;
  if (improvement < .65 * translationError ||
      translationError - improvement > .80 * n ||
      Math.abs(delta) < .025 || Math.abs(delta) > .22) return 1;
  const bound = Math.min(.14, dt * 1.25);
  return 1 + Math.min(bound, Math.max(-bound, delta));
}

function subpixelOffset(before: number, center: number, after: number): number {
  const curvature = before + after - 2 * center;
  return curvature > 0 ? Math.max(-.5, Math.min(.5, (before - after) / (2 * curvature))) : 0;
}

// Scan from the expected motion outwards. Repeating textures can have
// several equal-cost matches. A raster scan biased those ties up and left.
// The search radius is bounded to 24, so reuse one small table per radius.
const searchPatterns = new Map<number, Int8Array>();
function offsetsByDistance(radius: number, step: number) {
  const cached = searchPatterns.get(radius);
  if (cached) return cached;
  const offsets: [number,number][] = [];
  for (let y = -radius; y <= radius; y += step) {
    for (let x = -radius; x <= radius; x += step) offsets.push([x,y]);
  }
  offsets.sort(([x,y],[u,v]) => x*x + y*y - u*u - v*v);
  const pattern = Int8Array.from(offsets.flat());
  searchPatterns.set(radius, pattern);
  return pattern;
}

function matchFeature(
  previous: GrayFrame,
  current: GrayFrame,
  x: number,
  y: number,
  predictedDx: number,
  predictedDy: number,
  search: number,
  patchRadius: number,
  minTexture = 24,
  maxError = 26,
): MotionMatch | null {
  const width = previous.width;
  const height = previous.height;
  const left = Math.round(x);
  const top = Math.round(y);
  if (left - patchRadius < 0 || top - patchRadius < 0 ||
      left + patchRadius >= width || top + patchRadius >= height) return null;

  // Ignore plain asphalt, blank car roofs and repetitive low-detail regions.
  let min = 255;
  let max = 0;
  for (let py = -patchRadius; py <= patchRadius; py += 2) {
    for (let px = -patchRadius; px <= patchRadius; px += 2) {
      const value = previous.pixels[(top + py) * width + left + px];
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  if (max - min < minTexture) return null;

  let best = Infinity;
  let bestDx = 0;
  let bestDy = 0;
  const cx = Math.round(predictedDx);
  const cy = Math.round(predictedDy);
  const radius = Math.min(24, search);
  const sampleCount = (patchRadius + 1) ** 2;

  const patchError = (tx: number, ty: number, limit = Infinity) => {
    let sum = 0;
    for (let py = -patchRadius; py <= patchRadius; py += 2) {
      const rowOld = (top + py) * width + left;
      const rowNew = (ty + py) * width + tx;
      for (let px = -patchRadius; px <= patchRadius; px += 2) {
        sum += Math.abs(previous.pixels[rowOld + px] - current.pixels[rowNew + px]);
      }
      // Remaining absolute differences cannot improve a losing candidate.
      if (sum >= limit) return sum;
    }
    return sum;
  };
  // Preserve dense one-pixel search for ordinary motion. For a long
  // decoded-frame gap, search a wider area on a two-pixel grid and refine
  // several independent minima. A wider window is not a looser error gate.
  const step = radius > 13 ? 2 : 1;
  const seeds: Array<{dx:number;dy:number;error:number}> = [];
  const consider = (dx: number,dy: number,coarse: boolean) => {
    const tx=left+dx,ty=top+dy;
    if (tx-patchRadius<0||tx+patchRadius>=width||ty-patchRadius<0||ty+patchRadius>=height) return;
    const limit=coarse ? (seeds.length>=5 ? seeds[seeds.length-1].error : Infinity) : best;
    const error=patchError(tx,ty,limit);
    if (error<best) { best=error;bestDx=dx;bestDy=dy; }
    if (coarse && (seeds.length<5 || error<seeds[seeds.length-1].error)) {
      seeds.push({dx,dy,error});seeds.sort((a,b)=>a.error-b.error);if(seeds.length>5)seeds.pop();
    }
  };
  // A stationary patch can be identical at several positions along a lane
  // marking. Never turn an unchanged patch into evidence of motion.
  if (patchError(left,top,1) === 0) {
    return { dx:0, dy:0, x:left, y:top, error:0 };
  }
  const pattern = offsetsByDistance(radius,step);
  for (let i=0; i<pattern.length; i+=2) {
    consider(cx+pattern[i], cy+pattern[i+1], step===2);
    if (best === 0) return {dx:bestDx,dy:bestDy,x:left,y:top,error:0};
  }
  if (step===2) for (const seed of seeds) {
    for(let dy=seed.dy-1;dy<=seed.dy+1;dy++)for(let dx=seed.dx-1;dx<=seed.dx+1;dx++) {
      if(Math.abs(dx-cx)<=radius&&Math.abs(dy-cy)<=radius)consider(dx,dy,false);
    }
  }
  if (best > maxError * sampleCount) return null;
  // One grayscale pixel can span several source pixels. Interpolating the
  // local minimum reduces quantization error on approaching vehicles.
  const tx = left + bestDx, ty = top + bestDy;
  if (tx - patchRadius > 0 && tx + patchRadius < width - 1 && Math.abs(bestDx - cx) < radius) {
    bestDx += subpixelOffset(patchError(tx - 1, ty), best, patchError(tx + 1, ty));
  }
  if (ty - patchRadius > 0 && ty + patchRadius < height - 1 && Math.abs(bestDy - cy) < radius) {
    bestDy += subpixelOffset(patchError(tx, ty - 1), best, patchError(tx, ty + 1));
  }
  return { dx: bestDx, dy: bestDy, x: left, y: top, error: best / sampleCount };
}

/**
 * Conservative feature voting. Matching ONE car-center patch to road texture
 * caused massive box jumps in the recording; require a consensus of several
 * features inside each vehicle instead.
 */
export function advanceOpticalTracks<T extends LiveTrack>(
  tracks: readonly T[],
  previous: GrayFrame,
  current: GrayFrame,
  wideFallback = false
): T[] {
  const dt = current.time - previous.time;
  if (!Number.isFinite(dt) || dt <= 0 || dt > 0.32 ||
      ![previous.width, previous.height, previous.sourceWidth, previous.sourceHeight].every(value => Number.isSafeInteger(value) && value > 0) ||
      previous.pixels.length !== previous.width * previous.height ||
      current.pixels.length !== current.width * current.height ||
      previous.width !== current.width || previous.height !== current.height ||
      previous.sourceWidth !== current.sourceWidth ||
      previous.sourceHeight !== current.sourceHeight) return [];

  const sx = previous.width / previous.sourceWidth;
  const sy = previous.height / previous.sourceHeight;
  const output: T[] = [];

  for (const track of tracks) {
    // A predicted bridge may be rescued by genuinely matching new pixels.
    // Never treat prediction itself as evidence; apply stronger requirements
    // to reacquisition than to an already visually confirmed track.
    const reacquiring = track.isPredicted === true;
    const minConf = track.className === 'motorcycle' ? .28 :
      track.className === 'bicycle' ? .33 : track.associationConfirmed ? .20 : .42;
    if (![track.x, track.y, track.w, track.h, track.vx, track.vy, track.confidence].every(Number.isFinite) ||
        track.w < 4 || track.h < 4 || track.confidence < minConf || track.confidence > 1) continue;
    const centerX = track.x * sx;
    const centerY = track.y * sy;
    const weakAssociation = track.associationConfirmed && track.confidence < .43;
    const isSmallTwoWheeler = track.className === 'motorcycle' || track.className === 'bicycle';
    // Higher-resolution thumbnails allow small two-wheelers to remain trackable.
    // Keep strict criteria on ordinary cars and trucks to avoid regressions.
    const smallest = isSmallTwoWheeler ? 4.5 : 6;
    if (track.w * sx < smallest || track.h * sy < smallest) continue;

    const predictX = Math.max(-36, Math.min(36, track.vx * sx * dt));
    const predictY = Math.max(-36, Math.min(36, track.vy * sy * dt));
    const patchRadius = Math.max(2, Math.min(4, Math.floor(Math.min(track.w * sx, track.h * sy) / 5)));
    const normalSearch = Math.max(4, Math.min(12, Math.ceil(3 + dt * 50)));
    // A fast, close vehicle can move by >12 thumbnail pixels between
    // decoded frames. Never apply the larger window to tiny weak targets.
    const largeTarget = Math.min(track.w * sx, track.h * sy) >= 18;
    const wideSearch = wideFallback && largeTarget && dt >= .045;
    const search = wideSearch ? Math.max(normalSearch,Math.min(24,Math.ceil(9+dt*95))) : normalSearch;
    const features: MotionMatch[] = [];

    for (const [ox, oy] of FEATURE_OFFSETS) {
      const x = centerX + track.w * sx * ox;
      const y = centerY + track.h * sy * oy;
      const match = matchFeature(
        previous, current, x, y, predictX, predictY, search, patchRadius,
        isSmallTwoWheeler ? 16 : 24, isSmallTwoWheeler ? 24 : 26
      );
      if (match) features.push(match);
    }
    // Plain vehicle roofs often have too little texture for the seven central
    // patches, especially when cars occupy only a few dozen pixels. Try the
    // vehicle's shoulder/window edges before dropping an otherwise real box.
    // This is NOT used to revive predicted ghosts: only genuinely confirmed
    // tracks qualify, and the existing multi-feature motion-consensus checks
    // below still reject inconsistent/background movement.
    if (!reacquiring && features.length < 2) {
      for (const [ox, oy] of EDGE_OFFSETS) {
        const x = centerX + track.w * sx * ox;
        const y = centerY + track.h * sy * oy;
        const match = matchFeature(
          previous, current, x, y, predictX, predictY, search, patchRadius,
          isSmallTwoWheeler ? 16 : 18, isSmallTwoWheeler ? 24 : 21
        );
        if (match) features.push(match);
      }
      // Additional edge texture must provide several independent agreements.
      if (features.length < 3) continue;
    }
    if (reacquiring ? features.length < 3 :
        features.length < 2 && !(isSmallTwoWheeler && features.length === 1 && features[0].error < 8)) continue;
    const dx = median(features.map(f => f.dx));
    const dy = median(features.map(f => f.dy));
    const consistent = features.filter(f => Math.abs(f.dx - dx) <= 2 &&
      Math.abs(f.dy - dy) <= 2 && f.error <= (isSmallTwoWheeler ? 24 : 26));

    // Reject boxes when neighboring features disagree: almost always
    // background slip, occlusion or a car leaving the picture.
    if (reacquiring || weakAssociation) {
      // Multiple independent image patches must agree on the new motion.
      // This avoids renewing a ghost from one patch of unchanging road.
      if (consistent.length < 3 || consistent.length < Math.ceil(features.length * .67) ||
          median(consistent.map(f => f.error)) > 14) continue;
    } else {
      if (consistent.length < 2 && !(isSmallTwoWheeler && consistent.length === 1 && consistent[0].error < 8)) continue;
      if (consistent.length < Math.ceil(features.length * .5)) continue;
    }
    const measuredDx = median(consistent.map(f => f.dx));
    const measuredDy = median(consistent.map(f => f.dy));
    const farMatch = Math.max(Math.abs(measuredDx-predictX),Math.abs(measuredDy-predictY)) > normalSearch;
    if (farMatch && (consistent.length < 3 || consistent.length < Math.ceil(features.length*.6) ||
      median(consistent.map(f=>f.error))>12)) continue;
    // If a previously moving vehicle suddenly produces motionless patches,
    // those patches commonly belong to the road underneath a drifting box.
    // Accept zero motion for legitimately stationary/slow tracks; only reject
    // the contradiction when the expected image movement is unambiguous.
    const expectedPixels = Math.hypot(predictX, predictY);
    const measuredPixels = Math.hypot(measuredDx, measuredDy);
    // A prediction cannot become a new stationary pixel observation; a
    // moving textured object must provide actual measurable displacement.
    if (reacquiring && measuredPixels < 1) continue;
    if (expectedPixels >= 2 && measuredPixels < .45 && !isSmallTwoWheeler) continue;
    if (expectedPixels >= 3.5 && measuredPixels <= 1 &&
        measuredPixels < expectedPixels * .30) continue;
    // A large backwards optical jump against a strong recent trajectory is
    // more likely an accidental nearby texture match than a vehicle reversal.
    if (expectedPixels >= 4 && measuredPixels >= 2 &&
        (measuredDx * predictX + measuredDy * predictY) <
          -.4 * expectedPixels * measuredPixels) continue;
    // Verify uncertain motion in reverse before trusting a patch on a
    // different vehicle or renewing a prediction over background texture.
    if (reacquiring || weakAssociation || farMatch || wideFallback) {
      let verified = 0;
      for (const feature of consistent) {
        const reverse = matchFeature(current, previous, feature.x + feature.dx, feature.y + feature.dy,
          -feature.dx, -feature.dy, 3, patchRadius, 16, 24);
        if (reverse && Math.hypot(reverse.dx + feature.dx, reverse.dy + feature.dy) <= 1.6) verified++;
        if (verified >= 2) break;
      }
      if (verified < 2) continue;
    }
    const moveX = measuredDx / sx;
    const moveY = measuredDy / sy;
    const newX = track.x + moveX;
    const newY = track.y + moveY;

    const scale = reacquiring ? 1 : measuredScale(consistent, dt);
    const w = track.w * scale, h = track.h * scale;
    const x1 = newX - w / 2, y1 = newY - h / 2;
    const x2 = newX + w / 2, y2 = newY + h / 2;
    const visibleW = Math.max(0, Math.min(x2, current.sourceWidth) - Math.max(0, x1));
    const visibleH = Math.max(0, Math.min(y2, current.sourceHeight) - Math.max(0, y1));
    // A 30% remnant frequently tracked the road after a vehicle left.
    if (visibleW * visibleH < w * h * .60) continue;

    const instantaneousX = moveX / dt;
    const instantaneousY = moveY / dt;
    // Avoid huge velocity spikes after one ambiguous motion update.
    const maxPhysical = Math.max(80, Math.max(track.w, track.h) * 10);
    if (Math.hypot(instantaneousX, instantaneousY) > maxPhysical) continue;
    const vx = track.vx * .6 + instantaneousX * .4;
    const vy = track.vy * .6 + instantaneousY * .4;
    const moved = {
      ...track, x: newX, y: newY, w, h,
      vx, vy, motionPxPerSec: Math.hypot(vx, vy),
      // This frame supplied fresh consistent pixel matches, not a guess.
      isPredicted: false, lastOpticalAt: current.time
    } as T;
    if (hasExitedVideoFrame(moved, current.sourceWidth, current.sourceHeight)) continue;
    output.push(moved);
  }
  if (!wideFallback && dt >= .045) {
    const seen = new Set(output.map(t=>t.id));
    const missed = tracks.filter(t=>!seen.has(t.id) && Math.min(t.w*sx,t.h*sy)>=18 && !t.provisional);
    if (missed.length) output.push(...advanceOpticalTracks(missed,previous,current,true));
  }
  return output;
}
