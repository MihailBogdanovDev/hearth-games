// @ts-check
// Pure physics for Couch Cup (docs/13 §Rules, docs/14 §1, docs/24 §1: the 1100×700 street cage): players accelerate toward their stick
// on the ground; the ball also has height (z) — gravity, bounce, a crossbar at 90 — and rolls with
// friction only when it's on the grass. The ball is sub-stepped (≤ 8u per step, under ball r +
// post r) so a 1300 u/s shot can't tunnel a post, the bar, or skip the goal line.

/** @typedef {{ x: number, y: number, vx: number, vy: number, z?: number, vz?: number }} Body */
/** @typedef {"red" | "blue"} Team */

export const PITCH = { w: 1100, h: 700, goal: 180, depth: 50, postR: 8 };
export const BALL_R = 10;
export const PLAYER_R = 22;
const ACCEL = 1600;
export const BOUNCE = 0.7;
const FRICTION = 1.1;
export const AIR_DRAG = 0.25;
const BOUNCE_Z = 0.45;
const SETTLE_VZ = 60;
export const GRAVITY = 1400;
export const BAR_Z = 90;        // crossbar height; posts stand below it
const BAR_BAND = 10;            // |z − 90| ≤ 10 at the line hits the bar; above it goes over
export const FOOT_Z = 30;       // a player's feet reach a ball lower than this
export const HEAD_MIN = 30;     // header window (with HEAD_R of a player's centre)
export const HEAD_MAX = 80;
export const KEEPER_Z = 110;    // keepers can't touch a ball above this
const MAX_STEP = 8;
/** Goal geometry: mouth width and bar height. The default is the standard goal; Street Events' BIG GOALS pass a scaled one. */
export const GOAL = Object.freeze({ w: PITCH.goal, bar: BAR_Z });
/** @param {number} [kw] width multiplier @param {number} [kh] height multiplier */
export const goalGeo = (kw = 1, kh = 1) => ({ w: PITCH.goal * kw, bar: BAR_Z * kh });
/** @typedef {{ w: number, bar: number }} Geo */
/** Top of the mouth (y). @param {Geo} geo */
export const mouthY = (geo) => (PITCH.h - geo.w) / 2;
/** @param {Geo} geo */
const postsOf = (geo) => { const gy = mouthY(geo); return [[0, gy], [0, gy + geo.w], [PITCH.w, gy], [PITCH.w, gy + geo.w]]; };

/** @param {number} y @param {Geo} geo */
const inMouth = (y, geo) => y > mouthY(geo) && y < mouthY(geo) + geo.w;

/** Accelerate toward stick × maxSpeed (≤ ACCEL·dt change), move, bounce off the walls.
 * @param {Body} p @param {number} ix @param {number} iy @param {number} dt @param {number} maxSpeed */
export function stepPlayer(p, ix, iy, dt, maxSpeed) {
  const mag = Math.hypot(ix, iy);
  const k = mag > 1 ? 1 / mag : 1;
  const dvx = ix * k * maxSpeed - p.vx, dvy = iy * k * maxSpeed - p.vy;
  const dv = Math.hypot(dvx, dvy), cap = ACCEL * dt;
  if (dv <= cap) { p.vx += dvx; p.vy += dvy; } else { p.vx += (dvx / dv) * cap; p.vy += (dvy / dv) * cap; }
  p.x += p.vx * dt; p.y += p.vy * dt;
  bounceWalls(p, PLAYER_R, false);
}

/** Drag (air while z > 0, grass friction on the ground), then sub-stepped motion in 3D with
 * obstacles (keepers, up to their maxZ), posts (under the bar), the bar, walls (open at the mouths)
 * and the goal line. Stops at the first obstacle touched (`hit`, velocity left for the caller), at a
 * goal (ball under the bar), or when the ball sails over the bar (`over`: which end).
 * @param {Body} b @param {number} dt @param {{ id: string, x: number, y: number, r: number, maxZ?: number }[]} [obstacles] @param {Geo} [geo] the goals right now
 * @returns {{ goal: Team | null, post: boolean, hit: string | null, bar: boolean, over: "left" | "right" | null }} */
