// Images drawn once and reused every frame.
const SCALE = .7;

const canvas = (width: number, height: number) => Object.assign(document.createElement('canvas'), { width, height });

// A fir with clumped, uneven boughs. haze (0..1) tints it toward the fog colour, so distant trees stay solid.
function fir(seed: number, haze: number) {
  const W = 460, H = 900, c = canvas(W * SCALE, H * SCALE), g = c.getContext('2d')!;
  g.scale(SCALE, SCALE);
  let n = seed * 7919 + 17;
  const rnd = () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
  const mid = W / 2, lean = (rnd() - .5) * 26, spread = .3 + rnd() * .16, bare = .06 + rnd() * .1;
  g.fillStyle = '#07090a';
  g.beginPath(); g.moveTo(mid - 11, H); g.lineTo(mid + lean - 1, 14); g.lineTo(mid + lean + 1, 14); g.lineTo(mid + 11, H); g.fill();
  const tuft = (x: number, y: number, r: number, side: number, color: string) => {
    g.strokeStyle = color; g.lineWidth = 1.5;
    g.beginPath();
    for (let i = 0; i < 11; i++) {
      const a = Math.PI * (.1 + rnd() * .8), len = r * (.5 + rnd());
      g.moveTo(x + (rnd() - .5) * 5, y + (rnd() - .5) * 4);
      g.lineTo(x + Math.cos(a) * len * side * (rnd() > .25 ? 1 : -.5), y + Math.sin(a) * len * .75);
    }
    g.stroke();
  };
  for (let y = 24; y < H * (1 - bare); y += 5 + rnd() * 9) {
    const t = (y - 14) / H, axis = mid + lean * (1 - t);
    for (const side of [-1, 1]) {
      if (rnd() < .12) continue; // gaps between boughs
      const len = (6 + W * spread * Math.pow(t, .72)) * (.45 + rnd() * .75);
      const sag = len * (.14 + rnd() * .26), lift = len * rnd() * .1;
      const shade = 6 + Math.floor(rnd() * 12);
      const color = `rgb(${shade},${shade + 6},${shade + 5})`;
      g.strokeStyle = color; g.lineWidth = 1.5 + t * 3;
      g.beginPath(); g.moveTo(axis, y); g.quadraticCurveTo(axis + side * len * .55, y + sag * .25, axis + side * len, y + sag - lift); g.stroke();
      for (let s = .06; s <= 1; s += 7 / len) {
        const px = axis + side * len * s, py = y + sag * s * s * .75 + (sag * .25 - lift) * s;
        tuft(px, py, 7 + (1 - s) * 13, side, color);
        if (rnd() > .82) tuft(px, py - 3, 5, side, 'rgba(120,142,150,.3)');
      }
    }
  }
  // Low brush hides where the trunk meets the ground.
  g.fillStyle = '#07090b';
  for (let k = 0; k < 6; k++) { g.beginPath(); g.ellipse(mid + (rnd() - .5) * W * .8, H, W * (.08 + rnd() * .1), 12 + rnd() * 24, 0, Math.PI, 0); g.fill(); }
  if (haze > 0) {
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = `rgba(82,92,105,${haze})`; g.fillRect(0, 0, W, H);
  }
  return c;
}

function fogPuff() {
  const c = canvas(256, 256), g = c.getContext('2d')!, r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  r.addColorStop(0, 'rgba(150,163,180,1)'); r.addColorStop(.55, 'rgba(150,163,180,.45)'); r.addColorStop(1, 'rgba(150,163,180,0)');
  g.fillStyle = r; g.fillRect(0, 0, 256, 256);
  return c;
}

let cache: { firs: HTMLCanvasElement[][]; puff: HTMLCanvasElement } | undefined;
export function sprites() {
  cache ??= { firs: [0, .25, .48, .7].map(haze => [1, 2, 3, 4, 5].map(seed => fir(seed, haze))), puff: fogPuff() };
  return cache;
}

let layer: HTMLCanvasElement | undefined, layerKey = '';
// Darkened edges and film grain, redrawn only when the scene changes size.
export function overlay(width: number, height: number, horizon: number) {
  const key = `${width}x${height}`;
  if (layer && key === layerKey) return layer;
  layerKey = key;
  layer = canvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  const g = layer.getContext('2d')!;
  const edge = g.createRadialGradient(width / 2, horizon, height * .3, width / 2, horizon, width * .72);
  edge.addColorStop(0, 'rgba(0,0,0,0)'); edge.addColorStop(1, 'rgba(0,0,0,.6)');
  g.fillStyle = edge; g.fillRect(0, 0, width, height);
  for (let i = 0; i < width * height / 120; i++) {
    g.fillStyle = i % 2 ? 'rgba(255,255,255,.035)' : 'rgba(0,0,0,.06)';
    g.fillRect((i * 733.7) % width, (i * i * 13.3 + i * 3.1) % height, 1.5, 1.5);
  }
  return layer;
}

const glows = new Map<string, HTMLCanvasElement>();
// A soft light of one colour ("r,g,b"), reused for every lamp.
export function glow(color: string) {
  let c = glows.get(color);
  if (c) return c;
  c = canvas(128, 128);
  const g = c.getContext('2d')!, r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, `rgba(${color},1)`); r.addColorStop(.14, `rgba(${color},.65)`); r.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  glows.set(color, c);
  return c;
}
