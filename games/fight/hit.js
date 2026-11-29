// @ts-check
// Bonk Brawl hit resolution (docs/34 §5.2): boxes, hits, blocks, grabs, techs, counters, combo limits, guard.
// Pure w.r.t. time: resolve() returns events that carry `hitstop` ticks; the server freezes the sim (ruling R3).

import { MOVES } from "./moves.js";
import { CAST } from "./cast.js";
import { hurt, blockHit, actionable, STAGE_HALF, PUSH_W } from "./fighter.js";

export const SCALE = [1, 1, 0.8]; // then -0.1 per hit, floor 0.3
export const JUGGLE_MAX = 3;
export const DECAY_FROM = 6;
export const PUSHBACK = 0.15;
export const WALL_BOUNCE_STUN = 8;
export const GUARD_MAX = 100;
export const GUARD_REGEN = 15; // per second
export const CRUSH_TICKS = 30;
export const TECH_PUSH = 1.0;  // total gap added by a tech
export const TECH_STUN = 8;
export const ULT_CHIP = 0.2;
export const ULT_BLOCK_ADV = -20; // R41: a blocked ult leaves the attacker exactly -20 (docs/34 §5.4), whatever its active tick
export const BODY_H = 1.6;
const EPS = 1e-9;

/** @typedef {import("./fighter.js").Fighter} Fighter
 * @typedef {import("./moves.js").MoveId} MoveId
 * @typedef {{ type: "hit"|"block"|"grab"|"tech"|"trade"|"counter"|"launch"|"wall"|"knockdown"|"guardCrush", by: string, on: string,
 *   move: MoveId, dmg: number, scaled: number, hitstop: number, raw?: number }} HitEvent
 * @typedef {{ x0: number, x1: number, y0: number, y1: number }} Box */

/** Per-attacker move-instance hit record (instance = fighter.moveSeq, bumped by startMove). @type {WeakMap<Fighter, { key: string, hits: number }>} */
const insts = new WeakMap();
const sgn = (/** @type {number} */ v, /** @type {number} */ d = 1) => Math.sign(v) || d;

/** @param {Fighter} f @returns {boolean} the fighter's current move is in its active window */
function isActive(f) {
  if ((f.state !== "attack" && f.state !== "ult") || !f.move) return false;
  const m = MOVES[f.move];
  return f.mt >= m.startup && f.mt < m.startup + m.active;
}

/** Strike box in front of the pushbox edge; null unless a striking move is active (stances and projectile casts have none).
 * @param {Fighter} f @returns {Box|null} */
export function hitbox(f) {
  if (!isActive(f) || f.move === "SIG_COUNTER" || f.move === "SIG_PROJ") return null;
  const reach = MOVES[/** @type {MoveId} */ (f.move)].reach * CAST[f.char].reach;
  const edge = f.x + f.facing * PUSH_W / 2, far = edge + f.facing * reach;
  return { x0: Math.min(edge, far), x1: Math.max(edge, far), y0: f.y, y1: f.y + BODY_H };
}

/** @param {Fighter} f @returns {Box} */
export function hurtbox(f) { return { x0: f.x - PUSH_W / 2, x1: f.x + PUSH_W / 2, y0: f.y, y1: f.y + BODY_H }; }

/** @param {Box} a @param {Box} b */
export function overlaps(a, b) { return a.x0 <= b.x1 + EPS && b.x0 <= a.x1 + EPS && a.y0 <= b.y1 + EPS && b.y0 <= a.y1 + EPS; }

/** Can anything land on f right now? @param {Fighter} f */
export function hurtable(f) {
  return f.invuln <= 0 && f.state !== "knockdown" && f.state !== "getup" && f.state !== "ko" && f.hpNow > 0;
}

/** @param {Fighter} t @param {number} dmg */
export function applyDamage(t, dmg) { t.hpNow = Math.max(0, t.hpNow - dmg); }

/** @param {number} combo hits already taken @returns {number} */
function scaleFor(combo) { return combo < SCALE.length ? SCALE[combo] : Math.max(0.3, SCALE[SCALE.length - 1] - 0.1 * (combo - SCALE.length + 1)); }

/** @param {Fighter} f guard regen, called by the server each tick. @param {number} dt seconds */
export function regenGuard(f, dt) { if (!f.block) f.guard = Math.min(GUARD_MAX, f.guard + GUARD_REGEN * dt); }

