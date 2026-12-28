// @ts-check
// Wrong Turn phone haptics (from the racer's haptics.js; docs/41). Pure: game moments queue a cue per driver; once per
// server tick `flush` turns the most important pending cue into a new { n, ms } — the controller buzzes for `ms` whenever
// `n` changes (docs/07 §controls), so a tick never loses or doubles a buzz. No cue may tell which road is trapped.

export const HAPTIC = { drift: 15, boost: 30, wall: 60, go: 120, job: [60, 40, 60], caught: [80, 40, 120], finish: [80, 60, 80, 60, 160] };
const RANK = { drift: 0, boost: 1, wall: 2, go: 3, job: 4, caught: 5, finish: 6 };

/** @typedef {keyof typeof HAPTIC} Kind */
/** @typedef {{ n: number, ms: number | number[] | null, pending: Kind | null }} Haptic */

/** @returns {Haptic} */
export const createHaptic = () => ({ n: 0, ms: null, pending: null });

/** Queue a cue unless something more important is already waiting. @param {Haptic} h @param {Kind} kind */
export function cue(h, kind) {
  if (h.pending === null || RANK[kind] > RANK[h.pending]) h.pending = kind;
}

/** Publish the pending cue, if any. Call once per server tick. @param {Haptic} h */
export function flush(h) {
  if (h.pending === null) return;
  h.n += 1;
  h.ms = HAPTIC[h.pending];
  h.pending = null;
}
