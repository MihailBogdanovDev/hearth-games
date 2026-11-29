// @ts-check
// Sofa Speedway phone haptics (docs/15 §4). Pure: game moments queue a cue per driver; once per
// server tick `flush` turns the most important pending cue into a new { n, ms } — the controller
// buzzes for `ms` whenever `n` changes (docs/07 §controls), so a tick never loses or doubles a buzz.

export const HAPTIC = { drift: 15, boost: 30, hit: [60, 40, 90], wall: 60, grass: [20, 30, 20], lap: [40, 60, 40], finish: [80, 60, 80, 60, 160], go: 120 };
export const GRASS_EVERY = 0.25, RUMBLE_MIN_V = 3;
const RANK = { grass: 0, drift: 1, boost: 2, wall: 3, hit: 4, go: 5, lap: 6, finish: 7 };

/** @typedef {keyof typeof HAPTIC} Kind */
/** @typedef {{ n: number, ms: number | number[] | null, pending: Kind | null, grassT: number }} Haptic */

/** @returns {Haptic} */
export const createHaptic = () => ({ n: 0, ms: null, pending: null, grassT: 0 });

/** Queue a cue unless something more important is already waiting. @param {Haptic} h @param {Kind} kind */
export function cue(h, kind) {
  if (h.pending === null || RANK[kind] > RANK[h.pending]) h.pending = kind;
}

/** Grass rumble: every 0.25 s while on grass and moving, the first one at once.
 * @param {Haptic} h @param {boolean} onGrass @param {number} speed @param {number} dt */
export function rumble(h, onGrass, speed, dt) {
  if (!onGrass || Math.abs(speed) < RUMBLE_MIN_V) { h.grassT = 0; return; }
  if (h.grassT <= 1e-9) { cue(h, "grass"); h.grassT = GRASS_EVERY; }
  h.grassT -= dt;
}

/** Publish the pending cue, if any. Call once per server tick. @param {Haptic} h */
export function flush(h) {
  if (h.pending === null) return;
  h.n += 1;
  h.ms = HAPTIC[h.pending];
  h.pending = null;
}
