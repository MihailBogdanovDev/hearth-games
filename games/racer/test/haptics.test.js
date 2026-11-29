// Server-timed phone haptics (docs/15 §4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { HAPTIC, GRASS_EVERY, RUMBLE_MIN_V, createHaptic, cue, rumble, flush } from "../haptics.js";

test("cue then flush bumps n with that pattern", () => {
  const h = createHaptic();
  assert.equal(h.n, 0);
  cue(h, "wall"); flush(h);
  assert.equal(h.n, 1); assert.equal(h.ms, 60);
  cue(h, "go"); flush(h);
  assert.equal(h.n, 2); assert.equal(h.ms, 120);
});

test("same-tick cues: one bump, highest priority wins", () => {
  const h = createHaptic();
  rumble(h, true, 20, 0.01);
  cue(h, "wall"); cue(h, "lap"); cue(h, "go");
  flush(h);
  assert.equal(h.n, 1);
  assert.deepEqual(h.ms, [40, 60, 40]);
  cue(h, "lap"); cue(h, "finish"); cue(h, "wall"); flush(h);
  assert.equal(h.n, 2);
  assert.deepEqual(h.ms, HAPTIC.finish);
});

test("grass rumble cadence: 1 s on grass at 20 u/s → 4 bumps, first immediately", () => {
  assert.equal(GRASS_EVERY, 0.25);
  const h = createHaptic();
  rumble(h, true, 20, 1 / 60); flush(h);
  assert.equal(h.n, 1, "first rumble at once");
  assert.deepEqual(h.ms, [20, 30, 20]);
  for (let i = 1; i < 60; i++) { rumble(h, true, 20, 1 / 60); flush(h); }
  assert.equal(h.n, 4);
});

test("no rumble when stopped or off grass; re-entering grass rumbles at once", () => {
  const h = createHaptic();
  for (let i = 0; i < 60; i++) { rumble(h, true, RUMBLE_MIN_V - 0.5, 1 / 60); flush(h); }
  assert.equal(h.n, 0);
  for (let i = 0; i < 60; i++) { rumble(h, false, 30, 1 / 60); flush(h); }
  assert.equal(h.n, 0);
  rumble(h, true, 30, 1 / 60); flush(h);
  assert.equal(h.n, 1);
  rumble(h, false, 30, 1 / 60); flush(h);
  rumble(h, true, 30, 1 / 60); flush(h);
  assert.equal(h.n, 2, "a fresh touch rumbles straight away");
});

test("flush with nothing pending leaves n", () => {
  const h = createHaptic();
  flush(h); flush(h);
  assert.equal(h.n, 0); assert.equal(h.ms, null);
});

test("all patterns within the controller clamp (≤ 6 steps, each ≤ 200 ms)", () => {
  for (const v of Object.values(HAPTIC)) {
    const steps = Array.isArray(v) ? v : [v];
    assert.ok(steps.length <= 6 && steps.every((x) => x > 0 && x <= 200), JSON.stringify(v));
  }
  assert.deepEqual(HAPTIC, { drift: 15, boost: 30, hit: [60, 40, 90], wall: 60, grass: [20, 30, 20], lap: [40, 60, 40], finish: [80, 60, 80, 60, 160], go: 120 }); // docs/29 §6
});

test("v2 cues: drift tier 15 ms, boost 30 ms, item hit [60, 40, 90]; a hit outranks a wall, a boost outranks a drift tick", () => {
  const h = createHaptic();
  cue(h, "drift"); cue(h, "boost"); flush(h);
  assert.equal(h.ms, 30);
  cue(h, "drift"); flush(h);
  assert.equal(h.ms, 15);
  cue(h, "wall"); cue(h, "hit"); flush(h);
  assert.deepEqual(h.ms, [60, 40, 90]);
});
