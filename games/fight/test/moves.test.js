import { test } from "node:test";
import assert from "node:assert/strict";
import { MOVES, dirOf, pickMove, PROJ_SPEED } from "../moves.js";

/** @type {(o: any, keys: string) => any} */
const pick = (o, keys) => Object.fromEntries(keys.split(" ").map((k) => [k, o[k]]));

test("frame table matches docs/34 §5.1", () => {
  assert.deepEqual(pick(MOVES.L1, "startup active recovery reach dmg hitstun blockstun hitstop"), { startup: 3, active: 2, recovery: 4, reach: 0.75, dmg: 30, hitstun: 9, blockstun: 6, hitstop: 3 });
  assert.equal(MOVES.L3.recovery, 16); // R37: -11 on block (docs/34 §5.1)
  assert.equal(MOVES.H.startup, 8); assert.deepEqual(MOVES.UP.invuln, [1, 6]);
  assert.deepEqual(MOVES.RISING.invuln, [1, 5]); assert.equal(MOVES.ULT.dmg, 280); assert.equal(MOVES.GRAB.unblockable, true);
  assert.equal(MOVES.AIR_K.recovery, "land");
});
test("signature rulings and guard costs", () => {
  assert.equal(PROJ_SPEED, 6);
  assert.equal(MOVES.SIG_PROJ.dmg, 70); assert.equal(MOVES.SIG_SPIN.hits, 3); assert.equal(MOVES.SIG_SPIN.every, 3);
  assert.equal(MOVES.SIG_COUNTER.dmg, 120); assert.equal(MOVES.SIG_CMDGRAB.unblockable, true);
  assert.equal(MOVES.L1.guard, 8); assert.equal(MOVES.H.guard, 20); assert.equal(MOVES.RUSH.guard, 20);
  assert.equal(MOVES.ULT.guard, 100); assert.equal(MOVES.GRAB.guard, 0);
});
test("dirOf is opponent-relative", () => {
  assert.equal(dirOf(1, 0, 1), "f"); assert.equal(dirOf(1, 0, -1), "b"); assert.equal(dirOf(0.2, 0, 1), "n");
  assert.equal(dirOf(0.5, -0.7, 1), "u"); assert.equal(dirOf(0.5, 0.7, -1), "d"); assert.equal(dirOf(0.9, 0.5, 1), "f");
});
test("dirOf boundary and non-finite input", () => {
  assert.equal(dirOf(0.9, 0.6, 1), "f"); assert.equal(dirOf(0.9, -0.6, -1), "b"); assert.equal(dirOf(0.2, 0.6, 1), "n");
  assert.equal(dirOf(NaN, 0, 1), "n"); assert.equal(dirOf(0, Infinity, 1), "n"); assert.equal(dirOf(undefined, undefined, 1), "n");
});
test("tables are frozen", () => {
  assert.ok(Object.isFrozen(MOVES) && Object.isFrozen(MOVES.L1) && Object.isFrozen(MOVES.UP.invuln));
});
test("pickMove follows docs/34 §3", () => {
  const c = { air: false, string: 0, signature: "SIG_SPIN" };
  assert.equal(pickMove("punch", "u", c), "L1"); assert.equal(pickMove("punch", "n", { ...c, string: 1 }), "L2");
  assert.equal(pickMove("punch", "n", { ...c, string: 2 }), "L3"); assert.equal(pickMove("heavy", "u", c), "UP");
  assert.equal(pickMove("heavy", "d", c), "SWEEP"); assert.equal(pickMove("heavy", "f", c), "H");
  assert.equal(pickMove("special", "f", c), "RUSH"); assert.equal(pickMove("special", "d", c), "RUSH");
  assert.equal(pickMove("special", "u", c), "RISING"); assert.equal(pickMove("special", "b", c), "SIG_SPIN");
  assert.equal(pickMove("punch", "n", { ...c, air: true }), "AIR_P"); assert.equal(pickMove("special", "n", { ...c, air: true }), null);
  assert.equal(pickMove("heavy", "n", { ...c, air: true }), "AIR_K");
});
