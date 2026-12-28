// @ts-check
// Bonk Brawl fighter state machine (docs/34 §3-§4, §5.1-§5.2 knockdown). Pure: no ctx, no rng, no timers.
// Tick conventions: a move started on tick T has mt = 0 there, is `active` while startup <= mt < startup + active,
// and the fighter is actionable again on tick T + total. Stuns count the same way: `hurt(stun = n)` leaves the fighter
// in that state at the start of n steps. Hit/damage logic (hits, guard, meter, scaling) lives in Task 3.

import { movesOf, DEAD_ZONE, UP_DOWN, BUFFER_TICKS, DASH_WINDOW, TICK, dirOf, pickMove } from "./moves.js";
import { CAST } from "./cast.js";

export const STAGE_HALF = 4.5;
export const MAX_GAP = 5.0;
/** How close two bodies on the mat can stand, centre to centre (m): the skins are about this wide, so nobody stands inside the other. */
export const PUSH_W = 1.1;
/** The width strikes are measured on (m): reach starts at its edge. Less than PUSH_W, as an arm starts inside the coat. */
export const HIT_W = 0.6;
/** Bodies standing in each other (a jump landed on a body) come apart by at most this much a tick (m): what is seen is what can be hit. */
export const SEPARATE = 0.35;
export const WALK_F = 1.4;
export const WALK_B = 1.1;
export const DASH = Object.freeze({ ticks: 10, dist: 1.5 });
export const HOP = Object.freeze({ ticks: 10, dist: 1.2, invuln: Object.freeze([1, 4]) });
export const JUMP = Object.freeze({ pre: 3, air: 16, land: 2, apex: 1.2, dist: 2.1 });
/** A SPECIAL this early in a jump (air ticks) still gives the upward one (docs/42 §3): with the prejump, 6 ticks from the stick going up. */
export const AIR_UP_TICKS = 3;
export const BLOCK_STALE_TICKS = 90;
export const KD_TICKS = 20;
export const GETUP_TICKS = 6;
/** Ticks after a hitstun in which a special that cannot be blocked does not catch (docs/42 §5): else punch, punch, dive lands on the first free tick. */
export const GRAB_SAFE = 6;
export const LAUNCH_VY = 6;  // m/s: uppercut / rising launch (apex 0.75 m, ~15 t airborne)
export const JUGGLE_VY = 3;  // m/s: floor of the pop when an already-airborne fighter is hit again
export const GRAVITY = 24;   // m/s^2 on launched fighters
/** Shares of a push covered tick by tick (docs/42 §6): fast first. */
export const PUSH_CURVE = Object.freeze([0.30, 0.24, 0.18, 0.13, 0.09, 0.06]);
export const BLOCK_CURVE = Object.freeze([0.5, 0.3, 0.2]);

/** Every state, for the screen and its tests. */
export const STATES = Object.freeze(["idle", "walk", "dash", "hop", "prejump", "air", "land", "attack", "hitstun", "blockstun", "knockdown", "getup", "ult", "crushed", "tech", "ko"]);
/** @typedef {"idle"|"walk"|"dash"|"hop"|"prejump"|"air"|"land"|"attack"|"hitstun"|"blockstun"|"knockdown"|"getup"|"ult"|"crushed"|"tech"|"ko"} FState */
/** @typedef {import("./moves.js").MoveId} MoveId */
/** @typedef {{ button: "punch"|"heavy"|"special"|"grab", dir: import("./moves.js").Dir, tick: number }} Buffered
 * @typedef {{ dx: number, i: number, curve: readonly number[], by?: { id: string, move: MoveId } }} Push
 * @typedef {{ id: string, char: import("./cast.js").CharId, side: "a"|"b", x: number, y: number, vy: number,
 *   facing: 1|-1, state: FState, move: MoveId|null, mt: number, string: number, block: boolean, blockAt: number,
 *   buf: Buffered|null, stun: number, invuln: number, juggle: number, combo: number, wallUsed: boolean,
 *   lastFlick: { dir: number, tick: number }|null, cancelOk: boolean, connected: boolean,
 *   hpMax: number, hpNow: number, red: number, guard: number, lastStand: null|"ready"|"used", ultReq: boolean, shoveReq: boolean,
 *   dx: number, dy: number, dashReq: {dir: number, tick: number}|null, jumpReq: {dir: number, tick: number}|null,
 *   airT: number, vx: number, lastMove: MoveId|null, since: number, atWall: boolean, moveSeq: number, push: Push|null, aside: number, from: number, landed: boolean, drop: number, grabSafe: number }} Fighter
 * `drop` metres a tick down to the floor: an upward special started in the air; `grabSafe` counts down GRAB_SAFE after a hitstun */

