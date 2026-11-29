// @ts-check
// Sofa Speedway race rules (docs/15 §3). Pure: per-driver progress around the track. A lap only
// counts after passing checkpoints 1…7 in order and then the line (checkpoint 0), so cutting or
// reversing gains nothing. Also the wrong-way, stuck and manual-reset timers, and the grid.

import { pointAt, locate, indexAt } from "./track.js";

export const LAPS = 3, COUNTDOWN = 3, LAUNCH = 6, WRONG_AFTER = 1.5, STUCK_AFTER = 3, STUCK_V = 2;
export const RESET_HOLD = 1.5, GHOST_LEN = 1, DNF_AFTER = 15, RESULTS_LEN = 6, LANE = 3.5, STAGGER = 6;
const GRID_BACK = 6;
/** A progress step longer than this is a teleport (a respawn, or a jump to the other branch of a
 * figure-8), never driving: it crosses no checkpoint and doesn't touch the wrong-way timer. */
export const MAX_STEP = 10;

/** @typedef {{ lap: number, next: number, s: number, cpS: number, finished: boolean, time: number | null,
 *   lapStart: number, lapTimes: number[], bestLap: number | null, wrongT: number, stuckT: number, resetT: number, ghostT: number }} Entry */
/** @typedef {{ t: "cp", cp: number } | { t: "lap", lap: number, time: number } | { t: "finish", lap: number, time: number }} ProgressEvent */

/** @returns {Entry} */
export const createEntry = () => ({
  lap: 0, next: 1, s: 0, cpS: 0, finished: false, time: null,
  lapStart: 0, lapTimes: [], bestLap: null, wrongT: 0, stuckT: 0, resetT: 0, ghostT: 0,
});

/** Signed shortest step along a loop of length L, in (−L/2, L/2]. @param {number} d @param {number} L */
export const wrapDelta = (d, L) => { const w = ((d % L) + L) % L; return w > L / 2 ? w - L : w; };

/** Move an entry from sPrev to sNow (one sub-step, much shorter than a checkpoint gap). `raceTime` is
 * the time at the end of the step and `h` its length: a crossing is timed where it happened inside the
 * step, so two cars over the line in the same tick still get different times.
 * @param {Entry} e @param {import('./track.js').Track} track @param {number} sPrev @param {number} sNow @param {number} raceTime @param {number} [h]
 * @returns {ProgressEvent | null} */
export function progress(e, track, sPrev, sNow, raceTime, h = 0) {
  const L = track.length, ds = wrapDelta(sNow - sPrev, L);
  e.s = sNow;
  if (e.finished || ds <= 0 || ds > MAX_STEP) return null;
  const target = track.checkpoints[e.next], ahead = (((target - sPrev) % L) + L) % L;
  if (!(ahead > 0 && ahead <= ds)) return null;
  if (e.next !== 0) {
    const cp = e.next;
    e.cpS = target; e.next = (e.next + 1) % track.checkpoints.length;
    return { t: "cp", cp };
  }
  const at = raceTime - h * (1 - ahead / ds), time = at - e.lapStart;
  e.lapTimes.push(time);
  e.bestLap = e.bestLap === null ? time : Math.min(e.bestLap, time);
  e.lap += 1; e.lapStart = at; e.cpS = target; e.next = 1;
  if (e.lap >= LAPS) { e.finished = true; e.time = at; return { t: "finish", lap: e.lap, time: at }; }
  return { t: "lap", lap: e.lap, time };
}

/** Race order, leader first. Distance past the last checkpoint can't exceed one checkpoint gap, so
 * anything more means the car is behind it: still on the grid, or reversed back past it.
 * @param {[string, Entry][]} entries @param {number} L track length */
export function order(entries, L) {
  const gap = L / 8 + 1;
  const past = (/** @type {Entry} */ e) => { const m = (((e.s - e.cpS) % L) + L) % L; return m > gap ? m - L : m; };
  const key = (/** @type {Entry} */ e) => [e.lap, e.next === 0 ? 8 : e.next, past(e)];
  return [...entries].sort(([, a], [, b]) => {
    if (a.finished || b.finished) {
      if (a.finished && b.finished) return /** @type {number} */ (a.time) - /** @type {number} */ (b.time);
      return a.finished ? -1 : 1;
    }
    const ka = key(a), kb = key(b);
    for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
    return 0;
  }).map(([id]) => id);
}

/** Wrong-way, stuck and manual-reset timers. `ds` is this step's signed progress along the track.
 * @param {Entry} e @param {number} ds @param {number} speed @param {{ gas: boolean, brake: boolean }} input @param {number} dt
 * @returns {"respawn" | "wrongway" | null} */
export function watch(e, ds, speed, input, dt) {
  e.ghostT = Math.max(0, e.ghostT - dt);
  if (Math.abs(ds) > MAX_STEP) ds = NaN; // a teleport: leave the wrong-way timer as it is
  // ds = 0 happens on the outer verge of a bend (points there all project onto one corner sample):
  // it neither starts nor clears the banner.
  if (Number.isNaN(ds)) { /* teleport */ }
  else if (Math.abs(speed) > 1 && (ds < 0 || (ds === 0 && e.wrongT > 0))) e.wrongT += dt;
  else if (ds !== 0 || Math.abs(speed) <= 1) e.wrongT = 0;
  e.stuckT = Math.abs(speed) < STUCK_V && input.gas ? e.stuckT + dt : 0;
  e.resetT = input.gas && input.brake ? e.resetT + dt : 0;
  if (e.stuckT >= STUCK_AFTER - 1e-9 || e.resetT >= RESET_HOLD - 1e-9) {
    e.stuckT = e.resetT = e.wrongT = 0;
    e.ghostT = GHOST_LEN;
    return "respawn";
  }
  return e.wrongT >= WRONG_AFTER ? "wrongway" : null;
}

export const SEATS = 4;           // human drivers
export const FIELD_MAX = 8;       // karts in a v2 race (humans + bots + AI fillers, docs/29 §5)
export const GRID_STAGGER = 4;    // v2 grid: 8 karts fit in 34 m (karts are 2.8 m long)
/** A seat's lane: even seats on the left, odd on the right. @param {number} seat */
export const laneOf = (seat) => (seat % 2 ? -LANE : LANE);

/** Start positions: seat 0 on the left lane 6 u behind the line, each next seat on the other lane a further
 * 6 back (a staggered two-wide grid). @param {import('./track.js').Track} track @param {number} [count] @param {number} [stagger] */
export const gridSlots = (track, count = SEATS, stagger = STAGGER) => Array.from({ length: count }, (_, seat) => pointAt(track, gridS(track, seat, stagger), laneOf(seat)));

/** @param {import('./track.js').Track} track @param {Entry} e @param {number} seat */
export const respawnPoint = (track, e, seat) => pointAt(track, e.cpS, laneOf(seat));

/** The respawn spot plus its locate, hinted at the checkpoint's own sample so a checkpoint inside a
 * figure-8 crossover lands on its own branch. @param {import('./track.js').Track} track @param {Entry} e @param {number} seat */
export function respawnAt(track, e, seat) {
  const p = respawnPoint(track, e, seat), at = locate(track, p.x, p.y, indexAt(track, e.cpS));
  return { ...p, i: at.i, s: at.s };
}

/** Distance along the track of a grid slot. @param {import('./track.js').Track} track @param {number} seat */
export const gridS = (track, seat, stagger = STAGGER) => track.length - GRID_BACK - seat * stagger;