/** @param {Fighter} d */
function isBlocking(d) { return d.block && d.y <= 0 && (d.state === "idle" || d.state === "walk" || d.state === "blockstun"); }

/** @param {Fighter} att @param {Fighter} def @param {MoveId} id @param {HitEvent["type"]} type @param {number} dmg @param {number} scaled @returns {HitEvent} */
const ev = (att, def, id, type, dmg, scaled) => ({ type, by: att.id, on: def.id, move: id, dmg, scaled, hitstop: MOVES[id].hitstop });

/** Land move `id` of `att` on `def`: block (guard, chip, pushback, crush) or hit (scaling, stun, launch, juggle, wall).
 * Shared by strikes, grabs and projectiles. @param {Fighter} att @param {Fighter} def @param {MoveId} id @param {number} _tick
 * @param {{ pushback?: boolean, connect?: boolean, dir?: 1|-1 }} [o] projectiles pass { pushback: false, connect: false, dir }
 * @returns {HitEvent[]} */
export function applyHit(att, def, id, _tick, o = {}) {
  const m = MOVES[id], dir = o.dir ?? /** @type {1|-1} */ (sgn(def.x - att.x, att.facing)), grab = m.kind === "grab" || !!m.unblockable;
  /** @type {HitEvent[]} */
  const out = [];
  if (o.connect !== false) att.connected = true;
  if (!m.unblockable && isBlocking(def)) {
    const chip = id === "ULT" ? Math.round(m.dmg * ULT_CHIP) : 0;
    applyDamage(def, chip);
    def.guard = Math.max(0, def.guard - m.guard);
    blockHit(def, m.blockstun);
    if (o.pushback !== false) att.x = Math.max(-STAGE_HALF, Math.min(STAGE_HALF, att.x - dir * PUSHBACK));
    out.push({ ...ev(att, def, id, "block", chip, chip), raw: m.dmg });
    if (id === "ULT") { // R41: guard to 0 and a crush, but only the short stun that leaves the attacker -20 (not the 30 t crush)
      const left = m.startup + m.active + (typeof m.recovery === "number" ? m.recovery : 0) - att.mt; // ticks until the attacker is free
      blockHit(def, Math.max(1, left + ULT_BLOCK_ADV)); def.state = "crushed"; def.guard = 0; out.push(ev(att, def, id, "guardCrush", 0, 0));
    } else if (def.guard <= 0) { blockHit(def, CRUSH_TICKS); def.state = "crushed"; def.guard = 0; out.push(ev(att, def, id, "guardCrush", 0, 0)); }
    return out;
  }
  const scaled = id === "ULT" ? m.dmg : Math.round(m.dmg * scaleFor(def.combo));
  const juggling = def.state === "hitstun" && def.y > 0;
  const kd = !!m.knockdown, launch = !!m.launch || (juggling && !kd);
  applyDamage(def, scaled);
  let stun = typeof m.hitstun === "number" ? m.hitstun - Math.max(0, def.combo - (DECAY_FROM - 2)) : 0;
  const r = hurt(def, { stun, knockback: m.knockback ?? 0, launch, knockdown: kd, dir });
  def.combo++;
  if (juggling && ++def.juggle >= JUGGLE_MAX) def.invuln = 999; // capped: untouchable until they land
  out.push(ev(att, def, id, grab ? "grab" : "hit", m.dmg, scaled));
  if (launch) out.push(ev(att, def, id, "launch", 0, 0));
  if (kd) out.push(ev(att, def, id, "knockdown", 0, 0));
  if (r.wall && !def.wallUsed && def.state === "hitstun" && def.y <= 0) {
    def.wallUsed = true; def.stun += WALL_BOUNCE_STUN; out.push(ev(att, def, id, "wall", 0, 0));
  }
  return out;
}

/** Whether `att`'s active move may act this tick: once per instance (move + start tick); SIG_SPIN pulses.
 * @param {Fighter} att */
function ready(att) {
  const id = /** @type {MoveId} */ (att.move), m = MOVES[id], key = `${id}#${att.moveSeq}`;
  let rec = insts.get(att);
  if (!rec || rec.key !== key) { rec = { key, hits: 0 }; insts.set(att, rec); }
  return { rec, ok: m.hits ? rec.hits < m.hits && (att.mt - m.startup) % (m.every ?? 1) === 0 : rec.hits < 1 };
}

