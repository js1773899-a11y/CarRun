'use strict';

// ---------------------------------------------------------------------------
// Track: a simplified, scaled Monza-style circuit (not survey-accurate).
// It is built from straights and arcs, in order:
//   main straight -> Variante del Rettifilo (right-left) -> Curva Grande (long right)
//   -> Variante della Roggia (left-right) -> Lesmo 1 -> Lesmo 2 -> Serraglio straight
//   -> Variante Ascari (left-right-left) -> back straight -> Parabolica (wide right).
// The two long straights are solved so the loop closes exactly.
// ---------------------------------------------------------------------------
const D2R = Math.PI / 180;
const HALF_W = 70;     // tarmac half-width
const WALL = 100;      // furthest a car can get from the centre line (barrier)
const LAPS = 3;
const START_AT = 350;  // start line is this far along the main straight

function buildCentreline() {
  const P = { B1: 300, cg: 380, s1: 300, s2: 320, s3: 260, par: 300 };
  const spec = (M, B2) => [
    ['S', M],
    ['A', 120, +50], ['S', 40], ['A', 120, -50],
    ['S', 140],
    ['A', P.cg, +95],
    ['S', P.s1],
    ['A', 120, -40], ['S', 40], ['A', 120, +40],
    ['S', P.s2],
    ['A', 170, +65],
    ['S', P.s3],
    ['A', 150, +55],
    ['S', P.B1],
    ['A', 120, -35], ['S', 40], ['A', 120, +70], ['S', 40], ['A', 120, -35],
    ['S', B2],
    ['A', P.par, +145],
  ];
  // Walk the spec (heading 0 = east, 90 = south; positive angles turn right).
  function walk(sp, step) {
    let x = 0, y = 0, h = -90 * D2R;
    const pts = [[x, y]];
    for (const s of sp) {
      if (s[0] === 'S') {
        const n = Math.max(1, Math.ceil(s[1] / step));
        for (let i = 1; i <= n; i++) pts.push([x + Math.cos(h) * s[1] * i / n, y + Math.sin(h) * s[1] * i / n]);
        x += Math.cos(h) * s[1]; y += Math.sin(h) * s[1];
      } else {
        const r = s[1], ang = s[2] * D2R, sgn = Math.sign(ang);
        const cx = x + Math.cos(h + sgn * Math.PI / 2) * r;
        const cy = y + Math.sin(h + sgn * Math.PI / 2) * r;
        const a0 = Math.atan2(y - cy, x - cx);
        const n = Math.max(2, Math.ceil(Math.abs(ang) * r / step));
        for (let i = 1; i <= n; i++) {
          const a = a0 + ang * i / n;
          pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
        }
        h += ang;
        x = pts[pts.length - 1][0]; y = pts[pts.length - 1][1];
      }
    }
    return { pts, x, y };
  }
  // Close the loop: main straight heads north (-90), the back straight heads 125 degrees.
  const h2 = 125 * D2R;
  const o = walk(spec(0, 0), 4);
  const B2 = -o.x / Math.cos(h2);
  const M = o.y + B2 * Math.sin(h2);
  const dense = walk(spec(M, B2), 4).pts;

  // Cumulative length, then resample to evenly spaced points starting at the start line.
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  }
  const total = cum[cum.length - 1];
  const N = Math.round(total / 10);
  const out = [];
  let seg = 1;
  for (let k = 0; k < N; k++) {
    let target = (START_AT + (k * total) / N) % total;
    if (k === 0) seg = 1;
    while (seg < cum.length - 1 && cum[seg] < target) seg++;
    if (cum[seg - 1] > target) seg = 1;
    while (seg < cum.length - 1 && cum[seg] < target) seg++;
    const span = cum[seg] - cum[seg - 1] || 1;
    const t = (target - cum[seg - 1]) / span;
    out.push([
      dense[seg - 1][0] + (dense[seg][0] - dense[seg - 1][0]) * t,
      dense[seg - 1][1] + (dense[seg][1] - dense[seg - 1][1]) * t,
    ]);
  }
  // Centre the circuit on the origin.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of out) {
    minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  return { pts: out.map((p) => [p[0] - cx, p[1] - cy]), S: total };
}

const CL = buildCentreline();
const N = CL.pts.length;
const S = CL.S;
const STEP = S / N;
const px = new Float64Array(N), py = new Float64Array(N);
CL.pts.forEach((p, i) => { px[i] = p[0]; py[i] = p[1]; });