const PRI = { punch: 0, grab: 1, heavy: 2, special: 3 };

/** @param {{ id: string, char: import("./cast.js").CharId, side: "a"|"b", x: number }} o @returns {Fighter} */
export function createFighter({ id, char, side, x }) {
  const hp = CAST[char].hp;
  return { id, char, side, x, y: 0, vy: 0, facing: side === "a" ? 1 : -1, state: "idle", move: null, mt: 0, string: 0,
    block: false, blockAt: -1, buf: null, stun: 0, invuln: 0, juggle: 0, combo: 0, wallUsed: false, lastFlick: null,
    cancelOk: false, connected: false, hpMax: hp, hpNow: hp, red: 0, guard: 100, lastStand: null, ultReq: false,
    shoveReq: false, dx: 0, dy: 0, dashReq: null, jumpReq: null, airT: -1, vx: 0, lastMove: null, since: Infinity, atWall: false, moveSeq: 0, push: null, aside: 0, from: x, landed: false, drop: 0, grabSafe: 0 };
}

/** @param {Fighter} f */
export function actionable(f) { return f.state === "idle" || f.state === "walk"; }

/** @param {Fighter} f @param {FState} s */
function setState(f, s) { f.state = s; f.mt = 0; }

/** Buffer a press (one slot). Same-tick presses keep the higher priority (special > heavy > grab > punch), so the
 * result never depends on message order. ULT only raises a flag; the server checks the meter.
 * @param {Fighter} f @param {"punch"|"heavy"|"special"|"ult"} button @param {number} dx @param {number} dy @param {number} tick */
export function press(f, button, dx, dy, tick) {
  if (button === "ult") { f.ultReq = true; return; }
  const b = button === "punch" && f.block ? "grab" : button;
  if (!Object.hasOwn(PRI, b)) return;
  if (f.buf && f.buf.tick === tick && PRI[f.buf.button] > PRI[b]) return;
  f.buf = { button: b, dir: dirOf(dx, dy, f.facing), tick };
}

/** @param {Fighter} f @param {boolean} on @param {number} tick */
export function setBlock(f, on, tick) { f.block = on; if (on) f.blockAt = tick; }

/** Record the stick; detect double-flicks (dash/hop), jump flicks and the blockstun shove edge.
 * @param {Fighter} f @param {number} dx @param {number} dy @param {number} tick */
export function stick(f, dx, dy, tick) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) { dx = 0; dy = 0; }
  const pdx = f.dx, pdy = f.dy;
  f.dx = dx; f.dy = dy;
  if (Math.abs(dx) > DEAD_ZONE && Math.abs(pdx) <= DEAD_ZONE) {
    const dir = Math.sign(dx);
    if (f.lastFlick && f.lastFlick.dir === dir && tick - f.lastFlick.tick <= DASH_WINDOW) { f.dashReq = { dir, tick }; f.lastFlick = null; }
    else f.lastFlick = { dir, tick };
  }
  if (dy < -UP_DOWN && pdy >= -UP_DOWN) f.jumpReq = { dir: Math.abs(dx) > DEAD_ZONE ? Math.sign(dx) : 0, tick };
  if (f.block && f.state === "blockstun" && dirOf(dx, dy, f.facing) === "f" && dirOf(pdx, pdy, f.facing) !== "f") f.shoveReq = true;
}

const clampStage = (/** @type {number} */ x) => Math.max(-STAGE_HALF, Math.min(STAGE_HALF, x));
/** Do two grounded bodies already stand in each other? (Touching is not.) @param {Fighter} a @param {Fighter} b */
const inside = (a, b) => Math.abs(a.x - b.x) < PUSH_W - 1e-9;

/** Is `x` past a wall (beyond rounding)? */
const offStage = (/** @type {number} */ x) => Math.abs(x) > STAGE_HALF + 1e-9;

