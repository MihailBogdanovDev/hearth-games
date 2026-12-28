// @ts-check
// Silk's cane (docs/37), the pure part: where the hand and the shaft are in each move and state. cane3d.js draws it: the body plays its clip as always, then the arm is aimed at this
// spot and the cane laid in the hand. The keys are timed in the move's own phases, so the drawn hit is on the sim's first active tick.
//
// All directions are in the fighter's own frame, metres: +z toward the opponent, +y up, -x his right (the hand's side). `hand` is measured from the right shoulder.
import { movesOf } from "../moves.js";
import { CAST } from "../cast.js";
import { PUSH_W } from "../fighter.js";

/** Who carries it. @param {string} char */
export const hasCane = (char) => char === "silk";
/** Length of the shaft; the grip end is 0, the tip is LEN. */
export const LEN = 0.98;
/** The hand slides at most this far up the shaft. */
export const MAX_SLIDE = 0.86;
/** The nearest to the shoulder (m, forward) a hit pulls the hand back. */
export const MIN_ARM = 0.2;

/** @typedef {[number, number, number]} V */
/** `dir` grip -> tip; `crook` the side the handle's hook opens to; `pole` where the elbow points; `w` 1 = the arm is aimed, 0 = the clip's own arm; `slide` the hand's place on the shaft;
 * `off` 1 = the left hand is on the shaft too, `offAt` m from the crook end; `floor` 1 = the tip stands on the mat (he leans on it); `past` m the leading end may go beyond the opponent's front (a hook goes round); `step` m the body is drawn further forward
 * @typedef {{ hand: V, dir: V, crook: V, pole: V, w: number, slide: number, off: number, offAt: number, floor: number, past: number, step: number }} Hold */
/** @typedef {Partial<Hold> & { p: number, ease?: "in" | "out" | "io" }} Key p: 0-1 startup, 1-2 active, 2-3 recovery; `ease` how the stretch that ENDS here is run */

/** The fighting stance: the cane rests on the shoulder. @type {Hold} */
export const GUARD = { hand: [-0.12, -0.02, 0.12], dir: [-0.1, 0.75, -0.62], crook: [0, -0.6, -0.8], pole: [-0.3, -1, -0.3], w: 1, slide: 0.1, off: 0, offAt: 0.45, floor: 0, past: 0, step: 0 };
/** Body in trouble (hit, falling, dazed): the clip's own arm, the cane loose in the fist. @type {Hold} */
export const LOOSE = { ...GUARD, w: 0 };
/** Block: the cane upright in front of him, both hands on it. @type {Hold} */
export const BLOCK = { ...GUARD, hand: [-0.02, -0.12, 0.36], dir: [0.05, 1, -0.08], crook: [0, 0.1, 1], pole: [-0.7, -1, 0], slide: 0.3, off: 1, offAt: 0.62 };
/** Intro and win: he stands and leans on it, the tip on the mat. @type {Hold} */
export const LEAN = { ...GUARD, hand: [-0.1, -0.42, 0.3], dir: [-0.05, -1, 0.16], crook: [0, 0.16, -1], pole: [-0.6, -0.6, -1], slide: 0.03, floor: 1 };

/** After the ult: the cane goes up to the brim of his hat, for this long (s). @type {Hold} */
export const SALUTE = { ...GUARD, hand: [-0.04, 0.2, 0.26], dir: [-0.05, 0.96, 0.28], crook: [0, 0.28, -0.96], pole: [-1, -0.5, 0], slide: 0.12 };
export const SALUTE_S = 0.5;

/** The body clip a move uses with the cane, where it differs from anim3d's CLIP_OF. @type {Record<string, string>} */
export const CANE_CLIP = {
  L1: "FT_Cross", L2: "FT_Hook_Rear", L3: "FT_Elbow", H: "FT_Body_Hook", UP: "FT_Upper_Rear", SWEEP: "FT_Dodge_Fwd", AIR_P: "FT_Fall_Idle", AIR_K: "FT_Fall_Idle", GRAB: "FT_Cross", RUSH: "FT_Body_Jab", S_FWD: "FT_Body_Jab",
};
/** The frame of a body clip that belongs on the first active tick, where clips.json has none or another one. @type {Record<string, number>} */
export const CANE_IMPACT = { SWEEP: 12 };

