import { test } from "node:test";
import assert from "node:assert/strict";
import { createFighter } from "../fighter.js";
import { createMatch, stepMatch, INTRO_TICKS, KO_TICKS, BETWEEN_TICKS } from "../round.js";
import { createMeter, onEvent, canUlt, spendUlt, checkLastStand, canShove, spendShove, METER_MAX } from "../meter.js";

const keyOf = (id) => id;
const mk = () => ({ a: createMeter(), b: createMeter() });
const fx = (o) => createFighter({ id: "a", char: "ringo", side: "a", x: 0, ...o });

test("deal 100 -> +60, take 100 -> +40", () => {
  const m = mk();
  onEvent(m, { type: "hit", by: "a", on: "b", dmg: 100 }, keyOf);
  assert.equal(m.a.v, 60); assert.equal(m.b.v, 40);
});

test("blocked: defender +20 of raw, attacker +0; zero-dmg non-block adds nothing", () => {
  const m = mk();
  onEvent(m, { type: "block", by: "a", on: "b", dmg: 0, raw: 100 }, keyOf);
  assert.equal(m.a.v, 0); assert.equal(m.b.v, 20);
  onEvent(m, { type: "hit", by: "a", on: "b", dmg: 0 }, keyOf);
  assert.equal(m.a.v, 0); assert.equal(m.b.v, 20);
});

test("caps at 1000, opaque keys work", () => {
  const m = { red: createMeter(), blue: createMeter() };
  const k = (id) => (id === "a" ? "red" : "blue");
  for (let i = 0; i < 5; i++) onEvent(m, { type: "hit", by: "a", on: "b", dmg: 500 }, k);
  assert.equal(m.red.v, METER_MAX);
});

test("counts actual (scaled) damage, not raw move damage", () => {
  const m = mk();
  onEvent(m, { type: "hit", by: "a", on: "b", dmg: 100, scaled: 80 }, keyOf);
  assert.equal(m.a.v, 48); assert.equal(m.b.v, 32);
});

test("one hit emitting hit+launch+knockdown+wall counts exactly once", () => {
  const m = mk();
  for (const type of ["hit", "launch", "knockdown", "wall"])
    onEvent(m, { type, by: "a", on: "b", dmg: type === "hit" ? 100 : 0, scaled: type === "hit" ? 100 : 0 }, keyOf);
  assert.equal(m.a.v, 60); assert.equal(m.b.v, 40);
});

test("grab and counter events: counter's `by` is the counter-er", () => {
  const m = mk();
  onEvent(m, { type: "grab", by: "a", on: "b", dmg: 100, scaled: 100 }, keyOf);
  assert.equal(m.a.v, 60); assert.equal(m.b.v, 40);
  onEvent(m, { type: "counter", by: "b", on: "a", dmg: 120, scaled: 120 }, keyOf);
  assert.equal(m.b.v, 40 + 72); assert.equal(m.a.v, 60 + 48);
});

test("meter survives a full round transition", () => {
  const m = mk(), match = createMatch();
  const step = (n, inp = { hpPct: { a: 100, b: 100 } }) => { for (let i = 0; i < n; i++) stepMatch(match, 1 / 30, inp); };
  step(INTRO_TICKS);
  onEvent(m, { type: "hit", by: "a", on: "b", dmg: 100, scaled: 100 }, keyOf);
  stepMatch(match, 1 / 30, { hpPct: { a: 100, b: 0 }, ko: "b" });
  step(KO_TICKS + BETWEEN_TICKS);
  assert.equal(match.phase, "intro"); assert.equal(match.round, 2);
  assert.equal(m.a.v, 60); assert.equal(m.b.v, 40);
});

test("last stand fires once at <=25%, gives one free ult per match", () => {
  const f = fx(), m = createMeter();
  f.hpNow = 260; assert.equal(checkLastStand(f), false); assert.equal(f.lastStand, null);
  f.hpNow = 250; assert.equal(checkLastStand(f), true); assert.equal(f.lastStand, "ready");
  assert.equal(checkLastStand(f), false);
  assert.equal(canUlt(m, f), "last");
  m.v = 1000; assert.equal(canUlt(m, f), "last"); // free one preferred
  spendUlt(m, f, "last");
  assert.equal(f.lastStand, "used"); assert.equal(m.v, 1000);
  assert.equal(checkLastStand(f), false); assert.equal(canUlt(m, f), "meter");
  spendUlt(m, f, "meter"); assert.equal(m.v, 0); assert.equal(canUlt(m, f), null);
});

test("shove needs 500 and blockstun", () => {
  const f = fx(), m = createMeter();
  m.v = 500; assert.equal(canShove(m, f), false);
  f.state = "blockstun"; assert.equal(canShove(m, f), true);
  m.v = 499; assert.equal(canShove(m, f), false);
  m.v = 700; spendShove(m); assert.equal(m.v, 200);
});
