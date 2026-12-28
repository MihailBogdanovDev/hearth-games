// @ts-check
// Bonk Brawl bots (docs/34 §6). A bot acts ONLY through the phone path: it returns the same intent a phone would send
// (`press` / `block` / `stick`) and sees only a snapshot that is VIEW_LAG ticks old. On top of that lag it reacts to anything the
// opponent does only `react` ticks after it showed up on that view (`po` below = the opponent as of `react` views ago), so a move can
// never be answered before its startup tick is on the view. Every decision is a weighted pick from a per-range utility table
// (far / mid / close / defending / waking up) multiplied by the animal's personality, sampled every 3-6 ticks.

import { movesOf } from "./moves.js";

export const VIEW_LAG = 4;
/** @typedef {"easy"|"normal"|"hard"} LevelName */
/** react = ticks before it answers something new; block = chance it guards a seen attack; antiAir / punish = chance per jump / per blocked ender;
 * jumpP / jumpR = against a jump habit (R37 / R39): the punish chance after one blocked hit, and the pre-emptive guard range in m */
export const LEVELS = Object.freeze({
  easy: Object.freeze({ react: 15, block: 0.35, antiAir: 0.1, punish: 0, jumpP: 0.25, jumpR: 1.8 }),
  normal: Object.freeze({ react: 10, block: 0.6, antiAir: 0.35, punish: 0.3, jumpP: 1, jumpR: 2.6 }),
  hard: Object.freeze({ react: 7, block: 0.8, antiAir: 0.6, punish: 0.7, jumpP: 1, jumpR: 2.6 }),
});
/** a bot leading by more than `lead` (of full HP) guards `blockDrop` less often */
export const RUBBER = Object.freeze({ lead: 0.4, blockDrop: 0.15 });

const PUSH = 0.6; // = fighter.js HIT_W: a strike lands when centre distance <= PUSH + reach
/** ticks every bot books for the "proj" action, thrower or not: a thrown special's 12 + 2 + 16 */
const PROJ_TICKS = 30;
const ENDERS = new Set(["L3", "SWEEP", "RUSH"]); // -11 / -8 / -8 on block (L3 per R37): the ones a bot can punish, and every risky special
/** the three special slots */
const SPECIALS = new Set(["S_OWN", "S_FWD", "S_UP"]);
/** the act that presses each of them */
const ACT_SLOT = /** @type {const} */ ({ sig: "S_OWN", rush: "S_FWD", rising: "S_UP" });
/** After two landed punches: the chance, by personality, of ending with a sure special */
export const ENDER_P = /** @type {Record<string, number>} */ ({ rushdown: 0.8 });
const STUNNED = new Set(["hitstun", "knockdown", "crushed", "tech", "ult", "ko", "getup"]);
const FREE = new Set(["idle", "walk", "land", "air"]);

/** @typedef {{ press?: { button: "punch"|"heavy"|"special"|"ult", dx: number, dy: number }, block?: boolean, stick?: { x: number, y: number } }} Intent
 * @typedef {{ x: number, y?: number, facing?: number, state: string, move?: string|null, mt?: number, hpPct?: number, guard?: number, seq?: number,
 *   meter?: number, ls?: boolean, air?: boolean, reach?: number, char?: string }} SeenFighter
 * @typedef {{ tick?: number, me: SeenFighter, opp: SeenFighter, proj?: { x: number, dir: number, mine: boolean }[] }} View
 * @typedef {{ persona: string, level: LevelName, cfg: { react: number, block: number, antiAir: number, punish: number, jumpP: number, jumpR: number }, rng: () => number, rr: () => number,
 *   react: number, ring: { t: number, opp: SeenFighter }[], q: Intent[], nextAt: number, busy: number, guardUntil: number, seenSeq: number, epiAt: number, guardOn: boolean,
 *   aaOn: boolean, punishSeq: number, shoveSeq: number, chainSeq: number, wakeOn: boolean, ultAt: number, blkGuard: number, blkHits: number, blkRolled: boolean, blkOn: boolean, jumps: number[], poAir: boolean, enderSeq: number }} Bot */