/** Move along the line: stage walls, then MAX_GAP (never widen past it), then the grounded pushbox. Bodies already in each other are left to `part`: here they
 * only may not come closer. A jump's own movement has no pushbox at all: where it lands is for `part` too, so it does not matter who was stepped first.
 * @param {Fighter} f @param {Fighter} opp @param {number} nx @param {boolean} [jumping] */
function place(f, opp, nx, jumping = false) {
  nx = clampStage(nx);
  const gap = Math.abs(nx - opp.x), was = Math.abs(f.x - opp.x);
  if (gap > MAX_GAP && gap > was) nx = opp.x + Math.sign(nx - opp.x) * Math.max(was, MAX_GAP);
  if (!jumping && f.y <= 0 && opp.y <= 0) {
    if (inside(f, opp)) {
      const s = f.aside || Math.sign(f.x - opp.x);
      if ((nx - f.x) * s < 0) nx = f.x;
    } else if (Math.abs(nx - opp.x) < PUSH_W) {
      let s = Math.sign(nx - opp.x) || (f.side === "a" ? -1 : 1);
      if (offStage(opp.x + s * PUSH_W)) s = -s; // pinned at a wall: stay on the open side
      nx = clampStage(opp.x + s * PUSH_W);
    }
  }
  f.x = nx;
}

/** The side of `o` that `f` stands on. At the very same spot: the side each came from (a jumper: where it took off), and only then the home side.
 * @param {Fighter} f @param {Fighter} o */
function sideOf(f, o) {
  const came = (/** @type {Fighter} */ g) => (g.landed ? g.from : g.x);
  const d = f.x - o.x;
  return (Math.abs(d) > 1e-9 ? Math.sign(d) : 0) || Math.sign(came(f) - came(o)) || (f.side === "a" ? -1 : 1);
}

/** Bodies in each other come apart, SEPARATE metres a tick between the two: once a tick for the pair, after both have been stepped, so neither seat goes first.
 * One who landed on the other leaves by itself, the way it came down (at a wall: to the open side, and it keeps going). Otherwise (both landed, or a launched
 * body came down on the other) each takes half on its own side, and what a wall stops the other takes.
 * @param {Fighter} a @param {Fighter} b */
export function part(a, b) {
  if (a.y > 0 || b.y > 0 || !inside(a, b)) { a.aside = 0; b.aside = 0; }
  else {
    if (a.landed !== b.landed) {
      const [f, o] = a.landed ? [a, b] : [b, a];
      const s = sideOf(f, o);
      f.aside = offStage(o.x + s * PUSH_W) ? -s : s; o.aside = 0;
    }
    apart(a, b);
  }
  a.landed = false; b.landed = false;
}

/** One tick of it. @param {Fighter} a @param {Fighter} b */
function apart(a, b) {
  const lone = a.aside ? a : b.aside ? b : null;
  if (lone) {
    const o = lone === a ? b : a, s = lone.aside, edge = o.x + s * PUSH_W;
    if (!offStage(edge)) { lone.x = clampStage(s * Math.min(s * lone.x + SEPARATE, s * edge)); return; }
    lone.aside = 0; // the other was carried to the wall on that side: no way out there
  }
  const s = sideOf(a, b), need = Math.min(SEPARATE, PUSH_W - Math.abs(a.x - b.x));
  const na = clampStage(a.x + s * need / 2), nb = clampStage(b.x - s * need / 2);
  const short = need - Math.abs(na - a.x) - Math.abs(nb - b.x);
  a.x = clampStage(na + s * short); b.x = clampStage(nb - s * short);
}

/** Turn to the opponent. While one of the two is still sliding off the other (`aside`), by the side each will end on: an attack buffered
 * on the way out must not look at the wall. @param {Fighter} f @param {Fighter} opp */
function face(f, opp) {
  const side = f.aside || -opp.aside || Math.sign(f.x - opp.x);
  if (side) f.facing = side > 0 ? -1 : 1;
}

/** @param {Fighter} f */
function interrupt(f) {
  f.move = null; f.lastMove = null; f.string = 0; f.cancelOk = false; f.connected = false;
  f.airT = -1; f.vx = 0; f.drop = 0; f.dashReq = null; f.jumpReq = null;
  f.aside = 0; // a hit ends a way out: its push counts
}

