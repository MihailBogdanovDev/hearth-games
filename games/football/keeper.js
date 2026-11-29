// @ts-check
// Pure AI goalkeeper for Couch Cup (docs/13 §Rules, Keeper row; 180-wide cage goals, docs/24 §1): slides along its goal line
// tracking the ball, catches slow shots, deflects hard ones, holds, then throws to a teammate.

import { PITCH, BALL_R, KEEPER_Z, AIR_DRAG, GRAVITY, GOAL, mouthY } from "./physics.js";
import { passTarget } from "./ball.js";

/** @typedef {import('./teams.js').Team} Team */
/** @typedef {{ team: Team, x: number, y: number, holding: number, lock: number }} Keeper */
/** @typedef {{ x: number, y: number, vx: number, vy: number }} Body */

export const KEEPER_R = 22;
export const KEEPER_SPEED = 230;
export const CATCH_SPEED = 900;
export const HOLD = 1;              // an AI-only team: hold this long, then auto-throw
export const HOLD_HUMAN = 3;        // a team with a human: the window to aim and throw by hand
export const LONG_THROW = 380;      // beyond this a throw is overarm (lofted), else underarm (rolled)
export const THROW_MAX = 900;
export const THROW_LOCK = 0.5;
export const DEFLECT_LOCK = 0.2;     // after a parry, so the sliding keeper can't hit the ball again
const LOB_T = 1;                    // an overarm throw's flight time (s)
const CIRCLE_R = 90;                // the centre circle: hand throws may reach into it
const CLEAR = 45;                   // an opponent this close to a throw's lane or landing spot makes it unsafe
const FREE_MIN = 150, FREE_MAX = 450; // stick length sets the range of a throw with no teammate in the cone
const THROW_ARRIVE = 250;           // a throw is sized to reach its target at about this speed
const FRICTION = 1.1;               // matches physics.js: speed drops 1.1 u/s per unit rolled
const LINE_GAP = KEEPER_R + 4;          // keeper centre's distance from its goal line
const REACH_Y = 28;                     // how far past each post the keeper may slide
const DEFLECT = 0.6;
const HOLD_GAP = KEEPER_R + BALL_R + 2; // 34

/** +1 when the pitch is to the keeper's right (red, left goal), −1 for blue. @param {Keeper} k */
const outward = (k) => (k.team === "red" ? 1 : -1);

/** @param {Team} team @returns {Keeper} */
export function createKeeper(team) {
  return { team, x: team === "red" ? LINE_GAP : PITCH.w - LINE_GAP, y: PITCH.h / 2, holding: 0, lock: 0 };
}

/** @param {Keeper} k @param {{ y: number }} ball @param {number} dt @param {number} [slow] 2 = half speed (the other team's Gamebreaker, #226) @param {import("./physics.js").Geo} [geo] the goal right now (Street Events: bigger) */
export function stepKeeper(k, ball, dt, slow = 1, geo = GOAL) {
  const wasHolding = k.holding > 0;
  k.holding = Math.max(0, k.holding - dt);
  k.lock = Math.max(0, k.lock - dt);
  if (wasHolding) return;
  const gy = mouthY(geo), target = Math.max(gy - REACH_Y, Math.min(gy + geo.w + REACH_Y, ball.y));
  const step = (KEEPER_SPEED / slow) * dt, d = target - k.y;
  k.y = Math.abs(d) <= step ? target : k.y + Math.sign(d) * step;
}

/** @param {Body} ball @returns {"catch" | "deflect"} */
export function saveKind(ball) {
  return Math.hypot(ball.vx, ball.vy) < CATCH_SPEED ? "catch" : "deflect";
}

/** Push the ball out of the keeper and bounce its normal velocity back at 0.6. @param {Keeper} k @param {Body} ball */
export function deflect(k, ball) {
  let nx = ball.x - k.x, ny = ball.y - k.y;
  const d = Math.hypot(nx, ny);
  if (d === 0) { nx = outward(k); ny = 0; } else { nx /= d; ny /= d; }
  ball.x = k.x + nx * (KEEPER_R + BALL_R); ball.y = k.y + ny * (KEEPER_R + BALL_R);
  const vn = ball.vx * nx + ball.vy * ny;
  if (vn < 0) { ball.vx -= (1 + DEFLECT) * vn * nx; ball.vy -= (1 + DEFLECT) * vn * ny; }
  k.lock = DEFLECT_LOCK;
}

/** Where a held ball sits. @param {Keeper} k */
export function holdSpot(k) {
  return { x: k.x + outward(k) * HOLD_GAP, y: k.y };
}

/** @typedef {{ x: number, y: number }} Pt */
/** @typedef {{ x: number, y: number, tx: number, ty: number, kind: "under" | "over", speed: number, vz: number }} Throw
 * x, y: unit direction from the hold spot; tx, ty: where it is meant to land. */

/** Where on the court a throw may land: the keeper's own half plus the centre circle, never behind its
 * hold spot (no throwing into its own net). @param {Keeper} k @param {number} x @param {number} y @returns {Pt} */
export function clampThrow(k, x, y) {
  const cy = PITCH.h / 2, mid = PITCH.w / 2, dy = Math.abs(y - cy);
  y = Math.max(BALL_R, Math.min(PITCH.h - BALL_R, y));
  const ext = dy < CIRCLE_R ? Math.sqrt(CIRCLE_R * CIRCLE_R - dy * dy) : 0;
  const spot = holdSpot(k).x;
  return { x: k.team === "red" ? Math.max(spot, Math.min(mid + ext, x)) : Math.min(spot, Math.max(mid - ext, x)), y };
}

