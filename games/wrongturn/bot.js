// @ts-check
// Wrong Turn AI driver (from the racer's bot.js; docs/41). Pure: each physics sub-step a bot decides a phone-shaped intent
// { dx, gas, drift, brake } from what a human sees — its own kart, the road it is on and the nearest rival — and the server
// feeds that into the same stepKart as a phone, so an AI gets no physics advantage. It aims along a racing line that cuts
// to the inside of the next bend and through boost pads (or holds the lane it is given), drifts in corners sharper than
// ~35 m radius, taps a trick in the air, and when stuck or turned round it holds BRAKE to reverse. Gas is automatic, as on
// a phone: it only ever slows by braking.

import { locate, pointAt, widthAt, WALL_GAP } from "./road.js";
import { VTOP, DRIFT_MIN_V, DRIFT_BUFFER, RADIUS } from "./kart.js";

export const DRIFT_RADIUS = 35;        // corners sharper than this are drifted
export const LOOK_BASE = 8, LOOK_PER_V = 0.3, APEX = 4, LINE_MAX = 4, SCAN = 70;
export const PASS_GAP = 8, PASS_SHIFT = 3, STUCK_AFTER = 1.5, WRONG_AFTER = 1;
const MAX_STEP = 10;                   // a longer step along the road is a respawn or a new road, never driving
const REVERSE_ERR = 0.25;              // rad: drifting one way while the aim is this far the other way = release (chicane)
const SCAN_STEP = 5, TURN_LOOK = 45, TURN_FULL = 0.6, STEER_GAIN = 3, OMEGA = 1.5, PAD_SEEK = 55;

/** @typedef {{ hint: number, stuckT: number, wrongT: number, lastS: number | null, drifting: boolean, flew: boolean, pace: number,
 *   gap: number }} Brain */
/** What the server asks of a driver: `lane`, metres left of the middle to hold instead of the racing line.
 * @typedef {{ lane?: number }} Sense */
/** @typedef {import('./road.js').Road} Road */
/** @typedef {import('./kart.js').Kart} Kart */

/** @param {number} [pace] 1 = the tuned level; fillers vary a little @returns {Brain} */
export const createBrain = (pace = 1) => ({ hint: -1, stuckT: 0, wrongT: 0, lastS: null, drifting: false, flew: false, pace, gap: 0 });

/** @param {number} v @param {number} m */
const clamp = (v, m) => Math.max(-m, Math.min(m, v));

/** Signed turn of the road's heading from s to s + dist (rad); positive turns toward +lateral.
 * @param {Road} road @param {number} s @param {number} dist */
export function curvatureAhead(road, s, dist) {
  const a = pointAt(road, s, 0).h, b = pointAt(road, s + dist, 0).h;
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

/** Radius of the circle through three centreline points around s (Infinity on a straight).
 * @param {Road} road @param {number} s */
export function radiusAt(road, s) {
  const a = pointAt(road, s - SCAN_STEP, 0), b = pointAt(road, s, 0), c = pointAt(road, s + SCAN_STEP, 0);
  const ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y), ca = Math.hypot(a.x - c.x, a.y - c.y);
  const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  return area2 < 1e-9 ? Infinity : (ab * bc * ca) / (2 * area2);
}

/** Highest speed from which the bends in the next SCAN m can be taken: the kart turns at ≈ OMEGA rad/s (more when
 * drifting), so a bend of radius r is taken at r·OMEGA. Look well ahead.
 * @param {Road} road @param {number} s @param {number} pace */
export function targetSpeed(road, s, pace = 1) {
  let best = VTOP;
  for (let d = 0; d <= SCAN; d += SCAN_STEP) {
    const r = radiusAt(road, s + d);
    const vt = r < DRIFT_RADIUS ? VTOP : Math.min(VTOP, r * OMEGA * pace); // a drifted corner needs no lift
    best = Math.min(best, vt + 0.35 * d); // ~0.35 m/s can be shed per metre of lookahead… close enough to plan with
  }
  return best;
}

/** `lat`, kept far enough from the barrier at s: the wall hugs the road, never aim a kart into it.
 * @param {Road} road @param {number} s @param {number} lat */
const onRoad = (road, s, lat) => clamp(lat, widthAt(road, s) / 2 + WALL_GAP - RADIUS - 0.4);

/** The lateral the bot aims for at s: inside of the next bend (apexing) or through the next boost pad if one is close,
 * within ±LINE_MAX, moved PASS_SHIFT aside when another kart is just ahead in its way.
 * @param {Road} road @param {number} s @param {{ kart: Kart, myLateral: number } | null} pass */
