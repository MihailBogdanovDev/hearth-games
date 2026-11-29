// @ts-check
// Sofa Speedway street items (docs/29 §4). Pure: a world of item boxes (rows across the road, 3 s respawn), oil puddles and
// flying paint bombs / drones, stepped on dt. Racers are { id, kart, pos, out? } (pos = 1-based place, out = finished or
// ghosting); effects write kart.spin / shield / splat / item / boost and a speed cap (`slowOf`) that the server never lets
// bring a kart to a stop: every cap is ≥ FLOOR_V, a kart already slower is untouched, and nothing ever targets the user.
// Events carry kart ids: item {id, kind} (pickup), use {id, kind}, hit {id, kind, by, blocked?}, boost {id, src}.
// Family content: no weapons, no damage — a hit costs about a second.

import { pointAt, surfaceZ, widthAt } from "./track.js";
import { addBoost, BOOST_T, HEIGHT_GAP } from "./kart.js";

// --- docs/29 §4 numbers -----------------------------------------------------------------------------------------
export const ITEM_KINDS = ["nitro", "oil", "boombox", "paint", "drone", "shield"];
export const ITEM_RESPAWN = 3;                                   // s until a picked-up box is back
export const OIL_SPIN = 1.0, OIL_FACTOR = 0.4;                   // oil: spin-out 1.0 s, speed ×0.4
export const BOOMBOX_R = 8, BOOMBOX_T = 0.8, BOOMBOX_FACTOR = 0.6; // boombox: 8 m pulse, ×0.6 for 0.8 s
export const PAINT_AHEAD = 25, PAINT_R = 3, PAINT_SPLAT = 2, PAINT_T = 0.5, PAINT_FACTOR = 0.8; // paint bomb
export const DRONE_SPIN = 0.8, DRONE_MAX_T = 6;                  // drone: spin-out 0.8 s, 6 s max flight
export const TURRET_SPIN = 0.5, TURRET_FACTOR = 0.7, TURRET_T = 0.6; // rally turret: wobble 0.5 s, speed x0.7 for 0.6 s
export const SHIELD_T = 6;                                       // hoodie shield: blocks one hit, 6 s
/** Catch-up odds by q = (pos-1)/(N-1): [upper bound of q, [kind, weight][]] (docs/29 §4). */
export const ODDS = /** @type {[number, [string, number][]][]} */ ([
  [0.25, [["nitro", 30], ["oil", 35], ["shield", 25], ["boombox", 10]]],
  [0.6, ITEM_KINDS.map((k) => [k, 100 / 6])],
  [Infinity, [["nitro", 25], ["drone", 30], ["boombox", 20], ["paint", 15], ["shield", 10]]],
]);
// --- feel constants (starting values for play-test tuning) -------------------------------------------------------
export const FLOOR_V = 6;                                        // a hit never slows a kart below this (m/s), plan Review Focus 4
export const ROW_PITCH = 2.8;                                   // box pitch of a row with its own count
export const BOX_COUNT = 4, BOX_R = 2.2, BOX_LIFT = 0.8;         // boxes per row, pick-up reach (m), hover height (m)
export const OIL_R = 2, OIL_LIFE = 15, OIL_AHEAD = 8, OIL_BEHIND = 3, OIL_IMMUNE = 1.5, MAX_HAZARDS = 10;
export const PAINT_FLIGHT = 0.8, PAINT_DROP_BEHIND = 4, PAINT_DROP_FLIGHT = 0.3, PAINT_ARC = 4;
export const DRONE_SPEED = 45, DRONE_R = 1.8, DRONE_LIFT = 0.8;
const SLOW_RATE = 8;                                             // 1/s: how fast a kart eases down to its cap

/** @typedef {import('./kart.js').Kart} Kart */
/** @typedef {import('./track.js').Track} Track */
/** @typedef {{ id: string, kart: Kart, pos: number, out?: boolean }} Racer */
/** @typedef {{ t: string, id?: string, kind?: string, by?: string, src?: string, blocked?: boolean }} ItemEvent */
/** @typedef {{ i: number, s: number, lateral: number, x: number, y: number, z: number, up: boolean, t: number }} Box */
/** @typedef {{ id: number, kind: "oil", owner: string, x: number, y: number, z: number, life: number }} Hazard */
/** @typedef {{ id: number, kind: "paint" | "drone", owner: string, x: number, y: number, z: number, t: number, T: number,
 *   sx: number, sy: number, sz: number, tx: number, ty: number, tz?: number, target: string | null }} Projectile */
/** @typedef {{ enabled: boolean, track: Track, boxes: Box[], hazards: Hazard[], projectiles: Projectile[], nextId: number }} ItemWorld */

