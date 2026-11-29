// @ts-check
// Photo finish (docs/29 §7), screen-side only: the screen keeps a short buffer of recent race states; when the 2nd `finish` event
// comes within PHOTO_GAP of the 1st, it builds a replay of those two karts approaching the line, played back in slow motion and
// then frozen on the crossing (the overlay is drawn by overlays.js). Pure: the track is passed in.

import { locate } from "../track.js";

export const PHOTO_GAP = 0.1;   // s between the two finish events
export const PHOTO_LEN = 1.5;   // s the overlay stays up
export const PHOTO_SLOW = 0.5;  // replay speed (× real time)
export const PHOTO_WINDOW = 0.6; // s of game time before the 2nd crossing the replay starts at
const BUFFER = 150;             // states kept (5 s at 30 Hz)

/** @typedef {{ id: string, d: number, lat: number }} Mark */
/** @typedef {{ t: number, a: Mark, b: Mark }} Frame */
/** @typedef {{ a: { id: string }, b: { id: string }, gap: number, frames: Frame[], winner: string }} Replay */

/** Signed metres to the finish line along the track (+ before it, − past it) and the lateral offset.
 * @param {import('../track.js').Track} track @param {number} x @param {number} y */
function toLine(track, x, y) {
  const at = locate(track, x, y);
  return { d: at.s > track.length / 2 ? track.length - at.s : -at.s, lat: at.lateral };
}

export function createPhotoFinish() {
  /** @type {{ t: number, k: Map<string, { x: number, y: number }> }[]} */ let buf = [];
  /** @type {{ id: string, time: number }[]} */ let finishes = [];
  return {
    get size() { return buf.length; },
    /** Remember the karts of a race state. @param {any} st */
    push(st) {
      if (!st || st.phase !== "race" || !Number.isFinite(st.raceTime)) return;
      const k = new Map();
      for (const c of Array.isArray(st.karts) ? st.karts : []) if (Number.isFinite(c.x) && Number.isFinite(c.y)) k.set(c.id, { x: c.x, y: c.y });
      if (buf.length && st.raceTime < buf[buf.length - 1].t) buf = []; // a new race
      buf.push({ t: st.raceTime, k });
      if (buf.length > BUFFER) buf.splice(0, buf.length - BUFFER);
    },
    reset() { finishes = []; buf = []; },
    /** Feed every `finish` event; returns the replay when this one is the 2nd within PHOTO_GAP of the 1st, else null.
     * @param {any} ev @param {import('../track.js').Track} track @returns {Replay | null} */
    finish(ev, track) {
      if (!ev || ev.t !== "finish" || typeof ev.id !== "string" || !Number.isFinite(ev.time)) return null;
      finishes.push({ id: ev.id, time: ev.time });
      if (finishes.length !== 2) return null;
      const [f1, f2] = finishes, gap = Math.abs(f2.time - f1.time);
      if (gap > PHOTO_GAP + 1e-9) return null;
      const t0 = Math.max(f1.time, f2.time) - PHOTO_WINDOW;
      /** @type {Frame[]} */ const frames = [];
      for (const s of buf) {
        if (s.t < t0) continue;
        const a = s.k.get(f1.id), b = s.k.get(f2.id);
        if (!a || !b) continue;
        frames.push({ t: s.t, a: { id: f1.id, ...toLine(track, a.x, a.y) }, b: { id: f2.id, ...toLine(track, b.x, b.y) } });
      }
      if (!frames.length) return null;
      return { a: { id: f1.id }, b: { id: f2.id }, gap, frames, winner: f1.time <= f2.time ? f1.id : f2.id };
    },
  };
}

/** The replay at `elapsed` seconds since it started: both karts' distance to the line, frozen on the last frame once the
 * slow-motion window is used up. `done` once PHOTO_LEN has passed. @param {Replay} rep @param {number} elapsed */
export function photoFrame(rep, elapsed) {
  const first = rep.frames[0], span = rep.frames[rep.frames.length - 1].t - first.t;
  const game = Math.max(0, elapsed) * PHOTO_SLOW, frozen = game >= span;
  const t = first.t + Math.min(game, span);
  let i = 0;
  while (i < rep.frames.length - 2 && rep.frames[i + 1].t <= t) i++;
  const p = rep.frames[i], q = rep.frames[Math.min(rep.frames.length - 1, i + 1)], u = q.t > p.t ? Math.max(0, Math.min(1, (t - p.t) / (q.t - p.t))) : 0;
  const mix = (/** @type {Mark} */ m, /** @type {Mark} */ n) => ({ id: m.id, d: m.d + (n.d - m.d) * u, lat: m.lat + (n.lat - m.lat) * u });
  return { a: mix(p.a, q.a), b: mix(p.b, q.b), frozen, done: elapsed >= PHOTO_LEN, winner: rep.winner, gap: rep.gap };
}
