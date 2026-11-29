// @ts-check
// Neon 3D (docs/27 §3): where to DRAW a carried ball so it stays at the carrier's feet. The sim ball is authoritative and
// is towed rigidly 0.9-1.5 m ahead of the body's centre; here the drawn ball instead gets knocked on by the feet: a touch
// whenever the active run clip plants a foot (every step close, every 2nd at a jog, every 3rd at a sprint), pushed ahead
// and caught up with between touches. Pure maths, no three.js. Possession is read from the state every frame and never
// predicted; at a hand-off (capture / release / tackle) the drawn ball blends to or from the sim ball in ≤ 0.15 s.
import { CLIPS, CONTACTS } from "./anim3d.js";

/** The carried ball's touch pattern per band (metres, scene units). `r0` ahead of the pelvis at a touch, `a` the extra knock, `s` sideways
 * (+ = the carrier's right), `every` the touch comes on every n-th step. `foot`: the touching foot's side (close control alternates feet). */
export const BANDS = {
  close: { r0: 0.32, a: 0.12, s: 0.08, every: 1, foot: true },
  jog: { r0: 0.38, a: 0.30, s: 0.10, every: 2, foot: false },
  sprint: { r0: 0.42, a: 0.55, s: 0.06, every: 3, foot: false },
};
/** Tuning (docs/27 §3.2-3.4): ease time of `a` / `s` / `r0`; angle ease rate; capture blend; release decay; turn trigger; the sim-gap bound. */
export const TUNE = { tau: 0.12, angle: 10, capture: 0.15, release: 0.05, turnDeg: 35, turnWin: 0.25, reverseDeg: 120, turnCool: 0.4, maxGap: 1.2, still: 0.6, idleR: 0.42, idleS: 0.1, snapAhead: 0.12, snapMin: 0.25, snapMax: 0.75, snapSide: 0.25 };

/** Toe-following touches (docs/27 §3.2 v2), used whenever the feet are known (`toes`): the ball is knocked on by whichever boot reaches it.
 * `retreat` m/s: how fast the body overtakes the ball between touches (per band); `kick`: the extra knock when a boot meets it (m, + per m/s);
 * `decay` s: how fast the knock settles back onto the boot; `sideTau` s: how fast the ball's sideways place follows the touching foot;
 * `idle`: the ball at rest sits this far ahead of the leading boot, which is also the minimum gap so the ball never sinks into it. */
export const FOLLOW = { retreat: { close: 3, jog: 6, sprint: 8 }, minR: 0.25, kiss: 0.94, kick: 0.01, kickPerMps: 0.003, decay: 0.1, sideTau: 0.04, maxSide: 0.3, minAhead: 0.02 };

/** @typedef {{ x: number, z: number, y: number, vx: number, vz: number, spin: number }} Drawn  scene metres, the ball centre's height `y`, m/s, roll m/s */
/** @typedef {{ owner: string | null, x: number, z: number, yaw: number, speed: number, clip: string, u: number, period: number,
 *   sim: { x: number, y: number, z: number }, trick?: boolean, R?: number, toes?: { L: { r: number, s: number, y?: number }, R: { r: number, s: number, y?: number } } | null }} DribbleIn
 * `x`,`z`,`yaw`: the carrier's DRAWN position and facing (`owner` null: nobody carries); `speed` m/s; `clip` the active loop and `u` its phase,
 * `period` its seconds per cycle at the current play rate; `sim` the authoritative ball in scene metres; `R` the ball's radius (its rest height); `toes` (optional) each boot tip's place in the carrier's frame (`r` ahead, `s` right, `y` height; read after this frame's pose):
 * with it the ball follows the feet (followToes); without, it runs the nominal touch cycle (docs/27 §3.2). */

/** @returns {any} */
export function createDribble() {
  return {
    owner: /** @type {string | null} */ (null), theta: 0, r0: BANDS.close.r0, a: BANDS.close.a, s: BANDS.close.s,
    tTouch: 0, tNext: 0.4, stepDt: 0.25, steps: 0, skip: 0, band: "close", u: 0, clip: "", foot: "R", fromTurn: 0,
    last: /** @type {null | { x: number, z: number, y: number }} */ (null), prev: /** @type {null | { x: number, z: number }} */ (null),
    cap: 1, capFrom: null, off: /** @type {null | { x: number, z: number, y: number }} */ (null), offT: 1,
    yawHist: /** @type {{ t: number, yaw: number }[]} */ ([]), clock: 0, turnT: -9, init: false, touches: 0, lastTouch: /** @type {null | { t: number, kind: string }} */ (null),
  };
}

