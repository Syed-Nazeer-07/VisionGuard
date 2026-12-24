import { overlay, sprites } from './highwaySprites';

// Drawing for the landing page's illustrative foggy night highway. Not detector output.
// World units are roughly metres: x across the road, y up, z ahead of the camera.
export type Kind = 'car' | 'truck' | 'bus' | 'motorcycle';

const LENGTH: Record<Kind, number> = { car: 4.6, truck: 12, bus: 11, motorcycle: 2.2 };
const LANES = [-6.6, -2.9, 2.9, 6.6]; // left pair is oncoming
// Speed relative to the camera. All negative, so everything falls back past us.
const CLOSING = [-25, -21, -7, -9];
const CAMERA_SPEED = 17, CLIP = 1.2, FAR = 170, LOCK = 50, CAMERA = 5.4, MARK = '#e8eef5';

type Vehicle = { kind: Kind; lane: number; z: number; paint: string; id: number; lock: number };
export type Scene = { vehicles: Vehicle[]; travel: number; nextId: number };

const PAINT = ['#d8463b', '#2f6fd0', '#f4f5f6', '#3a4250', '#c3c9d1', '#23856d'];
const TRAFFIC: [Kind, number, number][] = [ // kind, lane, depth
  ['car',0,26], ['bus',0,68], ['motorcycle',0,112], ['car',0,150],
  ['truck',1,46], ['car',1,96], ['car',1,135],
  ['car',2,17], ['motorcycle',2,42], ['truck',2,78], ['car',2,128],
  ['bus',3,34], ['car',3,64], ['car',3,104], ['motorcycle',3,146]
];
// Small deterministic spread so scenery is not evenly spaced.
const noise = (n: number) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
// Carry scenery past the camera and bring it back at the far end.
const wrap = (z: number, travel: number, near: number, span: number) => near + ((((z - near - travel) % span) + span) % span);

export function createScene(still = false): Scene {
  return {
    travel: 0, nextId: TRAFFIC.length + 1,
    vehicles: TRAFFIC.map(([kind, lane, z], i) => ({ kind, lane, z, id: i + 1, lock: still ? 1 : 0,
      paint: kind === 'bus' ? '#f2ad1f' : PAINT[(i * 5 + 1) % PAINT.length] })),
  };
}

