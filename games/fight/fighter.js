// @ts-check
// Bonk Brawl fighter state machine (docs/34 §3-§4, §5.1-§5.2 knockdown). Pure: no ctx, no rng, no timers.
// Tick conventions: a move started on tick T has mt = 0 there, is `active` while startup <= mt < startup + active,
// and the fighter is actionable again on tick T + total. Stuns count the same way: `hurt(stun = n)` leaves the fighter
// in that state at the start of n steps. Hit/damage logic (hits, guard, meter, scaling) lives in Task 3.

import { MOVES, DEAD_ZONE, UP_DOWN, BUFFER_TICKS, DASH_WINDOW, TICK, dirOf, pickMove } from "./moves.js";
import { CAST } from "./cast.js";

export const STAGE_HALF = 4.5;
export const MAX_GAP = 5.0;
export const PUSH_W = 0.6;
export const WALK_F = 1.4;
export const WALK_B = 1.1;
export const DASH = Object.freeze({ ticks: 10, dist: 1.5 });
export const HOP = Object.freeze({ ticks: 10, dist: 1.2, invuln: Object.freeze([1, 4]) });
export const JUMP = Object.freeze({ pre: 3, air: 16, land: 2, apex: 1.2, dist: 1.6 });
export const BLOCK_STALE_TICKS = 90;
export const KD_TICKS = 20;
export const GETUP_TICKS = 6;
export const LAUNCH_VY = 6;  // m/s: uppercut / rising launch (apex 0.75 m, ~15 t airborne)
export const JUGGLE_VY = 3;  // m/s: floor of the pop when an already-airborne fighter is hit again
export const GRAVITY = 24;   // m/s^2 on launched fighters

/** Every state, for the screen and its tests. */
export const STATES = Object.freeze(["idle", "walk", "dash", "hop", "prejump", "air", "land", "attack", "hitstun", "blockstun", "knockdown", "getup", "ult", "crushed", "tech", "ko"]);
/** @typedef {"idle"|"walk"|"dash"|"hop"|"prejump"|"air"|"land"|"attack"|"hitstun"|"blockstun"|"knockdown"|"getup"|"ult"|"crushed"|"tech"|"ko"} FState */
/** @typedef {import("./moves.js").MoveId} MoveId */
/** @typedef {{ button: "punch"|"heavy"|"special"|"grab", dir: import("./moves.js").Dir, tick: number }} Buffered
 * @typedef {{ id: string, char: import("./cast.js").CharId, side: "a"|"b", x: number, y: number, vy: number,
 *   facing: 1|-1, state: FState, move: MoveId|null, mt: number, string: number, block: boolean, blockAt: number,
 *   buf: Buffered|null, stun: number, invuln: number, juggle: number, combo: number, wallUsed: boolean,
 *   lastFlick: { dir: number, tick: number }|null, cancelOk: boolean, connected: boolean,
 *   hpMax: number, hpNow: number, red: number, guard: number, lastStand: null|"ready"|"used", ultReq: boolean, shoveReq: boolean,
 *   dx: number, dy: number, dashReq: {dir: number, tick: number}|null, jumpReq: {dir: number, tick: number}|null,
 *   airT: number, vx: number, lastMove: MoveId|null, since: number, atWall: boolean, moveSeq: number }} Fighter */

const PRI = { punch: 0, grab: 1, heavy: 2, special: 3 };

