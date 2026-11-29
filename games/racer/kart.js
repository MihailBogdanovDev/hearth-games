// @ts-check
// Sofa Speedway kart v2 (docs/29 §3). Pure: a kart is position (x, y, z), heading, forward speed `v`, lateral slide
// speed `lat`, vertical speed `vz` and the drift / boost / air / slipstream state. One `stepKart` serves humans and
// bots alike (a phone-shaped intent { dx, gas, drift, brake, item }). On the ground z follows the road; a ramp throws the
// kart into the air (gravity, no grip), a trick tap there pays a landing boost. Walls are as docs/15 (scrub 40 %).
// Physics always runs in ≤ SUBSTEP slices, airborne too, so a fast landing can't tunnel (plan Review Focus 1).
// Sim frame: (x, y) ground plane, z up. INPUT dx is the phone's: + = the stick's right = clockwise from above = the chase
// camera's right. Inside, h / steer / drift keep the maths sign (+ = counter-clockwise = left = toward +lateral), so
// stepKart flips dx once on the way in; the renderer reads steer / drift in that maths sign (three.js rotation.y = h).

import { OFFROAD, locate, surfaceAt, otherLateral, surfaceZ, bankAt, slopeAt, rampAt, boostAt, wallAt, inCrossover, otherLocate } from "./track.js";

// --- docs/29 §3 numbers -----------------------------------------------------------------------------------------
export const VTOP = 30;                                          // top speed m/s
export { OFFROAD };                                              // off-road factor (track.js: aprons may override it)
export const STEER_TAU = 0.08, YAW_SLOW = 2.6, YAW_FAST = 1.6;   // dx smoothing s; yaw rate rad/s at 0 and at top speed
export const DRIFT_MIN_V = 10, DRIFT_STEER = 0.3;                // drift starts above 10 m/s with |dx| > 0.3
export const DRIFT_BUFFER = 0.15;                                // s after a DRIFT press in which the steer / speed / landing may arrive
export const SLIDE_MIN = (25 * Math.PI) / 180, SLIDE_MAX = (40 * Math.PI) / 180; // slide angle to the velocity
export const TIER_AT = [0.6, 1.2, 2.0];                          // charge seconds for tiers 1, 2, 3
export const MINI_TURBO = [0, 0.5, 0.9, 1.4];                    // boost seconds released from tier 0..3
export const BOOST_CAP = 1.35, BOOST_ACCEL = 12;                 // speed cap factor and extra m/s² while boosting
export const BOOST_T = { pad: 1.0, nitro: 1.5, slip: 0.8, rocket: 0.8, trick: 0.6 };
export const GRAVITY = 22;
export const SLIP_RANGE = 12, SLIP_ANGLE = (10 * Math.PI) / 180, SLIP_CHARGE = 1.2; // slipstream
export const ROCKET_WINDOW = 0.3;                                // GAS within this window centred on GO (±0.15 s)
export const HEIGHT_GAP = 1;                                     // karts > 1 m apart in height don't collide
export const SUBSTEP = 1 / 60;
export const RADIUS = 1.4;                                      // kart radius (m): walls and kart-kart contact
const WALL_SCRUB = 0.4, HARD_HIT = 8;                            // a hard wall hit scrubs 40 % of the speed left (docs/15 §2)
// --- feel constants (starting values for play-test tuning) -------------------------------------------------------
export const BOOST_MAX_T = 4;                                    // overlapping boosts extend time up to this, never the cap
const BRAKE = 30, REV_ACCEL = 8, REV_MAX = 8, COAST = 0.35, ACCEL = 16, ACCEL_MIN = 3, YAW_FULL_AT = 4, OVER_DRAG = 2.5;
const GRIP = { tarmac: 8, grass: 3 };
const DRIFT_END_V = 8, DRIFT_YAW = 1.2, DRIFT_YAW_STEER = 0.3, SLIDE_RATE = 8;
const BUMP_SHARE = 0.5, BOOST_MASS = 1.5;
const SPIN_STEER = 0.2, SPIN_WOBBLE = 4, SPIN_FREQ = 18;          // spin-out (docs/29 §4): steering ×0.2, yaw wobble rad/s at 18 rad/s

