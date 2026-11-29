// Owner bug 2026-10-30: the stick's right turned the kart left. dx is phone-shaped: + = the stick's right = clockwise from above
// (the chase camera's right). Inside, k.steer / k.drift / k.h stay in the sim's maths sign (+ = counter-clockwise = left).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, pointAt, locate } from "../track.js";
import { createKart, stepKart, SUBSTEP } from "../kart.js";

const straight = bakeTrack({ id: "st", name: "St", width: 60, points: [[-600, 0], [-300, 0], [0, 0], [300, 0], [600, 0], [900, 0], [900, 400], [600, 400], [300, 400], [0, 400], [-300, 400], [-600, 400]] });

/** Heading change and the side the kart ended on, relative to its start heading, after 1 s at 20 m/s. */
function turn(dx, drift = false) {
  const p = pointAt(straight, 100, 0), k = createKart(straight, p.x, p.y, p.h);
  k.v = 20;
  for (let i = 0; i < 60; i++) stepKart(k, { dx, gas: true, drift }, { track: straight }, SUBSTEP);
  const rx = k.x - p.x, ry = k.y - p.y;
  return { dh: Math.atan2(Math.sin(k.h - p.h), Math.cos(k.h - p.h)), side: -Math.sin(p.h) * rx + Math.cos(p.h) * ry, k };
}

test("dx = +1 turns the kart to the right (clockwise from above), dx = -1 to the left", () => {
  const r = turn(1), l = turn(-1);
  assert.ok(r.dh < -0.5, `heading turned ${r.dh} (clockwise = negative in the sim frame)`);
  assert.ok(r.side < -1, `ended ${r.side} m left of its start heading (right is negative)`);
  assert.ok(l.dh > 0.5 && l.side > 1);
});

test("drift: dx = +1 drifts right (clockwise); steer and drift share the sim's sign", () => {
  const r = turn(1, true);
  assert.ok(r.dh < -0.5, `drifting heading ${r.dh}`);
  assert.equal(r.k.drift, -1, "a right drift is the sim's clockwise (-1)");
  assert.ok(r.k.steer < 0);
});

test("steered right, locate().lateral falls (right of travel is negative)", () => {
  const p = pointAt(straight, 100, 0), k = createKart(straight, p.x, p.y, p.h);
  k.v = 20;
  for (let i = 0; i < 60; i++) stepKart(k, { dx: 1, gas: true, drift: false }, { track: straight }, SUBSTEP);
  assert.ok(locate(straight, k.x, k.y).lateral < -1);
});