// What the browser needs to draw the track.
const TRACK_PUBLIC = {
  W: HALF_W,
  WALL,
  S,
  pts: CL.pts.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]).flat(),
};

const MAX_SPEED = 320;
const ACCEL = 200;
const BRAKE = 520;
const COAST = 110;
const REV_MAX = 110;
const TURN = 2.6;
const CAR_RADIUS = 15;

const NO_INPUT = Object.freeze({ s: 0, g: 0, b: 0 });

// Nearest point on the centre line: s = distance along the lap, off = distance from the
// centre line, (nx, ny) = unit vector from the centre line to the car.
function trackInfo(x, y) {
  let best = Infinity, bi = 0, bt = 0, bx = 0, by = 0;
  for (let i = 0; i < N; i++) {
    const j = i + 1 === N ? 0 : i + 1;
    const ax = px[i], ay = py[i];
    const dx = px[j] - ax, dy = py[j] - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = ax + dx * t, cy = ay + dy * t;
    const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
    if (d2 < best) { best = d2; bi = i; bt = t; bx = cx; by = cy; }
  }
  const d = Math.sqrt(best);
  const nx = d > 1e-6 ? (x - bx) / d : 0;
  const ny = d > 1e-6 ? (y - by) / d : 1;
  return { s: (bi + bt) * STEP, off: d, nx, ny };
}

function pointAt(s) {
  s = ((s % S) + S) % S;
  const f = s / STEP;
  const i = Math.floor(f) % N, j = (i + 1) % N, t = f - Math.floor(f);
  const tx = px[j] - px[i], ty = py[j] - py[i];
  const l = Math.hypot(tx, ty) || 1;
  return { x: px[i] + tx * t, y: py[i] + ty * t, tx: tx / l, ty: ty / l };
}

// Starting grid: staggered two-wide, behind the start line, facing along the track.
function newCar(slot) {
  const back = 60 + slot * 48;
  const p = pointAt(S - back);
  const lat = slot % 2 === 0 ? -22 : 22;
  const c = {
    x: p.x - p.ty * lat,
    y: p.y + p.tx * lat,
    a: Math.atan2(p.ty, p.tx), v: 0, prog: 0, lastP: 0, finTime: null,
  };
  const info = trackInfo(c.x, c.y);
  c.lastP = info.s;
  c.prog = info.s - S; // negative: still behind the line
  return c;
}

function stepCar(c, inp, dt) {
  const info = trackInfo(c.x, c.y);
  const onRoad = info.off <= HALF_W;
  let v = c.v;

  if (inp.b) v -= (v > 0 ? BRAKE : ACCEL * 0.5) * dt;
  else if (inp.g) v += ACCEL * dt;
  else v -= Math.sign(v) * Math.min(Math.abs(v), COAST * dt);

  if (!onRoad) {
    const lim = MAX_SPEED * 0.42;
    if (v > lim) v -= (v - lim) * Math.min(1, 3 * dt);
  }
  v = Math.max(-REV_MAX, Math.min(MAX_SPEED, v));

  const grip = Math.max(-1, Math.min(1, v / 120));
  c.a += inp.s * TURN * (1 - 0.2 * Math.max(0, v) / MAX_SPEED) * grip * dt;
  c.x += Math.cos(c.a) * v * dt;
  c.y += Math.sin(c.a) * v * dt;

  // Barrier: push back onto the allowed band and scrub speed.
  const w = trackInfo(c.x, c.y);
  const over = w.off - WALL;
  if (over > 0) {
    c.x -= w.nx * over;
    c.y -= w.ny * over;
    v *= Math.max(0, 1 - 4 * dt);
  }
  c.v = v;
}

function collide(cars) {
  const min = CAR_RADIUS * 2;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d < min && d > 0.001) {
        const push = (min - d) / 2;
        const nx = dx / d, ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        a.v *= 0.97; b.v *= 0.97;
      }
    }
  }
}

// Total distance travelled along the lap (going backwards reduces it, shortcuts don't add laps).
function updateProgress(c) {
  const info = trackInfo(c.x, c.y);
  const p = info.s;
  let d = p - c.lastP;
  if (d < -S / 2) d += S;
  else if (d > S / 2) d -= S;
  c.prog += d;
  c.lastP = p;
}

module.exports = {
  TRACK_PUBLIC, S, LAPS, NO_INPUT, MAX_SPEED, HALF_W, WALL,
  trackInfo, pointAt, newCar, stepCar, collide, updateProgress,
};
