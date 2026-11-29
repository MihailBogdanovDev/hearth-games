// @ts-check
// Pure tackle resolution for Couch Cup (docs/23 §3, street rules docs/24 §5, research: tackle-research.md):
// a tackle is a committed SLIDE (0.4 s, body on the floor, easing to half speed), only for a player WITHOUT the ball; its outcome is decided ONCE, at
// contact, and server.js owns the state and applies the result. The ball carrier's TACKLE press is a SHIELD
// instead (a 0.6 s brace: 0.7x speed, front standing tackles miss with why "shield").
//
// Units: the sim's 1100 u court is 28 m (cam3d.js: 0.0255 m/u), so 1 m = 39.2 u.
// Hit check: the BALL within REACH (1.4 m) of the tackler and inside a +-50 deg cone of the lunge direction;
// the lunge steers toward the ball when it is inside the cone (mild aim assist), then is locked.
// The slide is no speed boost: it starts at min(max(pre-press speed, 0.6 SPEED), SPEED) and eases linearly to SLIDE_END_MULT of
// that over LUNGE_LEN (`slideSpeed`). A missed slide leaves STUMBLE 0.8 s on the floor at 0.15x speed, a won / poked one RECOVERY 0.35 s
// at 0.4x getting up; press-to-press TACKLE_COOLDOWN 1.2 s.
// Outcome (base 0.65 human, AI_TACKLE_BASE 0.4 AI): p = clamp(base x angle x exposure x falloff, 0.05, 0.95), one rng roll r: r < WON_SHARE p -> `won`,
// r < p -> `poked`, else `missed`. angle = 1 front (<= 45 deg off the carrier's facing) / 0.85 side / 0.5 behind;
// exposure = 1.25 when the ball is > 0.6 m off the carrier's body, 0.6 inside a trick window; falloff = 1 up to
// 1.0 m of tackler-to-ball, 0.6 at 1.4 m. A shielding carrier beats any front tackle ("shield").

import { PLAYER_R } from "./physics.js";

export const M = 39.2;               // sim units per metre
export const LUNGE_LEN = 0.4;        // s of committed slide (~2 m at 235 u/s easing to half); steering locked
export const RECOVERY = 0.35;        // s at RECOVER_MULT speed after a slide that ended in a win / poke (getting up)
export const STUMBLE = 0.8;          // s at STUMBLE_MULT speed after a missed slide (on the floor, getting up)
export const TACKLE_COOLDOWN = 1.2;  // s from the press to the next press (effective re-tackle time)
export const RECOVER_MULT = 0.4, STUMBLE_MULT = 0.15;
export const SLIDE_END_MULT = 0.5;   // the slide's speed at its last instant, x the speed it started at
export const LUNGE_MIN = 0.6;        // x SPEED: a standing tackler still lunges at least this fast
export const REACH = 1.4 * M;        // 55 u: tackler to ball
export const FULL_REACH = 1.0 * M;   // full strength up to here
export const CONE_COS = Math.cos((50 * Math.PI) / 180);
export const SHIELD_LEN = 0.6, SHIELD_COOLDOWN = 1.0, SHIELD_MULT = 0.7;
export const POKE_SPEED = 260;    // a poked ball leaves the carrier at this speed
export const POKE_SPREAD = 0.5;   // ±rad of rng scatter on the poke direction
export const BEHIND_COS = -0.3;   // tackler more than ~107° off the carrier's facing = from behind
export const SIDE_COS = 0.7;      // within ~45° of the facing = a front approach (angle factor 1)
export const FRONT_COS = 0.5;     // within 60° of the facing = the arc a shield covers
export const BASE_P = 0.65;       // a human tackler's base win chance
export const AI_TACKLE_BASE = 0.4; // the AI difficulty knob: an AI tackler's base win chance
export const P_MIN = 0.05, P_MAX = 0.95;
export const EXPOSED_GAP = 0.6 * M; // ball farther than this from the carrier's body edge = exposed
export const WON_SHARE = 0.65;    // fraction of p that is a clean win; the rest up to p is a poke
/** Phone buzz patterns (docs/23 §3). */
export const HAPTIC = {
  lost: [60, 40, 90], won: [20, 30, 20],           // the carrier lost it / the tackler took it
  skinned: [25], whiff: [15, 20, 15, 20, 15],     // the carrier beat his man / the tackler missed
  pokedCarrier: [40, 30, 40], pokedTackler: [25],
};

/** @typedef {{ x: number, y: number, vx: number, vy: number, fx: number, fy: number, trickWindow?: number, shielding?: boolean }} Body */
/** @typedef {{ x: number, y: number }} Pos */
/** @typedef {"won" | "poked" | "missed"} Result */

/** Cosine of the angle between the carrier's facing and the direction to the tackler: 1 = dead ahead, −1 = behind.
 * @param {Body} tackler @param {Body} carrier */
