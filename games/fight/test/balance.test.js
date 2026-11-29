// The balance gate (docs/34 §9): seeded bot-vs-bot (and scripted-vs-bot) matches through the real sim.
// BALANCE_N matches per check (the gate is N = 300: `BALANCE_N=300 node --test games/fight/test/balance.test.js`). The default N is small so
// `npm test` stays fast: the bands then widen by a 3-sigma sampling margin (none at N >= 300), so it is a smoke test, not the gate.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { series, CHARS } from "./sim-harness.js";

const N = Math.max(10, Number(process.env.BALANCE_N) || 40);
const M = N >= 300 ? 0 : 3 * Math.sqrt(0.25 / N); // sampling margin on a proportion
const REV = CHARS.slice().reverse();
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const med = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
const rows = [];
const band = (name, got, lo, hi, m = M) => { rows.push(`${name.padEnd(38)} ${pct(got).padStart(7)}   ${lo === -Infinity ? "" : pct(lo)}${lo === -Infinity ? "<= " : " - "}${pct(hi)}`); assert.ok(got >= lo - m && got <= hi + m, `${name}: ${pct(got)} not in ${pct(lo)}-${pct(hi)} (margin ${pct(m)})`); };
after(() => console.log(`\nBalance gate, N = ${N}${N >= 300 ? "" : " (smoke: bands widened by " + pct(M) + ")"}\n${rows.join("\n")}`));

test("mirror match (same animal, Normal vs Normal): 45-55 %", () => {
  for (const c of CHARS) { const r = series(N, { char: c }, { char: c }, 1); band(`mirror ${c}`, r.rate, 0.45, 0.55); }
});

test("every animal pair (Normal): 40-60 %", () => {
  for (let i = 0; i < CHARS.length; i++) for (let j = i + 1; j < CHARS.length; j++) {
    const r = series(N, { char: CHARS[i] }, { char: CHARS[j] }, 1); band(`${CHARS[i]} vs ${CHARS[j]}`, r.rate, 0.4, 0.6);
  }
});

test("scripted PUNCH masher vs Normal bot: masher wins <= 30 %", () => band("masher", series(N, { char: CHARS, strategy: "masher" }, { char: REV }, 1).rate, -Infinity, 0.3));
test("scripted turtle (BLOCK only) vs Normal bot: turtle wins <= 10 %", () => band("turtle", series(N, { char: CHARS, strategy: "turtle" }, { char: REV }, 1).rate, -Infinity, 0.1));
test("scripted jump-spam vs Normal bot: wins <= 30 %", () => band("jumper", series(N, { char: CHARS, strategy: "jumper" }, { char: REV }, 1).rate, -Infinity, 0.3));

test("4 ticks (~130 ms) of extra lag on one side costs <= 10 points", () => {
  const r = series(N * 2, { char: CHARS, lag: 4 }, { char: CHARS }, 1);
  band("lagged side's win rate (even = 50 %)", r.rate, 0.4, 1);
});

test("rounds: >= 70 % end by KO, median 20-40 s, comebacks 10-30 %", () => {
  const rounds = [];
  for (let i = 0; i < CHARS.length; i++) for (let j = i; j < CHARS.length; j++) rounds.push(...series(N, { char: CHARS[i] }, { char: CHARS[j] }, 1).rounds); // its own pool: runs alone under --test-name-pattern
  const ko = rounds.filter((r) => r.end === "ko").length / rounds.length;
  band("rounds ending by KO", ko, 0.7, 1);
  const m = med(rounds.map((r) => r.len)); rows.push(`${"median round length".padEnd(38)} ${m.toFixed(1).padStart(6)}s   20.0s - 40.0s`);
  assert.ok(m >= 20 && m <= 40, `median round ${m}s`);
  const ls = rounds.filter((r) => r.lastStandWinner !== null), won = ls.filter((r) => r.lastStandWinner).length / ls.length;
  band(`rounds won by the first Last Stand (n=${ls.length})`, won, 0.1, 0.3, N >= 300 ? 0 : 3 * Math.sqrt(0.25 / ls.length));
});