/** A speed cap in force on a kart (never below FLOOR_V) and a short immunity to puddles, per kart object. */
const fx = /** @type {WeakMap<Kart, { cap: number, t: number, imm: number }>} */ (new WeakMap());

/** The slow-down on a kart, or null. @param {Kart} k @returns {{ cap: number, t: number } | null} */
export function slowOf(k) {
  const f = fx.get(k);
  return f && f.t > 0 ? { cap: f.cap, t: f.t } : null;
}

/** Forget a kart's speed cap and puddle immunity (respawn / back on the grid). @param {Kart} k */
export function clearFx(k) { fx.delete(k); }

const dist2 = (/** @type {{ x: number, y: number }} */ a, /** @type {{ x: number, y: number }} */ b) => Math.hypot(a.x - b.x, a.y - b.y);

/** q ∈ [0, 1] from a 1-based place of n karts: 0 = leading, 1 = last. @param {number} pos @param {number} n */
export const raceQ = (pos, n) => (n <= 1 ? 0 : Math.max(0, Math.min(1, (pos - 1) / (n - 1))));

/** The catch-up table for q. @param {number} q @returns {[string, number][]} */
export function oddsFor(q) {
  return (ODDS.find(([hi]) => q < hi) ?? ODDS[ODDS.length - 1])[1];
}

/** Roll an item for race position q. @param {number} q @param {() => number} rng */
export function rollItem(q, rng) {
  const table = oddsFor(q), total = table.reduce((a, [, w]) => a + w, 0);
  let r = rng() * total;
  for (const [kind, w] of table) { if ((r -= w) < 0) return kind; }
  return table[table.length - 1][0];
}

/** A fresh world: a row of BOX_COUNT boxes across the road at every item row. `enabled: false` = items off (no boxes).
 * @param {Track} track @param {{ enabled?: boolean }} [opts] @returns {ItemWorld} */
export function createItems(track, { enabled = true } = {}) {
  /** @type {Box[]} */ const boxes = [];
  if (enabled) {
    for (const row of track.itemRows) for (let k = 0, n = row.count ?? BOX_COUNT; k < n; k++) {
      // a row with its own count (docs: research §1.3, 5 across) keeps a 2.8 m pitch inside the road; old rows split the width
      const gap = row.count ? Math.min(ROW_PITCH, (widthAt(track, row.s) - 3) / (n - 1)) : track.width / BOX_COUNT;
      const lateral = (k - (n - 1) / 2) * gap, p = pointAt(track, row.s, lateral);
      boxes.push({ i: boxes.length, s: row.s, lateral, x: p.x, y: p.y, z: surfaceZ(track, { s: row.s, lateral }) + BOX_LIFT, up: true, t: 0 });
    }
  }
  return { enabled, track, boxes, hazards: [], projectiles: [], nextId: 1 };
}

/** The public shape for getState (state-contract items). @param {ItemWorld} w */
export function snapshot(w) {
  return {
    boxes: w.boxes.map((b) => ({ i: b.i, x: b.x, y: b.y, z: b.z, up: b.up })),
    hazards: w.hazards.map((h) => ({ id: h.id, kind: h.kind, x: h.x, y: h.y, z: h.z })),
    projectiles: w.projectiles.map((p) => ({ id: p.id, kind: p.kind, x: p.x, y: p.y, z: p.z })),
  };
}

/** For a bot: the lateral of the up box nearest `lateral` in the closest row within `ahead` m in front of `s`, else null.
 * @param {ItemWorld} w @param {Track} track @param {number} s @param {number} lateral @param {number} ahead */
export function boxLateralAhead(w, track, s, lateral, ahead) {
  const L = track.length, d = (/** @type {Box} */ b) => (((b.s - s) % L) + L) % L;
  let best = null, bd = Infinity;
  for (const b of w.boxes) {
    if (!b.up) continue;
    const bdist = d(b);
    if (bdist > ahead) continue;
    if (bdist < bd - 0.01 || (Math.abs(bdist - bd) <= 0.01 && best && Math.abs(b.lateral - lateral) < Math.abs(best.lateral - lateral))) { best = b; bd = bdist; }
  }
  return best ? best.lateral : null;
}

/** Ease a kart down to f × its current speed, never below FLOOR_V, for t seconds (stacked caps keep the lower cap).
 * @param {Kart} k @param {number} factor @param {number} t */
function slow(k, factor, t) {
  const cap = Math.max(factor * Math.hypot(k.v, k.lat), FLOOR_V), cur = fx.get(k);
  if (cur && cur.t > 0) { cur.cap = Math.min(cur.cap, cap); cur.t = Math.max(cur.t, t); }
  else fx.set(k, { cap, t, imm: cur?.imm ?? 0 });
}

