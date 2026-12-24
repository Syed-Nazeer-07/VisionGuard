// Drawing for the landing page's illustrative morning highway. Not detector output.
// World units are roughly metres: x across the road, y up, z ahead of the camera.
export type Kind = 'car' | 'truck' | 'bus' | 'motorcycle';

const LENGTH: Record<Kind, number> = { car: 4.6, truck: 12, bus: 11, motorcycle: 2.2 };
const LANES = [-6.6, -2.9, 2.9, 6.6]; // left pair is oncoming
// Speed relative to the camera. All negative, so everything falls back past us.
const CLOSING = [-25, -21, -7, -9];
const CAMERA_SPEED = 17, CLIP = 1.2, FAR = 170, LOCK = 50, CAMERA = 5.4, MINT = '#3cffb4';

type Vehicle = { kind: Kind; lane: number; z: number; paint: string; id: number; lock: number };
type Tree = { x: number; z: number; size: number; tone: number };
export type Scene = { vehicles: Vehicle[]; trees: Tree[]; travel: number; nextId: number };

const PAINT = ['#d8463b', '#2f6fd0', '#f4f5f6', '#3a4250', '#c3c9d1', '#23856d'];
const TRAFFIC: [Kind, number, number][] = [ // kind, lane, depth
  ['car',0,26], ['bus',0,68], ['motorcycle',0,112], ['car',0,150],
  ['truck',1,46], ['car',1,96], ['car',1,135],
  ['car',2,17], ['motorcycle',2,42], ['truck',2,78], ['car',2,128],
  ['bus',3,34], ['car',3,64], ['car',3,104], ['motorcycle',3,146]
];
// Small deterministic spread so trees are not evenly spaced.
const noise = (n: number) => { const v = Math.sin(n * 91.73) * 43758.5453; return v - Math.floor(v); };

export function createScene(still = false): Scene {
  return {
    travel: 0, nextId: TRAFFIC.length + 1,
    vehicles: TRAFFIC.map(([kind, lane, z], i) => ({ kind, lane, z, id: i + 1, lock: still ? 1 : 0,
      paint: kind === 'bus' ? '#f2ad1f' : PAINT[(i * 5 + 1) % PAINT.length] })),
    trees: Array.from({ length: 64 }, (_, i) => ({
      x: (i % 2 ? 1 : -1) * (12 + noise(i) * (i % 4 < 2 ? 3 : 18)),
      z: 4 + Math.floor(i / 2) * 5.4 + noise(i + 7) * 3, size: .8 + noise(i + 3) * .6, tone: i % 3 }))
  };
}

export function stepScene(scene: Scene, dt: number) {
  scene.travel += CAMERA_SPEED * dt;
  for (const tree of scene.trees) {
    tree.z -= CAMERA_SPEED * dt;
    if (tree.z < 2.5) tree.z += 32 * 5.4;
  }
  for (const v of scene.vehicles) {
    v.z += CLOSING[v.lane] * dt;
    // Recycle only once the whole vehicle is behind the camera.
    if (v.z + LENGTH[v.kind] < CLIP) {
      const last = Math.max(FAR, ...scene.vehicles.filter(o => o !== v && o.lane === v.lane).map(o => o.z + LENGTH[o.kind] + 22));
      v.z = last; v.lock = 0; v.id = scene.nextId++;
    }
    if (v.z < LOCK) v.lock = Math.min(1, v.lock + dt * 3);
  }
}

type P3 = [number, number, number];
type P2 = [number, number];