export function racingLine(road, s, pass) {
  let lat = clamp(APEX * clamp(curvatureAhead(road, s, TURN_LOOK) / TURN_FULL, 1), LINE_MAX);
  for (const b of road.boosts) {
    const d = b.s - s;
    if (d < PAD_SEEK && d > -b.len) { lat = b.lateral; break; } // coming up, or already on it
  }
  if (pass) {
    const o = locate(road, pass.kart.x, pass.kart.y, pass.kart.hint);
    const ahead = o.s - s;
    if (ahead > 0 && ahead < PASS_GAP && Math.abs(o.lateral - pass.myLateral) < 3) {
      lat = clamp(lat + PASS_SHIFT * (o.lateral >= lat ? -1 : 1), LINE_MAX + 2);
    }
  }
  return onRoad(road, s, lat);
}

/** One decision. Updates the brain (recovery timers, drift hold).
 * @param {Brain} brain @param {Kart} kart @param {Road} road @param {Kart | null} other the nearest rival (or null)
 * @param {number} dt @param {Sense} [sense]
 * @returns {{ dx: number, gas: boolean, drift: boolean, brake: boolean }} */
export function decide(brain, kart, road, other, dt, sense = {}) {
  const loc = locate(road, kart.x, kart.y, brain.hint >= 0 ? brain.hint : kart.hint);
  brain.hint = loc.i;
  const ds = brain.lastS === null ? 0 : loc.s - brain.lastS;
  brain.lastS = loc.s;
  const speed = Math.abs(kart.v);
  if (Math.abs(ds) > MAX_STEP) { brain.stuckT = brain.wrongT = 0; } // a respawn or a new road: start over
  else {
    if (speed < 2 && !kart.air) brain.stuckT += dt;
    if (ds < 0 && speed > 1) brain.wrongT += dt;
    if (speed > 4 && ds > 0) brain.stuckT = brain.wrongT = 0;
  }
  if (brain.stuckT >= STUCK_AFTER || brain.wrongT >= WRONG_AFTER) return { dx: 0, gas: true, drift: false, brake: true }; // stuck / wrong way: BRAKE reverses (gas kept so the server's stuck timer still runs)

  if (kart.air) { // one trick tap per jump
    const tap = !brain.flew;
    brain.flew = true; brain.drifting = false;
    return { dx: 0, gas: true, drift: tap, brake: false };
  }
  brain.flew = false;

  const ahead = loc.s + LOOK_BASE + LOOK_PER_V * speed;
  const lat = sense.lane !== undefined ? onRoad(road, ahead, sense.lane) : racingLine(road, loc.s, other ? { kart: other, myLateral: loc.lateral } : null);
  const aim = pointAt(road, ahead, lat);
  let err = Math.atan2(aim.y - kart.y, aim.x - kart.x) - kart.h;
  err = Math.atan2(Math.sin(err), Math.cos(err));
  const dx = clamp(-STEER_GAIN * err, 1); // err > 0 = aim is counter-clockwise (left); the phone-shaped dx is + = right

  // drift the bends sharper than DRIFT_RADIUS; hold until the road straightens, then release for the mini-turbo
  const rNear = Math.min(radiusAt(road, loc.s + 6), radiusAt(road, loc.s + 16));
  if (!brain.drifting) {
    if (kart.v > DRIFT_MIN_V + 2 && rNear < DRIFT_RADIUS && Math.abs(dx) > 0.45) brain.drifting = true;
  } else if (kart.v < DRIFT_MIN_V - 1 || Math.min(radiusAt(road, loc.s + 6), radiusAt(road, loc.s + 14)) > DRIFT_RADIUS * 1.5 || Math.abs(err) < 0.04 && kart.drift !== 0 && rNear > DRIFT_RADIUS
    || err * kart.drift < -REVERSE_ERR) { // the road now bends the other way (a chicane): let go, then drift the new bend
    brain.drifting = false;
  }
  if (brain.drifting) {
    // a drift only starts within 150 ms of a press: if it never took (or a wall cancelled it), let go for a tick and press again
    brain.gap = kart.drift === 0 ? brain.gap + dt : 0;
    const release = brain.gap > DRIFT_BUFFER + 0.05;
    if (release) brain.gap = 0;
    return { dx: Math.abs(dx) > 0.35 ? dx : -0.35 * Math.sign(kart.drift || -dx || 1), gas: true, drift: !release, brake: false };
  }
  brain.gap = 0;

  // BRAKE only for a bend that really limits speed (not against its own boost above VTOP), on a near-straight stick
  const target = targetSpeed(road, loc.s, brain.pace);
  const brake = target < VTOP && kart.v > target + 4 && Math.abs(dx) <= 0.3;
  return { dx, gas: !brake, drift: false, brake };
}