const smooth = (/** @type {number} */ t) => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };
const wrap = (/** @type {number} */ a) => Math.atan2(Math.sin(a), Math.cos(a));
const frac = (/** @type {number} */ x) => ((x % 1) + 1) % 1;

/** Which touch band a run clip belongs to. @param {string} clip @returns {keyof typeof BANDS} */
export function bandOf(clip) { return clip === CLIPS.sprint ? "sprint" : clip === CLIPS.jog || clip === CLIPS.trot ? "jog" : "close"; }

/** Contact events (phase and foot) of a clip, sorted. @param {string} clip @returns {{ p: number, f: "L" | "R" }[]} */
function events(clip) {
  const c = CONTACTS[clip];
  return c ? [...c.L.map((p) => ({ p, f: /** @type {const} */ ("L") })), ...c.R.map((p) => ({ p, f: /** @type {const} */ ("R") }))].sort((a, b) => a.p - b.p) : [];
}

/** Advance the model by `dt` and return where to draw the ball. @param {any} d from createDribble @param {DribbleIn} inp @param {number} dt @returns {Drawn} */
export function stepDribble(d, inp, dt) {
  dt = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
  const R = inp.R ?? 0.18, sim = inp.sim;
  const fin = (/** @type {number} */ n, /** @type {number} */ def) => (Number.isFinite(n) ? n : def);
  inp = { ...inp, yaw: fin(inp.yaw, d.theta), speed: fin(inp.speed, 0), u: fin(inp.u, 0), period: fin(inp.period, 1) };
  const owner = inp.trick || !Number.isFinite(inp.x) || !Number.isFinite(inp.z) ? null : inp.owner; // MX_Spin_Move keeps its own sim-driven ball motion
  d.clock += dt;
  const last = d.last;
  // ---- hand-offs (docs/27 §3.4) ----
  if (owner !== d.owner) {
    if (owner === null && last) { d.off = { x: last.x - sim.x, z: last.z - sim.z, y: last.y - sim.y }; d.offT = 0; } // release: the offset to the sim ball decays
    if (owner !== null) { // capture (or a tackle won: foot to foot): blend from wherever the ball was drawn
      d.capFrom = last ? { ...last } : { x: sim.x, z: sim.z, y: sim.y }; d.cap = 0;
      if (d.owner === null) { d.touches = 0; d.steps = 0; d.skip = 0; d.tTouch = 0.2; d.prev = null; d.theta = inp.yaw; }
      d.u = inp.u; d.clip = inp.clip; d.off = null;
    }
    d.owner = owner;
  }
  let out;
  if (owner === null) {
    d.offT += dt;
    const k = d.off ? Math.exp(-d.offT / TUNE.release) : 0, e = d.off || { x: 0, z: 0, y: 0 };
    out = { x: sim.x + e.x * k, z: sim.z + e.z * k, y: sim.y + e.y * k };
    if (d.off && d.offT > 6 * TUNE.release) d.off = null;
  } else {
    const m = model(d, inp, dt, R);
    out = m;
    if (d.cap < 1 && d.capFrom) { // smoothstep from the last drawn ball into the model
      d.cap = Math.min(1, d.cap + dt / TUNE.capture);
      const k = smooth(d.cap);
      out = { x: d.capFrom.x + (m.x - d.capFrom.x) * k, z: d.capFrom.z + (m.z - d.capFrom.z) * k, y: d.capFrom.y + (m.y - d.capFrom.y) * k };
    }
    // never more than maxGap from the sim ball while carried
    const gx = out.x - sim.x, gz = out.z - sim.z, g = Math.hypot(gx, gz);
    if (g > TUNE.maxGap) { out.x = sim.x + (gx / g) * TUNE.maxGap; out.z = sim.z + (gz / g) * TUNE.maxGap; }
  }
  const prev = d.prev;
  const vx = prev && dt > 0 ? (out.x - prev.x) / dt : 0, vz = prev && dt > 0 ? (out.z - prev.z) / dt : 0;
  d.prev = { x: out.x, z: out.z };
  d.last = { x: out.x, z: out.z, y: out.y };
  return { x: out.x, z: out.z, y: out.y, vx, vz, spin: Math.hypot(vx, vz) };
}