// fencing lunge: level at the ribs while he runs in, then the whole arm
/** @type {Key[]} */
const LUNGE = [
  { p: 0.45, hand: [-0.16, -0.1, -0.16], dir: [0, 0.06, 1], crook: [0, -1, 0], pole: [-0.5, 0.2, -1], slide: 0.26, ease: "out" },
  { p: 0.75, hand: [-0.16, -0.1, -0.14], dir: [0, 0.05, 1], crook: [0, -1, 0], pole: [-0.5, 0.2, -1], slide: 0.26 },
  { p: 1, hand: [0.05, 0.02, 0.62], dir: [0, 0.03, 1], crook: [0, -1, 0], pole: [-0.6, -1, -0.2], slide: 0.06, ease: "in" },
  { p: 2.35, hand: [0.05, 0.01, 0.6], dir: [0, 0.02, 1], crook: [0, -1, 0], pole: [-0.6, -1, -0.2], slide: 0.06 },
  { p: 3, ease: "io" },
];

/** Each move from the stance (or whatever came before) through these keys. A move that is not listed keeps the cane on the shoulder. @type {Record<string, Key[]>} */
export const CANE_KEYS = {
  // tip poke: the hand draws back to the ribs with the shaft already level, then straight out
  L1: [
    { p: 0.55, hand: [-0.16, -0.16, -0.12], dir: [0.03, 0.1, 1], crook: [0, -1, 0], pole: [-0.5, -0.2, -1], slide: 0.3, ease: "out" },
    { p: 1, hand: [0.05, -0.06, 0.62], dir: [0, 0.01, 1], crook: [0, -1, 0], pole: [-0.6, -1, -0.2], ease: "in" },
    { p: 2, hand: [0.05, -0.07, 0.6], dir: [0, 0, 1], crook: [0, -1, 0], pole: [-0.6, -1, -0.2] },
    { p: 3, ease: "io" },
  ],
  // side swing: drops back and low behind him, then up and round into the ribs, on past the shoulder (seen side-on, a level swing would only shrink)
  L2: [
    { p: 0.5, hand: [-0.3, -0.22, -0.2], dir: [-0.35, -0.35, -0.87], crook: [0, -1, 0], pole: [-0.6, -0.2, -1], ease: "out" },
    { p: 0.78, hand: [-0.28, -0.4, 0.15], dir: [-0.45, -0.85, 0.28], crook: [0, 0, 1], pole: [-0.8, -0.4, -0.8], ease: "in" },
    { p: 1, hand: [0, -0.1, 0.5], dir: [-0.1, 0.08, 1], crook: [0, 1, 0], pole: [-0.8, -0.8, 0] },
    { p: 2, hand: [0.1, 0.2, 0.42], dir: [0.15, 0.85, 0.5], crook: [0, 0.5, -0.8], pole: [-0.8, -0.8, 0], ease: "out" },
    { p: 3, ease: "io" },
  ],
  // overhead crack: up behind the head, over the top, down on the hat
  L3: [
    { p: 0.55, hand: [-0.12, 0.34, -0.06], dir: [-0.05, 0.3, -0.95], crook: [0, -0.95, -0.3], pole: [-1, 0.2, 0], ease: "out" },
    { p: 0.8, hand: [-0.06, 0.42, 0.2], dir: [0, 1, 0.1], crook: [0, 0.1, -1], pole: [-1, 0, 0], ease: "in" },
    { p: 1, hand: [0.03, 0.12, 0.46], dir: [0, 0.16, 1], crook: [0, 1, -0.16], pole: [-0.8, -0.8, 0] },
    { p: 1.3, hand: [0.03, 0.08, 0.46], dir: [0, 0.06, 1], crook: [0, 1, -0.06], pole: [-0.8, -0.8, 0] },
    { p: 2, hand: [0.05, -0.16, 0.46], dir: [0, -0.5, 0.86], crook: [0, 0.86, 0.5], pole: [-0.8, -0.8, 0], ease: "out" },
    { p: 2.3, hand: [0.05, -0.18, 0.44], dir: [0, -0.52, 0.85], crook: [0, 0.85, 0.52], pole: [-0.8, -0.8, 0] },
    { p: 3, ease: "io" },
  ],
  // two-handed drive, the widest arc he has: high behind him, down past the mat, up through the body and over the shoulder
  H: [
    { p: 0.5, hand: [-0.2, 0.1, -0.02], dir: [-0.1, 0.72, -0.68], crook: [0, -0.68, -0.72], pole: [-1, 0, -0.4], slide: 0.24, off: 1, offAt: 0.06, ease: "out" },
    { p: 0.74, hand: [-0.24, -0.18, -0.04], dir: [-0.25, -0.2, -0.95], crook: [0, -0.95, 0.2], pole: [-1, 0, -0.6], slide: 0.24, off: 1, offAt: 0.06, step: 0.04, ease: "in" },
    { p: 0.88, hand: [-0.12, -0.36, 0.2], dir: [-0.15, -1, 0.05], crook: [0, 0.05, 1], pole: [-1, -0.2, -0.4], slide: 0.24, off: 1, offAt: 0.06, step: 0.1 },
    { p: 1, hand: [0.02, -0.24, 0.46], dir: [0, -0.24, 0.97], crook: [0, 0.97, 0.24], pole: [-0.8, -0.8, 0], slide: 0.24, off: 1, offAt: 0.06, step: 0.16 },
    { p: 1.35, hand: [0.03, -0.16, 0.46], dir: [0, 0, 1], crook: [0, 1, 0], pole: [-0.8, -0.8, 0], slide: 0.24, off: 1, offAt: 0.06, step: 0.16 },
    { p: 2, hand: [0.1, 0.24, 0.34], dir: [0.15, 0.97, 0.2], crook: [0, 0.2, -0.97], pole: [-0.9, -0.5, 0], slide: 0.24, off: 1, offAt: 0.06, step: 0.16 },
    { p: 2.35, hand: [0.06, 0.28, 0.2], dir: [0.1, 0.7, -0.7], crook: [0, -0.7, -0.7], pole: [-0.9, -0.5, 0], slide: 0.24, off: 1, offAt: 0.06, step: 0.1, ease: "out" },
    { p: 3, ease: "io" },
  ],
  // crook under the chin: he holds the tip end, the handle comes up from the mat and lifts
  UP: [
    { p: 0.6, hand: [-0.16, -0.34, 0.02], dir: [0, 0.86, -0.5], crook: [0, 0.5, 0.86], pole: [-0.6, 0, -1], slide: 0.74, ease: "out" },
    { p: 1, hand: [0, -0.06, 0.42], dir: [0, -0.3, -0.95], crook: [0, 0.95, -0.3], pole: [-0.8, -0.8, 0], slide: 0.74, past: 0.08, ease: "in" },
    { p: 2, hand: [0.02, 0.38, 0.34], dir: [0, -0.94, -0.34], crook: [0, 0.34, -0.94], pole: [-0.9, -0.3, 0], slide: 0.74, ease: "out" },
    { p: 2.3, hand: [0.02, 0.4, 0.3], dir: [0, -0.97, -0.2], crook: [0, 0.2, -0.97], pole: [-0.9, -0.3, 0], slide: 0.7 },
    { p: 3, ease: "io" },
  ],
  // crook round the ankle, then the pull
  SWEEP: [
    { p: 0.5, hand: [-0.26, -0.14, -0.04], dir: [0, -0.2, 0.98], crook: [0, 1, 0.2], pole: [-0.8, 0, -1], slide: 0.8, ease: "out" },
    { p: 1, hand: [0, -0.3, 0.46], dir: [0, 0.64, -0.77], crook: [0, -0.77, -0.64], pole: [-0.8, -0.2, -0.4], slide: 0.92, past: 0.25, step: 0.28, ease: "in" },
    { p: 1.7, hand: [0, -0.3, 0.46], dir: [0, 0.64, -0.77], crook: [0, -0.77, -0.64], pole: [-0.8, -0.2, -0.4], slide: 0.92, past: 0.25, step: 0.28 },
    { p: 2.2, hand: [-0.2, -0.22, -0.1], dir: [0, 0.6, -0.8], crook: [0, -0.8, -0.6], pole: [-0.6, 0, -1], slide: 0.9, past: 0.25, step: 0.1, ease: "out" },
    { p: 3, ease: "io" },
  ],
  // short downward swing in the air
  AIR_P: [
    { p: 0.55, hand: [-0.12, 0.34, 0], dir: [0, 0.6, -0.8], crook: [0, -0.8, -0.6], pole: [-1, 0.2, 0], ease: "out" },
    { p: 1, hand: [0.02, 0.08, 0.44], dir: [0, 0, 1], crook: [0, 1, 0], pole: [-0.8, -0.8, 0], ease: "in" },
    { p: 2, hand: [0.04, -0.2, 0.4], dir: [0, -0.8, 0.6], crook: [0, 0.6, 0.8], pole: [-0.8, -0.8, 0], ease: "out" },
    { p: 3, ease: "io" },
  ],
  // drops tip first, both hands on it
  AIR_K: [
    { p: 0.6, hand: [-0.06, 0.32, 0.16], dir: [0, -0.9, 0.44], crook: [0, 0.44, 0.9], pole: [-1, 0, 0], slide: 0.12, off: 1, offAt: 0.34, ease: "out" },
    { p: 1, hand: [0, -0.02, 0.4], dir: [0, -0.76, 0.65], crook: [0, 0.65, 0.76], pole: [-0.9, -0.4, 0], slide: 0.12, off: 1, offAt: 0.34, ease: "in" },
    { p: 2.6, hand: [0, -0.06, 0.4], dir: [0, -0.8, 0.6], crook: [0, 0.6, 0.8], pole: [-0.9, -0.4, 0], slide: 0.12, off: 1, offAt: 0.34 },
    { p: 3, ease: "io" },
  ],
  // crook round the neck; the throw pair takes over when it connects
  GRAB: [
    { p: 1, hand: [0.02, 0.04, 0.46], dir: [0, -0.16, -1], crook: [0, -1, 0.16], pole: [-0.8, -0.8, 0], slide: 0.76, past: 0.26, ease: "out" },
    { p: 2, hand: [0, 0.02, 0.36], dir: [0, -0.16, -1], crook: [0, -1, 0.16], pole: [-0.8, -0.8, 0], slide: 0.76, past: 0.26 },
    { p: 2.4, hand: [-0.1, -0.05, 0.1], dir: [0, -0.1, -1], crook: [0, -1, 0.1], pole: [-0.8, -0.5, -0.5], slide: 0.76, past: 0.26, ease: "out" },
    { p: 3, ease: "io" },
  ],
  RUSH: LUNGE, // the tag-in
  S_FWD: LUNGE,
  // counter: the cane held across, both hands, waiting for the hit (the crack back is RIPOSTE)
  S_OWN: [
    { p: 1, hand: [-0.04, -0.14, 0.34], dir: [0.12, 0.72, 0.68], crook: [0, -0.7, 0.7], pole: [-0.9, -0.6, 0], slide: 0.24, off: 1, offAt: 0.58, ease: "out" },
    { p: 2, hand: [-0.04, -0.12, 0.35], dir: [0.12, 0.76, 0.64], crook: [0, -0.7, 0.7], pole: [-0.9, -0.6, 0], slide: 0.24, off: 1, offAt: 0.58 },
    { p: 3, ease: "io" },
  ],
  // the ult's opener: a lunge that starts the show when it lands (CINE)
  ULT: [
    { p: 0.5, hand: [-0.16, -0.1, -0.16], dir: [0, 0.06, 1], crook: [0, -1, 0], pole: [-0.5, 0.2, -1], slide: 0.26, ease: "out" },
    { p: 1, hand: [0.05, 0, 0.62], dir: [0, 0.02, 1], crook: [0, -1, 0], pole: [-0.6, -1, -0.2], slide: 0.06, ease: "in" },
    { p: 2.3, hand: [0.05, 0, 0.6], dir: [0, 0.02, 1], crook: [0, -1, 0], pole: [-0.6, -1, -0.2], slide: 0.06 },
    { p: 3, ease: "io" },
  ],
};

