// The 3D cameras (docs/29 §7): chase / bumper / orbit / minimap maths, no three.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toThree, createCam, stepCam, fovFor, trackBounds, orbitShot, minimapView, CHASE_BACK, CHASE_UP, BASE_FOV, BOOST_FOV, DRIFT_SWING, DIP_MAX } from "../screen/cam3d.js";

const kart = (extra = {}) => ({ x: 10, y: 5, z: 1, h: 0, v: 20, drift: 0, boost: 0, air: false, vz: 0, pitch: 0, cam: "chase", ...extra });
const settle = (cam, k, n = 120, aspect = 16 / 9) => { let s; for (let i = 0; i < n; i++) s = stepCam(cam, k, 1 / 60, aspect); return /** @type {import('../screen/cam3d.js').Shot} */ (s); };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

test("sim (x, y, z) maps to three (x, z, -y)", () => {
  assert.deepEqual(toThree(3, 4, 5), { x: 3, y: 5, z: -4 });
});

test("chase: 6.5 m behind and 2.6 m up the kart's heading, looking ahead", () => {
  const s = settle(createCam(), kart());
  const kp = toThree(10, 5, 1);
  assert.ok(Math.abs(s.pos.x - (kp.x - CHASE_BACK)) < 1e-6 && Math.abs(s.pos.z - kp.z) < 1e-6, "behind a kart heading +x");
  assert.ok(Math.abs(s.pos.y - (1 + CHASE_UP)) < 1e-3);
  assert.ok(s.tgt.x > kp.x, "looks down the road");
  assert.equal(s.fov, BASE_FOV);
  // heading 90° (sim +y = three −z): the camera sits at +z of the kart
  const t = settle(createCam(), kart({ h: Math.PI / 2 }));
  assert.ok(t.pos.z > kp.z + CHASE_BACK - 1e-6);
});

test("drift swings the chase cam to the outside of the turn", () => {
  const right = (/** @type {import('../screen/cam3d.js').Shot} */ s, h = 0) => { const kp = toThree(10, 5, 1); return (s.pos.x - kp.x) * Math.sin(h) + (s.pos.z - kp.z) * Math.cos(h); };
  const left = settle(createCam(), kart({ drift: 1 })), straight = settle(createCam(), kart()), rightDrift = settle(createCam(), kart({ drift: -1 }));
  assert.ok(right(left) > 0.5 * CHASE_BACK * Math.sin(DRIFT_SWING) * 0.9, "left drift: camera off to the right");
  assert.ok(right(rightDrift) < -0.5);
  assert.ok(Math.abs(right(straight)) < 1e-6);
  assert.ok(Math.abs(dist(left.pos, toThree(10, 5, 1)) - dist(straight.pos, toThree(10, 5, 1))) < 0.5, "it swings, it does not zoom");
});

test("boost widens the FOV by 8 degrees and pulls the camera back", () => {
  const base = settle(createCam(), kart()), fast = settle(createCam(), kart({ boost: 1 }));
  assert.ok(Math.abs(fast.fov - (BASE_FOV + BOOST_FOV)) < 0.05);
  assert.ok(dist(fast.pos, toThree(10, 5, 1)) > dist(base.pos, toThree(10, 5, 1)) + 1);
});

test("landing ducks the camera by the impact speed, capped, then it recovers", () => {
  const cam = createCam();
  settle(cam, kart({ air: true, vz: -14, z: 3 }), 30);
  const rest = settle(createCam(), kart({ z: 1 })).pos.y;
  const hit = stepCam(cam, kart({ air: false, z: 1 }), 1 / 60);
  const dip = (cam.zs + CHASE_UP) - hit.pos.y;
  assert.ok(dip > 0.2 && dip <= DIP_MAX + 1e-9, `dip ${dip}`);
  const later = settle(cam, kart({ z: 1 }), 180);
  assert.ok(Math.abs(later.pos.y - rest) < 0.02, "back to normal");
  const huge = createCam();
  settle(huge, kart({ air: true, vz: -90 }), 5);
  stepCam(huge, kart(), 1 / 60);
  assert.ok(huge.dip <= DIP_MAX + 1e-9);
});

test("bumper cam sits just ahead of the kart's centre, low, looking far down the road", () => {
  const s = settle(createCam(), kart({ cam: "bumper" }));
  const kp = toThree(10, 5, 1);
  assert.ok(s.pos.x > kp.x && s.pos.x - kp.x < 1.5 && Math.abs(s.pos.y - 1.8) < 0.1);
  assert.ok(s.tgt.x - kp.x > 10);
  assert.ok(s.fov > BASE_FOV);
});

test("a respawn teleport snaps the camera instead of sweeping across the map", () => {
  const cam = createCam();
  settle(cam, kart(), 30);
  const s = stepCam(cam, kart({ x: 400, y: -300, h: 2 }), 1 / 60);
  assert.ok(dist(s.pos, toThree(400, -300, 1)) < CHASE_BACK + CHASE_UP + 1);
});

test("garbage fields fall back to zero rather than NaN", () => {
  const s = stepCam(createCam(), { x: "a", y: undefined, z: NaN, h: null }, 0.016);
  for (const v of [s.pos.x, s.pos.y, s.pos.z, s.tgt.x, s.tgt.y, s.tgt.z, s.fov]) assert.ok(Number.isFinite(v));
});

test("narrow viewports (two side by side) get the wider lens", () => {
  assert.ok(fovFor(0.9) > fovFor(1.78));
});

test("orbit and minimap frame the whole track", () => {
  const track = { samples: [{ x: -100, y: -50, z: 0 }, { x: 100, y: -50, z: 4 }, { x: 100, y: 50, z: 0 }, { x: -100, y: 50, z: -2 }] };
  const b = trackBounds(track);
  assert.equal(b.cx, 0); assert.equal(b.cy, 0); assert.equal(b.ext, 100); assert.equal(b.maxZ, 4);
  const a = orbitShot(b, 0), c = orbitShot(b, 30);
  assert.ok(dist(a.pos, c.pos) > 10 && Math.abs(a.pos.y - c.pos.y) < 1e-9, "circles at a constant height");
  const m = minimapView(b, 16 / 9);
  assert.ok(m.halfW > 100 && m.halfH > 50 && Math.abs(m.halfW / m.halfH - 16 / 9) < 1e-9);
  const tall = minimapView(b, 0.5);
  assert.ok(tall.halfW >= 100, "a narrow quarter still fits the width");
  assert.equal(trackBounds({ samples: [] }).ext, 50);
});
