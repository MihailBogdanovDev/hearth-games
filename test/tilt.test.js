// Tilt steering (docs/20 §3, #173): an opt-in controls flag; the page swaps the move stick's dx for the
// iOS app's tilt while TILT is on. Same input path, clamped server-side.
import test from "node:test";
import assert from "node:assert/strict";
import { hasTilt, withTilt } from "../shared/protocol.js";
import { schemeProblems } from "./scheme.js";

test("hasTilt: only a gamepad with a move stick and tilt: true", () => {
  assert.equal(hasTilt({ stick: true, layout: "gamepad", tilt: true }), true);
  assert.equal(hasTilt({ stick: true, layout: "gamepad" }), false);
  assert.equal(hasTilt({ stick: true, tilt: true }), false);
  assert.equal(hasTilt({ layout: "gamepad", tilt: true }), false);
  assert.equal(hasTilt(null), false);
});

test("withTilt: tilt replaces dx (clamped) while on; dy and aim stay the sticks'", () => {
  assert.deepEqual(withTilt({ dx: 0.2, dy: -0.5 }, false, 0.9), { dx: 0.2, dy: -0.5 });
  assert.deepEqual(withTilt({ dx: 0.2, dy: -0.5 }, true, 0.9), { dx: 0.9, dy: -0.5 });
  assert.deepEqual(withTilt({ dx: 0, dy: 0, ax: 0.3, ay: 0 }, true, -4), { dx: -1, dy: 0, ax: 0.3, ay: 0 });
  assert.deepEqual(withTilt({ dx: 0.4, dy: 0 }, true, NaN), { dx: 0, dy: 0 }, "a bad tilt reads as straight");
});

test("schemeProblems: tilt rules", () => {
  const ok = { stick: true, layout: "gamepad", tilt: true, buttons: [] };
  assert.deepEqual(schemeProblems(/** @type {any} */ (ok)), []);
  const bad = (/** @type {any} */ c, re) => assert.ok(schemeProblems(c).some((p) => re.test(p)), JSON.stringify(c));
  bad({ ...ok, tilt: "yes" }, /tilt is boolean/);
  bad({ stick: true, tilt: true }, /tilt needs layout "gamepad"/);
  bad({ layout: "gamepad", tilt: true }, /tilt needs stick: true/);
});