/** @param {Kart} k @param {number} secs */
function spinOut(k, secs) {
  k.spin = Math.max(k.spin, secs); k.boost = 0; k.drift = 0; k.driftT = 0; k.driftTier = 0;
}

/** A hit on `victim` by `by`: the shield eats it, otherwise `effect` runs. @param {Racer} victim @param {string} kind
 * @param {string} by @param {ItemEvent[]} ev @param {() => void} effect */
function hit(victim, kind, by, ev, effect) {
  if (victim.kart.shield > 0) {
    victim.kart.shield = 0;
    ev.push({ t: "hit", id: victim.id, kind, by, blocked: true });
    return;
  }
  effect();
  ev.push({ t: "hit", id: victim.id, kind, by });
}

/** @param {Racer} v @param {number} spin @param {number} factor */
const spinHit = (v, spin, factor) => () => {
  spinOut(v.kart, spin); slow(v.kart, factor, spin);
  const f = fx.get(v.kart); if (f) f.imm = OIL_IMMUNE;
};

/** Use the held item of racer `userId`. A tap throws (Oil goes 8 m ahead, Paint 25 m ahead); `drop: true` (ITEM held)
 * drops Oil / Paint behind. Returns the events; a Drone with nobody ahead does nothing and the item is kept.
 * @param {ItemWorld} w @param {Racer[]} racers @param {string} userId @param {{ drop?: boolean }} [opts] @returns {ItemEvent[]} */
export function useItem(w, racers, userId, { drop = false } = {}) {
  const me = racers.find((r) => r.id === userId);
  if (!w.enabled || !me || me.out || !me.kart.item) return [];
  const k = me.kart, kind = me.kart.item, track = w.track;
  /** @type {ItemEvent[]} */ const ev = [];
  const others = racers.filter((r) => r.id !== userId && !r.out);
  const used = () => { k.item = null; ev.unshift({ t: "use", id: userId, kind }); };
  const lat = Math.max(-track.width / 2 + 1, Math.min(track.width / 2 - 1, k.lateral));
  if (kind === "nitro") { used(); addBoost(k, "nitro", BOOST_T.nitro); ev.push({ t: "boost", id: userId, src: "nitro" }); }
  else if (kind === "shield") { used(); k.shield = SHIELD_T; }
  else if (kind === "oil") {
    used();
    const s = k.s + (drop ? -OIL_BEHIND : OIL_AHEAD), p = pointAt(track, s, lat);
    w.hazards.push({ id: w.nextId++, kind: "oil", owner: userId, x: p.x, y: p.y, z: surfaceZ(track, { s, lateral: lat }), life: OIL_LIFE });
    if (w.hazards.length > MAX_HAZARDS) w.hazards.shift();
  } else if (kind === "boombox") {
    used();
    for (const r of others) {
      if (dist2(r.kart, k) > BOOMBOX_R || Math.abs(r.kart.z - k.z) > 2 * HEIGHT_GAP) continue;
      hit(r, "boombox", userId, ev, () => slow(r.kart, BOOMBOX_FACTOR, BOOMBOX_T));
    }
  } else if (kind === "paint") {
    used();
    const s = k.s + (drop ? -PAINT_DROP_BEHIND : PAINT_AHEAD), p = pointAt(track, s, lat);
    w.projectiles.push({ id: w.nextId++, kind: "paint", owner: userId, x: k.x, y: k.y, z: k.z + 1, t: 0, T: drop ? PAINT_DROP_FLIGHT : PAINT_FLIGHT,
      sx: k.x, sy: k.y, sz: k.z + 1, tx: p.x, ty: p.y, tz: surfaceZ(track, { s, lateral: lat }), target: null });
  } else if (kind === "drone") {
    // the nearest live kart ahead in race order (finished / ghost karts are skipped, so it isn't strictly pos - 1)
    const ahead = others.filter((r) => r.pos < me.pos).sort((a, b) => b.pos - a.pos)[0];
    if (!ahead) return []; // nobody ahead: it does nothing (the item stays)
    used();
    w.projectiles.push({ id: w.nextId++, kind: "drone", owner: userId, x: k.x, y: k.y, z: k.z + DRONE_LIFT, t: 0, T: DRONE_MAX_T,
      sx: k.x, sy: k.y, sz: k.z, tx: ahead.kart.x, ty: ahead.kart.y, target: ahead.id });
  }
  return ev;
}

/** Advance the world by dt: timers, box pickup and respawn, puddles, flying items, speed caps.
 * @param {ItemWorld} w @param {Racer[]} racers @param {number} dt @param {() => number} [rng] @returns {ItemEvent[]} */