/** @typedef {{ t: string, [k: string]: unknown }} KartEvent */
/** @typedef {{ x: number, y: number, z: number, h: number, v: number, lat: number, vz: number, steer: number, bank: number, pitch: number,
 *   air: boolean, drift: -1 | 0 | 1, driftT: number, driftTier: number, boost: number, slip: number, spin: number, shield: number, splat: number,
 *   item: string | null, s: number, lateral: number, hint: number, surface: "tarmac" | "grass" | "dirt",
 *   onPad: boolean, rampS0: number, prevDrift: boolean, driftBuf: number, tricked: boolean }} Kart */
/** @typedef {{ dx: number, gas: boolean, drift: boolean, brake?: boolean, item?: boolean }} KartInput */
/** @typedef {import('./track.js').Track} Track */

const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));
const NONE = /** @type {KartEvent[]} */ ([]);

/** A stopped kart on the road at (x, y, h). @param {Track} track @param {number} x @param {number} y @param {number} h @param {number} [hint] @returns {Kart} */
export function createKart(track, x, y, h, hint = -1) {
  /** @type {Kart} */
  const k = { x, y, z: 0, h, v: 0, lat: 0, vz: 0, steer: 0, bank: 0, pitch: 0, air: false, drift: 0, driftT: 0, driftTier: 0, boost: 0, slip: 0,
    spin: 0, shield: 0, splat: 0, item: null, s: 0, lateral: 0, hint: -1, surface: "tarmac", onPad: false, rampS0: -1, prevDrift: false, driftBuf: 0, tricked: false };
  return placeKart(k, track, x, y, h, hint);
}

/** Put a kart back on the road, stopped with all state cleared (grid, respawn). Keeps `item`.
 * @param {Kart} k @param {Track} track @param {number} x @param {number} y @param {number} h @param {number} [hint] */
export function placeKart(k, track, x, y, h, hint = -1) {
  Object.assign(k, { x, y, h, v: 0, lat: 0, vz: 0, steer: 0, air: false, drift: 0, driftT: 0, driftTier: 0, boost: 0, slip: 0, spin: 0, splat: 0,
    onPad: false, rampS0: -1, prevDrift: false, driftBuf: 0, tricked: false });
  const loc = locate(track, x, y, hint);
  k.s = loc.s; k.lateral = loc.lateral; k.hint = loc.i;
  k.z = surfaceZ(track, loc);
  k.bank = (bankAt(track, loc.s) * Math.PI) / 180; k.pitch = Math.atan(slopeAt(track, loc.s));
  return k;
}

/** World velocity of a kart. @param {Pick<Kart, "h" | "v" | "lat">} k @returns {[number, number]} */
const worldVel = (k) => [k.v * Math.cos(k.h) - k.lat * Math.sin(k.h), k.v * Math.sin(k.h) + k.lat * Math.cos(k.h)];
/** @param {Pick<Kart, "h" | "v" | "lat">} k @param {number} vx @param {number} vy */
const setWorldVel = (k, vx, vy) => { k.v = vx * Math.cos(k.h) + vy * Math.sin(k.h); k.lat = -vx * Math.sin(k.h) + vy * Math.cos(k.h); };

/** Add boost time (extends, never raises the ×1.35 / +12 m/s² cap; total time is capped at BOOST_MAX_T).
 * @param {Kart} k @param {string} src pad | nitro | mini | slip | rocket | trick @param {number} seconds @returns {KartEvent} */
export function addBoost(k, src, seconds) {
  k.boost = Math.min(BOOST_MAX_T, k.boost + seconds);
  return { t: "boost", src };
}

/** Is a GAS press `dt` seconds from GO (negative = before) inside the rocket-start window? @param {number} dt */
export const inRocketWindow = (dt) => Math.abs(dt) <= ROCKET_WINDOW / 2 + 1e-9;

/** The rocket start boost. @param {Kart} k */
export const rocketStart = (k) => addBoost(k, "rocket", BOOST_T.rocket);

/** @param {Kart} k */
function cancelDrift(k) { k.drift = 0; k.driftT = 0; k.driftTier = 0; }

/** Advance one kart by dt (split into ≤ SUBSTEP slices). Returns the events of the step (without kart id):
 * drift {tier}, boost {src}, trick, land {v, vz}, wall {x, y, impact}.
 * @param {Kart} k @param {KartInput} input @param {{ track: Track }} env @param {number} dt @returns {KartEvent[]} */
