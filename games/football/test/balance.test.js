// docs/27 §3.5: the sim's heavy-touch distance (TOUCH_EXTRA) may only shrink while the possession fight stays as it was.
// 300 seeded 90 s matches (two idle-ish phones + AI; phone 1 chases, dribbles and tackles like a human would), the rates of
// ball-won-from-a-carrier events per minute within ±5% of what TOUCH_EXTRA = 25 gave (measured once, pinned below).
// The numbers cliff at TOUCH_EXTRA ≤ 14 (the ball then sits inside a tackler's body-contact reach, 48 u): 14 was +22%, 16 was −5%/−9%.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../server.js";
import { TOUCH_EXTRA } from "../ball.js";

/** @param {number} a */
function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** One seeded match; phone p1 drives a simple human. @returns {{ won: number, poked: number, bump: number, goals: number }} */
function match(seed, secs) {
  const roster = [], events = [], rng = mulberry(seed);
  const ctx = { roomCode: "T", players: () => roster, broadcastEvent: (/** @type {any} */ e) => events.push(e), rng: () => rng(), now: () => 0 };
  const game = createGame(/** @type {any} */ (ctx), { matchLen: secs + 20, pickLen: 3, endLinger: 1 });
  for (let i = 1; i <= 2; i++) { const p = { id: `p${i}`, name: `P${i}`, slot: i - 1, color: "#fff" }; roster.push(p); game.onPlayerJoin(/** @type {any} */ (p)); }
  for (const p of roster) game.onAction(/** @type {any} */ (p), "pass");
  for (let i = 0; i < 150; i++) game.tick(1 / 30);
  let cool = 0;
  const me = /** @type {any} */ (roster[0]);
  for (let i = 0; i < secs * 30; i++) {
    const st = game.getState(), m = st.players.find((/** @type {any} */ p) => p.id === "p1");
    if (m && ["play", "golden", "kickoff"].includes(st.phase)) {
      const carrying = st.ball.owner === m.id || st.ball.owner === m.body, sgn = m.side === "red" ? 1 : -1;
      if (carrying) game.onInput(me, { dx: sgn, dy: Math.sin(i / 20) * 0.6 });
      else {
        const o = st.players.find((/** @type {any} */ p) => p.id === st.ball.owner || p.body === st.ball.owner);
        const tx = o ? o.x : st.ball.x, ty = o ? o.y : st.ball.y, l = Math.hypot(tx - m.x, ty - m.y) || 1;
        game.onInput(me, { dx: (tx - m.x) / l, dy: (ty - m.y) / l });
        if (o && o.side !== m.side && l < 95 && cool <= 0) { game.onAction(me, "tackle"); cool = 30; }
      }
    }
    cool--; game.tick(1 / 30);
  }
  const c = { won: 0, poked: 0, bump: 0, steals: 0, goals: 0 };
  for (const e of events) { if (e.t === "duel" && e.result === "won") c.won++; else if (e.t === "duel" && e.result === "poked") c.poked++; else if (e.t === "steal") c.steals++; }
  c.bump = c.steals - c.won - c.poked; c.goals = events.filter((/** @type {any} */ e) => e.t === "goal").length;
  return c;
}

/** Per minute over `n` matches. */
function rates(n, secs) {
  const t = { won: 0, poked: 0, bump: 0, goals: 0 };
  for (let s = 1; s <= n; s++) { const c = match(s, secs); t.won += c.won; t.poked += c.poked; t.bump += c.bump; t.goals += c.goals; }
  const min = (n * secs) / 60;
  return { loss: (t.won + t.poked + t.bump) / min, won: t.won / min, bump: t.bump / min, goals: t.goals / n };
}

// Pinned for the lunge/shield tackle model (tackle.js): seeds 1-300 (3 × 100 matches of 90 s), TOUCH_EXTRA = 18: possession lost,
// tackles won, bump steals per minute and goals a match. The old 1.8x-lunge model gave 8.95 / 1.38 / 6.82 / 1.36. Human tackles use base 0.65 (the bot is a human
// tackler), AI 0.4, so won sits higher than the 1.2-1.8 first targeted. Gate limits: loss <= 10, won 1.2-2.5, bump <= 6.8 (the old value); goals fell to ~0.9 because the old AI lunged wildly and froze itself,
// and the bot's goals are point-blank steals off the keeper's throw (see the PR notes).
// Re-pinned for the SLIDE tackle (owner ruling: 0.4 s slide, 0.8 s stumble at 0.15x, 0.35 s recovery, 1.2 s between presses): the bot tackles about a quarter less often
// and a miss costs it more, so won fell 2.32 -> 1.74/min and goals 0.77 -> 0.54 a match; loss 8.93 -> 8.70, bump 5.33 -> 5.88 (the bot is stuck on the floor while the AI walks in).
const BASE = { loss: 8.70, won: 1.738, bump: 5.884, goals: 0.54 };

test("the heavy touch is closer than the old 25 u, and the possession fight is within ±5% of what it was (docs/27 §3.5)", () => {
  assert.ok(TOUCH_EXTRA < 25 && TOUCH_EXTRA >= 15, `TOUCH_EXTRA ${TOUCH_EXTRA}`);
  const r = rates(300, 90);
  assert.ok(r.loss <= 10 && r.won >= 1.2 && r.won <= 2.5 && r.bump <= 6.8, `outside the gate: ${JSON.stringify(r)}`);
  for (const k of /** @type {const} */ (["loss", "won", "bump", "goals"])) {
    const d = (r[k] - BASE[k]) / BASE[k];
    assert.ok(Math.abs(d) <= 0.05, `${k}: ${r[k].toFixed(2)}/min vs ${BASE[k]} (${(d * 100).toFixed(1)}%)`);
  }
});

test("the seeded matches are deterministic", () => {
  assert.deepEqual(match(7, 30), match(7, 30));
});
