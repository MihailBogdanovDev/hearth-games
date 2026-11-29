// Unit tests for the match phase / clock / score machine (docs/13 §Core loop).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMatch, GOALS_TO_WIN, CLOCK, CELEBRATE_LEN, REPLAY_LEN } from "../match.js";

const OPTS = { matchLen: 5, pickLen: 3, endLinger: 1 };
const GO = { canStart: true, players: 2 };
const WAIT = { canStart: false, players: 2 };

/** Step `seconds` (+1 tick of slack) at 30 Hz; returns every phase change in order. */
function run(m, seconds, ctx = WAIT) {
  const changes = [];
  for (let i = 0; i < Math.ceil(seconds * 30) + 1; i++) {
    const p = m.step(1 / 30, ctx);
    if (p) changes.push(p);
  }
  return changes;
}

/** A match already in live play. */
function playing() {
  const m = createMatch(OPTS);
  m.step(1 / 30, GO);
  run(m, 1.5);
  assert.equal(m.phase, "play");
  return m;
}

test("starts in pick with the configured timers and 0–0", () => {
  const m = createMatch(OPTS);
  assert.equal(m.phase, "pick");
  assert.equal(m.phaseLeft, 3);
  assert.equal(m.clock, 5);
  assert.deepEqual(m.score, { red: 0, blue: 0 });
  assert.equal(m.kickoffTeam, "red");
  assert.equal(m.golden, false);
});

test("all ready → kickoff, then play after 1.5 s", () => {
  const m = createMatch(OPTS);
  assert.equal(m.step(1 / 30, GO), "kickoff");
  assert.deepEqual(run(m, 1.4), []);
  assert.deepEqual(run(m, 0.1), ["play"]);
});

test("pick timeout waits with fewer than 2 players, starts with 2", () => {
  const m = createMatch(OPTS);
  assert.deepEqual(run(m, 3, { canStart: false, players: 1 }), []);
  assert.equal(m.phase, "pick");
  assert.ok(m.phaseLeft > 2.9, "timer reset to pickLen");
  assert.deepEqual(run(m, 3, WAIT), ["kickoff"]);
});

test("goal in play scores, freezes, conceding team kicks off", () => {
  const m = playing();
  assert.equal(m.goal("red", "p1"), true);
  assert.equal(m.phase, "celebrate");
  assert.equal(m.score.red, 1);
  assert.equal(m.kickoffTeam, "blue");
  assert.deepEqual(m.lastGoal, { team: "red", scorer: "p1" });
  assert.equal(m.goal("red", "p1"), false, "no goals during the freeze");
  assert.deepEqual(run(m, CELEBRATE_LEN + REPLAY_LEN - 0.2), ["replay"]);
  assert.deepEqual(run(m, 0.3), ["kickoff"]);
  assert.equal(m.goal("blue", "p2"), false, "no goals during kickoff");
  assert.equal(m.score.blue, 0);
});

test("clock runs out with a lead → fulltime with result", () => {
  const m = playing();
  m.goal("red", "p1");
  run(m, 10 + 1.5); // celebrate + replay + kickoff
  run(m, 5);
  assert.equal(m.phase, "fulltime");
  assert.equal(m.clock, 0);
  assert.deepEqual(m.result, { winner: "red", red: 1, blue: 0 });
});

test("clock runs out level → golden goal; next goal wins", () => {
  const m = playing();
  assert.deepEqual(run(m, 5), ["kickoff"]);
  assert.equal(m.golden, true);
  assert.deepEqual(run(m, 1.5), ["golden"]);
  assert.equal(m.goal("blue", "p2"), true);
  run(m, 10.1);
  assert.equal(m.phase, "fulltime");
  assert.deepEqual(m.result, { winner: "blue", red: 0, blue: 1 });
});

test("isOver only after the end linger; finish() forces fulltime", () => {
  const m = playing();
  m.finish();
  assert.equal(m.phase, "fulltime");
  assert.deepEqual(m.result, { winner: "draw", red: 0, blue: 0 });
  assert.equal(m.isOver(), false);
  run(m, 1);
  assert.equal(m.isOver(), true);
});