/** The crack back after a caught hit: `p` 0-1 over RIPOSTE_TICKS, over FT_Elbow. @type {Key[]} */
export const RIPOSTE = [
  { p: 0.2, hand: [-0.1, 0.38, 0], dir: [0, 0.5, -0.86], crook: [0, -0.86, -0.5], pole: [-1, 0.2, 0], ease: "out" },
  { p: 0.42, hand: [0.03, 0.12, 0.46], dir: [0, 0.14, 1], crook: [0, 1, -0.14], pole: [-0.8, -0.8, 0], ease: "in" },
  { p: 0.7, hand: [0.05, -0.16, 0.46], dir: [0, -0.5, 0.86], crook: [0, 0.86, 0.5], pole: [-0.8, -0.8, 0], ease: "out" },
  { p: 1, ease: "io" },
];
export const RIPOSTE_TICKS = 14;

/** One poke of the ult's flurry: back at `t` - 0.13 s, out at `t`. @param {number} t @param {number} y how high it aims @returns {Key[]} */
const poke = (t, y) => [
  { p: t - 0.13, hand: [-0.16, -0.12 + y * 0.3, -0.1], dir: [0, y, 1], crook: [0, -1, y], pole: [-0.5, 0, -1], slide: 0.28, ease: "out" },
  { p: t, hand: [0.05, y * 0.4, 0.6], dir: [0, y, 1], crook: [0, -1, y], pole: [-0.6, -1, -0.2], slide: 0.06, ease: "in" },
];
/** The ult's shot in seconds: five pokes, crook round the neck and a pull, one big overhead crack on the blow (cam3d ULT_IMPACT_S). The hat is SALUTE, once the camera is back. @type {Key[]} */
export const CINE = [
  ...poke(0.22, 0.05), ...poke(0.46, -0.3), ...poke(0.7, 0.22), ...poke(0.92, -0.12), ...poke(1.12, 0.1),
  { p: 1.32, hand: [0.02, 0.06, 0.46], dir: [0, -0.16, -1], crook: [0, -1, 0.16], pole: [-0.8, -0.8, 0], slide: 0.76, past: 0.26, ease: "out" },
  { p: 1.5, hand: [-0.06, 0, 0.14], dir: [0, -0.1, -1], crook: [0, -1, 0.1], pole: [-0.8, -0.5, -0.4], slide: 0.76, past: 0.26, ease: "io" },
  { p: 1.76, hand: [-0.08, 0.4, 0], dir: [0, 0.35, -0.94], crook: [0, -0.94, -0.35], pole: [-1, 0.2, 0], slide: 0.2, off: 1, offAt: 0.06, ease: "out" },
  { p: 1.95, hand: [0.03, 0.12, 0.44], dir: [0, 0.12, 1], crook: [0, 1, -0.12], pole: [-0.8, -0.8, 0], slide: 0.2, off: 1, offAt: 0.06, ease: "in" },
  { p: 2.06, hand: [0.05, -0.18, 0.44], dir: [0, -0.55, 0.83], crook: [0, 0.83, 0.55], pole: [-0.8, -0.8, 0], slide: 0.2, off: 1, offAt: 0.06, ease: "out" },
  { p: 2.18, hand: [0.05, -0.18, 0.44], dir: [0, -0.55, 0.83], crook: [0, 0.83, 0.55], pole: [-0.8, -0.8, 0], slide: 0.2, off: 0 },
];