/** Glide `dx` metres over the next ticks, replacing what is left of an earlier push. `by` is credited with a wall bounce.
 * @param {Fighter} f @param {number} dx @param {{ id: string, move: MoveId }} [by] @param {readonly number[]} [curve] */
export function startPush(f, dx, by, curve = PUSH_CURVE) {
  f.push = dx ? { dx, i: 0, curve, by } : null;
  f.atWall = false;
}

/** This tick's share of f's push in metres; drops a push that is over. @param {Fighter} f */
function advance(f) {
  f.atWall = false;
  const p = f.push;
  if (!p) return 0;
  if (p.i >= p.curve.length) { f.push = null; return 0; }
  return p.dx * p.curve[p.i++];
}

/** Two bodies gliding on one tick, inside the limits place() sets for one. Only the movement that breaks a limit is taken back, shared by
 * who made it, so the result does not depend on which side is which. @param {Fighter} a @param {Fighter} b @param {number} sa @param {number} sb */
function placeBoth(a, b, sa, sb) {
  const lim = (/** @type {number} */ v) => Math.max(-STAGE_HALF, Math.min(STAGE_HALF, v));
  const side = Math.sign(a.x - b.x) || (a.side === "a" ? -1 : 1), was = Math.abs(a.x - b.x);
  let na = lim(a.x + sa), nb = lim(b.x + sb);
  const gap = (na - nb) * side; // signed: negative once they have passed each other
  const over = gap - Math.max(was, MAX_GAP), under = a.y <= 0 && b.y <= 0 ? PUSH_W - gap : 0;
  const k = over > 0 ? -over : Math.max(0, under); // metres to add to the gap
  if (k) {
    const s = Math.sign(k) * side, wa = Math.max(0, (a.x - na) * s), wb = Math.max(0, (nb - b.x) * s); // what each moved the wrong way
    if (wa + wb > 0) {
      const t = Math.min(Math.abs(k), wa + wb) / (wa + wb);
      na += s * wa * t; nb -= s * wb * t;
    }
  }
  a.x = na; b.x = nb;
}

/** One tick of both glides, before either fighter is stepped. A finished push that ended on the wall is kept one more tick, for hit.js.
 * @param {Fighter} a @param {Fighter} b */
export function glide(a, b) {
  const sa = advance(a), sb = advance(b);
  if (sa && sb) placeBoth(a, b, sa, sb);
  else if (sa) place(a, b, a.x + sa);
  else if (sb) place(b, a, b.x + sb);
  for (const [f, step] of /** @type {const} */ ([[a, sa], [b, sb]])) {
    if (!step || !f.push) continue;
    f.atWall = f.x * Math.sign(step) >= STAGE_HALF - 1e-9; // where the body ended, not where the push wanted it
    if (f.push.i >= f.push.curve.length && !f.atWall) f.push = null;
  }
}

/** Entry for Task 3. Knockback pushes away from the opponent (`dir` overrides; default is behind the fighter).
 * @param {Fighter} f @param {{ stun?: number, knockback?: number, launch?: boolean, knockdown?: boolean, dir?: 1|-1, by?: { id: string, move: MoveId } }} o */
export function hurt(f, { stun = 0, knockback = 0, launch = false, knockdown = false, dir, by } = {}) {
  const juggling = f.state === "hitstun" && f.y > 0;
  interrupt(f);
  if (launch) { f.vy = juggling ? Math.max(f.vy, JUGGLE_VY) : LAUNCH_VY; f.y = Math.max(f.y, 0.001); setState(f, "hitstun"); }
  else if (f.y > 0) { f.vy = juggling ? f.vy : 0; setState(f, "hitstun"); } // hit in the air: fall, land into knockdown
  else if (knockdown) setState(f, "knockdown");
  else { f.stun = Math.max(1, stun); setState(f, "hitstun"); }
  startPush(f, (dir ?? -f.facing) * knockback, by);
}

/** @param {Fighter} f @param {number} blockstun */
export function blockHit(f, blockstun) {
  interrupt(f); f.stun = Math.max(1, blockstun); setState(f, "blockstun");
}

/** Begin a move now (also the server's entry for GRAB / ULT). @param {Fighter} f @param {MoveId} id */
export function startMove(f, id) {
  f.move = id; f.lastMove = id; f.moveSeq++; f.since = 0; f.connected = false; f.cancelOk = false; f.buf = null;
  setState(f, id === "ULT" ? "ult" : "attack");
  const m = movesOf(f.char)[id];
  if (m.invuln) windowInvuln(f, m.invuln, 1);
}

