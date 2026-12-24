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

const bikes: HTMLCanvasElement[] = [];
export function bike(front: boolean) {
  return bikes[+front] ??= paintBike(front);
}

// Sport bike and tucked rider, painted as shaded solids. 400 x 560, ground at y = 538.
function paintBike(front: boolean) {
  const c = canvas(400, 560), g = c.getContext('2d')!;
  const shade = (x0: number, y0: number, x1: number, y1: number, ...stops: string[]) => {
    const l = g.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((s, i) => l.addColorStop(i / (stops.length - 1), s));
    return l;
  };
  // Path: "M x y", then L, Q and C segments, mirrored about x = 200 when written as a half.
  const path = (d: string, fill: string | CanvasGradient) => {
    const p = new Path2D(d); g.fillStyle = fill; g.fill(p);
  };
  const both = (draw: (s: number) => void) => { draw(1); g.save(); g.translate(400, 0); g.scale(-1, 1); draw(-1); g.restore(); };
  const stroke = (d: string, style: string | CanvasGradient, width: number) => { g.strokeStyle = style; g.lineWidth = width; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke(new Path2D(d)); };

  // Contact shadow
  g.fillStyle = 'rgba(0,0,0,.55)'; g.beginPath(); g.ellipse(200, 538, 92, 13, 0, 0, Math.PI * 2); g.fill();
  // Tyre with rounded shoulders and tread
  const tw = front ? 27 : 40;
  path(`M ${200 - tw} 420 C ${200 - tw - 8} 470 ${200 - tw} 530 200 538 C ${200 + tw} 530 ${200 + tw + 8} 470 ${200 + tw} 420 Q 200 392 ${200 - tw} 420 Z`,
    shade(200 - tw, 0, 200 + tw, 0, '#020304', '#1a1e24', '#2b313a', '#14181d', '#020304'));
  for (let y = 468; y < 530; y += 11) stroke(`M ${200 - tw * .6} ${y} L 200 ${y + 8} L ${200 + tw * .6} ${y}`, 'rgba(0,0,0,.65)', 3);

  // Legs: one shape a side from hip to boot, knee out
  both(s => {
    path('M 184 300 C 152 306 108 332 102 358 C 100 378 112 404 124 446 L 150 446 C 146 414 138 388 138 372 C 152 358 172 348 190 338 Z',
      shade(100, 300, 185, 440, s > 0 ? '#3b4450' : '#2b323c', '#161a21', '#0a0c10'));
    path('M 124 438 C 116 452 112 468 120 474 L 156 472 C 160 460 156 446 150 438 Z', shade(114, 438, 158, 476, '#2a313b', '#050608'));
    stroke('M 110 362 C 112 344 128 330 148 320', 'rgba(190,208,232,.4)', 3);
  });

  if (!front) {
    // Swingarm, then the exhaust tip low on the right
    both(() => path('M 160 420 L 172 416 L 170 486 L 158 484 Z', shade(158, 0, 172, 0, '#4a5260', '#12151a')));
    path('M 236 424 L 262 418 Q 272 440 268 462 L 244 466 Z', shade(236, 0, 270, 0, '#12151a', '#7e8999', '#20252d'));
    g.fillStyle = '#040508'; g.beginPath(); g.ellipse(256, 464, 12, 7, -.15, 0, Math.PI * 2); g.fill();
    path('M 172 404 Q 200 386 228 404 L 224 436 Q 200 420 176 436 Z', shade(0, 386, 0, 436, '#252b34', '#07080b'));
  } else {
    both(() => { stroke('M 172 300 L 174 462', shade(166, 0, 180, 0, '#15181e', '#aab3c0', '#20242b'), 12); });
    path('M 168 410 Q 200 384 232 410 L 228 436 Q 200 418 172 436 Z', shade(0, 386, 0, 436, '#47505d', '#0a0c10'));
  }

  // Torso: tucked forward, wide shoulders narrowing to the hips
  path('M 168 318 C 158 280 130 246 136 212 C 142 182 170 172 200 172 C 230 172 258 182 264 212 C 270 246 242 280 232 318 Q 200 334 168 318 Z',
    shade(136, 172, 264, 320, '#4a5361', '#242a33', '#12151a', '#0a0c0f'));
  if (!front) {
    stroke('M 148 214 Q 200 232 252 214', 'rgba(150,168,196,.35)', 3);
    stroke('M 200 228 L 200 286', 'rgba(216,226,240,.4)', 5);
  }
  // Arms with elbows out, gloves on the grips
  both(s => {
    path('M 146 204 C 124 214 104 244 100 268 C 98 284 110 290 122 284 C 130 262 146 244 166 232 Z', shade(100, 200, 165, 280, s > 0 ? '#515b69' : '#333b46', '#161a20'));
    path('M 101 270 C 100 290 108 312 118 326 L 138 316 C 130 302 124 288 122 276 Z', shade(100, 270, 138, 322, '#2b313b', '#0c0e12'));
    stroke('M 122 318 L 78 312', '#5d6673', 9);
    path('M 108 310 C 120 302 138 308 140 322 C 136 336 116 338 108 328 Z', '#0b0d11');
    stroke('M 90 310 C 82 294 72 282 66 280', '#3b424d', 5);
    path('M 40 272 C 46 258 78 260 82 276 C 80 290 48 292 40 272 Z', shade(40, 260, 82, 290, '#7d8899', '#1a1e25'));
  });

  if (!front) {
    // Narrow tail rising to a point, with one slim light
    path('M 174 290 Q 200 280 226 290 L 244 334 Q 232 368 212 390 L 188 390 Q 168 368 156 334 Z', shade(156, 280, 244, 390, '#566070', '#232a34', '#0b0d11'));
    path('M 190 292 Q 200 288 210 292 L 204 328 L 196 328 Z', '#141920');
    stroke('M 178 354 L 222 354', '#ff3b2f', 8);
    stroke('M 188 354 L 212 354', '#ffc9c3', 2.5);
    stroke('M 200 390 L 200 416', '#171b21', 10);
    path('M 184 414 L 216 414 L 214 432 L 186 432 Z', '#8c96a5');
    both(() => { stroke('M 190 400 L 164 404', '#22272f', 4); path('M 154 398 L 168 399 L 167 409 L 155 408 Z', '#d98a22'); });
  } else {
    // Fairing, screen and headlight
    path('M 154 300 Q 200 276 246 300 C 252 336 232 392 200 408 C 168 392 148 336 154 300 Z', shade(148, 280, 250, 408, '#7b879a', '#333b47', '#10141a'));
    path('M 168 298 C 172 262 184 250 200 248 C 216 250 228 262 232 298 Q 200 286 168 298 Z', shade(168, 250, 232, 298, 'rgba(170,195,230,.65)', 'rgba(30,40,56,.9)'));
    both(() => path('M 164 326 L 195 340 L 192 354 L 170 346 Z', '#fff5d8'));
    stroke('M 200 362 L 200 394', 'rgba(0,0,0,.7)', 6);
  }

  // Helmet with a visor or rear vent, and the cold rim light
  path('M 160 138 C 160 100 178 84 200 84 C 222 84 240 100 240 138 C 240 168 226 184 200 184 C 174 184 160 168 160 138 Z', shade(160, 84, 240, 184, '#8d99ab', '#39424f', '#12151b'));
  if (front) path('M 164 130 Q 200 114 236 130 L 232 154 Q 200 166 168 154 Z', shade(164, 118, 236, 164, '#9fc0e8', '#111a28', '#05080d'));
  else { path('M 168 150 Q 200 136 232 150 L 228 160 Q 200 150 172 160 Z', '#0d1015'); stroke('M 180 170 Q 200 176 220 170', 'rgba(216,226,240,.55)', 4); }
  stroke('M 168 122 C 172 102 184 92 198 90', 'rgba(232,242,255,.85)', 5);
  stroke('M 138 214 C 146 188 166 178 188 176', 'rgba(190,210,238,.5)', 4);
  return c;
}
