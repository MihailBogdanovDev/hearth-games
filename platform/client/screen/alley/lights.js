// @ts-check
// How bright each light of the alley is (docs/40 §4 "Safe flicker"). Pure and without memory: the clock alone decides, so any frame rate, a pause or
// a hidden tab gives the same picture. Nothing flashes more than three times a second, and only one thing on the whole front flickers at a time.

/** Everything is on this long after the switch. */
export const ON_SECONDS = 1.5;

/** The current sags for the whole alley at once (seconds after START): three dips, so the front as a whole never flashes faster than that. */
const SAGS = [[0.3, 0.4], [0.66, 0.78], [1.06, 1.14]];
const CALM = 2.4; // no flicker before this: START has had its three
/** One thing may flicker in each slot; the pause between two slots' dips is at least 0.9 s. */
const SLOT = 2.4;
const DIPS = [[[0, 0.06], [0.14, 0.22], [0.34, 0.5]], [[0, 0.09], [0.2, 0.27]], [[0, 0.32]]];
const LOW = { sign: 0.35, letter: 0.62, lamp: 0.7 };

/** A steady random number 0..1 for a whole number. @param {number} n */
const hash = (n) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };

/** Who flickers in a slot: the letters most often, the sign's second line now and then. @param {number} slot @returns {string} */
function turnOf(slot) {
  const r = hash(slot);
  return r < 0.2 ? "" : r < 0.38 ? "sign1" : r < 0.44 ? "sign0" : r < 0.52 ? "lamp1" : `letter${Math.floor(hash(slot + 0.5) * 6)}`;
}

/** When a thing comes on after START, in seconds. @param {"sign" | "letter" | "lamp"} kind @param {number} i */
const delay = (kind, i) => (kind === "letter" ? 0.78 + Math.min(i, 5) * 0.08 : kind === "sign" ? 0.1 + Math.min(i, 1) * 0.35 : 0.5);

/**
 * @param {"sign" | "letter" | "lamp"} kind @param {number} i which one
 * @param {number} t the clock, seconds @param {number} sinceOn seconds since the lights were switched on @param {boolean} reduced "reduce motion": steady
 * @returns {number} 0..1
 */
export function brightness(kind, i, t, sinceOn, reduced) {
  if (reduced) return 1;
  if (sinceOn < delay(kind, i)) return 0;
  if (sinceOn < ON_SECONDS) return SAGS.some(([a, b]) => sinceOn >= a && sinceOn < b) ? 0.12 : 1;
  if (sinceOn < CALM) return 1;
  const slot = Math.floor(t / SLOT);
  if (turnOf(slot) !== kind + i) return 1;
  const at = t - slot * SLOT - 0.2 - hash(slot + 0.25);
  return DIPS[Math.floor(hash(slot + 0.75) * DIPS.length)].some(([a, b]) => at >= a && at < b) ? LOW[kind] : 1;
}

/** The bulbs round the code board: a chase of two on, one off, 1.3 times a second each. @param {number} i @param {number} t @param {boolean} reduced @returns {number} */
export const chase = (i, t, reduced) => (reduced || (i + Math.floor(t * 4)) % 3 ? 1 : 0.16);