export const EASE = { in: (/** @type {number} */ u) => u * u, out: (/** @type {number} */ u) => 1 - (1 - u) * (1 - u), io: (/** @type {number} */ u) => u * u * (3 - 2 * u) };
const mix = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ k) => a + (b - a) * k;
/** @param {V} a @param {V} b @param {number} k @returns {V} */
const mixV = (a, b, k) => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
/** @param {V} a @returns {V} */
export const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** Directions turn, they do not shrink through the middle. Opposite ones go over his right side. @param {V} a @param {V} b @param {number} k @returns {V} */
export function turn(a, b, k) {
  const A = unit(a), B = unit(b), d = Math.max(-1, Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2]));
  if (d < -0.999) return k < 0.5 ? turn(A, [-1, 0.001, 0.001], k * 2) : turn([-1, 0.001, 0.001], B, k * 2 - 1);
  const th = Math.acos(d); if (th < 1e-4) return B;
  const s = Math.sin(th), p = Math.sin((1 - k) * th) / s, q = Math.sin(k * th) / s;
  return [A[0] * p + B[0] * q, A[1] * p + B[1] * q, A[2] * p + B[2] * q];
}
/** @param {Hold} a @param {Hold} b @param {number} k @returns {Hold} */
export const blend = (a, b, k) => ({ hand: mixV(a.hand, b.hand, k), dir: turn(a.dir, b.dir, k), crook: turn(a.crook, b.crook, k), pole: mixV(a.pole, b.pole, k), w: mix(a.w, b.w, k), slide: mix(a.slide, b.slide, k),
  off: mix(a.off, b.off, k), offAt: mix(a.offAt, b.offAt, k), floor: mix(a.floor, b.floor, k), past: mix(a.past, b.past, k), step: mix(a.step, b.step, k) });