/** @param {{ id: string, char: import("./cast.js").CharId, side: "a"|"b", x: number }} o @returns {Fighter} */
export function createFighter({ id, char, side, x }) {
  const hp = CAST[char].hp;
  return { id, char, side, x, y: 0, vy: 0, facing: side === "a" ? 1 : -1, state: "idle", move: null, mt: 0, string: 0,
    block: false, blockAt: -1, buf: null, stun: 0, invuln: 0, juggle: 0, combo: 0, wallUsed: false, lastFlick: null,
    cancelOk: false, connected: false, hpMax: hp, hpNow: hp, red: 0, guard: 100, lastStand: null, ultReq: false,
    shoveReq: false, dx: 0, dy: 0, dashReq: null, jumpReq: null, airT: -1, vx: 0, lastMove: null, since: Infinity, atWall: false, moveSeq: 0 };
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

/** Move along the line: stage walls, then MAX_GAP (never widen past it), then the grounded pushbox.
 * @param {Fighter} f @param {Fighter} opp @param {number} nx */
function place(f, opp, nx) {
  nx = Math.max(-STAGE_HALF, Math.min(STAGE_HALF, nx));
  const gap = Math.abs(nx - opp.x), was = Math.abs(f.x - opp.x);
  if (gap > MAX_GAP && gap > was) nx = opp.x + Math.sign(nx - opp.x) * Math.max(was, MAX_GAP);
  if (f.y <= 0 && opp.y <= 0 && Math.abs(nx - opp.x) < PUSH_W) {
    let s = Math.sign(nx - opp.x) || (f.side === "a" ? -1 : 1);
    if (Math.abs(opp.x + s * PUSH_W) > STAGE_HALF) s = -s; // pinned at a wall: stay on the open side
    nx = opp.x + s * PUSH_W;
  }
  f.x = nx;
}

/** @param {Fighter} f */
function interrupt(f) {
  f.move = null; f.lastMove = null; f.string = 0; f.cancelOk = false; f.connected = false;
  f.airT = -1; f.vx = 0; f.dashReq = null; f.jumpReq = null;
}

/** Entry for Task 3. Knockback pushes away from the opponent (`dir` overrides; default is behind the fighter).
 * @param {Fighter} f @param {{ stun?: number, knockback?: number, launch?: boolean, knockdown?: boolean, dir?: 1|-1 }} o
 * @returns {{ wall: boolean }} */
export function hurt(f, { stun = 0, knockback = 0, launch = false, knockdown = false, dir } = {}) {
  const juggling = f.state === "hitstun" && f.y > 0;
  interrupt(f);
  if (launch) { f.vy = juggling ? Math.max(f.vy, JUGGLE_VY) : LAUNCH_VY; f.y = Math.max(f.y, 0.001); setState(f, "hitstun"); }
  else if (f.y > 0) { f.vy = juggling ? f.vy : 0; setState(f, "hitstun"); } // hit in the air: fall, land into knockdown
  else if (knockdown) setState(f, "knockdown");
  else { f.stun = Math.max(1, stun); setState(f, "hitstun"); }
  const nx = f.x + (dir ?? -f.facing) * knockback;
  f.x = Math.max(-STAGE_HALF, Math.min(STAGE_HALF, nx));
  f.atWall = knockback > 0 && Math.abs(nx) >= STAGE_HALF;
  return { wall: f.atWall };
}

/** @param {Fighter} f @param {number} blockstun */
export function blockHit(f, blockstun) {
  interrupt(f); f.stun = Math.max(1, blockstun); setState(f, "blockstun");
}

/** Begin a move now (also the server's entry for GRAB / ULT). @param {Fighter} f @param {MoveId} id */
export function startMove(f, id) {
  f.move = id; f.lastMove = id; f.moveSeq++; f.since = 0; f.connected = false; f.cancelOk = false; f.buf = null;
  setState(f, id === "ULT" ? "ult" : "attack");
  const m = MOVES[id];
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

/** Advance one tick. @param {Fighter} f @param {Fighter} opp @param {number} tick
 * @returns {{ started?: MoveId, active?: boolean }} */
export function stepFighter(f, opp, tick) {
  /** @type {{ started?: MoveId, active?: boolean }} */
  const out = {};
  if (f.invuln > 0) f.invuln--;
  if (f.block && tick - f.blockAt >= BLOCK_STALE_TICKS) f.block = false;
  f.since++;
  let skipAir = false;

  switch (f.state) {
    case "attack": case "ult": {
      const m = MOVES[/** @type {MoveId} */ (f.move)];
      f.mt++;
      if (m.travel && f.mt <= m.startup + m.active) place(f, opp, f.x + f.facing * m.travel / (m.startup + m.active));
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
      if (++f.mt >= JUMP.pre) { setState(f, "air"); f.airT = 0; skipAir = true; }
      break;
    case "land": if (++f.mt >= JUMP.land) setState(f, "idle"); break;
    case "hitstun":
      if (f.y > 0) {
        f.vy -= GRAVITY * TICK; f.y += f.vy * TICK;
        if (f.y <= 0) { f.y = 0; f.vy = 0; setState(f, "knockdown"); }
      } else if (--f.stun <= 0) setState(f, "idle");
      break;
    case "blockstun": case "crushed": case "tech": if (--f.stun <= 0) setState(f, "idle"); break;
    case "knockdown": if (++f.mt >= KD_TICKS) { setState(f, "getup"); f.invuln = GETUP_TICKS; } break;
    case "getup": if (++f.mt >= GETUP_TICKS) setState(f, "idle"); break;
  }

  const lm = f.lastMove ? MOVES[f.lastMove] : null;
  f.cancelOk = !!lm && f.since >= lm.startup && f.since <= lm.startup + lm.blockstun;

  // R36: a string continuation (PUNCH) or a HEAVY / SPECIAL cancel pressed (or buffered) inside the hit/block window of a CONNECTED L1 / L2 starts at once, cutting the recovery:
  // L1 > L2 > L3 and L, L > H / S are true combos. A whiff never chains; the ender L3 is not cancelable.
  const b = f.buf;
  const cancel = f.state === "attack" && f.cancelOk && f.connected && (f.move === "L1" || f.move === "L2")
    && !!b && (b.button === "heavy" || b.button === "special" || b.button === "punch");
  // R10: HEAVY / SPECIAL during prejump cancel the jump into the grounded "u" move (UP / RISING); PUNCH keeps the jump.
  const preCancel = f.state === "prejump" && !!b && (b.button === "heavy" || b.button === "special");
  if (preCancel) { f.state = "idle"; f.vx = 0; }
  if (actionable(f) || cancel || f.state === "air") {
    if (actionable(f) && opp.x !== f.x) f.facing = opp.x > f.x ? 1 : -1;
    const id = b && (b.tick <= tick) ? pick(f, preCancel ? { ...b, dir: "u" } : b) : null;
    if (b && !id) f.buf = null;
    if (id) {
      const inv = f.invuln;
      fire(f, id);
      if (cancel) { // a cancel eats CANCEL_HEAD ticks of the new move's startup: the hit must land before the previous hitstun ends (R36)
        f.mt = CANCEL_HEAD; f.since = CANCEL_HEAD;
        const w = MOVES[id].invuln; // UP / RISING: the invulnerable window follows the skipped ticks (startMove counted it from tick 1)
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

  if (f.airT >= 0 && !skipAir) {
    f.airT++;
    const u = f.airT / JUMP.air;
    f.y = u >= 1 ? 0 : 4 * JUMP.apex * u * (1 - u);
    place(f, opp, f.x + f.vx);
    if (f.airT >= JUMP.air) {
      f.airT = -1; f.vx = 0; f.y = 0;
      if (f.state === "air" || (f.state === "attack" && f.move && MOVES[f.move].air)) { f.move = null; setState(f, "land"); }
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
  return pickMove(b.button, b.dir, { air, string: chain ? f.string : 0, signature: CAST[f.char].signature });
}

/** @param {Fighter} f @param {MoveId} id */
function fire(f, id) {
  const string = id === "L1" ? 1 : id === "L2" ? 2 : 0;
  startMove(f, id);
  f.string = string; f.jumpReq = null; f.dashReq = null; // a grounded move wins over a same-window flick
}