test("bad dt changes nothing", () => {
  const m = playing();
  const clock = m.clock;
  assert.equal(m.step(-1, WAIT), null);
  assert.equal(m.step(NaN, WAIT), null);
  assert.equal(m.clock, clock);
});

test("street rules: first to 5 or 4:00 are the tunable defaults", () => {
  assert.deepEqual([GOALS_TO_WIN, CLOCK], [5, 240]);
});

test("first to 5 goals ends the match at once, with the result", () => {
  const m = playing();
  for (let i = 0; i < 4; i++) {
    assert.equal(m.goal("red", "p1"), true);
    assert.equal(m.phase, "celebrate", `goal ${i + 1} is not the winner`);
    run(m, 10); run(m, 1.5);
    assert.equal(m.phase, "play");
  }
  m.goal("blue", "p2"); // 4–1: still on
  run(m, 10); run(m, 1.5);
  assert.equal(m.phase, "play");
  assert.equal(m.goal("red", "p1"), true); // 5–1
  assert.equal(m.phase, "celebrate", "the winner is still celebrated and replayed");
  run(m, 10.1);
  assert.equal(m.phase, "fulltime");
  assert.deepEqual(m.result, { winner: "red", red: 5, blue: 1 });
  assert.equal(m.goal("blue", "p2"), false, "nothing counts after the final whistle");
});

test("the goals target is tunable", () => {
  const m = createMatch({ ...OPTS, goalsToWin: 2 });
  m.step(1 / 30, GO); run(m, 1.5);
  m.goal("blue", "p2"); run(m, 10); run(m, 1.5);
  m.goal("blue", "p2");
  run(m, 10.1);
  assert.equal(m.phase, "fulltime");
  assert.equal(m.result?.winner, "blue");
});

test("a tie at the clock is sudden death, even from 4–4", () => {
  const m = playing();
  for (let i = 0; i < 4; i++) for (const t of ["red", "blue"]) { m.goal(/** @type {"red" | "blue"} */ (t), "x"); run(m, 10); run(m, 1.5); }
  assert.deepEqual(m.score, { red: 4, blue: 4 });
  const changes = run(m, 5);
  assert.deepEqual(changes, ["kickoff"]);
  assert.equal(m.golden, true);
  run(m, 1.5);
  assert.equal(m.phase, "golden");
  m.goal("blue", "p2");
  run(m, 10.1);
  assert.equal(m.phase, "fulltime");
  assert.deepEqual(m.result, { winner: "blue", red: 4, blue: 5 });
});

test("celebrate 3 s then replay 7 s then kickoff; the clock is frozen throughout", () => {
  assert.deepEqual([CELEBRATE_LEN, REPLAY_LEN], [3, 7]);
  const m = playing();
  const clock = m.clock;
  m.goal("red", "p1");
  assert.equal(m.phase, "celebrate");
  assert.deepEqual(run(m, 2.9), []);
  assert.deepEqual(run(m, 0.2), ["replay"]);
  assert.deepEqual(run(m, 6.8), []);
  assert.equal(m.clock, clock, "frozen");
  assert.deepEqual(run(m, 0.3), ["kickoff"]);
});

test("a match-winning goal goes celebrate → replay → fulltime", () => {
  const m = createMatch({ ...OPTS, goalsToWin: 1 });
  m.step(1 / 30, GO); run(m, 1.5);
  m.goal("red", "p1");
  assert.equal(m.phase, "celebrate");
  assert.deepEqual(run(m, 10.1), ["replay", "fulltime"]);
  assert.deepEqual(m.result, { winner: "red", red: 1, blue: 0 });
});

test("a golden goal also celebrates and replays before full time", () => {
  const m = playing();
  run(m, 5); run(m, 1.5);
  assert.equal(m.phase, "golden");
  m.goal("blue", "p2");
  assert.equal(m.phase, "celebrate");
  assert.deepEqual(run(m, 10.1), ["replay", "fulltime"]);
});

test("finish() during a celebration still ends the match", () => {
  const m = playing();
  m.goal("red", "p1");
  m.finish();
  assert.equal(m.phase, "fulltime");
});
