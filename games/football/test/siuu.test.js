// The SIUU double-tap: scorer only, two PASS taps within 0.4 s, once per goal (docs/23 §5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSiuu, DOUBLE_TAP } from "../siuu.js";

test("two taps inside the window fire once", () => {
  const s = createSiuu();
  s.arm("p1");
  assert.equal(DOUBLE_TAP, 0.4);
  assert.equal(s.tap("p1"), false, "one tap is not enough");
  s.step(0.3);
  assert.equal(s.tap("p1"), true);
  s.step(0.1);
  assert.equal(s.tap("p1"), false, "once per goal");
  s.step(0.1); assert.equal(s.tap("p1"), false);
});

test("taps further apart than 0.4 s do not count, but the later one restarts the pair", () => {
  const s = createSiuu();
  s.arm("p1");
  s.tap("p1"); s.step(0.5);
  assert.equal(s.tap("p1"), false);
  s.step(0.2);
  assert.equal(s.tap("p1"), true);
});

test("only the scorer; others' taps neither fire nor pair up", () => {
  const s = createSiuu();
  s.arm("p1");
  assert.equal(s.tap("p2"), false); assert.equal(s.tap("p2"), false);
  assert.equal(s.tap("p1"), false, "p2's taps did not count for p1");
  assert.equal(s.tap("p1"), true);
});

test("nothing is armed until a goal, and a new goal re-arms", () => {
  const s = createSiuu();
  assert.equal(s.tap("p1"), false); assert.equal(s.tap("p1"), false);
  s.arm("p1"); s.tap("p1"); assert.equal(s.tap("p1"), true);
  s.arm("p1");
  s.tap("p1"); assert.equal(s.tap("p1"), true, "next goal, next SIUU");
  s.disarm();
  assert.equal(s.tap("p1"), false); assert.equal(s.tap("p1"), false);
});

test("arm with no human scorer (AI / own goal) never fires", () => {
  const s = createSiuu();
  s.arm(null);
  assert.equal(s.tap("p1"), false); assert.equal(s.tap("p1"), false);
  assert.equal(s.armed, false);
});

test("bad dt is ignored", () => {
  const s = createSiuu();
  s.arm("p1"); s.tap("p1");
  s.step(NaN); s.step(-5);
  assert.equal(s.tap("p1"), true);
});
