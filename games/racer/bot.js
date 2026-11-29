// @ts-check
// Sofa Speedway AI driver v2 (docs/29 §5). Pure: each physics sub-step a bot decides a phone-shaped intent
// { dx, gas, drift, brake, item } from what a human sees — its own kart, the track and the karts near it — and the server feeds
// that into the same stepKart as a phone, so an AI gets no physics advantage. It aims along a racing line that cuts to the
// inside of the next bend and through boost pads, drifts in corners sharper than ~35 m radius (releasing for the
// mini-turbo on the exit), taps a trick in the air, and when stuck or turned round it holds BRAKE to reverse.
// Items (docs/29 §4–§5): with no item it steers for a box near its line; once it holds one it waits a small reaction delay
// and, never in the first ITEM_GATE s of a race, uses it by simple rules (see itemIntent). The intent is only a button press.

import { locate, pointAt, widthAt, WALL_GAP } from "./track.js";
import { VTOP, DRIFT_MIN_V, DRIFT_BUFFER, RADIUS } from "./kart.js";
import { wrapDelta, MAX_STEP } from "./race.js";

export const BOT_PACE = 1;             // play-test knob: scales the speed the bot trusts through a bend
export const DRIFT_RADIUS = 35;        // corners sharper than this are drifted
export const LOOK_BASE = 8, LOOK_PER_V = 0.3, APEX = 4, LINE_MAX = 4, SCAN = 70;
export const PASS_GAP = 8, PASS_SHIFT = 3, STUCK_AFTER = 1.5, WRONG_AFTER = 1;
export const ITEM_GATE = 3;            // fairness: no item use in the first 3 s after GO
export const BOX_SEEK = 45;            // m ahead the bot looks for a box row (the server passes the lateral of the best box)
export const DROP_HOLD = 0.3;          // ITEM held this long drops Oil / Paint behind (the server's threshold is 0.25 s)
const REACT_MIN = 0.4, REACT_SPAN = 0.6, SHIELD_WAIT = 2, OIL_BEHIND = 15, BOOMBOX_NEAR = 7, DRONE_RANGE = 40, PAINT_MIN = 14, PAINT_MAX = 30;
const REVERSE_ERR = 0.25;              // rad: drifting one way while the aim is this far the other way = release (chicane)
const SCAN_STEP = 5, TURN_LOOK = 45, TURN_FULL = 0.6, STEER_GAIN = 3, OMEGA = 1.5, PAD_SEEK = 55;

/** @typedef {{ hint: number, stuckT: number, wrongT: number, lastS: number | null, drifting: boolean, flew: boolean, pace: number,
 *   react: number, holdT: number, itemT: number, gap: number }} Brain */
/** What a driver sees around it (built by the server): items on?, race time, the next kart ahead and the closest one behind
 * (metres along the track + lateral gap), the nearest kart of all (m), a Drone homing on it, the lateral of a box to aim for.
 * @typedef {{ items: boolean, t: number, ahead: { dist: number, lat: number } | null, behind: { dist: number, lat: number } | null,
 *   near: number, droneIncoming: boolean, boxLat: number | null }} Sense */
/** @typedef {import('./track.js').Track} Track */
/** @typedef {import('./kart.js').Kart} Kart */

/** @param {number} [pace] 1 = the tuned level; fillers vary a little @param {number} [react] seconds before it uses a fresh item
 * @returns {Brain} */
export const createBrain = (pace = 1, react = REACT_MIN + REACT_SPAN / 2) => ({ hint: -1, stuckT: 0, wrongT: 0, lastS: null, drifting: false, flew: false, pace,
  react, holdT: 0, itemT: 0, gap: 0 });
/** A reaction delay for a new brain from a uniform random number. @param {number} r */
export const reactFor = (r) => REACT_MIN + REACT_SPAN * r;

/** @param {number} v @param {number} m */
const clamp = (v, m) => Math.max(-m, Math.min(m, v));

/** Signed turn of the track's heading from s to s + dist (rad); positive turns toward +lateral.
 * @param {Track} track @param {number} s @param {number} dist */
export function curvatureAhead(track, s, dist) {
  const a = pointAt(track, s, 0).h, b = pointAt(track, s + dist, 0).h;
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

/** Radius of the circle through three centreline points around s (Infinity on a straight).
 * @param {Track} track @param {number} s */
export function radiusAt(track, s) {
  const a = pointAt(track, s - SCAN_STEP, 0), b = pointAt(track, s, 0), c = pointAt(track, s + SCAN_STEP, 0);
  const ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y), ca = Math.hypot(a.x - c.x, a.y - c.y);
  const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  return area2 < 1e-9 ? Infinity : (ab * bc * ca) / (2 * area2);
}

