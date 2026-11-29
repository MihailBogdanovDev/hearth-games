// Balance-gate harness (docs/34 §9): seeded bot-vs-bot matches through the REAL sim (server.js `simMatch`, the headless path `quickSim` uses).
// A side is an ai.js bot at a level, or a scripted strategy that answers through the same intent shape (stick / press / block) with the same
// lagged view a bot gets; `lag` applies a side's whole intent that many ticks late.
import { simMatch } from "../server.js";
import { CHARS } from "../cast.js";

export const LAG_TICKS = 4; // ~130 ms at 30 Hz

/** @param {number} a */
export function mulberry(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Scripted strategies: (rng) => driver(view, tick) -> intent. Same view, same intent shape as a bot. */
export const STRATEGIES = {
  /** walks in, then mashes PUNCH every 4 ticks, never blocks */
  masher: () => (v, tick) => {
    const d = v.opp.x - v.me.x, far = Math.abs(d) > 1.1, it = { stick: { x: far ? Math.sign(d) : 0, y: 0 } };
    if (!far && tick % 4 === 0) it.press = { button: "punch", dx: 0, dy: 0 };
    return it;
  },
  /** holds BLOCK all match, never throws a thing */
  turtle: () => () => ({ block: true, stick: { x: 0, y: 0 } }),
  /** jump-spam: a forward jump and an air kick, over and over */
  jumper: () => (v, tick) => {
    const d = v.opp.x - v.me.x, s = tick % 26;
    if (s === 0) return { stick: { x: Math.sign(d) || 1, y: -1 } };
    if (s === 6) return { stick: { x: 0, y: 0 }, press: { button: "heavy", dx: 0, dy: 0 } };
    return { stick: { x: 0, y: 0 } };
  },
};

const pickChar = (c, i) => (Array.isArray(c) ? c[i % c.length] : c);

/**
 * One seeded match. `a` / `b` = { char, level?: "easy"|"normal"|"hard", strategy?: key of STRATEGIES, lag?: ticks }.
 * @returns {{ winner: "a"|"b", rounds: { len: number, end: "ko"|"time", lastStandWinner: boolean|null }[] }}
 */
export function match(seed, a, b, toWin = 2, i = 0) {
  const rng = mulberry(seed * 7919 + 13), srng = mulberry(seed * 104729 + 7);
  const drv = (s) => (s.strategy ? STRATEGIES[s.strategy](srng) : undefined);
  const r = simMatch({ id: "A", char: pickChar(a.char, i) }, { id: "B", char: pickChar(b.char, i) }, rng, toWin, {
    drive: { a: drv(a), b: drv(b) }, delay: { a: a.lag ?? 0, b: b.lag ?? 0 }, level: { a: a.level ?? "normal", b: b.level ?? "normal" },
  });
  return { winner: r.winner, rounds: r.rounds };
}

/** n matches of A vs B, alternating which seat A takes (seeds seed0..). `char` may be an array: rotated per match.
 * @returns {{ n: number, wins: number, rate: number, rounds: { len: number, end: string, lastStandWinner: boolean|null }[] }} A's win rate and every round played */
export function series(n, A, B, seed0 = 1, toWin = 2) {
  let wins = 0; const rounds = [];
  for (let i = 0; i < n; i++) {
    const flip = i % 2 === 1, r = flip ? match(seed0 + i, B, A, toWin, i) : match(seed0 + i, A, B, toWin, i);
    if ((r.winner === "a") !== flip) wins++;
    rounds.push(...r.rounds);
  }
  return { n, wins, rate: wins / n, rounds };
}

export { CHARS };
