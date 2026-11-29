// @ts-check
// Pure wall-pass maths for Couch Cup (docs/24 §2, #225): PASS with no teammate in a 50° cone of the stick but a wall within
// 220 u that way is played OFF the wall, to where the passer will be in LEAD seconds. server.js applies the plan; ai.js
// uses it to find a wall pass when a defender blocks the direct one.
//
// Maths: work in wall coordinates (s along the wall, d out from the bounce plane, which sits BALL_R inside the wall). The
// wall keeps the tangential speed and scales the normal speed by BOUNCE, so the incoming direction is (st − sp, dp + dt/BOUNCE):
// a mirror image of the target, stretched by 1/BOUNCE. The speed is then solved (bisection over the exact ground-friction
// profile v = v0 − k·s) so the ball arrives at LEAD.

import { PITCH, BALL_R, BOUNCE } from "./physics.js";

/** @typedef {{ x: number, y: number }} V */
/** @typedef {{ id?: string, x: number, y: number, vx: number, vy: number }} Pt */
/** @typedef {"top" | "bottom" | "left" | "right"} Wall */

export const WALL_RANGE = 220;     // a wall this close along the stick
export const WALL_CONE_DEG = 50;   // no teammate within this half-angle of the stick
export const LEAD = 0.6;           // the ball returns to where the passer will be this many seconds later
export const BLOCK = 34;           // an opponent this close to the first leg blocks the plan
const STICK_DEAD = 0.3, K = 1.1;   // K: ground friction (physics.js FRICTION)
const GY = (PITCH.h - PITCH.goal) / 2;
const CONE_COS = Math.cos((WALL_CONE_DEG * Math.PI) / 180);

/** Distance from p to segment a→b. @param {V} p @param {V} a @param {V} b */
function segDist(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y, l2 = abx * abx + aby * aby;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby));
}

/** Nearest wall along the ray within range: which one and how far. Goal mouths are not walls.
 * @param {V} p @param {V} u unit @returns {{ wall: Wall, t: number } | null} */
export function wallAhead(p, u) {
  /** @type {{ wall: Wall, t: number } | null} */
  let best = null;
  /** @param {Wall} wall @param {number} t @param {number} along */
  const take = (wall, t, along) => {
    if (!(t > 0) || t > WALL_RANGE || (best && t >= best.t)) return;
    if ((wall === "left" || wall === "right") && along > GY && along < GY + PITCH.goal) return;
    if (along < 0 || along > (wall === "left" || wall === "right" ? PITCH.h : PITCH.w)) return;
    best = { wall, t };
  };
  if (u.y < -1e-9) take("top", -p.y / u.y, p.x + (-p.y / u.y) * u.x);
  if (u.y > 1e-9) take("bottom", (PITCH.h - p.y) / u.y, p.x + ((PITCH.h - p.y) / u.y) * u.x);
  if (u.x < -1e-9) take("left", -p.x / u.x, p.y + (-p.x / u.x) * u.y);
  if (u.x > 1e-9) take("right", (PITCH.w - p.x) / u.x, p.y + ((PITCH.w - p.x) / u.x) * u.y);
  return best;
}

/** Launch speed so a ball sent along leg 1 (length l1) and, after the wall (speed ratio rho), leg 2 (l2) arrives at LEAD.
 * @param {number} l1 @param {number} l2 @param {number} rho */
function solveSpeed(l1, l2, rho) {
  const goal = l1 + l2;
  /** @param {number} v0 */
  const travelled = (v0) => {
    if (l1 * K >= v0) return (v0 / K) * (1 - Math.exp(-K * LEAD)); // never reaches the wall in time
    const t1 = -Math.log(1 - (l1 * K) / v0) / K;
    if (t1 >= LEAD) return (v0 / K) * (1 - Math.exp(-K * LEAD));
    return l1 + ((rho * (v0 - K * l1)) / K) * (1 - Math.exp(-K * (LEAD - t1)));
  };
  let lo = 150, hi = 1400;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (travelled(mid) < goal) lo = mid; else hi = mid; }
  return Math.max(250, Math.min(1100, (lo + hi) / 2));
}

/** The wall pass for `me` aiming along `stick`, or null if there is none: no stick, no wall within range, a teammate inside the
 * cone (a normal pass exists), or an opponent standing on the first leg.
 * @param {Pt} me @param {V} stick @param {Pt[]} mates @param {Pt[]} [opps]
 * @returns {{ wall: Wall, hit: V, target: V, dir: V, speed: number } | null} */
export function wallPlan(me, stick, mates, opps = []) {
  const sl = Math.hypot(stick.x, stick.y);
  if (sl < STICK_DEAD) return null;
  const u = { x: stick.x / sl, y: stick.y / sl };
  for (const m of mates) {
    const dx = m.x - me.x, dy = m.y - me.y, d = Math.hypot(dx, dy);
    if (d > 0 && (dx * u.x + dy * u.y) / d >= CONE_COS) return null;
  }
  const w = wallAhead(me, u);
  if (!w) return null;
  const target = {
    x: Math.max(BALL_R, Math.min(PITCH.w - BALL_R, me.x + me.vx * LEAD)),
    y: Math.max(BALL_R, Math.min(PITCH.h - BALL_R, me.y + me.vy * LEAD)),
  };
  const horiz = w.wall === "top" || w.wall === "bottom";
  const sp = horiz ? me.x : me.y, st = horiz ? target.x : target.y;
  const out = (/** @type {V} */ q) => // distance of q from the bounce plane, into the court
    (w.wall === "top" ? q.y : w.wall === "bottom" ? PITCH.h - q.y : w.wall === "left" ? q.x : PITCH.w - q.x) - BALL_R;
  const dp = Math.max(0, out(me)), dt = Math.max(0, out(target));
  const sh = dp + dt / BOUNCE > 1e-9 ? sp + ((st - sp) * dp) / (dp + dt / BOUNCE) : sp;
  const hit = w.wall === "top" ? { x: sh, y: BALL_R } : w.wall === "bottom" ? { x: sh, y: PITCH.h - BALL_R }
    : w.wall === "left" ? { x: BALL_R, y: sh } : { x: PITCH.w - BALL_R, y: sh };
  const l1 = Math.hypot(hit.x - me.x, hit.y - me.y), l2 = Math.hypot(target.x - hit.x, target.y - hit.y);
  if (l1 < 1) return null;
  for (const o of opps) if (segDist(o, me, hit) < BLOCK) return null;
  const dir = { x: (hit.x - me.x) / l1, y: (hit.y - me.y) / l1 };
  const vn = horiz ? Math.abs(dir.y) : Math.abs(dir.x), vt = horiz ? Math.abs(dir.x) : Math.abs(dir.y);
  const rho = Math.hypot(vt, BOUNCE * vn) / Math.hypot(vt, vn);
  return { wall: w.wall, hit, target, dir, speed: solveSpeed(l1, l2, rho) };
}
