// Skid marks (research §2.10): drift leaves a capped, fading ribbon; nothing when grounded straight or airborne.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSkids, skidding, SKID_LIFE, SKID_ALPHA } from "../screen/skid-model.js";

const kart = (/** @type {number} */ x, /** @type {any} */ o = {}) => ({ id: "a", x, y: 0, z: 0, h: 0, v: 20, drift: 1, air: false, bank: 0, ...o });

test("skidding needs ground, drift and speed", () => {
  assert.equal(skidding(kart(0)), true);
  assert.equal(skidding(kart(0, { drift: 0 })), false);
  assert.equal(skidding(kart(0, { air: true })), false);
  assert.equal(skidding(kart(0, { v: 3 })), false);
  assert.equal(skidding(kart(0, { ghost: true })), false);
  assert.equal(skidding(null), false);
});

test("a drifting kart lays two ribbons that follow it; a gap in the drift breaks them", () => {
  const s = createSkids(200);
  for (let i = 0; i < 10; i++) s.step([kart(i * 0.4)], i / 30);
  assert.equal(s.count, 18, "9 steps x 2 wheels");
  const n = s.count;
  s.step([kart(10, { drift: 0 })], 1); s.step([kart(10.4)], 1.03); s.step([kart(10.8)], 1.06);
  assert.equal(s.count, n + 2, "the first drifting frame after a break only restarts the trail");
});

test("marks fade over SKID_LIFE and the ring never grows past its cap", () => {
  const s = createSkids(20);
  for (let i = 0; i < 100; i++) s.step([kart(i * 0.4)], i * 0.01);
  assert.equal(s.count, 20);
  const fresh = s.col[(s.max - 1) * 16 + 3], t0 = 100 * 0.01;
  assert.ok(s.col[3] <= SKID_ALPHA + 1e-6 && fresh <= SKID_ALPHA + 1e-6);
  s.step([], t0 + SKID_LIFE + 1);
  for (let i = 0; i < 20; i++) assert.equal(s.col[i * 16 + 3], 0);
});

test("ribbon width and lift: quads sit just above the wheel path", () => {
  const s = createSkids(10);
  s.step([kart(0, { z: 2 })], 0); s.step([kart(0.5, { z: 2 })], 0.02);
  const y = s.pos[1];
  assert.ok(y > 2 && y < 2.1, `y ${y}`);
  assert.ok(Math.abs(Math.hypot(s.pos[0] - s.pos[3], s.pos[2] - s.pos[5]) - 0.26) < 1e-6);
});
