// Crowd (docs/33 §8): corner predictions, cheers (<= 4/s, cosmetic), awards with ties to the earlier joiner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCrowd, join, drop, predict, cheer, settle, awards, decay, reset, close, counts } from "../crowd.js";

test("awards pick the max; ties go to the earlier joiner; nothing scored = nobody", () => {
  const c = createCrowd();
  for (const id of ["x", "y", "z"]) join(c, id);
  assert.deepEqual(awards(c), { pundit: null, fan: null });
  predict(c, "z", "a"); predict(c, "y", "a"); predict(c, "x", "b");
  settle(c, "a");
  assert.equal(awards(c).pundit, "y", "y and z both right once: y joined earlier");
  for (let t = 0; t < 60; t += 8) { cheer(c, "z", t); cheer(c, "y", t); }
  cheer(c, "x", 100);
  assert.equal(awards(c).fan, "y");
  for (let t = 200; t < 260; t += 8) cheer(c, "z", t);
  assert.equal(awards(c).fan, "z");
});

test("cheers count at most 4 per second per phone", () => {
  const c = createCrowd(); join(c, "a");
  const ok = [];
  for (let t = 0; t < 120; t++) if (cheer(c, "a", t)) ok.push(t);
  assert.equal(c.cheers.a, ok.length);
  for (let i = 0; i + 4 < ok.length; i++) assert.ok(ok[i + 4] - ok[i] >= 30, `5 cheers within a second at ${ok[i]}`);
  assert.ok(ok.length >= 12, "a steady masher still scores about 4/s");
  assert.equal(ok.slice(0, 4).length, 4);
});

test("predictions close at the bell and can be changed until then; settle scores and tallies", () => {
  const c = createCrowd(); join(c, "a"); join(c, "b");
  predict(c, "a", "a"); predict(c, "a", "b"); predict(c, "b", "a");
  assert.deepEqual(counts(c), { a: 1, b: 1, total: 2 });
  close(c);
  predict(c, "b", "b");
  assert.equal(c.pred.b, "a", "closed");
  settle(c, "b");
  assert.equal(awards(c).pundit, "a");
  reset(c);
  assert.deepEqual(counts(c), { a: 0, b: 0, total: 0 });
  predict(c, "b", "b");
  assert.equal(c.pred.b, "b", "reopened for the next bout");
});

test("cheers feed the meter of the predicted corner and the meter decays; cheering is cosmetic", () => {
  const c = createCrowd(); join(c, "a");
  cheer(c, "a", 0);
  assert.equal(c.meters.a + c.meters.b, 0, "no corner picked: nothing on a meter");
  predict(c, "a", "b"); cheer(c, "a", 20);
  assert.ok(c.meters.b > 0 && c.meters.a === 0);
  const m = c.meters.b;
  decay(c, 0.5);
  assert.ok(c.meters.b < m);
  decay(c, 10);
  assert.equal(c.meters.b, 0);
});

test("a crowd phone leaving drops out of the awards; unknown ids are ignored", () => {
  const c = createCrowd(); join(c, "a"); join(c, "b");
  predict(c, "a", "a"); predict(c, "b", "a"); settle(c, "a");
  drop(c, "a");
  assert.equal(awards(c).pundit, "b");
  assert.equal(cheer(c, "ghost", 0), false);
  predict(c, "ghost", "a");
  assert.equal(counts(c).total, 1);
});

test("fix4: leave() drops the corner pick but keeps tallies by id; awards skip phones not present", async () => {
  const { leave } = await import("../crowd.js");
  const c = createCrowd(); join(c, "a"); join(c, "b");
  predict(c, "a", "a"); predict(c, "b", "a"); settle(c, "a");
  leave(c, "a");
  assert.equal(counts(c).total, 1);
  assert.equal(awards(c).pundit, "a", "kept by id: a reconnect keeps its award");
  assert.equal(awards(c, new Set(["b"])).pundit, "b", "while gone, skipped");
});