/** Size a throw from the hold spot to land at (tx, ty): short ones roll (underarm, speed sized to arrive
 * collectable), long ones are lobbed (overarm, landing on the spot). @param {Keeper} k @param {number} tx @param {number} ty @returns {Throw} */
function planThrow(k, tx, ty) {
  const from = holdSpot(k), d = Math.hypot(tx - from.x, ty - from.y);
  const dx = d > 0 ? (tx - from.x) / d : outward(k), dy = d > 0 ? (ty - from.y) / d : 0;
  if (d > LONG_THROW) { // a lob that lands on the spot after LOB_T s: vz = ½·g·T, speed solves the air-drag distance (v/k)(1 − e^(−kT))
    return { x: dx, y: dy, tx, ty, kind: "over", speed: Math.min(THROW_MAX, (d * AIR_DRAG) / (1 - Math.exp(-AIR_DRAG * LOB_T))), vz: 0.5 * GRAVITY * LOB_T };
  }
  return { x: dx, y: dy, tx, ty, kind: "under", speed: Math.min(THROW_MAX, THROW_ARRIVE + FRICTION * d), vz: 0 };
}

/** Distance from point p to the segment a→b. @param {Pt} p @param {Pt} a @param {Pt} b */
function segDist(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y, l2 = abx * abx + aby * aby;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby));
}

/** The auto-throw. Candidates are teammates ahead of the keeper, then safe zones on its own half (the centre
 * first). A candidate is only acceptable if no opponent stands within CLEAR of the landing spot, nor — for a
 * rolled throw — within CLEAR of the lane. The most open acceptable teammate wins; if none, the most open
 * safe zone. The target is therefore always a teammate or a spot on the keeper's own half, never an opponent.
 * (#211 root cause: the old throw took the nearest teammate and ignored opponents completely, so a marked
 * teammate or an opponent in the lane/at the keeper's side collected the slow ball.)
 * @param {Keeper} k @param {Pt[]} mates @param {Pt[]} [opps] @returns {Throw} */
export function throwAt(k, mates, opps = []) {
  const from = holdSpot(k);
  /** @param {Pt} c */
  const openness = (c) => Math.min(Infinity, ...opps.map((o) => Math.hypot(o.x - c.x, o.y - c.y)));
  /** @param {Pt} c */
  const laneOpen = (c) => Math.hypot(c.x - from.x, c.y - from.y) > LONG_THROW || opps.every((o) => segDist(o, from, c) >= CLEAR);
  /** @param {Pt[]} list @param {boolean} strict @param {boolean} [near] ties go to the nearest (teammates), else the first (zones: centre) */
  const best = (list, strict, near = false) => {
    /** @type {Pt | null} */
    let pick = null, po = -1, pd = Infinity;
    for (const c of list) {
      const o = openness(c), d = Math.hypot(c.x - from.x, c.y - from.y);
      if (strict && (o < CLEAR || !laneOpen(c))) continue;
      if (o > po || (near && o === po && d < pd)) { pick = c; po = o; pd = d; }
    }
    return pick;
  };
  const ahead = mates.filter((m) => (m.x - from.x) * outward(k) > 0 && Math.hypot(m.x - from.x, m.y - from.y) > 0);
  const mx = PITCH.w / 2, my = PITCH.h / 2, side = k.team === "red" ? 1 : -1;
  const zones = [[mx, my], [mx - side * 220, my * 0.4], [mx - side * 220, my * 1.6]]
    .map(([x, y]) => clampThrow(k, x, y));
  const t = best(ahead, true, true) ?? best(zones, true) ?? best(zones, false) ?? zones[0];
  return planThrow(k, t.x, t.y);
}

/** A hand throw: the stick picks a teammate inside the cone, else a spot along the aim (stick length =
 * range), clamped to the keeper's half + centre circle. No stick: straight out.
 * @param {Keeper} k @param {number} ax @param {number} ay @param {Pt[]} mates @returns {Throw} */
export function aimThrow(k, ax, ay, mates) {
  const from = holdSpot(k), mag = Math.hypot(ax, ay);
  const dir = mag > 0.3 ? { x: ax / mag, y: ay / mag } : { x: outward(k), y: 0 };
  const mate = passTarget(/** @type {any} */ ({ x: from.x, y: from.y }), dir.x, dir.y, /** @type {any} */ (mates));
  if (mate) { const c = clampThrow(k, mate.x, mate.y); return planThrow(k, c.x, c.y); }
  const range = mag > 0.3 ? FREE_MIN + (FREE_MAX - FREE_MIN) * Math.min(1, mag) : 300;
  const c = clampThrow(k, from.x + dir.x * range, from.y + dir.y * range);
  return planThrow(k, c.x, c.y);
}

/** The keeper as a stepBall obstacle, or null while holding / just after a throw. @param {Keeper} k */
export function obstacle(k) {
  if (k.holding > 0 || k.lock > 0) return null;
  return { id: `keeper:${k.team}`, x: k.x, y: k.y, r: KEEPER_R, maxZ: KEEPER_Z }; // can't reach higher
}