export function stepKart(k, input, env, dt) {
  const n = Math.max(1, Math.ceil(dt / SUBSTEP - 1e-9)), h = dt / n;
  /** @type {KartEvent[]} */ let ev = NONE;
  for (let i = 0; i < n; i++) {
    const e = sub(k, input, env.track, h);
    if (e.length) ev = ev === NONE ? e : ev.concat(e);
  }
  return ev;
}

/** @param {Kart} k @param {KartInput} input @param {Track} track @param {number} dt @returns {KartEvent[]} */
function sub(k, input, track, dt) {
  /** @type {KartEvent[]} */ const ev = [];
  const dx = -(Number.isFinite(input.dx) ? clamp(input.dx, -1, 1) : 0) * (k.spin > 0 ? SPIN_STEER : 1); // phone right (+) = clockwise (−)
  const press = !!input.drift && !k.prevDrift;
  k.prevDrift = !!input.drift;
  k.driftBuf = !input.drift ? 0 : press ? DRIFT_BUFFER : Math.max(0, k.driftBuf - dt); // a press arms the drift for 150 ms (R-c)
  k.steer += (dx - k.steer) * (1 - Math.exp(-dt / STEER_TAU));
  const before = locate(track, k.x, k.y, k.hint);
  k.surface = surfaceAt(track, before.lateral, otherLateral(track, k.x, k.y, before), before.i);
  const off = k.surface !== "tarmac";
  const offFactor = k.surface === "dirt" ? track.samples[before.i].af ?? OFFROAD : OFFROAD; // a dirt apron may be a shortcut

  if (k.air) {
    if (press && !k.tricked) { k.tricked = true; ev.push({ t: "trick" }); }
    k.vz -= GRAVITY * dt;
    k.z += k.vz * dt;
    const [vx, vy] = worldVel(k);
    k.x += vx * dt; k.y += vy * dt;
  } else {
    ground(k, input, dx, off, offFactor, dt, ev);
  }
  k.boost = Math.max(0, k.boost - dt);

  const moved = locate(track, k.x, k.y, before.i);
  const impact = collideWall(k, track, moved);
  if (impact > 0) {
    cancelDrift(k); // a wall hit cancels the charge (docs/29 §3)
    if (impact > 8) ev.push({ t: "wall", x: k.x, y: k.y, impact });
  }
  const loc = locate(track, k.x, k.y, moved.i);
  k.s = loc.s; k.lateral = loc.lateral; k.hint = loc.i;
  const road = surfaceZ(track, loc), speed = Math.hypot(k.v, k.lat);

  if (k.air) {
    if (k.z <= road) { // landed — never below the road
      k.z = road; k.air = false;
      ev.push({ t: "land", v: k.v, vz: -k.vz });
      k.vz = 0;
      if (k.tricked) { ev.push({ t: "boost", src: "trick" }); k.boost = Math.min(BOOST_MAX_T, k.boost + BOOST_T.trick); }
      k.tricked = false;
    } else {
      k.pitch = Math.atan2(k.vz, Math.max(1, speed));
      k.bank *= Math.exp(-3 * dt);
    }
  }
  if (!k.air) {
    k.z = road; k.vz = 0;
    k.bank = (bankAt(track, loc.s) * Math.PI) / 180; k.pitch = Math.atan(slopeAt(track, loc.s));
    const pad = boostAt(track, loc.s, loc.lateral);
    if (pad && !k.onPad) { ev.push(addBoost(k, "pad", BOOST_T.pad)); }
    k.onPad = pad;
    const r = rampAt(track, loc.s);
    if (!r) k.rampS0 = -1;
    else if (r.s0 !== k.rampS0 && speed > 2) { // launch: vz = lift · speed
      k.rampS0 = r.s0; k.air = true; k.vz = r.lift * speed; k.tricked = false; cancelDrift(k);
    }
  }
  return ev;
}

/** Everything a kart does while its wheels are on the road. @param {Kart} k @param {KartInput} input @param {number} dx
 * @param {boolean} off @param {number} offFactor top-speed factor off the tarmac @param {number} dt @param {KartEvent[]} ev */