/** @param {number} a */
function mulberry(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** @param {string} persona @param {LevelName|string} level @param {() => number} rng @returns {Bot} */
export function createBot(persona, level, rng) {
  const name = /** @type {LevelName} */ (Object.hasOwn(LEVELS, level) ? level : "normal"), cfg = LEVELS[name];
  const rr = mulberry(Math.floor(rng() * 2147483647)); // reaction rolls have their own stream: what the bot sees never shifts its other choices
  return { persona, level: name, cfg, rng, rr, react: cfg.react, ring: [], q: [], nextAt: 0, busy: 0, guardUntil: -1, seenSeq: -1, epiAt: -99, guardOn: false, aaOn: false, punishSeq: -1, shoveSeq: -1, chainSeq: -1, wakeOn: false, ultAt: -99, blkGuard: 100, blkHits: 0, blkRolled: false, blkOn: false, jumps: [], poAir: false, enderSeq: -1 };
}

/** @typedef {ReturnType<typeof movesOf>} Table */
/** What a bot reads off a move's table: `max` how far it gets (reach + travel); `grab` cannot be blocked; `sure` comes out fast enough to follow two punches
 * and can be blocked; `risky` leaves him at least 6 ticks behind when blocked.
 * @param {Table[keyof Table]} m @returns {{ max: number, grab: boolean, sure: boolean, risky: boolean }} */
export function useOf(m) {
  const grab = !!m.unblockable, after = m.active + (typeof m.recovery === "number" ? m.recovery : 0);
  return { max: m.reach + (m.travel ?? 0), grab, sure: !grab && m.startup <= 10, risky: !grab && after - m.blockstun >= 6 };
}
/** @param {Table} mv @param {keyof Table} id */
const total = (mv, id) => { const m = mv[id]; return m.startup + m.active + (typeof m.recovery === "number" ? m.recovery : 8); };
/** @param {number} n */
const wait = (n) => Array.from({ length: n }, () => /** @type {Intent} */ ({}));
/** @param {number} x @param {number} n */
const walk = (x, n) => Array.from({ length: n }, () => /** @type {Intent} */ ({ stick: { x, y: 0 } }));
/** @param {"punch"|"heavy"|"special"|"ult"} button @param {number} [dx] @param {number} [dy] @param {boolean} [block] @returns {Intent} */
const pr = (button, dx = 0, dy = 0, block = false) => ({ press: { button, dx, dy }, ...(block ? { block: true } : {}) });

// ---- utility tables: base weight per action and range, times the personality's multiplier for that action ----
/** R36: the range inside which a bot guards pre-emptively, and the odds per episode (R37: 0.9 -> 0.5, a blocked string is now punished instead). */
const NEAR = 1.5, NEAR_P = 0.5;
/** R37: a jump habit = JUMPY.n jumps seen (on the reaction-delayed view) within JUMPY.win ticks. Against it the pre-emptive guard reaches the level's jumpR and
 * a single blocked hit is enough to hold a punish (an uppercut in reach, else heavy / sweep), at the level's jumpP (R39): a jump-in lands faster than any reaction. */
const JUMPY = Object.freeze({ n: 3, win: 120 });
/** R37: blocked hits in one blockstun stretch before a bot (at its level's punish chance) holds a punish for its first free tick */
const BLK_N = 3;
/** R42: a grab's weight on a grounded opponent that is neither in a move, blockstun nor crushed (a held BLOCK is not on the TV, so a standing
 * opponent may or may not be guarding: grab or tech, a mixup). Against a jump habit it is the old 0.12 (a landing jumper is gone before the grab). */
const IDLE_GRAB = 1, IDLE_GRAB_JUMPY = 0.12;
/** @type {Record<string, Record<string, number>>} */
export const BASE = {
  far: { walk: 4, dash: 2, rush: 0.593, proj: 1, jump: 0.741, guard: 0.4, wait: 0.6 },
  mid: { walk: 3, heavy: 2, sweep: 1.4, rush: 1.2, sig: 1, jump: 0.9, back: 1.08, guard: 2.5, dash: 0.5, string: 0.6 },
  close: { string: 1.2, grab: 7, heavy: 1.6, up: 0.5, sig: 1, back: 0.8, guard: 5, sweep: 0.675 },
  defend: { guard: 3, up: 1.007, grab: 0.71, back: 0.8, string: 0.8, wait: 0.4, hop: 0.24 },
  guarded: { guard: 5, grab: 1, up: 0.8, hop: 0.3 },
  wake: { guard: 3, rising: 0.675, string: 1, back: 0.59, grab: 0.5 },
};
/** @type {Record<string, Record<string, number>>} */
export const PERSONA = {
  rushdown: { dash: 2, string: 1.5, rush: 2.55, walk: 2.21, guard: 0.6, back: 0.85, grab: 0.6, hop: 0.59, heavy: 0.59, sig: 3.5, proj: 0, up: 0.6, jump: 1.7, sweep: 0.59, wait: 0.59, rising: 1.35 },
  zoner: { proj: 5, back: 2, wait: 3.4, walk: 1.19, string: 1.19, dash: 0.35, jump: 1.62, heavy: 1.7, sig: 0.796, up: 2.89, grab: 0.8 },
  grappler: { grab: 1.29, sig: 3.4, walk: 2.38, string: 0.41, rush: 0.8, guard: 1.7, heavy: 2.89, sweep: 1.7, proj: 1.0, wait: 0.59, hop: 1.259, up: 1.0, dash: 1.7, jump: 1 },
  allrounder: { proj: 1.5, hop: 1.7, heavy: 1.7, up: 0.59, rush: 0.35, grab: 1.7, string: 0.59, back: 0.59, jump: 0.59 },
  counter: { guard: 1.06, sig: 1.47, wait: 4.281, back: 2.025, walk: 0.8, grab: 1.3, dash: 0.29, heavy: 2.89, hop: 0.59, up: 2.89, rush: 0.59, proj: 2.295, string: 0.59, jump: 1.7, sweep: 1.7 },
  brawler: { heavy: 1.8, string: 0.82, sweep: 2.38, rush: 0.71, guard: 0.7, grab: 0.59, dash: 1.7, jump: 1.7, proj: 1, back: 0.59, walk: 1, wait: 0.59, rising: 0.741 },
};

/** Actions one personality has in a range where the others do not, on top of BASE (same scale, times its multiplier).
 * @type {Record<string, Record<string, Record<string, number>>>} */
export const EXTRA = {
  rushdown: { close: { rising: 0.5, rush: 0.6 }, mid: { sig: 1 }, defend: { rising: 0.4 } },
};

/** Weighted pick. @param {[string, number][]} opts @param {() => number} rng */
function pick(opts, rng) {
  let sum = 0; for (const o of opts) sum += o[1];
  let r = rng() * sum;
  for (const o of opts) if ((r -= o[1]) < 0) return o[0];
  return opts.length ? opts[opts.length - 1][0] : "wait";
}

/**
 * One decision on the offense side: a queue of per-tick intents (a dash is two flicks, a jump-in is a flick then an air press, ...).
 * @param {Bot} bot @param {string} act @param {number} dir toward the opponent @param {number} dist @param {number} rch @param {Table} mv its own move table
 * @returns {{ q: Intent[], busy: number }}
 */
function plan(bot, act, dir, dist, rch, mv) {
  const reach = (/** @type {keyof Table} */ id) => PUSH + mv[id].reach * rch + 0.12;
  // a special, its travel included. A grab that travels (DEATH ROLL) has to be in reach of a standing target on its last active tick: the travel done by then, no slack
  const gets = (/** @type {keyof Table} */ id) => {
    const m = mv[id];
    if (m.unblockable && m.travel) return PUSH + m.reach * rch + (m.travel * (m.startup + m.active - 1)) / (m.startup + m.active);
    return PUSH + useOf(m).max * rch + 0.12;
  };
  const n = 3 + ((bot.rng() * 4) | 0);
  switch (act) {
    case "walk": return { q: walk(dir, n), busy: 0 };
    case "back": return { q: walk(-dir, n), busy: 0 };
    case "wait": return { q: wait(n), busy: 0 };
    case "guard": return { q: Array.from({ length: 6 + n }, () => /** @type {Intent} */ ({ block: true })), busy: 0 };
    case "hop": return { q: [{ stick: { x: -dir, y: 0 } }, {}, { stick: { x: -dir, y: 0 } }, {}], busy: 12 }; // back-hop: invulnerable on its first ticks, 1.2 m out of a string
    case "dash": return { q: [{ stick: { x: dir, y: 0 } }, {}, { stick: { x: dir, y: 0 } }, {}], busy: 14 };
    case "jump": return { q: [{ stick: { x: dir, y: -1 } }, {}, {}, {}, {}, pr("heavy")], busy: 22 }; // forward jump, air kick
    case "rush": return dist <= gets("S_FWD") ? { q: [pr("special", dir, 0)], busy: total(mv, "S_FWD") } : { q: walk(dir, n), busy: 0 };
    case "heavy": return dist <= reach("H") ? { q: [pr("heavy")], busy: total(mv, "H") } : { q: walk(dir, n), busy: 0 };
    case "sweep": return dist <= reach("SWEEP") ? { q: [pr("heavy", 0, 1)], busy: total(mv, "SWEEP") } : { q: walk(dir, n), busy: 0 };
    case "up": return dist <= reach("UP") + 0.1 ? { q: [pr("heavy", 0, -1)], busy: total(mv, "UP") } : { q: walk(dir, n), busy: 0 };
    case "rising": return { q: [pr("special", 0, -1)], busy: total(mv, "S_UP") };
    case "grab": return dist <= reach("GRAB") ? { q: [pr("punch", 0, 0, true), {}], busy: total(mv, "GRAB") } : { q: walk(dir, n), busy: 0 };
    case "proj": return dist >= 1.4 ? { q: [pr("special")], busy: PROJ_TICKS } : { q: walk(-dir, n), busy: 0 };
    case "string": return dist <= reach("L3") + 0.05 ? { q: [pr("punch"), ...wait(3), pr("punch")], busy: total(mv, "L1") + total(mv, "L2") } : { q: walk(dir, n), busy: 0 };
    case "sig": {
      if (mv.S_OWN.proj) return dist >= 1.4 ? { q: [pr("special")], busy: PROJ_TICKS } : { q: walk(-dir, n), busy: 0 };
      if (mv.S_OWN.stance) return { q: [pr("special")], busy: total(mv, "S_OWN") };
      return dist <= gets("S_OWN") ? { q: [pr("special")], busy: total(mv, "S_OWN") } : { q: walk(dir, n), busy: 0 };
    }
    default: return { q: wait(n), busy: 0 };
  }
}

/** @param {Bot} bot @param {View} view @param {number} tick @returns {Intent} */
export function botIntent(bot, view, tick) {
  const vt = typeof view.tick === "number" ? view.tick : tick - VIEW_LAG;
  const last = bot.ring[bot.ring.length - 1];
  if (last && vt !== last.t + 1) { bot.ring.length = 0; bot.q.length = 0; bot.guardUntil = -1; bot.busy = 0; bot.nextAt = 0; bot.guardOn = false; bot.aaOn = false; bot.wakeOn = false; bot.jumps.length = 0; bot.poAir = false; } // a new round: forget
  bot.ring.push({ t: vt, opp: view.opp });
  if (bot.ring.length > bot.react + 1) bot.ring.shift();
  /** the opponent as it looked `react` views ago: everything it DOES (moves, jumps) is known only from here; null until the bot has seen that far back */
  const po = bot.ring.length > bot.react ? bot.ring[0].opp : null;
  const me = view.me, o = view.opp, cfg = bot.cfg;
  const mine = movesOf(me.char), theirs = movesOf((po ?? o).char); // each side's own move table (the shared one when the view names no animal)
  /** the opponent's state as the bot may act on it: the reaction-delayed view (nothing known yet = standing). Only his position (`o.x`) is read fresh. */
  const P = po ?? { state: "idle", move: null, mt: 0, seq: -1, air: false };
  // R37: count the jumps it has seen (reaction-delayed, like everything he does) for the jump-habit read
  const pAir = !!po && !!po.air;
  if (pAir && !bot.poAir) bot.jumps.push(tick);
  bot.poAir = pAir;
  while (bot.jumps.length && tick - bot.jumps[0] > JUMPY.win) bot.jumps.shift();
  const jumpy = bot.jumps.length >= JUMPY.n;
  const nearR = jumpy ? Math.max(NEAR, cfg.jumpR) : NEAR;
  const d = o.x - me.x, dist = Math.abs(d), dir = d !== 0 ? Math.sign(d) : me.facing || 1;
  const rch = me.reach ?? 1;
  const ahead = (me.hpPct ?? 100) - (o.hpPct ?? 100) > RUBBER.lead * 100;
  const blockP = Math.max(0, cfg.block - (ahead ? RUBBER.blockDrop : 0));

  /** @type {Intent} */ const it = { stick: { x: 0, y: 0 } };
  if (STUNNED.has(me.state) && me.state !== "getup") { bot.q.length = 0; bot.busy = 0; }

  // ---- defense: react to the delayed opponent ----
  const atk = !!po && (po.state === "attack" || po.state === "ult") && !!po.move;
  // an episode = a stretch of the opponent attacking; a bot rolls its block chance once per episode and, if it passes, guards for all of it
  if (atk) { if (!bot.guardOn && tick - bot.epiAt > 14) bot.guardOn = bot.rr() < blockP; if (bot.guardOn) bot.guardUntil = tick + 8; bot.epiAt = tick; }
  else if (tick - bot.epiAt > 14) bot.guardOn = false;
  // R36 (strings are true combos, and a 3-tick jab is faster than any reaction): a bot with a foe inside NEAR (the level's jumpR against a jump habit) keeps its guard up, rolled like an episode
  if (!atk && dist < nearR && !bot.guardOn && tick - bot.epiAt > 14 && FREE.has(me.state) && bot.rr() < NEAR_P) { bot.guardOn = true; bot.epiAt = tick; }
  if (!atk && bot.guardOn && dist < nearR) bot.guardUntil = tick + 4;
  if (STUNNED.has(me.state)) { bot.guardOn = false; bot.epiAt = -99; }
  // once guarding, it stays up while the opponent's strike is still coming (as of the delayed view) or a hit is being blocked; recovery is the opening
  const coming = P.state === "attack" && !!P.move && (P.mt ?? 0) < theirs[/** @type {keyof Table} */ (P.move)].startup + theirs[/** @type {keyof Table} */ (P.move)].active;
  if (bot.guardUntil >= tick && coming) bot.guardUntil = tick + 3;
  if (me.state === "blockstun") bot.guardUntil = Math.max(bot.guardUntil, tick + 2);
  else if ((P.state === "idle" || P.state === "walk" || P.state === "land") && !P.air && !(bot.guardOn && dist < nearR)) bot.guardUntil = -1; // he is open and standing (as the delayed view shows): stop guarding, go get him
  if (po && po.air && !bot.aaOn && dist < 2.2) { // a jump-in showed up: anti-air with the uppercut, else guard it
    bot.aaOn = true;
    if (bot.rr() < cfg.antiAir && dist <= PUSH + mine.UP.reach * rch + 0.5 && FREE.has(me.state)) { bot.q = [pr("heavy", 0, -1)]; bot.busy = tick + total(mine, "UP"); }
    else if (bot.rr() < blockP) bot.guardUntil = tick + 10;
  } else if (po && !po.air) bot.aaOn = false;
  // punish a blocked -6 / -8 ender (grab: it is in recovery, and a grab connects there)
  const ender = !!P.move && (ENDERS.has(P.move) || (SPECIALS.has(P.move) && useOf(theirs[/** @type {keyof Table} */ (P.move)]).risky));
  if (me.state === "blockstun" && P.state === "attack" && P.move && ender && (P.mt ?? 0) >= theirs[/** @type {keyof Table} */ (P.move)].startup + theirs[/** @type {keyof Table} */ (P.move)].active && P.seq !== bot.punishSeq) {
    bot.punishSeq = P.seq ?? -1;
    if (bot.rr() < cfg.punish && dist <= 1.3) { bot.q = [pr("punch", 0, 0, true), {}]; bot.busy = tick + total(mine, "GRAB"); bot.guardUntil = -1; }
  }
  // R37: it knows its own blockstun. It counts the hits it blocked in this stretch (its own guard drops, on its own view); once a string's worth (BLK_N) is in,
  // it rolls the level's punish chance once and, if that passes, holds a punish press (buffered) so it fires on its first free tick: a grab when the
  // attacker stands in grab reach, else the heavy / sweep with their longer reach. No reading of the opponent: only its own state and his position.
  let blkPress = /** @type {Intent|null} */ (null);
  if (me.state === "blockstun") {
    if ((me.guard ?? 100) < bot.blkGuard - 0.5) bot.blkHits++;
    bot.blkGuard = me.guard ?? 100;
    if (bot.blkHits >= (jumpy ? 1 : BLK_N) && !bot.blkRolled) { bot.blkRolled = true; bot.blkOn = bot.rr() < (jumpy ? cfg.jumpP : cfg.punish); }
    if (bot.blkOn) {
      const r = (/** @type {keyof Table} */ id) => PUSH + mine[id].reach * rch;
      blkPress = jumpy ? (dist <= r("UP") ? pr("heavy", 0, -1) : dist <= r("H") - 0.02 ? pr("heavy") : pr("heavy", 0, 1))
        : dist <= r("GRAB") - 0.02 ? pr("punch", 0, 0, true) : dist <= r("H") - 0.02 ? pr("heavy") : pr("heavy", 0, 1);
      bot.q.length = 0;
    }
  } else { bot.blkHits = 0; bot.blkRolled = false; bot.blkOn = false; bot.blkGuard = me.guard ?? 100; }
  // the shove: pressured in blockstun with half a meter, sometimes push the attacker away (stick forward, a fresh edge)
  if (me.state === "blockstun" && (me.meter ?? 0) >= 500 && P.seq !== bot.shoveSeq) {
    bot.shoveSeq = P.seq ?? -1;
    if (bot.rr() < 0.3 + ((me.guard ?? 100) < 50 ? 0.4 : 0)) { bot.q = [{ block: true }, { block: true, stick: { x: dir, y: 0 } }, { block: true, stick: { x: dir, y: 0 } }]; }
  }

  // ---- its second punch is out and the foe is in hitstun: a punch of the string has landed (the string is a true combo, so either one), and it may end with a sure special ----
  if (me.state === "attack" && me.move === "L2" && o.state === "hitstun" && me.seq !== bot.enderSeq) {
    bot.enderSeq = me.seq ?? -1;
    const sure = /** @type {const} */ (["S_OWN", "S_UP"]).filter((id) => useOf(mine[id]).sure && !mine[id].stance && !mine[id].proj);
    const p = ENDER_P[bot.persona] ?? 0; // no draw for a personality that never does it
    if (sure.length && p > 0 && bot.rng() < p) { const id = sure[(bot.rng() * sure.length) | 0]; bot.q = [pr("special", 0, id === "S_UP" ? -1 : 0)]; bot.busy = tick + total(mine, id); }
  }

  // ---- the ult: a full meter or a Last Stand charge, when it can reach ----
  const hasUlt = (me.meter ?? 0) >= 1000 || !!me.ls;
  if (hasUlt && FREE.has(me.state) && me.state !== "air" && tick - bot.ultAt > 12 && dist <= PUSH + mine.ULT.reach * rch - 0.2) {
    const open = !!P.state && ["hitstun", "blockstun", "crushed", "knockdown"].includes(P.state) || (P.state === "attack" && (P.mt ?? 0) >= (P.move ? theirs[/** @type {keyof Table} */ (P.move)].startup : 0));
    if (open || me.ls || bot.rng() < 0.15) { bot.ultAt = tick; bot.q = [pr("ult")]; bot.busy = tick + 8; }
  }

  // ---- offense: a weighted pick every 3-6 ticks ----
  if (!bot.q.length && tick >= bot.nextAt && tick >= bot.busy) {
    if (me.state === "getup") { if (!bot.wakeOn) { bot.wakeOn = true; choose("wake"); } } else bot.wakeOn = false;
    if (bot.guardUntil >= tick && FREE.has(me.state)) choose("guarded");
    else if (me.state !== "getup" && FREE.has(me.state)) {
      const startup = po && po.state === "attack" && po.move ? (po.mt ?? 0) < theirs[/** @type {keyof Table} */ (po.move)].startup : false;
      choose(me.state === "blockstun" || startup ? "defend" : dist > 2.5 ? "far" : dist >= 1.2 ? "mid" : "close");
    }
  }
  /** @param {string} sit */
  function choose(sit) {
    /** @type {[string, number][]} */ const opts = [];
    const pm = PERSONA[bot.persona] ?? {};
    for (const [a, w] of Object.entries({ ...BASE[sit], ...EXTRA[bot.persona]?.[sit] })) opts.push([a, w * (pm[a] ?? 1) * boost(sit, a)]);
    const act = pick(opts, bot.rng), p = plan(bot, act, dir, dist, rch, mine);
    bot.q = p.q; bot.busy = Math.max(bot.busy, tick + p.busy); bot.nextAt = tick + 3 + ((bot.rng() * 4) | 0);
  }
  /** situational multipliers: grab a guard, jab a stuck jumper, punish a recovering opponent @param {string} sit @param {string} a */
  function boost(sit, a) {
    let m = 1;
    const guarding = P.state === "blockstun"; // R42: a held BLOCK is not on the TV (no input reading); a guard that is taking a hit is
    const grabbable = guarding || P.state === "crushed" || (P.state === "attack" && !!P.move && !((P.mt ?? 0) >= theirs[/** @type {keyof Table} */ (P.move)].startup && (P.mt ?? 0) < theirs[/** @type {keyof Table} */ (P.move)].startup + theirs[/** @type {keyof Table} */ (P.move)].active));
    const slot = /** @type {Record<string, keyof Table>} */ (ACT_SLOT)[a];
    if (a === "grab" || (slot && useOf(mine[slot]).grab)) m *= grabbable ? (guarding ? 2 : 1) : (P.air ? 0 : jumpy ? IDLE_GRAB_JUMPY : IDLE_GRAB); // a blocker is grab food; an idle or airborne target is not
    if (guarding && (a === "string" || a === "heavy")) m *= 0.6;
    const rec = P.state === "attack" && P.move && (P.mt ?? 0) >= theirs[/** @type {keyof Table} */ (P.move)].startup + theirs[/** @type {keyof Table} */ (P.move)].active;
    if (rec && (a === "grab" || a === "string" || a === "heavy")) m *= 2.5;
    if ((me.guard ?? 100) < 45) { if (a === "guard") m *= 0.2; if (a === "hop" || a === "up" || a === "grab") m *= 4; } // a worn-down guard: get out, do not sit in it
    if (P.state === "knockdown" || P.state === "getup") { if (a === "walk" || a === "dash") m *= 1.5; }
    if (sit === "far" && me.hpPct !== undefined && o.hpPct !== undefined && me.hpPct > o.hpPct + 20 && a === "wait") m *= 3; // ahead: run the clock
    return m;
  }

  // ---- output: the head of the queue, plus any guard hold ----
  const step = blkPress ?? (bot.q.length ? bot.q.shift() : null);
  if (step) { if (step.stick) it.stick = step.stick; if (step.press) it.press = step.press; if (step.block) it.block = true; }
  if (bot.guardUntil >= tick && !it.press) it.block = true;
  if (it.block && !step?.stick) it.stick = { x: 0, y: 0 };
  return it;
}

/** Tag (docs/34 §5.5): a bot on the bench asks for a tag when its active teammate is under 30 % HP and the tag is allowed. @param {number} activePct 0-100 @param {boolean} allowed @param {number} benchPct the bench bot's own HP %: no tag into a worse state (no ping-pong) */
export const partnerTags = (activePct, allowed, benchPct = 100) => allowed && activePct < 30 && benchPct > activePct;