/** Where in a move `mt` ticks is: 0-1 startup, 1-2 active, 2-3 recovery. @param {{ startup: number, active: number, recovery: number | "land" }} m @param {number} mt */
export function phaseOf(m, mt) {
  const r = typeof m.recovery === "number" ? m.recovery : 8, a = mt - m.startup, b = a - m.active;
  return a < 0 ? Math.max(0, mt / m.startup) : b < 0 ? 1 + a / m.active : Math.min(3, 2 + b / r);
}

/** The hold at phase `p` of a move, starting from `from`. @param {Key[]} keys @param {number} p @param {Hold} from @returns {Hold} */
export function holdAt(keys, p, from) {
  let a = from, pa = 0;
  for (const k of keys) {
    const b = { ...GUARD, ...k };
    if (p <= k.p) return blend(a, b, EASE[k.ease ?? "io"]((p - pa) / Math.max(1e-6, k.p - pa)));
    a = b; pa = k.p;
  }
  return blend(a, a, 1);
}

const LOOSE_STATES = new Set(["hitstun", "knockdown", "getup", "ko", "crushed"]);
/** The hold a sim state asks for outside the keyed moves, and how fast (s) the arm gets there. @param {string} state @param {boolean} [lean] the intro or his win @returns {{ hold: Hold, fade: number, tag: string }} */
export function holdOf(state, lean) {
  if (LOOSE_STATES.has(state)) return { hold: LOOSE, fade: 0.06, tag: "loose" };
  if (state === "blockstun") return { hold: BLOCK, fade: 0.05, tag: "block" };
  return lean ? { hold: LEAN, fade: 0.35, tag: "lean" } : { hold: GUARD, fade: 0.14, tag: "guard" };
}