/** Highest speed from which the bends in the next SCAN m can be taken: the kart turns at ≈ OMEGA rad/s (more when
 * drifting), so a bend of radius r is taken at r·OMEGA; it can shed speed only by coasting, so look well ahead.
 * @param {Track} track @param {number} s @param {number} pace */
export function targetSpeed(track, s, pace = 1) {
  let best = VTOP;
  for (let d = 0; d <= SCAN; d += SCAN_STEP) {
    const r = radiusAt(track, s + d);
    const vt = r < DRIFT_RADIUS ? VTOP : Math.min(VTOP, r * OMEGA * pace); // a drifted corner needs no lift
    best = Math.min(best, vt + 0.35 * d); // coasting sheds ~0.35 m/s per metre of lookahead… close enough to plan with
  }
  return best;
}

/** The lateral the bot aims for at s: inside of the next bend (apexing), through the next boost pad if one is close (else
 * through an item box, `boxLat`), within ±LINE_MAX, moved PASS_SHIFT aside when another kart is just ahead in its way.
 * @param {Track} track @param {number} s @param {{ kart: Kart, myLateral: number } | null} pass @param {number | null} [boxLat] */
export function racingLine(track, s, pass, boxLat = null) {
  let lat = clamp(APEX * clamp(curvatureAhead(track, s, TURN_LOOK) / TURN_FULL, 1), LINE_MAX);
  const L = track.length;
  let pad = false;
  for (const b of track.boosts) {
    const d = (((b.s - s) % L) + L) % L;
    if (d < PAD_SEEK || d > L - b.len) { lat = b.lateral; pad = true; break; } // coming up, or already on it
  }
  if (!pad && boxLat !== null) lat = boxLat;
  if (pass) {
    const o = locate(track, pass.kart.x, pass.kart.y, pass.kart.hint);
    const ahead = wrapDelta(o.s - s, L);
    if (ahead > 0 && ahead < PASS_GAP && Math.abs(o.lateral - pass.myLateral) < 3) {
      lat = clamp(lat + PASS_SHIFT * (o.lateral >= lat ? -1 : 1), LINE_MAX + 2);
    }
  }
  const room = widthAt(track, s) / 2 + WALL_GAP - RADIUS - 0.4; // the wall hugs the road: never aim a kart into the barrier
  return Math.max(-room, Math.min(room, lat));
}

/** One decision. Updates the brain (recovery timers, drift hold, item timers).
 * @param {Brain} brain @param {Kart} kart @param {Track} track @param {Kart | null} other the nearest rival (or null)
 * @param {number} dt @param {Sense | null} [sense] what the server sees around the kart (no sense = no items)
 * @returns {{ dx: number, gas: boolean, drift: boolean, brake: boolean, item: boolean }} */
export function decide(brain, kart, track, other, dt, sense = null) {
  const out = drive(brain, kart, track, other, dt, sense);
  out.item = itemIntent(brain, kart, track, dt, sense);
  return out;
}

/** The ITEM button: a tap (true for one decision) or a hold of DROP_HOLD s (Oil / Paint dropped behind). Rules: Nitro on a
 * straight; Oil when a kart is within 15 m behind on the same line; Boombox with a kart within 7 m; Drone with a kart ≤ 40 m
 * ahead; Paint with one 14–30 m ahead; Shield when a Drone is incoming (else after holding it a while).
 * @param {Brain} brain @param {Kart} kart @param {Track} track @param {number} dt @param {Sense | null} sense */
export function itemIntent(brain, kart, track, dt, sense) {
  if (brain.itemT > 0) { brain.itemT -= dt; return true; } // still holding a drop
  if (!kart.item) { brain.holdT = 0; return false; }
  brain.holdT += dt;
  if (!sense || !sense.items || sense.t < ITEM_GATE || brain.holdT < brain.react || kart.air) return false;
  /** @type {"tap" | "drop" | null} */ let mode = null;
  switch (kart.item) {
    case "nitro": { // only on a straight: no bend within the next ~90 m
      const s = brain.lastS ?? kart.s;
      if (!brain.drifting && [10, 30, 50, 70, 90].every((d) => radiusAt(track, s + d) > 2 * DRIFT_RADIUS)) mode = "tap";
      break;
    }
    case "oil": if (sense.behind && sense.behind.dist < OIL_BEHIND && Math.abs(sense.behind.lat) < 4) mode = "drop"; break;
    case "boombox": if (sense.near < BOOMBOX_NEAR) mode = "tap"; break;
    case "drone": if (sense.ahead && sense.ahead.dist <= DRONE_RANGE) mode = "tap"; break;
    case "paint": if (sense.ahead && sense.ahead.dist >= PAINT_MIN && sense.ahead.dist <= PAINT_MAX) mode = "tap"; break;
    case "shield": if (sense.droneIncoming || brain.holdT >= SHIELD_WAIT) mode = "tap"; break;
  }
  if (!mode) return false;
  brain.holdT = 0;
  brain.itemT = mode === "drop" ? DROP_HOLD : 0;
  return true;
}

