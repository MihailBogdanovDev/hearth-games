// Pure style meter + Gamebreaker (docs/24 §4, #226).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  POINTS, TRICK_CAP, SHOT_MULT, GOAL_MULT, GB_LEN, GB_POWER, GB_KEEPER_SLOW,
  createStyle, earn, bank, goal, lose, ready, start, end, step, view, shotPower, keeperSlow, onTarget,
} from "../style.js";

test("constants match the spec", () => {
  assert.deepEqual(POINTS, { trick: 3, stepover: 10, dragback: 10, rainbow: 15, panna: 20, wallpass: 6, juggle: 4 });
  assert.deepEqual([TRICK_CAP, SHOT_MULT, GOAL_MULT, GB_LEN, GB_POWER, GB_KEEPER_SLOW], [3, 1, 1.5, 15, 1.25, 2]);
});

test("fresh state is empty for red and blue", () => {
  assert.deepEqual(view(createStyle()), { red: { meter: 0, bank: 0, chain: 0 }, blue: { meter: 0, bank: 0, chain: 0 } });
});

test("earn builds the bank and the chain, not the meter", () => {
  const s = createStyle();
  assert.equal(earn(s, "red", "panna"), 20);
  assert.equal(earn(s, "red", "wallpass"), 6);
  assert.deepEqual(view(s).red, { meter: 0, bank: 26, chain: 2 });
  assert.deepEqual(view(s).blue, { meter: 0, bank: 0, chain: 0 });
});

test("a trick that beats nobody is +3, at most 3 per chain; others are uncapped", () => {
  const s = createStyle();
  assert.deepEqual([earn(s, "red", "trick"), earn(s, "red", "trick"), earn(s, "red", "trick"), earn(s, "red", "trick")], [3, 3, 3, 0]);
  assert.equal(view(s).red.bank, 9);
  assert.equal(earn(s, "red", "stepover"), 10, "a real beat still counts");
  lose(s, "red");
  assert.equal(earn(s, "red", "trick"), 3, "a new chain");
});

test("juggle touches and an unknown kind", () => {
  const s = createStyle();
  assert.equal(earn(s, "red", "juggle"), 4);
  assert.equal(earn(s, "red", "nonsense"), 0);
  assert.equal(view(s).red.chain, 1);
});

test("a shot on target banks x1, then a goal tops it up to x1.5", () => {
  const s = createStyle();
  earn(s, "red", "panna"); earn(s, "red", "rainbow"); // 35
  assert.deepEqual(bank(s, "red", SHOT_MULT), { gain: 35, meter: 35 });
  assert.deepEqual(view(s).red, { meter: 35, bank: 0, chain: 0 });
  assert.deepEqual(goal(s, "red"), { gain: 17.5, meter: 52.5 }, "x1.5 in all");
  assert.deepEqual(goal(s, "red"), { gain: 0, meter: 52.5 }, "only once");
});

test("a goal with no shot banked first is bank x1.5", () => {
  const s = createStyle();
  earn(s, "blue", "panna");
  assert.deepEqual(goal(s, "blue"), { gain: 30, meter: 30 });
  assert.equal(view(s).blue.bank, 0);
});

test("the meter caps at 100", () => {
  const s = createStyle();
  for (let i = 0; i < 6; i++) earn(s, "red", "panna");
  assert.deepEqual(bank(s, "red", 1), { gain: 100, meter: 100 });
});

test("the opponent winning the ball empties the bank, never the meter", () => {
  const s = createStyle();
  earn(s, "red", "panna"); bank(s, "red", 1); earn(s, "red", "rainbow");
  assert.equal(lose(s, "red"), 15);
  assert.deepEqual(view(s).red, { meter: 20, bank: 0, chain: 0 });
  assert.deepEqual(goal(s, "red"), { gain: 0, meter: 20 }, "the shot memory goes with the ball");
  assert.equal(lose(s, "red"), 0);
});