/** Grab outcome on a target: "grab" | "tech" | null. @param {Fighter} def @param {boolean} cmd */
function grabKind(def, cmd) {
  // a strike active on this tick beats the grab; stances/casts (no hitbox) don't. Two grabs on the same tick both whiff.
  if (def.y > 0 || (isActive(def) && hitbox(def))) return null;
  const inMove = (def.state === "attack" || def.state === "ult");
  if (isBlocking(def) || def.state === "blockstun" || def.state === "crushed" || inMove) return "grab";
  if (def.state === "idle" || def.state === "walk") return cmd ? "grab" : "tech";
  return null;
}

/** @param {Fighter} att @param {Fighter} def @param {number} _tick @returns {{ id: MoveId, kind: "strike"|"grab"|"tech"|"counter", rec: { key: string, hits: number } }|null} */
function candidate(att, def, _tick) {
  const hb = hitbox(att);
  if (!hb || !hurtable(def) || !overlaps(hb, hurtbox(def))) return null;
  const id = /** @type {MoveId} */ (att.move), m = MOVES[id];
  const r = ready(att);
  if (!r.ok) return null;
  if (m.kind === "grab" || m.unblockable) { const k = grabKind(def, id !== "GRAB"); return k ? { id, kind: k, rec: r.rec } : null; }
  if (def.move === "SIG_COUNTER" && isActive(def)) return { id, kind: "counter", rec: r.rec };
  return { id, kind: "strike", rec: r.rec };
}

/** @param {Fighter} att @param {Fighter} def @param {{ id: MoveId, kind: string, rec: { hits: number } }} c @param {number} tick @returns {HitEvent[]} */
function land(att, def, c, tick) {
  c.rec.hits++;
  const { id } = c, dir = /** @type {1|-1} */ (sgn(def.x - att.x, att.facing));
  if (c.kind === "counter") {
    applyDamage(att, 120); hurt(att, { knockdown: true, dir: /** @type {1|-1} */ (-dir) }); def.connected = true;
    return [ev(def, att, "SIG_COUNTER", "counter", 120, 120)];
  }
  if (c.kind === "tech") { // push TECH_PUSH apart in total; whatever a wall eats goes to the other side
    const lim = (/** @type {number} */ v) => Math.max(-STAGE_HALF, Math.min(STAGE_HALF, v));
    const gap0 = Math.abs(def.x - att.x);
    att.x = lim(att.x - dir * TECH_PUSH / 2); def.x = lim(def.x + dir * TECH_PUSH / 2);
    const short = gap0 + TECH_PUSH - Math.abs(def.x - att.x);
    if (short > EPS) { if (Math.abs(def.x) >= STAGE_HALF) att.x = lim(att.x - dir * short); else def.x = lim(def.x + dir * short); }
    blockHit(att, TECH_STUN); att.state = "tech"; blockHit(def, TECH_STUN); def.state = "tech";
    return [ev(att, def, id, "tech", 0, 0)];
  }
  return applyHit(att, def, id, tick);
}

/** Resolve both directions for this tick (call after stepping both fighters). @param {Fighter} a @param {Fighter} b @param {number} tick @returns {HitEvent[]} */
export function resolve(a, b, tick) {
  for (const f of [a, b]) if (actionable(f)) { f.combo = 0; f.juggle = 0; f.wallUsed = false; }
  const ca = candidate(a, b, tick), cb = candidate(b, a, tick);
  /** @type {HitEvent[]} */
  const out = [];
  if (ca && cb && ca.kind === "strike" && cb.kind === "strike") {
    const sa = MOVES[ca.id].startup, sb = MOVES[cb.id].startup;
    if (sa === sb) { out.push(...land(a, b, ca, tick), ...land(b, a, cb, tick), ev(a, b, ca.id, "trade", 0, 0)); }
    else if (sa < sb) out.push(...land(a, b, ca, tick));
    else out.push(...land(b, a, cb, tick));
    return out;
  }
  if (ca) out.push(...land(a, b, ca, tick));
  if (cb) out.push(...land(b, a, cb, tick));
  return out;
}