export function stepScene(scene: Scene, dt: number) {
  scene.travel += CAMERA_SPEED * dt;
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
    if (kept.length > 2) { fill(kept.map(point), color); if (edges) { ctx.strokeStyle = 'rgba(180,202,230,.24)'; ctx.lineWidth = 1; ctx.stroke(); } }
  };
  let edges = false;
  const ground = (x1: number, x2: number, z1: number, z2: number, color: string) =>
    face([[x1, 0, z1], [x2, 0, z1], [x2, 0, z2], [x1, 0, z2]], color);

  const bg = ctx.createLinearGradient(0, 0, 0, height); bg.addColorStop(0, '#0b0e12'); bg.addColorStop(.3, '#4a525c'); bg.addColorStop(.36, '#353c45'); bg.addColorStop(1, '#080a0d'); ctx.fillStyle = bg; ctx.fillRect(0, 0, width, height);
  
  ground(-9, 9, CLIP, 600, 'rgba(6,8,11,.62)');
  for (const x of [-9, -.6, .6, 9]) ground(x - .045, x + .045, CLIP, 600, '#8a8a8a');
  for (let z = -(scene.travel % 10); z < FAR; z += 10)
    for (const x of [-4.75, 4.75]) ground(x - .045, x + .045, Math.max(CLIP, z), Math.max(CLIP, z + 4), '#6a6a6a');

  const vehicle = (v: Vehicle) => {
    const x = LANES[v.lane], z = v.z, length = LENGTH[v.kind], oncoming = v.lane < 2;
    const shown = filter === 'all' || filter === v.kind;
    const alpha = Math.max(.04, Math.min(1, Math.exp(-(z - 24) / 48))) * (shown ? 1 : .3);
    ctx.globalAlpha = alpha;
    edges = true;
    const inner = x < 0 ? 1 : -1; // which side of the vehicle faces the camera

    // A body with optionally narrower roof. Draws side, top, then near end.
    const body = (w: number, y0: number, y1: number, z0: number, z1: number, color: string, taper = 1, inset = 0) => {
      const s = x + inner * w / 2, l = x - w / 2, r = x + w / 2;
      const ts = x + inner * w * taper / 2, tl = x - w * taper / 2, tr = x + w * taper / 2;
      const a = z0 + inset, b = z1 - inset;
      const side: P3[] = [[s, y0, z0], [s, y0, z1], [ts, y1, b], [ts, y1, a]];
      const top: P3[] = [[tl, y1, a], [tr, y1, a], [tr, y1, b], [tl, y1, b]];
      const end: P3[] = [[l, y0, z0], [r, y0, z0], [tr, y1, a], [tl, y1, a]];
      face(side, '#0d1015');
      face(top, '#2a313c');
      if (z0 >= CLIP) face(end, '#141920');
    };
    // Glass or trim on the near end and camera side of a body.
    const endPanel = (w: number, y0: number, y1: number, at0: number, at1: number, _color: string) => {
      if (at0 >= CLIP) face([[x - w / 2, y0, at0], [x + w / 2, y0, at0], [x + w / 2, y1, at1], [x - w / 2, y1, at1]], '#0c0c0c');
    };
    const sidePanel = (w: number, y0: number, y1: number, z0: number, z1: number, _color: string) => {
      const s = x + inner * (w / 2 + .02);
      face([[s, y0, z0], [s, y0, z1], [s, y1, z1], [s, y1, z0]], '#0c0c0c');
    };
    const wheel = (w: number, at: number, radius: number) => {
      const s = x + inner * (w / 2 + .04);
      const ring = (r: number, color: string) => face(Array.from({ length: 14 }, (_, i): P3 =>
        [s, radius + Math.sin(i / 14 * Math.PI * 2) * r, at + Math.cos(i / 14 * Math.PI * 2) * r]), color);
      ring(radius, '#0c0c0c'); ring(radius * .5, '#141414');
    };
    const rearTyres = (w: number) => {
      for (const side of [-1, 1]) face([[x + side * w / 2, 0, z], [x + side * (w / 2 - .32), 0, z], [x + side * (w / 2 - .32), .55, z], [x + side * w / 2, .55, z]], '#15171a');
    };
    const lamps = (w: number, y: number) => {
      if (z < CLIP) return;
      for (const side of [-1, 1]) {
        const [px, py] = point([x + side * w * .34, y, z]);
        const color = oncoming ? '255,244,214' : '255,62,48', radius = Math.max(5, focal * (v.kind === 'motorcycle' ? .34 : 1.1) / z);
        const g = ctx.createRadialGradient(px, py, 0, px, py, radius);
        g.addColorStop(0, `rgba(${color},1)`); g.addColorStop(.14, `rgba(${color},.7)`); g.addColorStop(1, `rgba(${color},0)`);
        const before = ctx.globalAlpha; ctx.globalAlpha = Math.min(1, before + .45); ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = g; ctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
        const streak = ctx.createLinearGradient(px - radius * 2, 0, px + radius * 2, 0);
        streak.addColorStop(0, `rgba(${color},0)`); streak.addColorStop(.5, `rgba(${color},.35)`); streak.addColorStop(1, `rgba(${color},0)`);
        ctx.fillStyle = streak; ctx.fillRect(px - radius * 2, py - 1, radius * 4, 2);
        ctx.globalAlpha = before; ctx.globalCompositeOperation = 'source-over';
      }
    };
    const glass = '#21384f';

    if (z > CLIP + 1) {
      const colour = oncoming ? '255,236,200' : '255,60,44';
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = alpha;
      for (const side of v.kind === 'motorcycle' ? [0] : [-1, 1]) {
        const lx = x + side * (v.kind === 'car' ? .7 : .85);
        const reach = Math.max(CLIP, z - (oncoming ? 13 : 8));
        const [ax, ay] = point([lx, 0, z - .1]), [, by] = point([lx, 0, reach]);
        const g = ctx.createLinearGradient(0, ay, 0, by);
        g.addColorStop(0, `rgba(${colour},.5)`); g.addColorStop(1, `rgba(${colour},0)`);
        const w0 = focal * .13 / z, w1 = focal * .3 / reach, [bx] = point([lx, 0, reach]);
        fill([[ax - w0, ay], [ax + w0, ay], [bx + w1, by], [bx - w1, by]], g);
      }
      ctx.restore();
    }
    // Soft shadow, thrown away from the morning sun.
    edges = false; ground(x - 1.7, x + (v.kind === 'motorcycle' ? .6 : 1.3), z - .3, z + length + .3, 'rgba(0,0,0,.4)'); edges = true;

    if (v.kind === 'car') {
      rearTyres(2.05);
      // [distance from near end, height, half width]
      const away: number[][] = [[.06,.34,.96],[0,.62,1.04],[.04,.98,1.02],[.2,1.1,.99],[.85,1.14,.96],[1.55,1.6,.74],[2.05,1.68,.72],[2.7,1.63,.72],[3.45,1.12,.93],[4.4,.92,.95],[4.6,.66,.92],[4.55,.34,.9]];
      const profile = oncoming ? away.map(([d, y, w]) => [length - d, y, w]).reverse() : away;
      const shades = profile.slice(1).map((q, i) => {
        const p = profile[i], rise = q[1] - p[1], run = q[0] - p[0];
        const sky = Math.max(0, Math.min(1, run / (Math.hypot(run, rise) || 1)));
        const windowPane = Math.min(p[1], q[1]) > 1.05 && Math.abs(rise) > .3;
        return windowPane ? '#2b3947' : `rgb(${26 + sky * 52},${32 + sky * 60},${42 + sky * 72})`;
      });
      const flank = profile.map(([d, y, w]): P3 => [x + inner * w, y, z + d]);
      face(flank, '#0c0f14');
      const strips = profile.slice(1).map((q, i) => ({ p: profile[i], q, color: shades[i] })).sort((m, n) => (n.p[0] + n.q[0]) - (m.p[0] + m.q[0]));
      for (const { p, q, color } of strips)
        face([[x - p[2], p[1], z + p[0]], [x + p[2], p[1], z + p[0]], [x + q[2], q[1], z + q[0]], [x - q[2], q[1], z + q[0]]], color);
      face([[x + inner * .9, 1.17, z + 1.2], [x + inner * .76, 1.55, z + 1.7], [x + inner * .75, 1.57, z + 2.7], [x + inner * .91, 1.17, z + 3.25]], '#141d27');
      wheel(2.1, z + .95, .43); wheel(2.1, z + length - .95, .43);
      lamps(2.05, .84);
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
    } else if (z >= CLIP) {
      const [ox, oy] = point([x, 0, z + .4]), u = focal / z;
      ctx.save(); ctx.translate(ox, oy); ctx.scale(u, -u); // metres, y up
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      const rim = 'rgba(175,198,228,.7)';
      const form = (d: (number | number[])[][], color: string, edge = true) => {
        ctx.beginPath();
        d.forEach((p: any, i) => i === 0 ? ctx.moveTo(p[0], p[1]) : p.length === 4 ? ctx.quadraticCurveTo(p[0], p[1], p[2], p[3]) : ctx.lineTo(p[0], p[1]));
        ctx.closePath(); ctx.fillStyle = color; ctx.fill();
        if (edge) { ctx.strokeStyle = rim; ctx.lineWidth = .018; ctx.stroke(); }
      };
      const limb = (points: number[][], width: number, color: string) => {
        ctx.beginPath(); points.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
        ctx.strokeStyle = rim; ctx.lineWidth = width + .03; ctx.stroke();
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
      };
      const oval = (px: number, py: number, rx: number, ry: number, color: string) => { ctx.beginPath(); ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = rim; ctx.lineWidth = .018; ctx.stroke(); };
      // tyre, swingarm, exhausts
      form([[-.1, .03], [-.13, .06, -.13, .34], [-.11, .64, 0, .66], [.11, .64, .13, .34], [.13, .06, .1, .03]], '#050607');
      limb([[-.17, .34], [-.15, .7]], .045, '#3a424d'); limb([[.17, .34], [.15, .7]], .045, '#3a424d');
      oval(.27, .36, .075, .095, '#566070'); oval(.27, .36, .042, .055, '#0a0b0d');
      // rider legs and boots on the pegs
      limb([[-.15, 1.0], [-.34, .78], [-.3, .42]], .15, '#141920'); limb([[.15, 1.0], [.34, .78], [.3, .42]], .15, '#141920');
      limb([[-.3, .4], [-.34, .34]], .13, '#090b0e'); limb([[.3, .4], [.34, .34]], .13, '#090b0e');
      // tail unit and seat
      form([[-.19, .98], [-.2, .78, -.09, .66], [.09, .66], [.2, .78, .19, .98], [.1, 1.08, 0, 1.08], [-.1, 1.08, -.19, .98]], '#1c232d');
      form([[-.11, .72], [.11, .72], [.08, .62], [-.08, .62]], '#aeb6c2', false);
      // arms to the bars, mirrors
      limb([[-.24, 1.52], [-.42, 1.27], [-.36, 1.08]], .11, '#1a212b'); limb([[.24, 1.52], [.42, 1.27], [.36, 1.08]], .11, '#1a212b');
      limb([[-.46, 1.08], [-.3, 1.08]], .045, '#3a424d'); limb([[.3, 1.08], [.46, 1.08]], .045, '#3a424d');
      oval(-.49, 1.2, .07, .045, '#2b333f'); oval(.49, 1.2, .07, .045, '#2b333f');
      // jacket
      form([[-.17, 1.0], [-.2, 1.2, -.3, 1.45], [-.3, 1.62, -.12, 1.66], [0, 1.69, .12, 1.66], [.3, 1.62, .3, 1.45], [.2, 1.2, .17, 1.0], [0, .96, -.17, 1.0]], '#202834');
      limb([[0, 1.05], [0, 1.6]], .012, '#2f3947');
      // helmet with a highlight
      oval(0, 1.84, .17, .18, '#2a333f');
      form([[-.14, 1.8], [0, 1.74, .14, 1.8], [.12, 1.73], [0, 1.69, -.12, 1.73]], '#07090c', false);
      ctx.beginPath(); ctx.arc(-.03, 1.86, .11, 1.7, 2.9); ctx.strokeStyle = 'rgba(225,236,250,.75)'; ctx.lineWidth = .028; ctx.stroke();
      ctx.restore();
      lamps(.1, .93);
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
      ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.lineWidth = 3.5; corner();
      ctx.strokeStyle = MARK; ctx.lineWidth = 1.5; corner();
      if (right - left > 66) {
        const label = `${v.kind} #${v.id}`;
        ctx.font = '700 12px system-ui, sans-serif';
        ctx.fillStyle = MARK;
        ctx.fillRect(left, top - 20, ctx.measureText(label).width + 12, 18);
        ctx.fillStyle = '#0a0a0a';
        ctx.fillText(label, left + 6, top - 7);
      }
    }
    ctx.globalAlpha = 1;
  };

  const post = (x: number, z: number) => {
    const fade = Math.min(1, Math.exp(-(z - 20) / 42));
    const [bx, by] = point([x, 0, z]), [, ty] = point([x, 8, z]), [hx] = point([x - Math.sign(x) * 1.6, 8, z]);
    ctx.globalAlpha = fade; ctx.strokeStyle = '#05070a'; ctx.lineWidth = Math.max(1, focal * .16 / z);
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, ty); ctx.lineTo(hx, ty); ctx.stroke();
    const r = focal * 2.6 / z, g = ctx.createRadialGradient(hx, ty, 0, hx, ty, r);
    g.addColorStop(0, 'rgba(255,222,170,.95)'); g.addColorStop(.12, 'rgba(255,210,150,.4)'); g.addColorStop(1, 'rgba(255,200,140,0)');
    ctx.fillStyle = g; ctx.fillRect(hx - r, ty - r, r * 2, r * 2); ctx.globalAlpha = 1;
  };
  const posts = [0, 1, 2, 3, 4, 5].flatMap(i => {
    const z = wrap(14 + i * 22, scene.travel, 3, 132);
    return [-10.6, 10.6].map(x => ({ z, paint: () => post(x, z) }));
  });
  // Two staggered rows of forest on each side, fading into the fog.
  const { firs, puff } = sprites();
  const pines = Array.from({ length: 180 }, (_, i) => {
    const row = i % 4, side = noise(i + 2) > .5 ? 1 : -1;
    const z = wrap(16 + Math.floor(i / 8) * 4.4 + noise(i) * 4.5, scene.travel, 9, 132);
    const wx = side * (13 + row * 5 + noise(i + 9) * 5);
    return { z: z + row * .1, paint: () => {
      const [x, y] = point([wx, 0, z]), h = focal * (6 + noise(i + 3) * 7 + row * 1.3) / z, w = h * 460 / 900;
      const level = Math.max(0, Math.min(firs.length - 1, Math.round((z - 22) / 28 + (row > 1 ? .5 : 0))));
      ctx.globalAlpha = z > 110 ? Math.max(0, 1 - (z - 110) / 40) : 1;
      ctx.drawImage(firs[level][i % firs[level].length], x - w / 2, y - h * .98, w, h);
      // Low brush hides where the trunk meets the ground.
      ctx.fillStyle = ['#07090b', '#1b2127', '#2e363f', '#46505c'][level];
      for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.ellipse(x + (noise(i * 5 + k) - .5) * w * .9, y, w * (.08 + noise(k + i) * .1), h * (.012 + noise(k * 3 + i) * .025), 0, Math.PI, 0); ctx.fill(); }
      ctx.globalAlpha = 1;
    } };
  });
  const banks = Array.from({ length: 46 }, (_, i) => {
    const z = wrap(16 + noise(i) * 110, scene.travel * .8, 14, 110), wx = (noise(i + 40) - .5) * 60;
    return { z, paint: () => {
      const [px, py] = point([wx, .6 + noise(i + 80) * 2.6, z]), w = focal * (9 + noise(i + 5) * 12) / z, h = w * (.22 + noise(i + 9) * .14);
      ctx.globalAlpha = .1 + Math.min(.16, z / 500); ctx.drawImage(puff, px - w / 2, py - h / 2, w, h); ctx.globalAlpha = 1;
    } };
  });
  [...banks, ...pines, ...posts, ...scene.vehicles.filter(v => v.z < FAR).map(v => ({ z: v.z, paint: () => vehicle(v) }))]
    .sort((a, b) => b.z - a.z).forEach(item => item.paint());
  const bank = ctx.createLinearGradient(0, horizon - height * .2, 0, horizon + height * .25);
  bank.addColorStop(0, 'rgba(120,132,148,0)'); bank.addColorStop(.45, 'rgba(128,140,156,.42)'); bank.addColorStop(1, 'rgba(120,132,148,0)');
  ctx.fillStyle = bank; ctx.fillRect(0, horizon - height * .2, width, height * .45);
  ctx.drawImage(overlay(width, height, horizon), 0, 0, width, height);


}