function ground(k, input, dx, off, offFactor, dt, ev) {
  // --- drift state machine -----------------------------------------------------------------------------------
  if (k.drift === 0) {
    if (input.drift && k.driftBuf > 0 && Math.abs(dx) > DRIFT_STEER && k.v > DRIFT_MIN_V && !off) { k.drift = dx > 0 ? 1 : -1; k.driftT = 0; k.driftTier = 0; }
  } else if (!input.drift) { // release: fire the mini-turbo of the tier reached
    const tier = k.driftTier;
    cancelDrift(k);
    if (tier > 0) { k.boost = Math.min(BOOST_MAX_T, k.boost + MINI_TURBO[tier]); ev.push({ t: "boost", src: "mini" }); }
  } else if (k.v < DRIFT_END_V || off) cancelDrift(k); // slowed or left the road: charge lost
  if (k.drift !== 0) {
    k.driftT += dt;
    const tier = k.driftT >= TIER_AT[2] ? 3 : k.driftT >= TIER_AT[1] ? 2 : k.driftT >= TIER_AT[0] ? 1 : 0;
    if (tier > k.driftTier) { k.driftTier = tier; ev.push({ t: "drift", tier }); }
  }
  const braking = !!input.brake; // BRAKE only; DRIFT never brakes (reverse at standstill)

  // --- longitudinal ---------------------------------------------------------------------------------------------
  const boosting = k.boost > 0;
  const vmax = VTOP * (off ? offFactor : 1) * (boosting ? BOOST_CAP : 1);
  if (braking) {
    if (k.v > 1) k.v = Math.max(0, k.v - BRAKE * dt);
    else k.v = Math.max(-REV_MAX, k.v - REV_ACCEL * dt);
  } else if (input.gas || (boosting && k.v >= 0)) {
    if (k.v < 0) k.v = Math.min(0, k.v + BRAKE * dt);
    else if (k.v < vmax) {
      const a = (input.gas ? Math.max(0, ACCEL * (1 - k.v / VTOP)) + ACCEL_MIN : 0) + (boosting ? BOOST_ACCEL : 0);
      k.v = Math.min(vmax, k.v + a * dt);
    }
  } else k.v *= Math.exp(-COAST * dt);
  const total = Math.hypot(k.v, k.lat);
  if (total > vmax) { const f = Math.max(vmax / total, Math.exp(-OVER_DRAG * dt)); k.v *= f; k.lat *= f; }

  // --- steering ---------------------------------------------------------------------------------------------------
  const speed = Math.abs(k.v);
  const rate = (YAW_SLOW + (YAW_FAST - YAW_SLOW) * Math.min(1, speed / VTOP)) * Math.min(1, speed / YAW_FULL_AT);
  if (k.drift !== 0) {
    const inward = clamp(k.steer * k.drift, -1, 1);
    k.h += k.drift * rate * (DRIFT_YAW + DRIFT_YAW_STEER * inward) * dt;
    // hold a 25–40° slide angle (more with the stick inward) at constant ground speed
    const sp = Math.hypot(k.v, k.lat);
    let beta = Math.atan2(-k.drift * k.lat, k.v);
    beta += (SLIDE_MIN + (SLIDE_MAX - SLIDE_MIN) * (inward + 1) / 2 - beta) * (1 - Math.exp(-SLIDE_RATE * dt));
    k.v = sp * Math.cos(beta); k.lat = -k.drift * sp * Math.sin(beta);
  } else {
    // spinning out (oil, drone): the nose wobbles while the velocity keeps its course — the speed floor lives in items.js
    const wobble = k.spin > 0 && !k.air ? SPIN_WOBBLE * Math.cos(k.spin * SPIN_FREQ) : 0;
    const yaw = k.steer * rate * (k.v < 0 ? -1 : 1) + wobble;
    if (yaw !== 0) { const [vx, vy] = worldVel(k); k.h += yaw * dt; setWorldVel(k, vx, vy); }
    k.lat *= Math.exp(-GRIP[off ? "grass" : "tarmac"] * dt);
  }
  const [vx, vy] = worldVel(k);
  k.x += vx * dt; k.y += vy * dt;
}

/** Slipstream: a kart that sits ≤ 12 m behind another (same height band, moving, inside ±10° of its nose) for 1.2 s
 * earns a 0.8 s boost. Call once per sub-step. Returns the karts that fired.
 * @param {Kart[]} karts @param {number} dt @returns {Kart[]} */
