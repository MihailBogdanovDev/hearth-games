import { test } from "node:test";
import assert from "node:assert/strict";
import { createMatch, stepMatch, suddenHit, INTRO_TICKS, BETWEEN_TICKS, KO_TICKS } from "../round.js";

const DT = 1 / 30, FULL = { a: 100, b: 100 };
const run = (m, n, inp = { hpPct: FULL }) => { const ev = []; for (let i = 0; i < n; i++) ev.push(...stepMatch(m, DT, inp)); return ev; };
const types = (ev) => ev.map((e) => e.type);
const toFight = (m) => run(m, INTRO_TICKS);

test("intro emits round then fight; clock holds during intro", () => {
  const m = createMatch({ toWin: 2, roundLen: 45 });
  const ev = run(m, INTRO_TICKS);
  assert.deepEqual(types(ev), ["round", "fight"]); assert.equal(ev[0].round, 1);
  assert.equal(m.phase, "fight"); assert.equal(m.clock, 45);
});

test("clock does not run while frozen", () => {
  const m = createMatch(); toFight(m);
  run(m, 30); assert.ok(Math.abs(m.clock - 44) < 1e-9);
  const t = m.t;
  run(m, 50, { hpPct: FULL, frozen: true });
  assert.ok(Math.abs(m.clock - 44) < 1e-9); assert.equal(m.t, t);
});

test("KO ends round, flows ko -> between -> intro; first to 2 wins match", () => {
  const m = createMatch({ toWin: 2 }); toFight(m);
  let ev = stepMatch(m, DT, { hpPct: { a: 0, b: 80 }, ko: "a" });
  assert.deepEqual(types(ev), ["ko"]); assert.equal(ev[0].loser, "a");
  assert.equal(m.phase, "ko"); assert.deepEqual(m.wins, { a: 0, b: 1 });
  assert.equal(m.result.winner, "b");
  run(m, KO_TICKS); assert.equal(m.phase, "between");
  run(m, BETWEEN_TICKS); assert.equal(m.phase, "intro"); assert.equal(m.round, 2);
  ev = run(m, INTRO_TICKS); assert.equal(ev[0].round, 2);
  stepMatch(m, DT, { hpPct: { a: 50, b: 0 }, ko: "b" });
  assert.deepEqual(m.wins, { a: 1, b: 1 });
  run(m, KO_TICKS + BETWEEN_TICKS); toFight(m);
  stepMatch(m, DT, { hpPct: { a: 0, b: 10 }, ko: "a" });
  ev = run(m, KO_TICKS + BETWEEN_TICKS);
  assert.deepEqual(types(ev), ["finish"]); assert.equal(ev[0].winner, "b"); assert.equal(m.phase, "done");
  assert.deepEqual(run(m, 10), []);
});

test("final needs toWin 3: continues to the 3rd win and finishes", () => {
  const m = createMatch({ toWin: 3 });
  for (let r = 0; r < 2; r++) { toFight(m); stepMatch(m, DT, { hpPct: { a: 0, b: 50 }, ko: "a" }); run(m, KO_TICKS + BETWEEN_TICKS); }
  assert.equal(m.phase, "intro"); assert.equal(m.wins.b, 2);
  toFight(m); stepMatch(m, DT, { hpPct: { a: 0, b: 50 }, ko: "a" });
  const ev = run(m, KO_TICKS + BETWEEN_TICKS);
  assert.deepEqual(types(ev), ["finish"]); assert.equal(ev[0].winner, "b"); assert.equal(m.phase, "done");
});

test("NaN / negative / infinite dt never rewind or hang the clock", () => {
  const m = createMatch(); toFight(m); run(m, 30);
  const c = m.clock;
  for (const dt of [NaN, -1, -Infinity, Infinity, undefined]) {
    stepMatch(m, dt, { hpPct: FULL });
    assert.equal(m.clock, c); assert.equal(m.phase, "fight");
  }
});

test("double KO is a draw round: no win, ko both, then next round", () => {
  const m = createMatch({ toWin: 2 }); toFight(m);
  const ev = stepMatch(m, DT, { hpPct: { a: 0, b: 0 }, ko: "both" });
  assert.deepEqual(ev, [{ type: "ko", loser: "both" }]);
  assert.deepEqual(m.wins, { a: 0, b: 0 }); assert.equal(m.phase, "ko");
  run(m, KO_TICKS + BETWEEN_TICKS); assert.equal(m.phase, "intro"); assert.equal(m.round, 2);
});

test("time-out tie uses an epsilon", () => {
  const m = createMatch({ roundLen: 1 }); toFight(m);
  assert.deepEqual(types(run(m, 30, { hpPct: { a: 60, b: 60 + 1e-9 } })), ["timeup", "sudden"]);
});

test("time-out: higher hpPct wins", () => {
  const m = createMatch({ roundLen: 1 }); toFight(m);
  const ev = run(m, 30, { hpPct: { a: 40, b: 70 } });
  assert.deepEqual(types(ev), ["timeup"]); assert.equal(m.phase, "timeup");
  assert.equal(m.result.winner, "b"); assert.equal(m.result.by, "time"); assert.equal(m.wins.b, 1);
});

test("sudden death: tie -> sudden; trades do not end it; first clean hit wins", () => {
  const m = createMatch({ roundLen: 1 }); toFight(m);
  const tie = { a: 60, b: 60 };
  let ev = run(m, 30, { hpPct: tie });
  assert.deepEqual(types(ev), ["timeup", "sudden"]);
  assert.equal(m.sudden, true); assert.equal(m.phase, "fight"); assert.equal(m.clock, 0);
  ev = run(m, 20, { hpPct: tie, clean: null }); // trades: clean null
  assert.deepEqual(ev, []); assert.equal(m.phase, "fight");
  stepMatch(m, DT, { hpPct: tie, clean: "a" });
  assert.equal(m.phase, "timeup"); assert.equal(m.result.winner, "a"); assert.equal(m.result.by, "sudden"); assert.equal(m.sudden, false);
  assert.deepEqual(m.wins, { a: 1, b: 0 });
});

test("suddenHit helper only acts in sudden death", () => {
  const m = createMatch({ roundLen: 1 }); toFight(m);
  suddenHit(m, "a", FULL); assert.equal(m.phase, "fight");
  run(m, 30, { hpPct: { a: 50, b: 50 } });
  suddenHit(m, "b", { a: 50, b: 50 }); assert.equal(m.result.winner, "b");
});

test("PERFECT when winner hpPct is 100", () => {
  let m = createMatch(); toFight(m);
  let ev = stepMatch(m, DT, { hpPct: { a: 100, b: 0 }, ko: "b" });
  assert.deepEqual(types(ev), ["ko", "perfect"]); assert.equal(ev[1].side, "a");
  m = createMatch(); toFight(m);
  ev = stepMatch(m, DT, { hpPct: { a: 99, b: 0 }, ko: "b" });
  assert.deepEqual(types(ev), ["ko"]);
});