export function step(w, racers, dt, rng = Math.random) {
  /** @type {ItemEvent[]} */ const ev = [];
  for (const r of racers) {
    const k = r.kart;
    k.spin = Math.max(0, k.spin - dt); k.shield = Math.max(0, k.shield - dt); k.splat = Math.max(0, k.splat - dt);
  }
  if (!w.enabled) { easeDown(racers, dt); return ev; }

  for (const b of w.boxes) {
    if (!b.up) { b.t -= dt; if (b.t <= 0) b.up = true; continue; }
    for (const r of racers) {
      const k = r.kart;
      if (r.out || k.item || k.air || Math.abs(k.z - (b.z - BOX_LIFT)) > HEIGHT_GAP || dist2(k, b) > BOX_R) continue;
      b.up = false; b.t = ITEM_RESPAWN;
      k.item = rollItem(raceQ(r.pos, racers.length), rng);
      ev.push({ t: "item", id: r.id, kind: k.item });
      break;
    }
  }

  for (let i = w.hazards.length - 1; i >= 0; i--) {
    const h = w.hazards[i];
    h.life -= dt;
    let used = h.life <= 0;
    for (const r of used ? [] : racers) {
      const k = r.kart, f = fx.get(k);
      if (r.id === h.owner || r.out || k.air || (f && f.imm > 0) || Math.abs(k.z - h.z) > HEIGHT_GAP || dist2(k, h) > OIL_R) continue;
      hit(r, "oil", h.owner, ev, spinHit(r, OIL_SPIN, OIL_FACTOR));
      used = true; break;
    }
    if (used) w.hazards.splice(i, 1);
  }

  for (let i = w.projectiles.length - 1; i >= 0; i--) {
    const p = w.projectiles[i];
    p.t += dt;
    let done = false;
    if (p.kind === "paint") {
      const f = Math.min(1, p.t / p.T);
      p.x = p.sx + (p.tx - p.sx) * f; p.y = p.sy + (p.ty - p.sy) * f;
      p.z = p.sz + PAINT_ARC * 4 * f * (1 - f);
      if (f >= 1) {
        for (const r of racers) {
          if (r.id === p.owner || r.out || r.kart.air || Math.abs(r.kart.z - (p.tz ?? r.kart.z)) > HEIGHT_GAP || dist2(r.kart, { x: p.tx, y: p.ty }) > PAINT_R) continue;
          hit(r, "paint", p.owner, ev, () => { r.kart.splat = PAINT_SPLAT; slow(r.kart, PAINT_FACTOR, PAINT_T); });
        }
        done = true;
      }
    } else {
      const tgt = racers.find((r) => r.id === p.target);
      if (!tgt || tgt.out || p.t >= p.T) done = true;
      else {
        const dx = tgt.kart.x - p.x, dy = tgt.kart.y - p.y, d = Math.hypot(dx, dy), step = DRONE_SPEED * dt;
        if (d <= DRONE_R + step) {
          hit(tgt, "drone", p.owner, ev, spinHit(tgt, DRONE_SPIN, OIL_FACTOR));
          done = true;
        } else { p.x += (dx / d) * step; p.y += (dy / d) * step; p.z = tgt.kart.z + DRONE_LIFT; }
      }
    }
    if (done) w.projectiles.splice(i, 1);
  }

  easeDown(racers, dt);
  return ev;
}

/** Speed caps ease a kart down, never below the floor (also with items off: turret hits use them). @param {Racer[]} racers @param {number} dt */
function easeDown(racers, dt) {
  for (const r of racers) {
    const k = r.kart, f = fx.get(k);
    if (!f) continue;
    f.imm = Math.max(0, f.imm - dt);
    if (f.t > 0) {
      f.t -= dt;
      const total = Math.hypot(k.v, k.lat);
      if (total > f.cap) { const m = Math.max(f.cap / total, Math.exp(-SLOW_RATE * dt)); k.v *= m; k.lat *= m; }
    }
    if (f.t <= 0 && f.imm <= 0) fx.delete(k);
  }
}

/** Co-Driver Rally turret hit (rally.js): a short wobble and slow-down, never a spin-out; a shield eats it like any other hit.
 * @param {Racer} victim @param {string} by @returns {ItemEvent[]} */
export function turretHit(victim, by) {
  /** @type {ItemEvent[]} */ const ev = [];
  hit(victim, "turret", by, ev, () => { victim.kart.spin = Math.max(victim.kart.spin, TURRET_SPIN); slow(victim.kart, TURRET_FACTOR, TURRET_T); });
  return ev;
}
