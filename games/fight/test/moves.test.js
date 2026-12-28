import { test } from "node:test";
import assert from "node:assert/strict";
import { MOVES, movesOf, dirOf, pickMove, PROJ_SPEED } from "../moves.js";
import { CHARS } from "../cast.js";

/** @type {(o: any, keys: string) => any} */
const pick = (o, keys) => Object.fromEntries(keys.split(" ").map((k) => [k, o[k]]));

test("frame table matches docs/34 §5.1", () => {
  assert.deepEqual(pick(MOVES.L1, "startup active recovery reach dmg hitstun blockstun hitstop"), { startup: 3, active: 2, recovery: 4, reach: 0.75, dmg: 30, hitstun: 9, blockstun: 6, hitstop: 3 });
  assert.equal(MOVES.L3.recovery, 16); // R37: -11 on block (docs/34 §5.1)
  assert.equal(MOVES.H.startup, 8); assert.deepEqual(MOVES.UP.invuln, [1, 6]);
  assert.deepEqual(MOVES.S_UP.invuln, [1, 5]); assert.equal(MOVES.ULT.dmg, 280); assert.equal(MOVES.GRAB.unblockable, true);
  assert.equal(MOVES.AIR_K.recovery, "land");
});
test("special and guard costs", () => {
  assert.equal(PROJ_SPEED, 6);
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
  const c = { air: false, string: 0, };
  assert.equal(pickMove("punch", "u", c), "L1"); assert.equal(pickMove("punch", "n", { ...c, string: 1 }), "L2");
  assert.equal(pickMove("punch", "n", { ...c, string: 2 }), "L3"); assert.equal(pickMove("heavy", "u", c), "UP");
  assert.equal(pickMove("heavy", "d", c), "SWEEP"); assert.equal(pickMove("heavy", "f", c), "H");
  assert.equal(pickMove("special", "f", c), "S_FWD"); assert.equal(pickMove("special", "d", c), "S_FWD");
  assert.equal(pickMove("special", "u", c), "S_UP"); assert.equal(pickMove("special", "b", c), "S_OWN"); assert.equal(pickMove("special", "n", c), "S_OWN");
  assert.equal(pickMove("punch", "n", { ...c, air: true }), "AIR_P"); assert.equal(pickMove("special", "n", { ...c, air: true }), null);
  assert.equal(pickMove("heavy", "n", { ...c, air: true }), "AIR_K");
});

test("movesOf: a frozen full table for all six; Snaps has three of his own, the others today's numbers in each slot", () => {
  const spin = { startup: 10, active: 9, recovery: 14, reach: 0.8, dmg: 35, hitstun: 16, blockstun: 9, hitstop: 6, kind: "special", guard: 20, travel: 1.0, hits: 3, every: 3 };
  const thrown = { startup: 12, active: 2, recovery: 16, reach: 0.6, dmg: 70, hitstun: 16, blockstun: 9, hitstop: 6, kind: "special", guard: 20 };
  const own = {
    christy: spin, dart: { ...thrown, proj: "acorn" }, ringo: { ...thrown, proj: "fish" },
    riot: { startup: 10, active: 2, recovery: 18, reach: 1.0, dmg: 140, hitstun: "knockdown", blockstun: 0, hitstop: 6, kind: "special", guard: 0, unblockable: true, knockdown: true },
    silk: { startup: 4, active: 10, recovery: 14, reach: 0.9, dmg: 120, hitstun: "knockdown", blockstun: 9, hitstop: 6, kind: "special", guard: 20, knockdown: true, stance: true },
  };
  const rush = { startup: 9, active: 4, recovery: 16, reach: 0.8, dmg: 110, hitstun: 14, blockstun: 9, hitstop: 6, kind: "special", guard: 20, travel: 1.8, knockback: 1.0 };
  const up = { startup: 4, active: 6, recovery: 18, reach: 0.8, dmg: 100, hitstun: "launch", blockstun: 8, hitstop: 6, kind: "special", guard: 20, launch: true, invuln: [1, 5] };
  const snaps = {
    S_OWN: { startup: 8, active: 4, recovery: 15, reach: 1.2, dmg: 100, hitstun: 14, blockstun: 9, hitstop: 6, kind: "special", guard: 20, knockback: 1.0 },
    S_FWD: { startup: 12, active: 4, recovery: 18, reach: 0.7, dmg: 130, hitstun: "knockdown", blockstun: 0, hitstop: 6, kind: "special", guard: 0, travel: 1.4, unblockable: true, knockdown: true, stops: true },
    S_UP: { startup: 5, active: 5, recovery: 15, reach: 0.8, dmg: 105, hitstun: "launch", blockstun: 8, hitstop: 6, kind: "special", guard: 20, launch: true, invuln: [1, 5] },
  };
  for (const c of CHARS) {
    const t = movesOf(c);
    assert.ok(Object.isFrozen(t) && Object.values(t).every((m) => Object.isFrozen(m)), c);
    assert.equal(movesOf(c), t, `${c}: built once`);
    assert.deepEqual(Object.keys(t), Object.keys(MOVES), c);
    assert.deepEqual(t.RUSH, rush, `${c} RUSH`);
    const want = c === "snaps" ? snaps : { S_OWN: own[c], S_FWD: rush, S_UP: up };
    for (const id of ["S_OWN", "S_FWD", "S_UP"]) assert.deepEqual(t[id], want[id], `${c} ${id}`);
  }
  for (const c of ["nobody", "constructor", undefined]) assert.equal(movesOf(c), MOVES, String(c));
  for (const id of ["S_OWN", "S_FWD", "S_UP"]) assert.equal(MOVES[id].kind, "special", id);
});

test("movesOf silk: the cane changes exactly these fields (docs/37 §3, tuned), frozen", () => {
  const silk = movesOf("silk"), diff = {};
  assert.deepEqual(Object.keys(silk), Object.keys(MOVES));
  for (const [id, m] of Object.entries(silk)) {
    if (id === "S_OWN") continue; // his own special (above)
    assert.ok(Object.isFrozen(m), id);
    for (const k of new Set([...Object.keys(m), ...Object.keys(MOVES[id])])) if (m[k] !== MOVES[id][k]) (diff[id] ??= {})[k] = m[k];
  }
  assert.deepEqual(diff, {
    L1: { reach: 1.1, startup: 4, dmg: 25 },
    L2: { reach: 1.1, startup: 5, dmg: 30 },
    L3: { reach: 1.1, startup: 7, dmg: 55 },
    H: { reach: 1.3, startup: 10, recovery: 15 },
    SWEEP: { reach: 1.25, startup: 9, recovery: 19 },
  });
  assert.ok(Object.isFrozen(silk));
});
