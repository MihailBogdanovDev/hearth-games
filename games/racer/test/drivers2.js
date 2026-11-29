// @ts-check
// Test helpers (not a test file) for kart v2: the scripted reference driver the AI's pace is measured against, and the
// pure physics loop the server runs (same sub-step, walls, laps, respawn) so a driver can be timed over laps.
import { pointAt, indexAt } from "../track.js";
import { createKart, placeKart, stepKart, SUBSTEP } from "../kart.js";
import { createEntry, progress, watch, gridSlots, gridS, respawnAt, wrapDelta, GRID_STAGGER } from "../race.js";

/** @typedef {{ kart: import('../kart.js').Kart, track: import('../track.js').Track, dt: number }} DriveState */
/** @typedef {((st: DriveState) => { dx: number, gas: boolean, drift: boolean, brake?: boolean }) & { reset?: () => void }} Driver */

/** A scripted good human: aims 16 m + 0.25 s ahead on the centreline, holds GAS, drifts a bend when the stick is hard
 * over above 14 m/s and lets go once the nose points down the road (taking the mini-turbo). No racing line, no pads.
 * `lateral(s)` (default 0) is the lateral it aims at, at the aim point s.
 * @param {(s: number) => number} [lateral] @returns {Driver} */
export function refDriver(lateral) {
  let drifting = false, flew = false;
  const drive = (/** @type {DriveState} */ { kart, track }) => {
    if (kart.air) { const tap = !flew; flew = true; drifting = false; return { dx: 0, gas: true, drift: tap }; }
    flew = false;
    const as = kart.s + 16 + 0.25 * Math.abs(kart.v), aim = pointAt(track, as, lateral ? lateral(as) : 0);
    let err = Math.atan2(aim.y - kart.y, aim.x - kart.x) - kart.h;
    err = Math.atan2(Math.sin(err), Math.cos(err));
    const dx = Math.max(-1, Math.min(1, -err * 3)); // phone-shaped: + = right = clockwise
    if (!drifting && Math.abs(dx) > 0.7 && kart.v > 14) drifting = true;
    else if (drifting && (Math.abs(err) < 0.12 || kart.v < 9)) drifting = false;
    return { dx: drifting ? (Math.abs(dx) > 0.35 ? dx : -0.35 * Math.sign(kart.drift || -dx || 1)) : dx, gas: true, drift: drifting };
  };
  drive.reset = () => { drifting = false; flew = false; };
  return drive;
}

/** The reference driver, but aiming at `lateral` (negative = right of the centreline) between track distance `s0` and `s1` (eased in
 * and out over `ease` m either side): cutting a corner across a dirt apron.
 * @param {number} s0 @param {number} s1 @param {number} lateral @param {number} [ease] @returns {Driver} */
export function cutterDriver(s0, s1, lateral, ease = 10) {
  const E = ease, w = (/** @type {number} */ s) => Math.max(0, Math.min(1, (s - (s0 - E)) / E, (s1 + E - s) / E));
  return refDriver((s) => lateral * w(s));
}

/** Drive `laps` laps from grid seat `seat` with `driver(state)` deciding each sub-step.
 * @param {import('../track.js').Track} track @param {Driver} driver
 * @param {{ laps?: number, seat?: number, maxTime?: number, start?: { x: number, y: number, h: number } }} [opts] */
export function simulate(track, driver, { laps = 1, seat = 0, maxTime = 400, start } = {}) {
  const g = start || gridSlots(track, 8, GRID_STAGGER)[seat];
  const hint0 = start ? -1 : indexAt(track, gridS(track, seat, GRID_STAGGER));
  const kart = createKart(track, g.x, g.y, g.h, hint0), e = createEntry();
  let time = 0, cps = 0, done = 0, respawns = 0, wallSteps = 0, steps = 0, maxLateral = 0, boosts = 0, airSteps = 0;
  e.s = kart.s;
  if (start) e.cpS = track.checkpoints[0];
  /** @type {number[]} */ const lapTimes = [];
  while (done < laps && time < maxTime) {
    const input = driver({ kart, track, dt: SUBSTEP });
    const sPrev = kart.s;
    const ev = stepKart(kart, input, { track }, SUBSTEP);
    time += SUBSTEP; steps++;
    if (ev.some((x) => x.t === "wall")) wallSteps++;
    boosts += ev.filter((x) => x.t === "boost").length;
    if (kart.air) airSteps++;
    maxLateral = Math.max(maxLateral, Math.abs(kart.lateral));
    const pe = progress(e, track, sPrev, kart.s, time, SUBSTEP);
    if (pe?.t === "cp") cps++;
    if (pe?.t === "lap" || pe?.t === "finish") { done++; lapTimes.push(pe.t === "lap" ? pe.time : time - lapTimes.reduce((a, b) => a + b, 0)); }
    const w = watch(e, wrapDelta(kart.s - sPrev, track.length), kart.v, { gas: input.gas, brake: !!input.brake && input.drift && kart.v < 3 }, SUBSTEP);
    if (w === "respawn") {
      respawns++;
      const at = respawnAt(track, e, seat);
      placeKart(kart, track, at.x, at.y, at.h, at.i);
      e.s = at.s;
      driver.reset?.();
    }
  }
  return { lapTimes, respawns, wallSteps, steps, cps, maxLateral, finished: done >= laps, time, boosts, airSteps };
}