/** The driving part of a decision (no item button). @param {Brain} brain @param {Kart} kart @param {Track} track
 * @param {Kart | null} other @param {number} dt @param {Sense | null} sense */
function drive(brain, kart, track, other, dt, sense) {
  const loc = locate(track, kart.x, kart.y, brain.hint >= 0 ? brain.hint : kart.hint);
  brain.hint = loc.i;
  const ds = brain.lastS === null ? 0 : wrapDelta(loc.s - brain.lastS, track.length);
  brain.lastS = loc.s;
  const speed = Math.abs(kart.v);
  if (Math.abs(ds) > MAX_STEP) { brain.stuckT = brain.wrongT = 0; } // a respawn: start over
  else {
    if (speed < 2 && !kart.air) brain.stuckT += dt;
    if (ds < 0 && speed > 1) brain.wrongT += dt;
    if (speed > 4 && ds > 0) brain.stuckT = brain.wrongT = 0;
  }
  if (brain.stuckT >= STUCK_AFTER || brain.wrongT >= WRONG_AFTER) return { dx: 0, gas: true, drift: false, brake: true, item: false }; // stuck / wrong way: BRAKE reverses (gas kept so the server's stuck timer still runs)

  if (kart.air) { // one trick tap per jump
    const tap = !brain.flew;
    brain.flew = true; brain.drifting = false;
    return { dx: 0, gas: true, drift: tap, brake: false, item: false };
  }
  brain.flew = false;

  const boxLat = sense && sense.items && !kart.item ? sense.boxLat : null; // empty-handed: aim through a box
  const lat = racingLine(track, loc.s, other ? { kart: other, myLateral: loc.lateral } : null, boxLat);
  const aim = pointAt(track, loc.s + LOOK_BASE + LOOK_PER_V * speed, lat);
  let err = Math.atan2(aim.y - kart.y, aim.x - kart.x) - kart.h;
  err = Math.atan2(Math.sin(err), Math.cos(err));
  const dx = clamp(-STEER_GAIN * err, 1); // err > 0 = aim is counter-clockwise (left); the phone-shaped dx is + = right

  // drift the bends sharper than DRIFT_RADIUS; hold until the road straightens, then release for the mini-turbo
  const rNear = Math.min(radiusAt(track, loc.s + 6), radiusAt(track, loc.s + 16));
  if (!brain.drifting) {
    if (kart.v > DRIFT_MIN_V + 2 && rNear < DRIFT_RADIUS && Math.abs(dx) > 0.45) brain.drifting = true;
  } else if (kart.v < DRIFT_MIN_V - 1 || Math.min(radiusAt(track, loc.s + 6), radiusAt(track, loc.s + 14)) > DRIFT_RADIUS * 1.5 || Math.abs(err) < 0.04 && kart.drift !== 0 && rNear > DRIFT_RADIUS
    || err * kart.drift < -REVERSE_ERR) { // the road now bends the other way (a chicane): let go, then drift the new bend
    brain.drifting = false;
  }
  if (brain.drifting) {
    // a drift only starts within 150 ms of a press: if it never took (or a wall cancelled it), let go for a tick and press again
    brain.gap = kart.drift === 0 ? brain.gap + dt : 0;
    const release = brain.gap > DRIFT_BUFFER + 0.05;
    if (release) brain.gap = 0;
    return { dx: Math.abs(dx) > 0.35 ? dx : -0.35 * Math.sign(kart.drift || -dx || 1), gas: true, drift: !release, brake: false, item: false };
  }
  brain.gap = 0;

  const target = targetSpeed(track, loc.s, brain.pace);
  // BRAKE only on a near-straight stick; otherwise lifting is all a driver has (keeps the pre-split pace)
  if (kart.v > target + 4 && Math.abs(dx) <= 0.3) return { dx, gas: false, drift: false, brake: true, item: false };
  return { dx, gas: kart.v <= target, drift: false, brake: false, item: false };
}
