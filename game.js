'use strict';

// Track: a stadium (oval) shape. The centre line has two straights of length 2L
// joined by two half circles of radius R. Cars may drive up to W from the centre
// line on tarmac; beyond W is slow grass, and WALL is the invisible-but-drawn barrier.
const TRACK = { L: 420, R: 260, W: 70, WALL: 125 };
const S = 4 * TRACK.L + 2 * Math.PI * TRACK.R; // length of one lap
const START_S = TRACK.L; // start line sits at x = 0 on the bottom straight
const LAPS = 5;

const MAX_SPEED = 412;
const ACCEL = 250;
const BRAKE = 420;
const COAST = 110;
const REV_MAX = 300;
const TURN = 2.9;
const CAR_RADIUS = 13;

const NO_INPUT = Object.freeze({ s: 0, g: 0, b: 0 });

// Where is a point relative to the track?
//  s   = distance along the centre line (0..S), travelling bottom straight -> right bend -> top -> left bend
//  off = signed distance from the centre line (positive = outside)
//  nx, ny = unit vector pointing outward from the centre line
function trackInfo(x, y) {
  const { L, R } = TRACK;
  let s, off, nx, ny;
  if (x > L) {
    const dx = x - L;
    const d = Math.hypot(dx, y) || 1e-6;
    s = 2 * L + (Math.PI / 2 - Math.atan2(y, dx)) * R;
    off = d - R; nx = dx / d; ny = y / d;
  } else if (x < -L) {
    const dx = x + L;
    const d = Math.hypot(dx, y) || 1e-6;
    let a = Math.atan2(y, dx);
    if (a < 0) a += 2 * Math.PI;
    s = 4 * L + Math.PI * R + (1.5 * Math.PI - a) * R;
    off = d - R; nx = dx / d; ny = y / d;
  } else if (y >= 0) {
    s = x + L; off = y - R; nx = 0; ny = 1;
  } else {
    s = 2 * L + Math.PI * R + (L - x); off = -y - R; nx = 0; ny = -1;
  }
  return { s, off, nx, ny };
}

// Starting grid: staggered two-wide, behind the start line, facing along the track.
function newCar(slot) {
  const c = {
    x: -40 - slot * 46,
    y: TRACK.R + (slot % 2 === 0 ? -22 : 22),
    a: 0, v: 0, prog: 0, lastP: 0, finTime: null,
  };
  const info = trackInfo(c.x, c.y);
  c.lastP = (((info.s - START_S) % S) + S) % S;
  c.prog = c.lastP - S; // negative: still behind the line
  return c;
}

function stepCar(c, inp, dt) {
  const info = trackInfo(c.x, c.y);
  const onRoad = Math.abs(info.off) <= TRACK.W;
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
  const over = Math.abs(w.off) - TRACK.WALL;
  if (over > 0) {
    const sign = w.off > 0 ? 1 : -1;
    c.x -= w.nx * over * sign;
    c.y -= w.ny * over * sign;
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

// Update lap progress from the car's position. prog counts total distance travelled along the
// track, so going backwards reduces it and shortcuts across the infield don't add laps.
function updateProgress(c) {
  const info = trackInfo(c.x, c.y);
  const p = (((info.s - START_S) % S) + S) % S;
  let d = p - c.lastP;
  if (d < -S / 2) d += S;
  else if (d > S / 2) d -= S;
  c.prog += d;
  c.lastP = p;
}

module.exports = {
  TRACK, S, START_S, LAPS, NO_INPUT, MAX_SPEED,
  trackInfo, newCar, stepCar, collide, updateProgress,
};