export function stepBall(b, dt, obstacles = [], geo = GOAL) {
  b.z = b.z || 0; b.vz = b.vz || 0;
  const POSTS = postsOf(geo);
  const f = Math.exp(-(b.z > 0 ? AIR_DRAG : FRICTION) * dt);
  b.vx *= f; b.vy *= f;
  const n = Math.max(1, Math.ceil((Math.max(Math.hypot(b.vx, b.vy), Math.abs(b.vz)) * dt) / MAX_STEP));
  const h = dt / n;
  let post = false, bar = false;
  for (let i = 0; i < n; i++) {
    b.x += b.vx * h; b.y += b.vy * h;
    b.z += b.vz * h - 0.5 * GRAVITY * h * h; b.vz -= GRAVITY * h; // exact for constant gravity
    if (b.z <= 0) {
      b.z = 0;
      if (b.vz < 0) { b.vz = -b.vz * BOUNCE_Z; if (b.vz < SETTLE_VZ) b.vz = 0; }
    }
    for (const o of obstacles) {
      if (b.z < (o.maxZ ?? Infinity) && Math.hypot(b.x - o.x, b.y - o.y) < o.r + BALL_R) return { goal: null, post, hit: o.id, bar, over: null };
    }
    if (inMouth(b.y, geo) && (b.x < 0 || b.x > PITCH.w)) {
      if (b.z < geo.bar - BAR_BAND) return { goal: b.x < 0 ? "blue" : "red", post, hit: null, bar, over: null };
      if (b.z > geo.bar + BAR_BAND) return { goal: null, post, hit: null, bar, over: b.x < 0 ? "left" : "right" };
      b.x = b.x < 0 ? -b.x : 2 * PITCH.w - b.x; b.vx = -b.vx * 0.6; bar = true; // off the bar
      continue;
    }
    if (b.z < geo.bar) for (const [px, py] of POSTS) post = hitPost(b, px, py) || post;
    bounceWalls(b, BALL_R, geo);
  }
  return { goal: null, post, hit: null, bar, over: null };
}

/** The team that scores if the ball centre is at (x, y) at height z, else null. Red defends the left goal.
 * @param {number} x @param {number} y @param {number} [z] @param {Geo} [geo] @returns {Team | null} */
export function goalFor(x, y, z = 0, geo = GOAL) {
  if (!inMouth(y, geo) || z >= geo.bar - BAR_BAND) return null;
  return x < 0 ? "blue" : x > PITCH.w ? "red" : null;
}

/** Move a carried ball to its carry point (tx, ty) in ≤ 8u steps, so a turn can't swing it through
 * a post: a post stops it (the carrier loses it), crossing the goal line scores.
 * @param {Body} b @param {number} tx @param {number} ty @param {Geo} [geo] @returns {{ goal: Team | null, post: boolean }} */
export function carryTo(b, tx, ty, geo = GOAL) {
  const POSTS = postsOf(geo);
  const dx = tx - b.x, dy = ty - b.y, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / MAX_STEP));
  for (let i = 0; i < n; i++) {
    b.x += dx / n; b.y += dy / n;
    const goal = goalFor(b.x, b.y, 0, geo);
    if (goal) return { goal, post: false };
    let post = false;
    for (const [px, py] of POSTS) post = hitPost(b, px, py) || post;
    if (post) { clampBall(b, geo); return { goal: null, post: true }; }
  }
  clampBall(b, geo);
  return { goal: null, post: false };
}

/** Keep a carried ball inside the walls, except where it's in a goal mouth. @param {Body} b @param {Geo} [geo] */
export function clampBall(b, geo = GOAL) {
  b.y = Math.max(BALL_R, Math.min(PITCH.h - BALL_R, b.y));
  if (!inMouth(b.y, geo)) b.x = Math.max(BALL_R, Math.min(PITCH.w - BALL_R, b.x));
}

/** @param {Body} b @param {number} px @param {number} py */
function hitPost(b, px, py) {
  const dx = b.x - px, dy = b.y - py, d = Math.hypot(dx, dy), min = BALL_R + PITCH.postR;
  if (d >= min || d === 0) return false;
  const nx = dx / d, ny = dy / d;
  b.x = px + nx * min; b.y = py + ny * min;
  const vn = b.vx * nx + b.vy * ny;
  if (vn < 0) { b.vx -= (1 + BOUNCE) * vn * nx; b.vy -= (1 + BOUNCE) * vn * ny; }
  return true;
}

/** @param {Body} o @param {number} r @param {Geo | false} openMouths the goals whose mouths are open (false: walls all round) */
function bounceWalls(o, r, openMouths) {
  if (o.y < r) { o.y = r + (r - o.y); o.vy = Math.abs(o.vy) * BOUNCE; }
  else if (o.y > PITCH.h - r) { o.y = PITCH.h - r - (o.y - (PITCH.h - r)); o.vy = -Math.abs(o.vy) * BOUNCE; }
  if (openMouths && inMouth(o.y, openMouths)) return;
  if (o.x < r) { o.x = r + (r - o.x); o.vx = Math.abs(o.vx) * BOUNCE; }
  else if (o.x > PITCH.w - r) { o.x = PITCH.w - r - (o.x - (PITCH.w - r)); o.vx = -Math.abs(o.vx) * BOUNCE; }
}
