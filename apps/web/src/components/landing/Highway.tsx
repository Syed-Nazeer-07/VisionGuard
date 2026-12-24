import { useEffect, useRef } from 'react';

export type Kind = 'car' | 'truck' | 'bus' | 'motorcycle';

// An illustrative night highway, not detector output. World units are roughly metres.
const SIZE: Record<Kind, { w: number; h: number; l: number }> = {
  car: { w: 1.9, h: 1.1, l: 4.4 }, truck: { w: 2.7, h: 3.3, l: 9 },
  bus: { w: 2.6, h: 2.9, l: 10 }, motorcycle: { w: .7, h: 1.2, l: 2 }
};
const LANES = [-5.6, -1.9, 1.9, 5.6]; // left pair drives towards the camera
const FAR = 130, NEAR = 7, LOCK = 52, CAMERA = 5.2, MINT = '#3cffb4';
const TRAFFIC: [Kind, number, number][] = [ // kind, lane, starting depth
  ['car',0,24], ['bus',0,70], ['motorcycle',0,108], ['truck',1,44], ['car',1,92],
  ['car',2,18], ['motorcycle',2,50], ['car',2,86], ['truck',3,32], ['car',3,66], ['bus',3,112]
];

export function Highway({ filter }: { filter: Kind | 'all' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const filterRef = useRef(filter);
  const redraw = useRef<() => void>(() => {});

  useEffect(() => { filterRef.current = filter; redraw.current(); }, [filter]);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext?.('2d');
    if (!canvas || !context) return;
    const ctx = context;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const vehicles = TRAFFIC.map(([kind, lane, z], i) => ({ kind, lane, z, id: i + 1, lock: still ? 1 : 0 }));
    let width = 0, height = 0, focal = 0, horizon = 0, travel = 0, last = 0, frame = 0, visible = true;

    const point = (x: number, y: number, z: number): [number, number] =>
      [width / 2 + focal * x / z, horizon + focal * (CAMERA - y) / z];

    const shape = (points: [number, number][], fill: string) => {
      ctx.beginPath();
      points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };

    const strip = (x1: number, x2: number, z1: number, z2: number, fill: string) =>
      shape([point(x1, 0, z1), point(x2, 0, z1), point(x2, 0, z2), point(x1, 0, z2)], fill);

    const glow = (x: number, y: number, radius: number, color: string) => {
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, `rgba(${color},.95)`);
      gradient.addColorStop(.25, `rgba(${color},.45)`);
      gradient.addColorStop(1, `rgba(${color},0)`);
      ctx.fillStyle = gradient;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    };

    // A block seen from above and in front: far-to-near faces are side, top, front.
    const block = (x: number, width3: number, y0: number, y1: number, z0: number, z1: number) => {
      const l = x - width3 / 2, r = x + width3 / 2;
      const side = x < 0 ? r : l;
      shape([point(side, y0, z0), point(side, y0, z1), point(side, y1, z1), point(side, y1, z0)], '#151a22');
      shape([point(l, y1, z0), point(r, y1, z0), point(r, y1, z1), point(l, y1, z1)], '#343d4c');
      shape([point(l, y0, z0), point(r, y0, z0), point(r, y1, z0), point(l, y1, z0)], '#222a36');
    };

    const vehicle = (v: (typeof vehicles)[number]) => {
      const { w, h, l } = SIZE[v.kind];
      const x = LANES[v.lane], z = v.z, oncoming = v.lane < 2;
      const shown = filterRef.current === 'all' || filterRef.current === v.kind;
      ctx.globalAlpha = Math.min(1, (FAR - z) / 25) * (shown ? 1 : .22);

      const light = oncoming ? '255,246,214' : '255,60,48';
      if (oncoming) { const [gx, gy] = point(x, 0, Math.max(NEAR, z - 5)); ctx.save(); ctx.translate(gx, gy); ctx.scale(1, .28); glow(0, 0, focal * w / z, '255,246,214'); ctx.restore(); }

      if (v.kind === 'car') {
        block(x, w, .25, .85, z, z + l);
        block(x, w * .78, .85, 1.45, z + l * .28, z + l * .72);
      } else if (v.kind === 'motorcycle') {
        block(x, w * .5, .2, .9, z, z + l);
        block(x, w, .9, 1.7, z + l * .35, z + l * .6);
      } else {
        block(x, w, .35, h, z, z + l);
      }

      const lamps = v.kind === 'motorcycle' ? [0] : [-w * .34, w * .34];
      lamps.forEach(dx => {
        const [lx, ly] = point(x + dx, v.kind === 'motorcycle' ? .85 : .65, z);
        glow(lx, ly, Math.max(3, focal * .55 / z), light);
      });

      if (z < LOCK && shown) {
        const corners = [z, z + l].flatMap(depth => [-w / 2, w / 2].flatMap(dx =>
          [0, v.kind === 'car' ? 1.45 : h].map(y => point(x + dx, y, depth))));
        const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
        const pad = 6 + (1 - v.lock) * 28;
        const left = Math.min(...xs) - pad, right = Math.max(...xs) + pad;
        const top = Math.min(...ys) - pad, bottom = Math.max(...ys) + pad;
        const corner = Math.min(18, (right - left) / 3, (bottom - top) / 3);
        ctx.globalAlpha = v.lock;
        ctx.strokeStyle = MINT;
        ctx.lineWidth = 2;
        ctx.beginPath();
        [[left, top, 1, 1], [right, top, -1, 1], [right, bottom, -1, -1], [left, bottom, 1, -1]].forEach(([cx, cy, sx, sy]) => {
          ctx.moveTo(cx, cy + corner * sy); ctx.lineTo(cx, cy); ctx.lineTo(cx + corner * sx, cy);
        });
        ctx.stroke();
        if (right - left > 44) {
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

    const draw = () => {
      const sky = ctx.createLinearGradient(0, 0, 0, horizon);
      sky.addColorStop(0, '#05070c'); sky.addColorStop(1, '#1b2840');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, width, horizon);
      ctx.fillStyle = '#07090d'; ctx.fillRect(0, horizon, width, height - horizon);
      ctx.save(); ctx.translate(width / 2, horizon); ctx.scale(1, .2); glow(0, 0, width * .38, '96,128,190'); ctx.restore();

      strip(-8.4, 8.4, 3, 400, '#10141b');
      for (const x of [-7.6, 7.6]) strip(x - .09, x + .09, 3, 400, '#8d96a8');
      for (const x of [-.22, .22]) strip(x - .07, x + .07, 3, 400, '#d9a52b');
      for (let z = 9 - (travel % 9); z < FAR; z += 9)
        for (const x of [-3.75, 3.75]) strip(x - .08, x + .08, Math.max(3, z), Math.max(3, z + 3.5), '#aeb6c6');
      for (let z = 14 - (travel % 14); z < FAR; z += 14)
        for (const x of [-9.4, 9.4]) {
          const [px, py] = point(x, 1.3, Math.max(4, z));
          glow(px, py, Math.max(2, focal * .3 / Math.max(4, z)), '255,190,80');
        }

      [...vehicles].sort((a, b) => b.z - a.z).forEach(vehicle);
    };

    const tick = (time: number) => {
      const step = Math.min(.05, last ? (time - last) / 1000 : 0);
      last = time;
      travel += step * 14;
      for (const v of vehicles) {
        v.z += step * (v.lane < 2 ? -17 : 6 + v.lane);
        if (v.z < NEAR) { v.z += FAR - NEAR; v.lock = 0; }
        if (v.z > FAR) { v.z -= FAR - NEAR; v.lock = 0; }
        if (v.z < LOCK) v.lock = Math.min(1, v.lock + step * 3);
      }
      draw();
      frame = visible ? window.requestAnimationFrame(tick) : 0;
    };

    const resize = () => {
      const scale = Math.min(2, window.devicePixelRatio || 1);
      width = canvas.clientWidth; height = canvas.clientHeight;
      canvas.width = width * scale; canvas.height = height * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      focal = Math.max(width * .72, height * .85);
      horizon = height * .24;
      draw();
    };

    redraw.current = draw;
    resize();
    window.addEventListener('resize', resize);
    let observer: IntersectionObserver | undefined;
    if (!still) {
      frame = window.requestAnimationFrame(tick);
      if ('IntersectionObserver' in window) {
        observer = new IntersectionObserver(([entry]) => {
          visible = entry.isIntersecting;
          if (visible && !frame) { last = 0; frame = window.requestAnimationFrame(tick); }
        });
        observer.observe(canvas);
      }
    }
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      observer?.disconnect();
      redraw.current = () => {};
    };
  }, []);

  return <canvas ref={ref} className="vgn-highway" role="img"
    aria-label="Illustration of a night highway with approaching and departing vehicles outlined and labelled by type"/>;
}