/** Invulnerable on ticks from..to of the action (tick 1 = the starting tick). @param {Fighter} f @param {readonly number[]} w @param {number} k */
function windowInvuln(f, w, k) { if (k >= w[0] && k <= w[1]) f.invuln = Math.max(f.invuln, w[1] - k + 1); }

/** @param {Fighter} f @param {"dash"|"hop"} s @param {number} dir screen sign */
function startDash(f, s, dir) {
  const d = s === "dash" ? DASH : HOP;
  setState(f, s); f.vx = dir * d.dist / d.ticks; f.dashReq = null;
  if (s === "hop") windowInvuln(f, HOP.invuln, 1);
}

/** Advance one tick (pushes are not part of it: `glide` moves both bodies first, and `part` sees to the pair once both have been stepped). @param {Fighter} f @param {Fighter} opp @param {number} tick
 * @returns {{ started?: MoveId, active?: boolean }} */
export function stepFighter(f, opp, tick) {
  /** @type {{ started?: MoveId, active?: boolean }} */
  const out = {};
  if (f.invuln > 0) f.invuln--;
  if (f.grabSafe > 0) f.grabSafe--;
  if (f.block && tick - f.blockAt >= BLOCK_STALE_TICKS) f.block = false;
  f.since++;
  let skipAir = false;

  switch (f.state) {
    case "attack": case "ult": {
      const m = movesOf(f.char)[/** @type {MoveId} */ (f.move)];
      f.mt++;
      if (m.travel && f.mt <= m.startup + m.active && !(m.stops && f.connected)) place(f, opp, f.x + f.facing * m.travel / (m.startup + m.active));
      if (m.invuln) windowInvuln(f, m.invuln, f.mt + 1);
      if (typeof m.recovery === "number" && f.mt >= m.startup + m.active + m.recovery) { f.move = null; setState(f, "idle"); }
      else if (f.mt >= m.startup && f.mt < m.startup + m.active) out.active = true;
      break;
    }
    case "dash": case "hop": {
      const d = f.state === "dash" ? DASH : HOP;
      f.mt++; place(f, opp, f.x + f.vx);
      if (f.state === "hop") windowInvuln(f, HOP.invuln, f.mt + 1);
      if (f.mt >= d.ticks) { f.vx = 0; setState(f, "idle"); }
      break;
    }
    case "prejump":
      if (++f.mt >= JUMP.pre) { setState(f, "air"); f.airT = 0; f.from = f.x; skipAir = true; }
      break;
    case "land": if (++f.mt >= JUMP.land) setState(f, "idle"); break;
    case "hitstun":
      if (f.y > 0) {
        f.vy -= GRAVITY * TICK; f.y += f.vy * TICK;
        if (f.y <= 0) { f.y = 0; f.vy = 0; f.push = null; setState(f, "knockdown"); } // a body does not slide on after it lies down
      } else if (--f.stun <= 0) { setState(f, "idle"); f.grabSafe = GRAB_SAFE; }
      break;
    case "blockstun": case "crushed": case "tech": if (--f.stun <= 0) setState(f, "idle"); break;
    case "knockdown": if (++f.mt >= KD_TICKS) { setState(f, "getup"); f.invuln = GETUP_TICKS; } break;
    case "getup": if (++f.mt >= GETUP_TICKS) setState(f, "idle"); break;
  }

  const lm = f.lastMove ? movesOf(f.char)[f.lastMove] : null;
  f.cancelOk = !!lm && f.since >= lm.startup && f.since <= lm.startup + lm.blockstun;

  // R36: a string continuation (PUNCH) or a HEAVY / SPECIAL cancel pressed (or buffered) inside the hit/block window of a CONNECTED L1 / L2 starts at once, cutting the recovery:
  // L1 > L2 > L3 and L, L > H / S are true combos. A whiff never chains; the ender L3 is not cancelable.
  const b = f.buf;
  const cancel = f.state === "attack" && f.cancelOk && f.connected && (f.move === "L1" || f.move === "L2")
    && !!b && (b.button === "heavy" || b.button === "special" || b.button === "punch");
  // R10: HEAVY / SPECIAL during prejump cancel the jump into the grounded "u" move (UP / S_UP); PUNCH keeps the jump.
  const preCancel = f.state === "prejump" && !!b && (b.button === "heavy" || b.button === "special");
  if (preCancel) { f.state = "idle"; f.vx = 0; }
  if (actionable(f) || cancel || f.state === "air") {
    if (actionable(f)) face(f, opp);
    const airUp = f.state === "air" && f.airT >= 0 && f.airT < AIR_UP_TICKS && b?.button === "special"; // docs/42 §3
    const id = airUp ? "S_UP" : b && (b.tick <= tick) ? pick(f, preCancel ? { ...b, dir: "u" } : b) : null;
    if (b && !id) f.buf = null;
    if (id) {
      const inv = f.invuln;
      fire(f, id);
      if (airUp) { // the jump ends here: straight down, on the floor by the first active tick
        f.vx = 0; f.airT = -1; f.drop = f.y / movesOf(f.char)[id].startup; skipAir = true;
        face(f, opp);
      }
      if (cancel) { // a cancel eats CANCEL_HEAD ticks of the new move's startup: the hit must land before the previous hitstun ends (R36)
        f.mt = CANCEL_HEAD; f.since = CANCEL_HEAD;
        const w = movesOf(f.char)[id].invuln; // UP / S_UP: the invulnerable window follows the skipped ticks (startMove counted it from tick 1)
        f.invuln = inv; if (w) windowInvuln(f, w, CANCEL_HEAD + 1);
      }
      out.started = id;
    }
    else if (actionable(f)) {
      const j = f.jumpReq, d = f.dashReq;
      if (j) {
        setState(f, "prejump"); f.vx = j.dir * JUMP.dist / JUMP.air; f.jumpReq = null; f.dashReq = null;
      } else if (d) startDash(f, d.dir * f.facing > 0 ? "dash" : "hop", d.dir);
      else if (!f.block && Math.abs(f.dx) > DEAD_ZONE) {
        const fwd = f.dx * f.facing > 0;
        f.state = "walk";
        place(f, opp, f.x + Math.sign(f.dx) * (fwd ? WALK_F : WALK_B) * CAST[f.char].walk * TICK);
      } else if (f.state === "walk") f.state = "idle";
    }
  }

  if (f.drop && !skipAir) {
    f.y -= f.drop;
    if (f.y < 1e-9) { f.y = 0; f.drop = 0; f.landed = true; }
  }

  if (f.airT >= 0 && !skipAir) {
    f.airT++;
    const u = f.airT / JUMP.air;
    f.y = u >= 1 ? 0 : 4 * JUMP.apex * u * (1 - u);
    place(f, opp, f.x + f.vx, true);
    if (f.airT >= JUMP.air) {
      f.airT = -1; f.vx = 0; f.y = 0; f.landed = true;
      if (f.state === "air" || (f.state === "attack" && f.move && movesOf(f.char)[f.move].air)) { f.move = null; setState(f, "land"); }
    }
  }

  if (f.buf && tick - f.buf.tick > BUFFER_TICKS) f.buf = null;
  if (f.jumpReq && tick - f.jumpReq.tick > BUFFER_TICKS) f.jumpReq = null;
  if (f.dashReq && tick - f.dashReq.tick > BUFFER_TICKS) f.dashReq = null;
  return out;
}

/** Ticks of startup a string / cancel move has already run when it fires out of a connected L1 / L2 (R36): L,L > S (10 t startup) lands inside L2's 10 t hitstun. */
const CANCEL_HEAD = 2;

/** @param {Fighter} f @param {Buffered} b @returns {MoveId|null} */
function pick(f, b) {
  const air = f.y > 0 || f.airT >= 0; // airT covers the first air tick (y still 0)
  if (b.button === "grab") return air ? "AIR_P" : "GRAB"; // BLOCK + PUNCH in the air: the punch still counts (no grab off the ground)
  const chain = f.string > 0 && f.connected && f.cancelOk;
  return pickMove(b.button, b.dir, { air, string: chain ? f.string : 0 });
}

/** @param {Fighter} f @param {MoveId} id */
function fire(f, id) {
  const string = id === "L1" ? 1 : id === "L2" ? 2 : 0;
  startMove(f, id);
  f.string = string; f.jumpReq = null; f.dashReq = null; // a grounded move wins over a same-window flick
}
