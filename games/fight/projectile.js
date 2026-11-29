// @ts-check
// Bonk Brawl signature projectiles (docs/34 §5.3): one per owner, 6 m/s along the owner's facing at chest height.
// The server spawns one when a SIG_PROJ reaches its first active tick. Hits go through hit.js applyHit.

import { PROJ_SPEED, TICK } from "./moves.js";
import { PUSH_W, STAGE_HALF } from "./fighter.js";
import { applyHit, hurtable, hurtbox, overlaps } from "./hit.js";

export const PROJ_Y = 0.6;    // R16: a jump clears it for most of its arc
export const PROJ_HALF = 0.15; // half width and half height of the prop

/** @typedef {{ x: number, y: number, dir: 1|-1, owner: string, born: number }} Projectile
 * @typedef {import("./fighter.js").Fighter} Fighter
 * @typedef {import("./hit.js").HitEvent} HitEvent */

/** @param {Projectile[]} list @param {Fighter} owner @param {number} tick @returns {Projectile|null} null while the owner's is still alive */
export function spawn(list, owner, tick) {
  if (list.some((p) => p.owner === owner.id)) return null;
  const p = { x: owner.x + owner.facing * PUSH_W / 2, y: PROJ_Y, dir: owner.facing, owner: owner.id, born: tick };
  list.push(p);
  return p;
}

/** Advance all projectiles one tick: move, cancel opposing pairs, hit / get blocked, leave the stage. Mutates `list`.
 * @param {Projectile[]} list @param {Fighter[]} fighters @param {number} tick @returns {HitEvent[]} */
export function stepProjectiles(list, fighters, tick) {
  /** @type {HitEvent[]} */
  const out = [];
  const prev = new Map(list.map((p) => [p, p.x]));
  for (const p of list) p.x += p.dir * PROJ_SPEED * TICK;
  const dead = new Set();
  for (const p of list) for (const q of list) {
    if (p === q || p.dir === q.dir || p.owner === q.owner || dead.has(p) || dead.has(q) || p.owner > q.owner) continue;
    const before = /** @type {number} */ (prev.get(p)) - /** @type {number} */ (prev.get(q)), now = p.x - q.x;
    if (Math.abs(now) <= 2 * PROJ_HALF || before * now < 0) { dead.add(p); dead.add(q); }
  }
  for (const p of list) {
    if (dead.has(p)) continue;
    if (Math.abs(p.x) > STAGE_HALF) { dead.add(p); continue; }
    const owner = fighters.find((f) => f.id === p.owner);
    if (!owner) { dead.add(p); continue; }
    const box = { x0: p.x - PROJ_HALF, x1: p.x + PROJ_HALF, y0: p.y - PROJ_HALF, y1: p.y + PROJ_HALF };
    for (const f of fighters) {
      if (f === owner || !hurtable(f) || !overlaps(box, hurtbox(f))) continue;
      out.push(...applyHit(owner, f, "SIG_PROJ", tick, { pushback: false, connect: false, dir: p.dir })); dead.add(p); break;
    }
  }
  for (let i = list.length - 1; i >= 0; i--) if (dead.has(list[i])) list.splice(i, 1);
  return out;
}
