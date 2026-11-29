// @ts-check
import test from "node:test";
import assert from "node:assert/strict";
import { makeInputDiet } from "../shared/protocol.js";

const P = (/** @type {number} */ dx, /** @type {number} */ dy = 0) => ({ dx, dy });

test("first held frame sends; unchanged frames inside keep-alive do not", () => {
  const d = makeInputDiet();
  assert.deepEqual(d.next(0, P(1), true), P(1));
  assert.equal(d.next(33, P(1), true), null);
  assert.equal(d.next(66, P(1), true), null);
});
test("changes are capped at 20 Hz", () => {
  const d = makeInputDiet();
  d.next(0, P(1), true);
  assert.equal(d.next(33, P(0.5), true), null);
  assert.deepEqual(d.next(50, P(0.5), true), P(0.5));
});
test("sub-0.01 jitter is not a change", () => {
  const d = makeInputDiet();
  d.next(0, P(0.5), true);
  assert.equal(d.next(100, P(0.501), true), null);
});
test("keep-alive at 4 Hz while held and unchanged", () => {
  const d = makeInputDiet();
  d.next(0, P(1), true);
  assert.equal(d.next(249, P(1), true), null);
  assert.deepEqual(d.next(250, P(1), true), P(1));
  assert.equal(d.next(300, P(1), true), null);
});
test("release sends exactly one zero frame, even inside the cap window", () => {
  const d = makeInputDiet();
  d.next(0, P(1, 1), true);
  assert.deepEqual(d.next(10, P(0, 0), false), P(0, 0));
  assert.equal(d.next(40, P(0, 0), false), null);
  assert.equal(d.next(80, P(0, 0), false), null);
});
test("release zeroes the aim axes too", () => {
  const d = makeInputDiet();
  d.next(0, { dx: 1, dy: 0, ax: 1, ay: 1 }, true);
  assert.deepEqual(d.next(5, { dx: 0, dy: 0, ax: 0, ay: 0 }, false), { dx: 0, dy: 0, ax: 0, ay: 0 });
});
test("idle sends nothing", () => {
  const d = makeInputDiet();
  for (let t = 0; t < 2000; t += 33) assert.equal(d.next(t, P(0), false), null);
});
test("a new press right after release is sent", () => {
  const d = makeInputDiet();
  d.next(0, P(1), true); d.next(10, P(0), false);
  assert.deepEqual(d.next(20, P(1), true), null);
  assert.deepEqual(d.next(60, P(1), true), P(1));
});

test("I10: a 20 Hz sampler with timer jitter (48-52 ms) still gets every change through (5 ms tolerance)", () => {
  const d = makeInputDiet();
  let sent = 0, t = 0;
  for (let i = 0; i < 20; i++, t += i % 2 ? 48 : 52) if (d.next(t, P(i % 2 ? 0.5 : 1), true)) sent++;
  assert.equal(sent, 20);
});
test("I10: lan passthrough sends every held frame and one zero on release", () => {
  const d = makeInputDiet({ passthrough: true });
  assert.deepEqual(d.next(0, P(1), true), P(1));
  assert.deepEqual(d.next(33, P(1), true), P(1));
  assert.deepEqual(d.next(66, P(1), true), P(1));
  assert.deepEqual(d.next(70, P(0), false), P(0));
  assert.equal(d.next(100, P(0), false), null);
});
