// @ts-check
// Bonk Brawl KO replay (docs/34 §7, Couch Cup's replay.js pattern): the screen keeps its own 4 s ring buffer of broadcast states (and the events that arrived with them).
// A KO = freeze on the live shot for 6 ticks, then the last moment replays at 0.25x for 1.5 s (real time) with a zoom-punch on the loser. PURE: no three.js, no timers; the screen feeds it `dt`.
// An ult KO (R28: `ko` arrives 75 ticks before the cinematic ends) is not replayed: the cinematic is the highlight (index.js).

import { KO } from "./cam3d.js";
import { placed, sample, stateTime, DELAY } from "./smooth.js";

const TICK = 1 / 30;
/** The ring buffer holds this many seconds of states. */
export const BUFFER_SECONDS = 4;
/** Sim seconds replayed: the lead-up to the finish and the fall after it; before + after = KO.seconds * KO.slowmo (0.375 s of sim over 1.5 s of screen). */
export const WINDOW = { before: 0.275, after: 0.1 };

/** @typedef {{ t: number, state: any, events: any[] }} Frame */

/** @param {{ reduced?: () => boolean }} [opts] `reduced` (prefers-reduced-motion), read when a replay starts: one plain pass (real time, no freeze, no zoom) instead of the freeze and slow-mo. */
export function createReplay(opts = {}) {
  /** @type {Frame[]} */ let frames = [];
  /** @type {any[]} */ let pending = [];
  let now = 0;
  /** @type {null | { at: number, clock: number, started: boolean, plain: boolean }} */ let run = null;
  return {
    get active() { return !!run; },
    get length() { return frames.length; },
    /** Record a live state (call once per received state); ignored while a replay runs. @param {number} t seconds @param {any} state */
    push(t, state) {
      if (run) return; // frozen while a replay runs: new frames would push the replayed window out of the 4 s buffer (events keep collecting for the next frame)
      const last = frames[frames.length - 1];
      now = last ? Math.max(last.t, stateTime(last.t, t)) : t; // evened out as the live picture is: at 0.25x a bunched pair of states would show
      frames.push({ t: now, state, events: pending }); pending = [];
      while (frames.length > 1 && now - frames[0].t > BUFFER_SECONDS) frames.shift();
    },
    /** Record an event that came with the next state. @param {any} e */
    event(e) { pending.push(e); },
    /** A KO happened at the newest frame: freeze, then replay. */
    start() {
      if (!frames.length) return;
      frames[frames.length - 1].events.push(...pending); pending = []; // the KO's own tick: its events came after its state, and no newer one is recorded
      run = { at: now, clock: 0, started: false, plain: !!(opts.reduced && opts.reduced()) };
    },
    /** The live state moved on (the next round, a bracket card): drop the replay. */
    cancel() { run = null; },
    /** Advance real time. Returns what to draw this frame, or null when no replay is running (draw live).
     * `pose` is the state the poses and clips are chosen from (its own positions), `state` the same with the bodies where they are drawn;
     * `events` are the buffered events whose moment the replay just passed (fire them on the actors); `zoom` 0..1 the zoom-punch.
     * @param {number} dt @returns {{ state: any, pose: any, ko: { stage: "freeze" | "replay", angle: number }, animDt: number, snap: boolean, zoom: number, events: any[] } | null} */
    step(dt) {
      if (!run) return null;
      const r = run;
      r.clock += dt;
      const slow = r.plain ? 1 : KO.slowmo, freeze = r.plain ? 0 : KO.freezeTicks * TICK, span = WINDOW.before + WINDOW.after, per = span / slow;
      if (!r.plain && r.clock < freeze) { // the freeze starts where the live picture was, and the bodies glide on into the newest places
        const newest = frames[frames.length - 1].state;
        return { state: placed(newest, sample(frames, r.at - DELAY + r.clock, true)), pose: newest, ko: { stage: "freeze", angle: 1 }, animDt: 0, snap: false, zoom: 0.5 * Math.min(1, r.clock / freeze), events: [] };
      }
      const c = r.clock - freeze;
      if (c >= per) { run = null; return null; }
      const u = c * slow, tSim = r.at - WINDOW.before + u; // sim seconds into the clip window
      const snap = !r.started;
      let f = frames[0];
      for (const x of frames) if (x.t <= tSim) f = x; else break;
      const events = /** @type {any[]} */ ([]);
      for (const x of frames) if (x.t > (snap ? r.at - WINDOW.before - 1e-6 : tSim - dt * slow) && x.t <= tSim) events.push(...x.events);
      r.started = true;
      return { state: placed(f.state, sample(frames, tSim, true)), pose: f.state, ko: { stage: "replay", angle: 1 }, animDt: dt * slow, snap, zoom: r.plain ? 0 : 0.5 + 0.5 * Math.min(1, c / (0.3 * per)), events };
    },
  };
}