/** The carried ball's position from the touch cycle. @param {any} d @param {DribbleIn} inp @param {number} dt @param {number} R */
function model(d, inp, dt, R) {
  const v = Number.isFinite(inp.speed) ? Math.max(0, inp.speed) : 0;
  const k = 1 - Math.exp(-dt / TUNE.tau);
  // the ball's direction eases to the drawn facing: the sim's snap round on a turn is hidden (§3.3)
  const dy = wrap(inp.yaw - d.theta);
  d.theta = wrap(d.theta + dy * Math.min(1, dt * TUNE.angle));
  // a sharp change of facing inside 0.25 s forces a turn touch on the outside foot
  d.yawHist.push({ t: d.clock, yaw: inp.yaw });
  while (d.yawHist.length > 1 && d.clock - d.yawHist[0].t > TUNE.turnWin) d.yawHist.shift();
  const sw = wrap(inp.yaw - d.yawHist[0].yaw), swDeg = Math.abs(sw) * 180 / Math.PI;
  if (hasToes(inp)) return followToes(d, inp, dt, R, v);
  let turned = false;
  if (swDeg > TUNE.turnDeg && v > TUNE.still && d.clock - d.turnT > TUNE.turnCool) {
    turned = true; d.turnT = d.clock;
    const rev = swDeg > TUNE.reverseDeg;
    const outside = sw > 0 ? 1 : -1; // turning left (yaw rising) puts the outside foot on the right (+)
    startTouch(d, "turn", { r0: rev ? 0.25 : BANDS.close.r0, a: 0.10, s: 0.12 * outside });
    d.skip = 1; d.steps = 0; // the next regular touch comes one step later
    d.turnYaw0 = d.yawHist[0].yaw; d.yawHist = [{ t: d.clock, yaw: inp.yaw }];
  }
  // a turn that keeps going past 120° is a reversal: drag the ball back (§3.3)
  if (d.turnYaw0 !== undefined && d.clock - d.turnT < TUNE.turnWin + 0.15 && Math.abs(wrap(inp.yaw - d.turnYaw0)) * 180 / Math.PI > TUNE.reverseDeg) d.tr0 = 0.25;
  // contacts: a foot plants when the clip's phase crosses one of its touch-downs
  const ev = events(inp.clip), u = Number.isFinite(inp.u) ? frac(inp.u) : 0;
  if (inp.clip !== d.clip) { d.clip = inp.clip; d.u = u; if (ev.length) d.stepDt = Math.max(0.08, inp.period / ev.length); }
  else if (ev.length && inp.period > 0) d.stepDt = Math.max(0.08, inp.period / ev.length);
  const du = frac(u - d.u);
  const band = bandOf(inp.clip), cfg = BANDS[band];
  d.band = band;
  if (ev.length && du < 0.5 && v > TUNE.still) {
    for (const e of ev) {
      const inside = du > 0 && frac(e.p - d.u) > 0 && frac(e.p - d.u) <= du;
      if (!inside) continue;
      d.steps++; d.foot = e.f;
      if (!turned && d.steps >= cfg.every + d.skip) {
        d.steps = 0; d.skip = 0;
        const toe = inp.toes && inp.toes[e.f];
        startTouch(d, band, { r0: toe ? Math.max(TUNE.snapMin, Math.min(TUNE.snapMax, toe.r + TUNE.snapAhead)) : cfg.r0, a: cfg.a, s: toe ? Math.max(-TUNE.snapSide, Math.min(TUNE.snapSide, toe.s)) : cfg.foot ? (e.f === "L" ? -cfg.s : cfg.s) : cfg.s });
      }
    }
  } else if (!ev.length && v > TUNE.still && d.tTouch > 1.6 * d.tNext) { // no feet to follow (a one-shot is playing): keep the cadence by time
    startTouch(d, band, { r0: cfg.r0, a: cfg.a, s: cfg.s });
  }
  d.u = u;
  // targets ease so nothing pops (§3.2); standing still: the ball rests at the feet
  const still = v <= TUNE.still;
  let idleR = TUNE.idleR, idleS = TUNE.idleS;
  if (still && inp.toes) { // standing on the ball: at the leading foot, not at a nominal spot
    const t = inp.toes.L.r >= inp.toes.R.r ? inp.toes.L : inp.toes.R;
    idleR = Math.max(TUNE.snapMin, Math.min(TUNE.snapMax, t.r + TUNE.snapAhead)); idleS = Math.max(-TUNE.snapSide, Math.min(TUNE.snapSide, t.s));
  }
  const tr0 = still ? idleR : d.tr0 ?? cfg.r0, ta = still ? 0 : d.ta ?? cfg.a, ts = still ? idleS : d.ts ?? cfg.s;
  d.r0 += (tr0 - d.r0) * k; d.a += (ta - d.a) * k; d.s += (ts - d.s) * k;
  d.tTouch += dt;
  const w = still ? 0 : Math.max(0, Math.min(1, d.tTouch / Math.max(0.05, d.tNext)));
  const r = d.r0 + d.a * 4 * w * (1 - w);
  const fx = Math.sin(d.theta), fz = Math.cos(d.theta), rx = -fz, rz = fx; // forward and right in the ground plane (the model faces +z)
  return { x: inp.x + fx * r + rx * d.s, z: inp.z + fz * r + rz * d.s, y: R };
}