/** Pull a hold back so that the end of the cane that leads stays inside `limit` (m in front of the body's middle): the arm bends first, then the hand moves along the shaft.
 * @param {Hold} h @param {number} shoulder the shoulder's own z @param {number} limit @returns {{ z: number, slide: number }} */
export function fitReach(h, shoulder, limit) {
  let z = h.hand[2], slide = h.slide; const f = unit(h.dir)[2], tip = f > 0.3, lead = tip ? f * (LEN - slide) : f < -0.3 ? -f * slide : 0;
  if (!lead) return { z, slide };
  let over = shoulder + z + lead - limit;
  if (over <= 0) return { z, slide };
  const back = Math.min(over, Math.max(0, z - MIN_ARM)); z -= back; over -= back;
  slide = tip ? Math.min(MAX_SLIDE, slide + over / f) : Math.max(0.12, slide + over / f);
  return { z, slide };
}

/** The furthest the leading end may be drawn in front of the body's middle (m) in a move: the end of the hit box, and never past the opponent's skin (`past` further for a hook that goes round).
 * @param {string} char @param {string} move @param {number} gap centre to centre @param {number} [past] */
export const tipLimit = (char, move, gap, past = 0) => {
  const m = /** @type {Record<string, any>} */ (movesOf(char))[move];
  return Math.min(PUSH_W / 2 + (m?.reach ?? 1) * (/** @type {Record<string, any>} */ (CAST)[char]?.reach ?? 1) + 0.12, Math.max(0.55, gap - 0.14)) + past;
};

