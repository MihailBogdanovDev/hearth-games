// @ts-check
// Pure possession rules for Couch Cup (docs/13 §Rules, docs/14 §1): who picks up a loose ball (only
// at foot height), where a carried ball sits, kick power and lift, lofted passes, headers, pass
// targeting, and whether a tackle lands. server.js owns the state.

import { BALL_R, PLAYER_R, GRAVITY, AIR_DRAG, FOOT_Z, HEAD_MIN, HEAD_MAX } from "./physics.js";

/** @typedef {{ id: string, team: string, x: number, y: number, vx: number, vy: number, fx: number, fy: number, kickLock: number }} Kicker */
/** @typedef {{ x: number, y: number, vx: number, vy: number, z?: number, vz?: number, owner: string | null }} Ball */

export const REACH = 30;
export const CAPTURE_SPEED = 320;
const CARRY = PLAYER_R + BALL_R + 2; // 34: the ball at walking pace
export const TOUCH_WALK = 100;     // at or below this speed the ball stays at CARRY (close control)
export const TOUCH_SPRINT = 240;   // at or above it, a heavy touch: the ball runs TOUCH_EXTRA further ahead
export const TOUCH_EXTRA = 18;
export const BLOCK_DAMP = 0.5;     // a body's feet kill half the ball's normal speed
const CHARGE_FULL = 0.8;
const CONE = Math.cos(Math.PI / 3); // ±60°
export const LOFT_SPEED = 620;
const LOFT_VZ_MAX = 700;
const LOFT_ARRIVE_Z = 55;          // lofts reach the target at head height
export const LOFT_DEFAULT = 600;   // a loft with no teammate in the cone: a long ball this far ahead
const HEAD_R = 30;

/** Distance from the player's front point to the ball centre. @param {Kicker} p @param {Ball} b */
export function frontDist(p, b) {
  return Math.hypot(b.x - (p.x + p.fx * PLAYER_R), b.y - (p.y + p.fy * PLAYER_R));
}

/** Nearest player who can collect a loose ball, or null.
 * @template {Kicker} T @param {Ball} b @param {T[]} players @returns {T | null} */
export function findCapturer(b, players) {
  if (Math.hypot(b.vx, b.vy) >= CAPTURE_SPEED || (b.z || 0) >= FOOT_Z) return null;
  /** @type {T | null} */
  let best = null, bestD = REACH;
  for (const p of players) {
    if (p.kickLock > 0) continue;
    const d = frontDist(p, b);
    if (d <= bestD) { best = p; bestD = d; }
  }
  return best;
}

/** How far ahead of the carrier the ball sits: 34 at a walk, 59 at a sprint (smoothstep between), so a
 * defender can nick a heavy touch. @param {number} speed */
export function touchDist(speed) {
  const t = Math.max(0, Math.min(1, (speed - TOUCH_WALK) / (TOUCH_SPRINT - TOUCH_WALK)));
  return CARRY + TOUCH_EXTRA * t * t * (3 - 2 * t);
}

/** @param {Ball} b @param {Kicker} p */
export function carry(b, p) {
  const d = touchDist(Math.hypot(p.vx, p.vy));
  b.x = p.x + p.fx * d; b.y = p.y + p.fy * d;
  b.vx = p.vx; b.vy = p.vy;
}

/** A loose ball on the ground touching a body's feet (centres closer than body + ball radius) bounces off
 * along the body normal at BLOCK_DAMP, measured against the body's own motion, and is pushed clear. A ball
 * at foot height or above (z ≥ FOOT_Z) is lofted over the legs and ignored. Returns whether it deflected.
 * @param {Ball} b @param {{ x: number, y: number, vx: number, vy: number }} p */
export function blockBall(b, p) {
  if ((b.z || 0) >= FOOT_Z) return false;
  let nx = b.x - p.x, ny = b.y - p.y;
  const d = Math.hypot(nx, ny), min = PLAYER_R + BALL_R;
  if (d >= min) return false;
  if (d < 1e-6) { nx = 1; ny = 0; } else { nx /= d; ny /= d; }
  const vn = (b.vx - p.vx) * nx + (b.vy - p.vy) * ny;
  if (vn >= 0) return false; // already moving away
  b.vx -= (1 + BLOCK_DAMP) * vn * nx; b.vy -= (1 + BLOCK_DAMP) * vn * ny;
  b.x = p.x + nx * min; b.y = p.y + ny * min;
  return true;
}

/** @param {Ball} b @param {number} dx @param {number} dy @param {number} speed @param {number} [vz] lift */
export function kick(b, dx, dy, speed, vz = 0) {
  const l = Math.hypot(dx, dy) || 1;
  b.vx = (dx / l) * speed; b.vy = (dy / l) * speed; b.vz = vz;
  b.owner = null;
}

/** A shot's lift: 120 + 400·charge, so only full-power shots risk the bar. @param {number} chargeT seconds held */
export function shotVz(chargeT) {
  return 120 + 400 * Math.min(1, Math.max(0, chargeT) / CHARGE_FULL);
}

/** Lift for a lofted pass at LOFT_SPEED so it arrives `dist` away at head height (a cross you can
 * head), accounting for air drag; capped at 700. If nobody heads it, it drops just beyond.
 * @param {number} dist */
export function loftVz(dist) {
  const t = loftTime(dist);
  return Number.isFinite(t) ? Math.min(LOFT_VZ_MAX, (LOFT_ARRIVE_Z + 0.5 * GRAVITY * t * t) / t) : LOFT_VZ_MAX;
}

/** Seconds for a loft at LOFT_SPEED to travel `dist` with air drag ((v/k)(1 − e^(−kt)) = dist); Infinity if out of range.
 * @param {number} dist */
export function loftTime(dist) {
  const ratio = 1 - (Math.max(0, dist) * AIR_DRAG) / LOFT_SPEED;
  return ratio <= 0.05 ? Infinity : -Math.log(ratio) / AIR_DRAG;
}

/** Can this player head the ball: between head heights and within reach of their centre?
 * @param {Kicker} p @param {Ball} b */
export function headerReach(p, b) {
  const z = b.z || 0;
  return z >= HEAD_MIN && z <= HEAD_MAX && Math.hypot(b.x - p.x, b.y - p.y) < HEAD_R;
}

/** @param {number} chargeT seconds held */
export function chargePower(chargeT) {
  return 500 + 800 * Math.min(1, Math.max(0, chargeT) / CHARGE_FULL);
}

/** Teammate with the smallest angle to the aim, within ±60°; else null.
 * @param {Kicker} from @param {number} dx @param {number} dy @param {Kicker[]} mates */
export function passTarget(from, dx, dy, mates) {
  const l = Math.hypot(dx, dy) || 1;
  /** @type {Kicker | null} */
  let best = null, bestCos = CONE;
  for (const m of mates) {
    const mx = m.x - from.x, my = m.y - from.y, ml = Math.hypot(mx, my);
    if (!ml) continue;
    const cos = (mx * dx + my * dy) / (ml * l);
    if (cos >= bestCos) { best = m; bestCos = cos; }
  }
  return best;
}

/** @param {Kicker} tackler @param {Kicker} carrier @param {Ball} b */
export function tackleHits(tackler, carrier, b) {
  if (tackler.team === carrier.team) return false;
  return Math.hypot(tackler.x - carrier.x, tackler.y - carrier.y) <= 2 * PLAYER_R + 4
    || ((b.z || 0) < FOOT_Z && Math.hypot(tackler.x - b.x, tackler.y - b.y) <= PLAYER_R + BALL_R + 4);
}
