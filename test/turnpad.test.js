// Always-on controller pad (docs/20 §1, #171): in a turned (portrait) pad, screen-space stick vectors
// are rotated back into pad space.
import test from "node:test";
import assert from "node:assert/strict";
import { turnVector, padTurn } from "../shared/protocol.js";

const near = (a, b) => Math.abs(a - b) < 1e-9;
const eq = (v, w) => assert.ok(near(v.dx, w.dx) && near(v.dy, w.dy), `${JSON.stringify(v)} vs ${JSON.stringify(w)}`);

test("turnVector: 0° is the identity", () => {
  eq(turnVector({ dx: 0.3, dy: -0.7 }, 0), { dx: 0.3, dy: -0.7 });
});

test("turnVector: +90° (pad turned clockwise) — screen-down is pad-right, screen-right is pad-up", () => {
  eq(turnVector({ dx: 0, dy: 1 }, 90), { dx: 1, dy: 0 });
  eq(turnVector({ dx: 1, dy: 0 }, 90), { dx: 0, dy: -1 });
});

test("turnVector: −90° is the mirror grip", () => {
  eq(turnVector({ dx: 0, dy: 1 }, -90), { dx: -1, dy: 0 });
  eq(turnVector({ dx: 1, dy: 0 }, -90), { dx: 0, dy: 1 });
});

test("turnVector keeps the length and survives junk", () => {
  const v = turnVector({ dx: 0.6, dy: 0.8 }, 90);
  assert.ok(near(Math.hypot(v.dx, v.dy), 1));
  eq(turnVector({ dx: NaN, dy: "x" }, 90), { dx: 0, dy: 0 });
  eq(turnVector({ dx: 1, dy: 0 }, 45), { dx: 1, dy: 0 }); // only 0 / ±90 are turns; anything else is 0
});

test("padTurn: landscape is never turned; portrait uses the app's grip, else the saved flip, else +90", () => {
  assert.equal(padTurn({ portrait: false, saved: -90, native: 90 }), 0);
  assert.equal(padTurn({ portrait: true }), 90);
  assert.equal(padTurn({ portrait: true, saved: -90 }), -90);
  assert.equal(padTurn({ portrait: true, saved: -90, native: 90 }), 90);
  assert.equal(padTurn({ portrait: true, saved: 7, native: 0 }), 90, "junk and an upright app hint fall back to +90");
});