/** A touch happens now: set the targets and the time to the next one. @param {any} d @param {string} kind @param {{ r0: number, a: number, s: number }} t */
function startTouch(d, kind, t) {
  d.tr0 = t.r0; d.ta = t.a; d.ts = t.s; d.tTouch = 0; d.touches++; d.lastTouch = { t: d.clock, kind };
  const every = kind === "turn" ? BANDS.close.every + 1 : BANDS[/** @type {keyof typeof BANDS} */ (kind)] ? BANDS[/** @type {keyof typeof BANDS} */ (kind)].every : 1;
  d.tNext = Math.max(0.1, every * d.stepDt);
}

/** The ball glued to the boots (docs/27 §3.2 v2): in the carrier's frame it sits just ahead of the leading boot tip, touching it (`g` from the boot's height so
 * the ball's surface kisses the tip), is pushed along by a boot moving forward, and between touches the body overtakes it at FOLLOW.retreat m/s until the
 * next boot swings through. Each new push adds a small knock that settles in FOLLOW.decay s. Only a boot moving forward pushes (a planted foot sliding back
 * in the body's frame does not drag the ball with it). @param {any} d @param {DribbleIn} inp @param {number} dt @param {number} R @param {number} v */
function followToes(d, inp, dt, R, v) {
  const toes = /** @type {NonNullable<DribbleIn["toes"]>} */ (inp.toes);
  const still = v <= TUNE.still, band = bandOf(inp.clip);
  const gOf = (/** @type {{ y?: number }} */ t) => { const dy = R - Math.max(0, Math.min(2 * R, t.y ?? 0.03)); const K = FOLLOW.kiss * R; return Math.max(FOLLOW.minAhead, Math.sqrt(Math.max(0, K * K - dy * dy))); }; // boot-tip-to-centre ahead so they just touch
  const lead = toes.L.r >= toes.R.r ? "L" : "R", T = toes[lead];
  const pr = d.pr || (d.pr = { L: toes.L.r, R: toes.R.r });
  if (d.rb === undefined || d.fol !== true) { d.rb = T.r + gOf(T); d.knock = 0; d.pushing = false; d.sTarget = T.s; d.foot = lead; d.fol = true; d.bs = T.s; }
  if (still) {
    d.rb += (T.r + gOf(T) - d.rb) * (1 - Math.exp(-dt / TUNE.tau)); d.sTarget = T.s; d.foot = lead; d.pushing = false; d.knock *= Math.exp(-dt / FOLLOW.decay);
  } else {
    // the ball never sinks into a boot: it stays ahead of whichever tip is furthest forward (the envelope), and otherwise lets the body overtake it
    const want = { L: toes.L.r + gOf(toes.L), R: toes.R.r + gOf(toes.R) }, env = Math.max(want.L, want.R);
    d.rb = Math.max(FOLLOW.minR, env, d.rb - FOLLOW.retreat[band] * dt);
    const front = want.L >= want.R ? "L" : "R"; d.sTarget = toes[front].s;
    let pusher = null, best = -Infinity;
    for (const f of /** @type {const} */ (["L", "R"])) if (toes[f].r > pr[f] && want[f] >= d.rb - 1e-6 && want[f] > best) { best = want[f]; pusher = f; } // a boot moving forward that is on the ball
    if (pusher) {
      d.foot = pusher;
      if (!d.pushing) { d.knock = FOLLOW.kick + FOLLOW.kickPerMps * v; d.touches++; d.lastTouch = { t: d.clock, kind: band }; }
      d.pushing = true;
    } else d.pushing = false;
    d.knock *= Math.exp(-dt / FOLLOW.decay);
  }
  pr.L = toes.L.r; pr.R = toes.R.r;
  d.bs += (d.sTarget - d.bs) * (1 - Math.exp(-dt / FOLLOW.sideTau));
  d.band = band;
  const r = d.rb + d.knock, sd = Math.max(-FOLLOW.maxSide, Math.min(FOLLOW.maxSide, d.bs));
  const fx = Math.sin(inp.yaw), fz = Math.cos(inp.yaw), rx = -fz, rz = fx;
  d.theta = wrap(inp.yaw);
  return { x: inp.x + fx * r + rx * sd, z: inp.z + fz * r + rz * sd, y: R };
}

/** @param {DribbleIn} inp */
function hasToes(inp) { return !!inp.toes; }