export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, width: number, height: number, filter: Kind | 'all') {
  const focal = Math.max(width * .66, height * .9), horizon = height * .3;
  const point = ([x, y, z]: P3): P2 => [width / 2 + focal * x / z, horizon + focal * (CAMERA - y) / z];

  const fill = (points: P2[], color: string | CanvasGradient) => {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  // Cut away anything behind the camera so shapes leave the frame instead of vanishing.
  const face = (points: P3[], color: string) => {
    const kept: P3[] = [];
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length];
      if (a[2] >= CLIP) kept.push(a);
      if ((a[2] >= CLIP) !== (b[2] >= CLIP)) {
        const t = (CLIP - a[2]) / (b[2] - a[2]);
        kept.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, CLIP]);
      }
    });
    if (kept.length > 2) fill(kept.map(point), color);
  };
  const ground = (x1: number, x2: number, z1: number, z2: number, color: string) =>
    face([[x1, 0, z1], [x2, 0, z1], [x2, 0, z2], [x1, 0, z2]], color);
  const ellipse = (x: number, y: number, rx: number, ry: number, color: string) => {
    ctx.beginPath(); ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), 0, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill();
  };

  // Sky, sun, distant hills.
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#6fb2ee'); sky.addColorStop(.65, '#bfe0f7'); sky.addColorStop(1, '#ffe6bd');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, width, horizon + 1);
  const sunX = width * .73, sunY = horizon * .55;
  const halo = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, height * .35);
  halo.addColorStop(0, 'rgba(255,248,214,1)'); halo.addColorStop(.12, 'rgba(255,232,160,.85)'); halo.addColorStop(1, 'rgba(255,220,150,0)');
  ctx.fillStyle = halo; ctx.fillRect(0, 0, width, horizon);
  const ridge = (lift: number, wave: number, color: string) => {
    const points: P2[] = [[0, horizon + 1]];
    for (let i = 0; i <= 24; i++) points.push([width * i / 24, horizon - lift * (.55 + .45 * Math.sin(i * wave + lift))]);
    points.push([width, horizon + 1]);
    fill(points, color);
  };
  ridge(height * .075, .55, '#a3bfd0'); ridge(height * .045, .9, '#7ea58a');

  // Grass, shoulders, asphalt, markings, central barrier.
  ctx.fillStyle = '#6f9b4a'; ctx.fillRect(0, horizon, width, height - horizon);
  for (let z = -(scene.travel % 16); z < FAR; z += 16) ground(-90, 90, Math.max(CLIP, z), Math.max(CLIP, z + 8), '#77a451');
  ground(-10.4, 10.4, CLIP, 600, '#b7ab93');
  ground(-9, 9, CLIP, 600, '#585d66');
  for (const x of [-8.55, -.95, .95, 8.55]) ground(x - .09, x + .09, CLIP, 600, Math.abs(x) < 2 ? '#f5c02d' : '#f1f2ee');
  for (let z = -(scene.travel % 10); z < FAR; z += 10)
    for (const x of [-4.75, 4.75]) ground(x - .09, x + .09, Math.max(CLIP, z), Math.max(CLIP, z + 4), '#f1f2ee');
  face([[-.2, .55, CLIP], [.2, .55, CLIP], [.2, .55, 600], [-.2, .55, 600]], '#d3d7dc');
  for (let z = 4 - (scene.travel % 4); z < 90; z += 4)
    if (z > CLIP) for (const x of [-9.8, 0, 9.8]) face([[x - .08, 0, z], [x + .08, 0, z], [x + .08, .75, z], [x - .08, .75, z]], '#8b9199');
  for (const x of [-9.8, 9.8]) face([[x, .55, CLIP], [x, .85, CLIP], [x, .85, 600], [x, .55, 600]], '#cdd2d8');

  const tree = (t: Tree) => {
    const [x, y] = point([t.x, 0, t.z]);
    const s = focal * t.size / t.z;
    ctx.globalAlpha = Math.min(1, Math.max(0, (FAR - t.z) / 40));
    ellipse(x + s * .5, y, s * 1.7, s * .3, 'rgba(30,60,20,.28)');
    ctx.fillStyle = '#6b4a2f'; ctx.fillRect(x - s * .18, y - s * 2.2, s * .36, s * 2.2);
    const [dark, light] = [['#2f6b34', '#4c8f45'], ['#3d7a2f', '#66a344'], ['#2c5f43', '#468564']][t.tone];
    ellipse(x, y - s * 3.2, s * 1.5, s * 1.5, dark);
    ellipse(x - s * .9, y - s * 2.6, s, s * .95, dark);
    ellipse(x + s * .95, y - s * 2.7, s * .95, s * .9, dark);
    ellipse(x + s * .35, y - s * 3.8, s * .95, s * .9, light);
    ellipse(x - s * .55, y - s * 3.4, s * .75, s * .7, light);
    ctx.globalAlpha = 1;
  };

  const vehicle = (v: Vehicle) => {
    const x = LANES[v.lane], z = v.z, length = LENGTH[v.kind], oncoming = v.lane < 2;
    const shown = filter === 'all' || filter === v.kind;
    const alpha = Math.min(1, Math.max(0, (FAR - z) / 30)) * (shown ? 1 : .3);
    ctx.globalAlpha = alpha;
    const inner = x < 0 ? 1 : -1; // which side of the vehicle faces the camera

    // A body with optionally narrower roof. Draws side, top, then near end.
    const body = (w: number, y0: number, y1: number, z0: number, z1: number, color: string, taper = 1, inset = 0) => {
      const s = x + inner * w / 2, l = x - w / 2, r = x + w / 2;
      const ts = x + inner * w * taper / 2, tl = x - w * taper / 2, tr = x + w * taper / 2;
      const a = z0 + inset, b = z1 - inset;
      const side: P3[] = [[s, y0, z0], [s, y0, z1], [ts, y1, b], [ts, y1, a]];
      const top: P3[] = [[tl, y1, a], [tr, y1, a], [tr, y1, b], [tl, y1, b]];
      const end: P3[] = [[l, y0, z0], [r, y0, z0], [tr, y1, a], [tl, y1, a]];
      face(side, color); face(side, 'rgba(0,0,0,.24)');
      face(top, color); face(top, 'rgba(255,255,255,.2)');
      if (z0 >= CLIP) face(end, color);
    };
    // Glass or trim on the near end and camera side of a body.
    const endPanel = (w: number, y0: number, y1: number, at0: number, at1: number, color: string) => {
      if (at0 >= CLIP) face([[x - w / 2, y0, at0], [x + w / 2, y0, at0], [x + w / 2, y1, at1], [x - w / 2, y1, at1]], color);
    };
    const sidePanel = (w: number, y0: number, y1: number, z0: number, z1: number, color: string) => {
      const s = x + inner * (w / 2 + .02);
      face([[s, y0, z0], [s, y0, z1], [s, y1, z1], [s, y1, z0]], color);
    };
    const wheel = (w: number, at: number, radius: number) => {
      const s = x + inner * (w / 2 + .04);
      const ring = (r: number, color: string) => face(Array.from({ length: 14 }, (_, i): P3 =>
        [s, radius + Math.sin(i / 14 * Math.PI * 2) * r, at + Math.cos(i / 14 * Math.PI * 2) * r]), color);
      ring(radius, '#15171a'); ring(radius * .5, '#c4c9d0');
    };
    const rearTyres = (w: number) => {
      for (const side of [-1, 1]) face([[x + side * w / 2, 0, z], [x + side * (w / 2 - .32), 0, z], [x + side * (w / 2 - .32), .55, z], [x + side * w / 2, .55, z]], '#15171a');
    };
    const lamps = (w: number, y: number) => {
      if (z < CLIP) return;
      for (const side of [-1, 1]) {
        const [px, py] = point([x + side * w * .34, y, z]);
        ellipse(px, py, focal * .2 / z, focal * .09 / z, oncoming ? '#fff6cf' : '#ff3b30');
      }
    };
    const glass = '#21384f';

    // Soft shadow, thrown away from the morning sun.
    ground(x - 1.7, x + (v.kind === 'motorcycle' ? .6 : 1.3), z - .3, z + length + .3, 'rgba(10,14,20,.28)');

    if (v.kind === 'car') {
      rearTyres(2.1);
      body(2.1, .35, 1.05, z, z + length, v.paint);
      body(1.95, 1.05, 1.75, z + .9, z + 3.5, v.paint, .78, .5);
      endPanel(1.62, 1.14, 1.66, z + .96, z + 1.34, glass);
      sidePanel(1.72, 1.14, 1.62, z + 1.45, z + 3, glass);
      wheel(2.1, z + .95, .43); wheel(2.1, z + length - .95, .43);
      lamps(2.1, .78);
    } else if (v.kind === 'bus') {
      rearTyres(2.7);
      body(2.7, .45, 3.1, z, z + length, v.paint);
      for (let i = 0; i < 6; i++) sidePanel(2.7, 1.65, 2.65, z + .5 + i * 1.72, z + 1.9 + i * 1.72, glass);
      sidePanel(2.7, .95, 1.15, z, z + length, '#fff4d6');
      endPanel(2.35, oncoming ? 1.35 : 1.9, 2.75, z - .01, z - .01, glass);
      wheel(2.7, z + 1.9, .55); wheel(2.7, z + length - 2, .55);
      lamps(2.7, .85);
    } else if (v.kind === 'truck') {
      const cab = (from: number) => {
        body(2.55, .7, 3, from, from + 2.7, v.paint, .92, .15);
        sidePanel(2.55, 1.9, 2.7, from + .5, from + 1.7, glass);
        if (oncoming) endPanel(2.2, 1.85, 2.75, from - .01, from + .1, glass);
        wheel(2.55, from + 1.2, .6);
      };
      const trailer = (from: number) => {
        body(2.75, 1.15, 3.7, from, from + 8.9, '#e9ebee');
        sidePanel(2.75, 2.15, 2.45, from + .4, from + 8.5, v.paint);
        if (!oncoming) endPanel(.08, 1.25, 3.6, from - .01, from - .01, '#9aa1ab');
        for (const at of [1, 2.35, 7.6]) wheel(2.6, from + at, .6);
      };
      if (oncoming) { trailer(z + 3.1); cab(z); lamps(2.5, 1.05); }
      else { cab(z + 9.3); rearTyres(2.6); trailer(z); lamps(2.6, 1.35); }
    } else {
      const tyre = (at: number) => wheel(.14, at, .48);
      tyre(z + length - .45);
      body(.5, .55, 1.05, z + .35, z + length - .35, v.paint, .7, .15);
      tyre(z + .45);
      body(.72, 1.02, 1.85, z + .95, z + 1.5, '#2b303a', .75, .08);
      if (z >= CLIP) {
        const [hx, hy] = point([x, 2.12, z + 1.2]);
        ellipse(hx, hy, focal * .27 / z, focal * .29 / z, v.paint);
      }
      lamps(.1, 1);
    }

    // Detection box: locks on when near enough, releases just before passing us.
    const near = Math.min(1, Math.max(0, (z - 7) / 4));
    if (shown && z < LOCK && near > 0) {
      const w = v.kind === 'motorcycle' ? .9 : v.kind === 'car' ? 2.2 : 2.8;
      const h = { car: 1.75, bus: 3.1, truck: 3.7, motorcycle: 2.4 }[v.kind];
      const corners = [z, z + length].flatMap(d => [-w / 2, w / 2].flatMap(dx => [0, h].map(y => point([x + dx, y, d]))));
      const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
      const pad = 3 + (1 - v.lock) * 24;
      const left = Math.min(...xs) - pad, right = Math.max(...xs) + pad, top = Math.min(...ys) - pad, bottom = Math.max(...ys) + pad;
      const c = Math.min(16, (right - left) / 3, (bottom - top) / 3);
      ctx.globalAlpha = v.lock * near;
      const corner = () => {
        ctx.beginPath();
        for (const [cx, cy, sx, sy] of [[left, top, 1, 1], [right, top, -1, 1], [right, bottom, -1, -1], [left, bottom, 1, -1]]) {
          ctx.moveTo(cx, cy + c * sy); ctx.lineTo(cx, cy); ctx.lineTo(cx + c * sx, cy);
        }
        ctx.stroke();
      };
      ctx.strokeStyle = 'rgba(4,37,26,.75)'; ctx.lineWidth = 4.5; corner();
      ctx.strokeStyle = MINT; ctx.lineWidth = 2.5; corner();
      if (right - left > 66) {
        const label = `${v.kind} #${v.id}`;
        ctx.font = '700 12px system-ui, sans-serif';
        ctx.fillStyle = MINT;
        ctx.fillRect(left, top - 20, ctx.measureText(label).width + 12, 18);
        ctx.fillStyle = '#04251a';
        ctx.fillText(label, left + 6, top - 7);
      }
    }
    ctx.globalAlpha = 1;
  };

  [...scene.trees.filter(t => t.z < FAR).map(t => ({ z: t.z, paint: () => tree(t) })),
    ...scene.vehicles.filter(v => v.z < FAR).map(v => ({ z: v.z, paint: () => vehicle(v) }))]
    .sort((a, b) => b.z - a.z).forEach(item => item.paint());

  // Morning haze where the road meets the sky.
  const haze = ctx.createLinearGradient(0, horizon - 6, 0, horizon + height * .1);
  haze.addColorStop(0, 'rgba(255,233,200,0)'); haze.addColorStop(.2, 'rgba(255,233,200,.55)'); haze.addColorStop(1, 'rgba(255,233,200,0)');
  ctx.fillStyle = haze; ctx.fillRect(0, horizon - 6, width, height * .1 + 6);
}
