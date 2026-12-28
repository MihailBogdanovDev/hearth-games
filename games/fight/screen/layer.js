// @ts-check
// Our own motion on top of the clips (docs/42 §8), the pure part: where a tail points and how a whole body turns, keyed in a move's own phases as Silk's cane is (cane.js),
// so the drawn blow is on the sim's first active tick. tail.js bends the tail, actors3d.js turns the body. A pair clip (a catch) has keys too, over its own length.
import { movesOf } from "../moves.js";
import { EASE, phaseOf } from "./cane.js";

/** Degrees, in the fighter's own frame. `tail`: 0 / 0 is straight out of his back, `yaw` + to his left, `pitch` + up, `curl` the tip further round than the root (+ to his left), `w` 1 = aimed, 0 = hanging.
 * @typedef {{ yaw: number, pitch: number, curl: number, w: number }} Tail */
/** `roll` + to his right, about a line `ROLL_H` above the mat; `y` m up; `near` 0-1 how far he is drawn to where the pair clip has him from the other one
 * @typedef {{ roll: number, y: number, near: number }} Turn */
/** `p` 0-1 startup, 1-2 active, 2-3 recovery (a pair clip: 0-1 all of it); what a key leaves out is the clip's own; `ease` how the stretch that ENDS here is run
 * @typedef {{ p: number, body?: Partial<Turn>, tail?: Omit<Tail, "w">, ease?: "in" | "out" | "io" | "lin" }} LayerKey */

/** Height of the line two bodies roll about. */
export const ROLL_H = 0.32;

/** @type {Record<string, Record<string, LayerKey[]>>} */
export const LAYERS = {
  snaps: {
    // the tail winds up the other way, lies behind the turning hips, and lashes past them on the blow
    S_OWN: [
      { p: 0 },
      { p: 0.4, tail: { yaw: -30, pitch: 0, curl: -40 } },
      { p: 0.75, tail: { yaw: -32, pitch: -14, curl: -45 }, ease: "lin" },
      { p: 1, tail: { yaw: 19, pitch: -7, curl: 0 }, ease: "in" },
      { p: 1.6, tail: { yaw: 25, pitch: -20, curl: 40 }, ease: "out" },
      { p: 2.3, tail: { yaw: -18, pitch: -8, curl: -35 } },
      { p: 2.6, tail: { yaw: 10, pitch: -14, curl: 20 } },
      { p: 3 },
    ],
    // streams out behind him in the dive, over his legs
    S_FWD: [
      { p: 0 },
      { p: 0.4, tail: { yaw: 0, pitch: -30, curl: 0 } },
      { p: 1, tail: { yaw: 0, pitch: -66, curl: 0 }, ease: "out" },
      { p: 2.1, tail: { yaw: 0, pitch: -76, curl: 0 } },
      { p: 2.6, tail: { yaw: 0, pitch: -40, curl: 0 } },
      { p: 3 },
    ],
    S_UP: [
      { p: 0 },
      { p: 0.4, tail: { yaw: 10, pitch: 6, curl: 0 }, ease: "out" },
      { p: 1, tail: { yaw: 0, pitch: -6, curl: 0 }, ease: "in" },
      { p: 2, tail: { yaw: -10, pitch: -24, curl: 0 } },
      { p: 3 },
    ],
  },
};

/** The two bodies of a catch, by clip. @type {Record<string, LayerKey[]>} */
export const PAIR_LAYERS = {
  SNP_Roll_A: [
    { p: 0, tail: { yaw: 0, pitch: -66, curl: 0 } },
    { p: 0.16, body: { near: 1, y: 0.05 }, tail: { yaw: 0, pitch: -50, curl: 0 }, ease: "out" },
    { p: 0.28, body: { near: 1, roll: 55, y: 0.2 }, tail: { yaw: 8, pitch: -72, curl: 15 }, ease: "in" },
    { p: 0.56, body: { near: 1, roll: 280, y: 0.2 }, tail: { yaw: 8, pitch: -80, curl: 15 }, ease: "lin" },
    { p: 0.62, body: { near: 1, roll: 320, y: 0.17 }, tail: { yaw: 0, pitch: -50, curl: 10 }, ease: "lin" },
    { p: 0.76, body: { roll: 360, y: 0.03 }, tail: { yaw: 0, pitch: -50, curl: 0 }, ease: "out" },
    { p: 0.9, body: { roll: 360 }, tail: { yaw: 0, pitch: -10, curl: 0 } },
    { p: 1, body: { roll: 360 } },
  ],
  SNP_Roll_B: [
    { p: 0 },
    { p: 0.176 },
    { p: 0.308, body: { roll: -55, y: 0.2 }, ease: "in" },
    { p: 0.616, body: { roll: -280, y: 0.2 }, ease: "lin" },
    { p: 0.77, body: { roll: -360 }, ease: "out" },
    { p: 1, body: { roll: -360 } },
  ],
};

const mix = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ k) => a + (b - a) * k;
const STILL = /** @type {Turn} */ ({ roll: 0, y: 0, near: 0 });
/** The keys at phase `p`: numbers between the two round it. A tail that only one of them aims keeps that one's direction and gives way by its weight.
 * @param {LayerKey[]} keys @param {number} p @returns {{ p: number, body: Turn, tail: Tail | null }} */
export function keysAt(keys, p) {
  let i = 0; while (i < keys.length - 2 && keys[i + 1].p < p) i++;
  const a = keys[i], b = keys[i + 1], u = Math.max(0, Math.min(1, (p - a.p) / Math.max(1e-6, b.p - a.p))), ease = b.ease ?? "io", k = ease === "lin" ? u : EASE[ease](u);
  const A = { ...STILL, ...a.body }, B = { ...STILL, ...b.body }, s = a.tail ?? b.tail, t = b.tail ?? a.tail;
  return {
    p, body: { roll: mix(A.roll, B.roll, k), y: mix(A.y, B.y, k), near: mix(A.near, B.near, k) },
    tail: s && t ? { yaw: mix(s.yaw, t.yaw, k), pitch: mix(s.pitch, t.pitch, k), curl: mix(s.curl, t.curl, k), w: mix(a.tail ? 1 : 0, b.tail ? 1 : 0, k) } : null,
  };
}

/** Our own motion `mt` ticks into a move; null for a move without any. @param {string} char @param {string} move @param {number} mt */
export function layerAt(char, move, mt) {
  const keys = Object.hasOwn(LAYERS, char) && Object.hasOwn(LAYERS[char], move) ? LAYERS[char][move] : null;
  return keys && keysAt(keys, phaseOf(/** @type {any} */ (movesOf(char))[move], mt));
}