export function slipstream(karts, dt) {
  /** @type {Kart[]} */ const fired = [];
  for (const a of karts) {
    let drafting = false;
    if (!a.air && a.v > DRIFT_MIN_V) {
      for (const b of karts) {
        if (b === a || b.air || b.v < DRIFT_MIN_V || Math.abs(b.z - a.z) > HEIGHT_GAP) continue;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (d > SLIP_RANGE || d < 1e-6) continue;
        const off = Math.atan2(Math.sin(Math.atan2(dy, dx) - a.h), Math.cos(Math.atan2(dy, dx) - a.h));
        if (Math.abs(off) <= SLIP_ANGLE) { drafting = true; break; }
      }
    }
    if (drafting) {
      a.slip += dt / SLIP_CHARGE;
      if (a.slip >= 1) { a.slip = 0; addBoost(a, "slip", BOOST_T.slip); fired.push(a); }
    } else a.slip = Math.max(0, a.slip - 2 * dt);
  }
  return fired;
}

/** Push two overlapping karts apart and trade the closing speed along the contact normal (equal masses: 50 % each);
 * a boosting kart weighs ×1.5, so it shoves the other harder. Karts > 1 m apart in height pass over each other.
 * Returns the closing speed, 0 if none. @param {Kart} a @param {Kart} b */
export function collideKarts(a, b) {
  if (Math.abs(a.z - b.z) > HEIGHT_GAP) return 0;
  let nx = b.x - a.x, ny = b.y - a.y;
  const d = Math.hypot(nx, ny);
  if (d >= 2 * RADIUS) return 0;
  if (d < 1e-9) { nx = 1; ny = 0; } else { nx /= d; ny /= d; }
  const ma = a.boost > 0 ? BOOST_MASS : 1, mb = b.boost > 0 ? BOOST_MASS : 1;
  const push = 2 * RADIUS - d;
  a.x -= nx * push * (mb / (ma + mb)); a.y -= ny * push * (mb / (ma + mb));
  b.x += nx * push * (ma / (ma + mb)); b.y += ny * push * (ma / (ma + mb));
  const [ax, ay] = worldVel(a), [bx, by] = worldVel(b);
  const closing = (ax - bx) * nx + (ay - by) * ny;
  if (closing <= 0) return 0;
  const j = (closing * (ma * mb) / (ma + mb)) * (2 * BUMP_SHARE); // equal masses → each takes closing / 2
  setWorldVel(a, ax - (nx * j) / ma, ay - (ny * j) / ma);
  setWorldVel(b, bx + (nx * j) / mb, by + (ny * j) / mb);
  return closing;
}

/** Keep a car inside the wall line. Returns the impact speed (the velocity removed into the wall),
 * 0 if it isn't touching. A hard hit (> 8) also scrubs 40 % of the speed left; a glance just slides.
 * In a figure-8 junction the walls bound the union of both roads: inside either corridor is free, and
 * outside both the car is held by whichever corridor it overshoots least.
 * @param {Pick<Kart, "x" | "y" | "h" | "v" | "lat">} c @param {import('./track.js').Track} track @param {{ i: number, s: number, lateral: number }} loc */
export function collideWall(c, track, loc) {
  const lim = (/** @type {{ i: number, s: number, lateral: number }} */ q) => wallAt(track, q, q.lateral < 0 ? -1 : 1) - RADIUS;   // eased between samples (a dirt apron's growth is not a staircase)
  let at = loc, over = Math.abs(loc.lateral) - lim(loc);
  if (inCrossover(track, track.samples[loc.i].s)) {
    const o = otherLocate(track, c.x, c.y, loc);
    if (o) {
      const oOver = Math.abs(o.lateral) - lim(o);
      if (oOver <= 0) return 0;
      if (oOver < over) { at = o; over = oOver; }
    }
  }
  if (over <= 0) return 0;
  const S = track.samples, a = S[at.i], b = S[(at.i + 1) % S.length];
  const ex = b.x - a.x, ey = b.y - a.y, len = Math.hypot(ex, ey) || 1;
  const side = Math.sign(at.lateral), ox = (-ey / len) * side, oy = (ex / len) * side; // outward
  c.x -= ox * over; c.y -= oy * over;
  let [vx, vy] = worldVel(c);
  const vn = vx * ox + vy * oy;
  if (vn <= 0) return 0;
  vx -= vn * ox; vy -= vn * oy;
  if (vn > HARD_HIT) { vx *= 1 - WALL_SCRUB; vy *= 1 - WALL_SCRUB; }
  setWorldVel(c, vx, vy);
  return vn;
}