export function approachCos(tackler, carrier) {
  const dx = tackler.x - carrier.x, dy = tackler.y - carrier.y, d = Math.hypot(dx, dy);
  const fl = Math.hypot(carrier.fx, carrier.fy);
  if (d < 1e-6 || fl < 1e-6) return 1;
  return (dx * carrier.fx + dy * carrier.fy) / (d * fl);
}

/** Lunge speed: the pre-press speed, but never above the base run SPEED and never below 0.6 of it.
 * @param {number} current @param {number} base */
export function lungeSpeed(current, base) { return Math.min(Math.max(current, LUNGE_MIN * base), base); }

/** Speed of a sliding body: `lungeV` at the start of the slide, easing linearly to SLIDE_END_MULT x `lungeV` as `tLeft` (s of slide remaining) runs out.
 * @param {number} lungeV @param {number} tLeft */
export function slideSpeed(lungeV, tLeft) {
  const k = Math.max(0, Math.min(1, tLeft / LUNGE_LEN));
  return lungeV * (SLIDE_END_MULT + (1 - SLIDE_END_MULT) * k);
}

/** Is the ball in the tackler's reach and cone? `dir` = the lunge direction (unit).
 * @param {Pos} tackler @param {{ x: number, y: number }} dir @param {Pos} ball */
export function inReach(tackler, dir, ball) {
  const dx = ball.x - tackler.x, dy = ball.y - tackler.y, d = Math.hypot(dx, dy);
  if (d > REACH) return false;
  if (d < PLAYER_R) return true; // on top of the feet: no angle left to judge
  return (dx * dir.x + dy * dir.y) / d >= CONE_COS;
}

/** Aim assist: if the ball is inside the cone of `dir`, the lunge points at the ball; else `dir` stays.
 * @param {Pos} tackler @param {{ x: number, y: number }} dir (unit) @param {Pos} ball */
export function assistDir(tackler, dir, ball) {
  const dx = ball.x - tackler.x, dy = ball.y - tackler.y, d = Math.hypot(dx, dy);
  if (d < 1e-6 || (dx * dir.x + dy * dir.y) / d < CONE_COS) return dir;
  return { x: dx / d, y: dy / d };
}

/** The tackle's success chance p in [P_MIN, P_MAX]. @param {Body} carrier @param {Pos} ball @param {number} cos @param {number} reach tackler-to-ball, u @param {number} [base] */
export function score(carrier, ball, cos, reach = 0, base = BASE_P) {
  const angle = cos >= SIDE_COS ? 1 : cos >= BEHIND_COS ? 0.85 : 0.5;
  const exposed = Math.hypot(ball.x - carrier.x, ball.y - carrier.y) - PLAYER_R > EXPOSED_GAP;
  const exposure = (carrier.trickWindow ?? 0) > 0 ? 0.6 : exposed ? 1.25 : 1;
  const falloff = reach <= FULL_REACH ? 1 : Math.max(0.6, 1 - (0.4 * (reach - FULL_REACH)) / (REACH - FULL_REACH));
  return Math.max(P_MIN, Math.min(P_MAX, base * angle * exposure * falloff));
}

/** Decide a tackle once. `rng` is `ctx.rng` (deterministic in tests).
 * @param {Body} tackler @param {Body} carrier @param {Pos} ball @param {() => number} rng @param {number} [base] BASE_P (human) or AI_TACKLE_BASE
 * @returns {{ result: Result, cos: number, score: number, why: string }} */
export function resolve(tackler, carrier, ball, rng, base = BASE_P) {
  const cos = approachCos(tackler, carrier);
  const reach = Math.hypot(tackler.x - ball.x, tackler.y - ball.y);
  const s = score(carrier, ball, cos, reach, base);
  if (reach > REACH) return { result: "missed", cos, score: s, why: "late" };
  if (carrier.shielding && cos >= FRONT_COS) return { result: "missed", cos, score: s, why: "shield" };
  const r = rng();
  if (r < WON_SHARE * s) return { result: "won", cos, score: s, why: "" };
  if (r < s) return { result: "poked", cos, score: s, why: "" };
  return { result: "missed", cos, score: s, why: "roll" };
}

/** Velocity of a poked ball: away from the carrier, scattered by the rng.
 * @param {Body} carrier @param {Pos} ball @param {() => number} rng */
export function pokeVelocity(carrier, ball, rng) {
  let dx = ball.x - carrier.x, dy = ball.y - carrier.y;
  const l = Math.hypot(dx, dy);
  if (l < 1e-6) { dx = carrier.fx; dy = carrier.fy; } else { dx /= l; dy /= l; }
  const a = (rng() * 2 - 1) * POKE_SPREAD, c = Math.cos(a), sn = Math.sin(a);
  return { vx: (dx * c - dy * sn) * POKE_SPEED, vy: (dx * sn + dy * c) * POKE_SPEED };
}
