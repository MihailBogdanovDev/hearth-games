// Browser tilt (docs/20 §3 over HTTPS): the same maths as the iOS app's TiltMath, fed from the W3C
// deviceorientation angles. Device frame: +x right edge, +y top, as in Core Motion.
import test from "node:test";
import assert from "node:assert/strict";
import { gravityFromOrientation, screenAngle, gripTurn, steer, DEAD_ZONE, FULL_LOCK } from "../shared/tilt.js";

const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;

test("deviceorientation → gravity in the device frame", () => {
  const up = gravityFromOrientation(90, 0); // upright portrait
  assert.ok(near(up.gx, 0) && near(up.gy, -1));
  const left = gravityFromOrientation(0, -90); // sideways, top to the left (left edge down)
  assert.ok(near(left.gx, -1, 1e-9) && near(left.gy, 0, 1e-9));
  const right = gravityFromOrientation(0, 90);
  assert.ok(near(right.gx, 1, 1e-9));
});

test("screenAngle matches the app: 0 upright, +90 top-left, −90 top-right", () => {
  assert.ok(near(screenAngle(0, -1), 0));
  assert.ok(near(screenAngle(-1, 0), 90));
  assert.ok(near(screenAngle(1, 0), -90));
});

test("gripTurn: hysteresis, flat keeps the last grip", () => {
  assert.equal(gripTurn(88, false, 0), 90);
  assert.equal(gripTurn(-92, false, 0), -90);
  assert.equal(gripTurn(5, false, 90), 0);
  assert.equal(gripTurn(50, false, 90), 90);
  assert.equal(gripTurn(50, false, 0), 0);
  assert.equal(gripTurn(0, true, -90), -90);
});

test("steer: calibrated, dead zone, full lock, wraps; clockwise is right", () => {
  assert.equal(steer(90, 90), 0);
  assert.equal(steer(90 - DEAD_ZONE + 1, 90), 0);
  assert.ok(steer(80, 90) > 0);
  assert.ok(steer(100, 90) < 0);
  assert.ok(near(steer(90 - FULL_LOCK, 90), 1));
  assert.equal(steer(10, 90), 1);
  assert.ok(near(steer(175, -175), steer(-5, 5)));
  assert.equal(steer(NaN, 0), 0);
});

test("a real clockwise wheel turn through deviceorientation steers right", () => {
  const zero = screenAngle(...Object.values(gravityFromOrientation(0, -90)));
  // the player turns the sideways phone 10° clockwise: in the device frame gravity rotates 10° the other way
  const r = (10 * Math.PI) / 180, g = { gx: -Math.cos(r), gy: -Math.sin(r) };
  assert.ok(steer(screenAngle(g.gx, g.gy), zero) > 0);
});
