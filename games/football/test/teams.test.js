// Unit tests for the pure team rules (docs/13 §Team pick).
import { test } from "node:test";
import assert from "node:assert/strict";
import { countTeams, provisionalTeam, teamFromStick, canStart, balance, rebalanceAfterLeave, fill, SIDE_MAX, HUMANS_MAX } from "../teams.js";

/** @param {string} id @param {"red"|"blue"} team */
const m = (id, team, { ready = false, switchedAt = 0, joinedAt = 0 } = {}) => ({ id, team, ready, switchedAt, joinedAt });

test("countTeams counts each side", () => {
  assert.deepEqual(countTeams([m("a", "red"), m("b", "red"), m("c", "blue")]), { red: 2, blue: 1 });
  assert.deepEqual(countTeams([]), { red: 0, blue: 0 });
});

test("provisionalTeam picks the smaller team, red on a tie", () => {
  assert.equal(provisionalTeam([]), "red");
  assert.equal(provisionalTeam([m("a", "red")]), "blue");
  assert.equal(provisionalTeam([m("a", "red"), m("b", "blue")]), "red");
});

test("teamFromStick needs a clear push past ±0.5", () => {
  assert.equal(teamFromStick(-0.6), "red");
  assert.equal(teamFromStick(0.6), "blue");
  assert.equal(teamFromStick(0.5), null);
  assert.equal(teamFromStick(-0.5), null);
  assert.equal(teamFromStick(NaN), null);
});

test("canStart needs ≥2 players, all ready, both teams filled", () => {
  assert.equal(canStart([m("a", "red", { ready: true }), m("b", "blue", { ready: true })]), true);
  assert.equal(canStart([m("a", "red", { ready: true }), m("b", "blue")]), false);
  assert.equal(canStart([m("a", "red", { ready: true }), m("b", "red", { ready: true })]), false);
  assert.equal(canStart([m("a", "red", { ready: true })]), false);
});

test("balance moves the most recent switchers off the bigger team", () => {
  const four = [1, 2, 3, 4].map((n) => m(`p${n}`, "red", { switchedAt: n }));
  assert.deepEqual(balance(four), [{ id: "p4", team: "blue" }, { id: "p3", team: "blue" }]);
  assert.equal(four[3].team, "red", "does not mutate input");
  assert.deepEqual(balance([m("a", "red"), m("b", "red"), m("c", "blue")]), []);
});

test("balance fills an empty team", () => {
  const moves = balance([m("a", "red", { switchedAt: 1 }), m("b", "red", { switchedAt: 2 })]);
  assert.deepEqual(moves, [{ id: "b", team: "blue" }]);
});

test("rebalanceAfterLeave refills an emptied team from the latest joiner", () => {
  const three = [m("a", "red", { joinedAt: 1 }), m("b", "red", { joinedAt: 5 }), m("c", "red", { joinedAt: 3 })];
  assert.deepEqual(rebalanceAfterLeave(three), { id: "b", team: "blue" });
  assert.equal(rebalanceAfterLeave([m("a", "red")]), null);
  assert.equal(rebalanceAfterLeave([m("a", "red"), m("b", "red"), m("c", "blue")]), null);
});

test("street 3v3: 2 outfield a side (4 humans in all), the keeper is always AI", () => {
  assert.deepEqual([SIDE_MAX, HUMANS_MAX], [2, 4]);
  assert.deepEqual(fill(0), { humans: 0, ai: 2, keeper: 1 });
  assert.deepEqual(fill(1), { humans: 1, ai: 1, keeper: 1 });
  assert.deepEqual(fill(2), { humans: 2, ai: 0, keeper: 1 });
});

test("humans fill outfield first and extra phones add no bodies", () => {
  assert.equal(fill(3).humans, 2, "a third phone on a side waits");
  assert.equal(fill(9).ai, 0);
  assert.deepEqual(fill(-1), fill(0));
  assert.deepEqual(fill(NaN), fill(0));
});