/** Silk's shoulder above the mat in the fighting stance, m. */
export const SHOULDER_Y = 1.2;
/** Where a cane hit shows (the comic burst): at the leading end on the first active tick. null for a move without the cane. @param {{ char: string, x: number, y?: number, facing: number }} att @param {string} move @param {number} gap */
export function hitSpot(att, move, gap) {
  const stance = isStance(att.char, move), keys = stance ? RIPOSTE : CANE_KEYS[move]; if (!hasCane(att.char) || !keys) return null;
  const h = holdAt(keys, stance ? 0.42 : 1, GUARD), d = unit(h.dir), along = d[2] < 0 ? -h.slide : LEN - h.slide;
  return { x: att.x + (att.facing < 0 ? -1 : 1) * tipLimit(att.char, move, gap), y: Math.max(0.15, (att.y ?? 0) + SHOULDER_Y + h.hand[1] + d[1] * along) };
}

/** Seconds into the knockout at which the cane leaves his hand. */
export const DROP_S = 0.3;
/** The dropped cane, `t` s after it left the hand: `y` of its middle, how far it went to his right, clear of the falling body (m), and how far it has turned flat (0-1). One small bounce. @param {number} y0 @param {number} t */
export function dropAt(y0, t) {
  const rest = 0.045, vy = 1.1, g = 9.8, land = (vy + Math.sqrt(vy * vy + 2 * g * Math.max(0, y0 - rest))) / g, b = Math.max(0, t - land), hop = 0.2, u = Math.min(land + hop, t);
  return { y: t < land ? y0 + vy * t - (g / 2) * t * t : rest + Math.max(0, (g / 2) * b * (hop - b)), out: 1.0 * u, flat: Math.min(1, t / land) };
}

const QUIET = new Set(["GRAB", "ULT"]);
/** A counter stance: it waits, it does not swing. @param {string} char @param {string} move */
const isStance = (char, move) => !!(/** @type {Record<string, any>} */ (movesOf(char))[move]?.stance);
/** The swish of a cane move that has just begun: a sound event timed to its first active tick, else null. @param {any} f the fighter now @param {any} was the same fighter one state earlier */
export function swishOf(f, was) {
  if (f.state !== "attack" || !f.move || !CANE_KEYS[f.move] || QUIET.has(f.move) || isStance(f.char, f.move) || (was && was.state === "attack" && was.move === f.move && was.mt <= f.mt)) return null;
  const m = /** @type {Record<string, any>} */ (movesOf(f.char))[f.move];
  return { t: "swish", heavy: m.kind !== "light", at: Math.max(0, m.startup - f.mt - 2) / 30 };
}
