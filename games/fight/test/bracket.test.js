// Bracket (docs/33 §2): single elimination, padded with bots to 2/4/8, humans meet humans first, bot-vs-bot bouts resolved by a sim.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBracket, nextBout, report, setBot, roundsFor } from "../bracket.js";

const hs = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, bot: false }));
const bs = (n) => Array.from({ length: n }, (_, i) => ({ id: `lb${i + 1}`, bot: true }));
const rng = () => 0.5;
const firstWins = (a) => a; // a stand-in sim: side "a" always wins

test("3, 5 and 7 players produce full brackets padded with bots", () => {
  for (const [n, size, rounds] of [[1, 2, 1], [2, 2, 1], [3, 4, 2], [4, 4, 2], [5, 8, 3], [7, 8, 3], [8, 8, 3]]) {
    const b = createBracket(hs(n), { byes: false }, rng);
    assert.equal(b.size, size, `${n} players`);
    assert.equal(b.rounds.length, rounds);
    assert.equal(b.rounds[0].length, size / 2);
    const ids = b.rounds[0].flatMap((m) => [m.a, m.b]);
    assert.equal(new Set(ids).size, size, "every slot is a distinct entrant");
    assert.equal(ids.filter((i) => i.startsWith("p")).length, n);
    assert.ok(b.rounds[0].every((m) => m.winner === null));
  }
});

test("humans meet humans first; the odd human gets a bot; bots meet bots last", () => {
  const b = createBracket(hs(5), { byes: false }, rng);
  const m = b.rounds[0];
  assert.deepEqual([m[0].a, m[0].b, m[1].a, m[1].b], ["p1", "p2", "p3", "p4"]);
  assert.equal(m[2].a, "p5"); assert.ok(m[2].b !== "p5" && !m[2].b.startsWith("p"));
  assert.deepEqual(m.map((x) => x.bots), [0, 0, 1, 2]);
});

test("2 humans + 2 bots: round 1 is human v human and bot v bot; the bot bout is resolved by the sim", () => {
  const b = createBracket([...hs(2), ...bs(2)], { byes: false }, rng);
  assert.deepEqual([b.rounds[0][0].a, b.rounds[0][0].b], ["p1", "p2"]);
  assert.deepEqual([b.rounds[0][1].a, b.rounds[0][1].b], ["lb1", "lb2"]);
  const calls = [];
  const sim = (a, c, final) => { calls.push([a, c, final]); return c; };
  const m = nextBout(b, sim);
  assert.deepEqual([m.a, m.b, m.final], ["p1", "p2", false]);
  assert.equal(calls.length, 0, "the bot bout waits its turn");
  assert.deepEqual(b.cur, { r: 0, m: 0 });
  report(b, "p2");
  const f = nextBout(b, sim);
  assert.deepEqual(calls, [["lb1", "lb2", false]]);
  assert.equal(b.rounds[0][1].winner, "lb2");
  assert.deepEqual([f.a, f.b, f.final], ["p2", "lb2", true]);
  assert.deepEqual(b.cur, { r: 1, m: 0 });
  report(b, "lb2");
  assert.equal(b.champion, "lb2");
  assert.equal(nextBout(b, sim), null);
});

test("bracket bouts are first to 2, the final first to 3", () => {
  assert.equal(roundsFor({ final: false }), 2);
  assert.equal(roundsFor({ final: true }), 3);
  const b = createBracket(hs(3), { byes: false }, rng);
  assert.equal(nextBout(b, firstWins).final, false);
  report(b, "p1");
  assert.equal(nextBout(b, firstWins).final, false);
  report(b, "p3");
  assert.equal(nextBout(b, firstWins).final, true);
  const one = createBracket(hs(1), { byes: false }, rng);
  assert.equal(nextBout(one, firstWins).final, true, "a lone phone fights a bot in a final");
});

test("a fighter leaving becomes a bot: matches count it, a bot-vs-bot match never stalls", () => {
  const b = createBracket(hs(3), { byes: false }, rng);
  setBot(b, "p3");
  assert.deepEqual(b.rounds[0].map((m) => m.bots), [0, 2]);
  const m = nextBout(b, firstWins);
  assert.deepEqual([m.a, m.b], ["p1", "p2"]);
  report(b, "p2");
  const f = nextBout(b, firstWins);
  assert.equal(f.final, true);
  assert.equal(b.rounds[0][1].winner, "p3");
  assert.deepEqual([f.a, f.b], ["p2", "p3"]);
});

test("report rejects a winner who is not in the current match; the bracket is plain JSON", () => {
  const b = createBracket(hs(2), { byes: false }, rng);
  nextBout(b, firstWins);
  assert.throws(() => report(b, "nobody"));
  assert.deepEqual(JSON.parse(JSON.stringify(b)), b);
});
