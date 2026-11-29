// FX rules (docs/29 §1, §4, §7): drift spark colours by tier, boost / slipstream specs, the particle pool and emitter accumulator.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TIER_HEX, sparkSpec, flameSpec, wispRate, createParticles, createEmitters, speedLines, splatBlobs } from "../screen/fx-model.js";

test("drift sparks: tier 1 blue, 2 orange, 3 purple; none when not drifting, airborne or slow", () => {
  assert.equal(TIER_HEX[1], 0x46a8ff); assert.equal(TIER_HEX[2], 0xffa030); assert.equal(TIER_HEX[3], 0xb060ff);
  const base = { drift: 1, driftTier: 1, air: false, v: 20 };
  assert.equal(sparkSpec(base)?.color, TIER_HEX[1]);
  assert.equal(sparkSpec({ ...base, driftTier: 2 })?.color, TIER_HEX[2]);
  assert.equal(sparkSpec({ ...base, driftTier: 3, drift: -1 })?.color, TIER_HEX[3]);
  assert.ok(/** @type {any} */ (sparkSpec({ ...base, driftTier: 3 })).rate > /** @type {any} */ (sparkSpec(base)).rate, "higher tier, more sparks");
  assert.equal(sparkSpec({ ...base, drift: 0 }), null);
  assert.equal(sparkSpec({ ...base, air: true }), null);
  assert.equal(sparkSpec({ ...base, v: 3 }), null);
});

test("boost flame and slipstream wisps follow boost / slip", () => {
  assert.equal(flameSpec({ boost: 0 }), null);
  const a = flameSpec({ boost: 0.2 }), b = flameSpec({ boost: 1.4 });
  assert.ok(a && b && b.len >= a.len && a.len > 0);
  assert.equal(wispRate({ slip: 0.1, air: false }), 0);
  assert.ok(wispRate({ slip: 0.9, air: false }) > wispRate({ slip: 0.4, air: false }));
  assert.equal(wispRate({ slip: 0.9, air: true }), 0);
});

test("particle pool: emit, move under gravity, fade, expire, never exceed its size", () => {
  const p = createParticles(4);
  for (let i = 0; i < 6; i++) p.emit(0, 1, 0, 1, 2, 0, 0.5, 0xffffff, 10);
  assert.equal(p.count, 4, "full pool drops extra emits");
  p.step(0.1);
  assert.ok(Math.abs(p.pos[0] - 0.1) < 1e-6, "x moved by vx*dt");
  assert.ok(p.pos[1] < 1 + 2 * 0.1, "gravity pulls y down");
  const bright = p.col[0];
  p.step(0.3);
  assert.ok(p.col[0] < bright, "fades");
  p.step(0.5);
  assert.equal(p.count, 0, "expired");
});

test("emitter accumulator: rate x dt, carrying the remainder", () => {
  const e = createEmitters();
  assert.equal(e.take("a", 10, 0.05), 0);
  assert.equal(e.take("a", 10, 0.05), 1);
  assert.equal(e.take("b", 10, 0.25), 2);
  assert.equal(e.take("a", 0, 1), 0);
  e.forget("a");
});

test("speed lines grow with boost and are deterministic; none without boost", () => {
  assert.deepEqual(speedLines(0, 0), []);
  const few = speedLines(0.3, 1), many = speedLines(1, 1);
  assert.ok(many.length > few.length && few.length > 0);
  assert.deepEqual(speedLines(1, 1), many);
  for (const l of many) assert.ok(l.r1 > l.r0 && l.alpha > 0 && l.alpha <= 1);
});

test("paint splat: blobs inside the viewport, fading out over the last half second, nothing at 0", () => {
  assert.deepEqual(splatBlobs(0, "a"), []);
  const full = splatBlobs(2, "a"), fading = splatBlobs(0.2, "a");
  assert.ok(full.length >= 5);
  for (const b of full) assert.ok(b.x >= 0 && b.x <= 1 && b.y >= 0 && b.y <= 1 && b.r > 0);
  assert.equal(full[0].alpha, 1);
  assert.ok(fading[0].alpha < 1 && fading[0].alpha > 0);
  assert.deepEqual(splatBlobs(2, "a"), full);
  assert.notDeepEqual(splatBlobs(2, "b"), full, "another kart, another splat");
});