test("Gamebreaker: ready at 100, lasts 15 s, ends by timeout and resets the meter", () => {
  const s = createStyle();
  assert.equal(ready(s), null);
  for (let i = 0; i < 6; i++) earn(s, "red", "panna");
  bank(s, "red", 1);
  assert.equal(ready(s), "red");
  start(s, "red");
  assert.equal(ready(s), null, "already on");
  assert.deepEqual(s.gb, { team: "red", left: 15 });
  assert.equal(step(s, 10), null);
  assert.equal(s.gb.left, 5);
  assert.equal(step(s, 5.5), "red");
  assert.equal(s.gb, null);
  assert.deepEqual(view(s).red, { meter: 0, bank: 0, chain: 0 });
});

test("Gamebreaker: opponents are frozen, nobody earns, power +25 %, their keeper 2x slower", () => {
  const s = createStyle();
  earn(s, "blue", "panna");
  s.red.meter = 100; start(s, "red");
  assert.equal(earn(s, "blue", "panna"), 0);
  assert.deepEqual(bank(s, "blue", 1), { gain: 0, meter: 0 });
  assert.equal(earn(s, "red", "panna"), 0, "the meter holds at 100 meanwhile");
  assert.equal(shotPower(s, "red", 1000), 1250);
  assert.equal(shotPower(s, "blue", 1000), 1000);
  assert.equal(keeperSlow(s, "blue"), 2, "blue's keeper faces red's Gamebreaker");
  assert.equal(keeperSlow(s, "red"), 1);
});

test("a goal in the Gamebreaker scores normally for the match and ends it", () => {
  const s = createStyle();
  s.red.meter = 100; start(s, "red");
  assert.deepEqual(goal(s, "red"), { gain: 0, meter: 0 });
  assert.equal(s.gb, null);
  assert.equal(view(s).red.meter, 0);
});

test("the other team's goal does not end it, and a second 100 waits", () => {
  const s = createStyle();
  s.red.meter = 100; s.blue.meter = 100; start(s, "red");
  goal(s, "blue");
  assert.ok(s.gb && s.gb.team === "red");
  assert.equal(ready(s), null);
  end(s);
  assert.equal(ready(s), "blue");
});

test("no Gamebreaker: no boost", () => {
  const s = createStyle();
  assert.equal(shotPower(s, "red", 800), 800);
  assert.equal(keeperSlow(s, "blue"), 1);
});

test("onTarget: the line to the goal mouth, bar height and range", () => {
  const b = (x, y, vx, vy, vz = 0, z = 0) => ({ x, y, vx, vy, vz, z });
  assert.equal(onTarget(b(800, 350, 1000, 0, 120), "red"), true);
  assert.equal(onTarget(b(800, 350, -1000, 0), "red"), false, "wrong way");
  assert.equal(onTarget(b(800, 100, 1000, 0), "red"), false, "wide of the mouth");
  assert.equal(onTarget(b(800, 350, 1000, 0, 700), "red"), false, "over the bar");
  assert.equal(onTarget(b(300, 350, -1200, 0, 120), "blue"), true);
  assert.equal(onTarget(b(100, 350, 300, 0), "red"), false, "dies long before the line");
  assert.equal(onTarget(b(800, 350, 0, 0), "red"), false);
});

test("wall passes earn style at most WALL_CAP times per chain; banking starts a new chain", async () => {
  const { createStyle, earn, bank, WALL_CAP, SHOT_MULT } = await import("../style.js");
  const s = createStyle();
  const got = Array.from({ length: WALL_CAP + 3 }, () => earn(s, "red", "wallpass"));
  assert.deepEqual(got, [...Array(WALL_CAP).fill(6), 0, 0, 0]);
  bank(s, "red", SHOT_MULT);
  assert.equal(earn(s, "red", "wallpass"), 6, "a fresh chain earns again");
});
