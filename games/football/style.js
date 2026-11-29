// @ts-check
// Pure style meter + Gamebreaker for Couch Cup (docs/24 §4, FIFA Street 2 style). Style is EARNED into a team's bank while it
// keeps the ball, BANKED into the 0–100 meter on a shot on target (x1) or a goal (x1.5 in all), and LOST if the opponent wins the
// ball first. A full meter is a 15 s Gamebreaker: +25 % shot power, the other keeper 2x slower, the other meter frozen.
// server.js owns the events and when each of these is called.

import { PITCH, GRAVITY, BALL_R, GOAL, mouthY } from "./physics.js";

/** @typedef {import('./teams.js').Team} Team */
/** @typedef {{ meter: number, bank: number, chain: number, empty: number, walls: number, shot: number }} Side
 * chain: style moves in this chain; empty: tricks that beat nobody (capped); walls: wall passes (capped); shot: bank already banked by a shot on target */
/** @typedef {{ red: Side, blue: Side, gb: { team: Team, left: number } | null, mult: number }} Style */

export const POINTS = { trick: 3, stepover: 10, dragback: 10, rainbow: 15, panna: 20, wallpass: 6, juggle: 4 };
export const TRICK_CAP = 3;       // tricks that beat nobody, per chain
export const WALL_CAP = 2;        // wall passes, per chain (no farming one wall)
export const SHOT_MULT = 1, GOAL_MULT = 1.5;
export const METER_MAX = 100;
export const GB_LEN = 15;         // s
export const GB_POWER = 1.25;     // shots
export const GB_KEEPER_SLOW = 2;  // the opposing keeper's tracking speed is divided by this
const FRICTION = 1.1;

/** @returns {Side} */
const side = () => ({ meter: 0, bank: 0, chain: 0, empty: 0, walls: 0, shot: 0 });
/** @returns {Style} */
export const createStyle = (mult = 1) => ({ red: side(), blue: side(), gb: null, mult }); // mult: tests / live checks only (opts.styleMult)
/** @param {Team} t @returns {Team} */
export const other = (t) => (t === "red" ? "blue" : "red");

/** Nobody earns or banks while a Gamebreaker runs (the holder is full, the other is frozen). @param {Style} s */
const locked = (s) => s.gb !== null;

/** Earn style for a move into the team's bank. Returns the points added (0: unknown, capped or locked).
 * @param {Style} s @param {Team} team @param {string} kind */
export function earn(s, team, kind) {
  const pts = /** @type {Record<string, number>} */ (POINTS)[kind];
  if (!pts || locked(s)) return 0;
  const t = s[team];
  if (kind === "trick") { if (t.empty >= TRICK_CAP) return 0; t.empty++; }
  if (kind === "wallpass") { if (t.walls >= WALL_CAP) return 0; t.walls++; }
  t.bank += pts * s.mult; t.chain++;
  return pts * s.mult;
}

/** Bank the chain into the meter at `mult`. @param {Style} s @param {Team} team @param {number} mult */
export function bank(s, team, mult) {
  const t = s[team];
  if (locked(s)) return { gain: 0, meter: t.meter };
  const before = t.meter;
  t.meter = Math.min(METER_MAX, t.meter + t.bank * mult);
  if (mult === SHOT_MULT) t.shot = t.bank; // so a goal off this shot can top it up
  t.bank = 0; t.chain = 0; t.empty = 0; t.walls = 0;
  return { gain: t.meter - before, meter: t.meter };
}

/** A goal: the unbanked chain at x1.5, plus the extra half of a shot that was already banked at x1.
 * Inside a Gamebreaker the scorer's ends it (the meter resets); the other side's goal changes nothing here.
 * @param {Style} s @param {Team} team */
export function goal(s, team) {
  const t = s[team];
  if (s.gb && s.gb.team === team) { end(s); return { gain: 0, meter: 0 }; }
  if (locked(s)) return { gain: 0, meter: t.meter };
  const before = t.meter;
  t.meter = Math.min(METER_MAX, t.meter + t.bank * GOAL_MULT + t.shot * (GOAL_MULT - SHOT_MULT));
  t.bank = 0; t.chain = 0; t.empty = 0; t.walls = 0; t.shot = 0;
  return { gain: t.meter - before, meter: t.meter };
}

/** The opponent won the ball first: the chain (bank) is gone. Returns what was lost. @param {Style} s @param {Team} team */
export function lose(s, team) {
  const t = s[team], lost = t.bank;
  t.bank = 0; t.chain = 0; t.empty = 0; t.walls = 0; t.shot = 0;
  return lost;
}

/** The team whose Gamebreaker should start now, or null. @param {Style} s @returns {Team | null} */
export function ready(s) {
  if (s.gb) return null;
  return s.red.meter >= METER_MAX ? "red" : s.blue.meter >= METER_MAX ? "blue" : null;
}

/** @param {Style} s @param {Team} team */
export function start(s, team) { s.gb = { team, left: GB_LEN }; }

/** End the Gamebreaker: the holder's meter resets. Returns the team, or null. @param {Style} s @returns {Team | null} */
export function end(s) {
  const gb = s.gb;
  if (!gb) return null;
  s[gb.team] = side(); s.gb = null;
  return gb.team;
}

/** Run the clock; returns the team whose Gamebreaker just timed out, else null. @param {Style} s @param {number} dt */
export function step(s, dt) {
  if (!s.gb) return null;
  s.gb.left -= dt;
  return s.gb.left <= 0 ? end(s) : null;
}

/** Shot power with the Gamebreaker boost. @param {Style} s @param {Team} team @param {number} power */
export const shotPower = (s, team, power) => (s.gb && s.gb.team === team ? power * GB_POWER : power);

/** How many times slower a keeper tracks: 2 while the OTHER team's Gamebreaker runs. @param {Style} s @param {Team} keeperTeam */
export const keeperSlow = (s, keeperTeam) => (s.gb && s.gb.team !== keeperTeam ? GB_KEEPER_SLOW : 1);

/** State view. @param {Style} s */
export const view = (s) => ({
  red: { meter: s.red.meter, bank: s.red.bank, chain: s.red.chain },
  blue: { meter: s.blue.meter, bank: s.blue.bank, chain: s.blue.chain },
});

/** Is a ball just kicked by `team` heading into the goal mouth it attacks, under the bar, with the legs to get there?
 * Straight line, no bounces. @param {{ x: number, y: number, vx: number, vy: number, vz?: number, z?: number }} b @param {Team} team @param {import("./physics.js").Geo} [geo] */
export function onTarget(b, team, geo = GOAL) {
  const dir = team === "red" ? 1 : -1;
  if (b.vx * dir <= 0) return false;
  const gx = dir > 0 ? PITCH.w : 0, dx = (gx - b.x) * dir;
  if (dx <= 0) return false;
  const t = dx / Math.abs(b.vx), y = b.y + b.vy * t, gy = mouthY(geo);
  if (y < gy + BALL_R || y > gy + geo.w - BALL_R) return false;
  if (Math.hypot(b.vx, b.vy) / FRICTION * 0.85 < Math.hypot(dx, y - b.y)) return false;
  const z = (b.z ?? 0) + (b.vz ?? 0) * t - 0.5 * GRAVITY * t * t;
  return z < geo.bar - 10;
}
