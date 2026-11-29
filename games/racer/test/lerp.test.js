// Car interpolation between server states.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lerpKarts as lerpCars, lerpAngle, kartsOf } from "../screen/lerp.js";

const car = (id, x, y, h = 0) => ({ id, x, y, h, v: 10 });
const st = (phase, karts) => ({ phase, karts });

test("no prev → next", () => {
  const next = st("race", [car("a", 1, 2)]);
  assert.deepEqual(lerpCars(null, next, 0.5), next.karts);
});

test("car missing in prev → snapped", () => {
  const out = lerpCars(st("race", []), st("race", [car("a", 5, 5)]), 0.5);
  assert.equal(out[0].x, 5);
});

test("phase change snaps", () => {
  const out = lerpCars(st("countdown", [car("a", 0, 0)]), st("race", [car("a", 4, 0)]), 0.5);
  assert.equal(out[0].x, 4);
});

test("jump > 20 snaps (respawn)", () => {
  const out = lerpCars(st("race", [car("a", 0, 0)]), st("race", [car("a", 30, 0)]), 0.5);
  assert.equal(out[0].x, 30);
});

test("midway lerps x/y and keeps other fields", () => {
  const out = lerpCars(st("race", [car("a", 0, 0)]), st("race", [car("a", 4, 2)]), 0.5);
  assert.equal(out[0].x, 2); assert.equal(out[0].y, 1); assert.equal(out[0].v, 10);
  assert.equal(lerpCars(st("race", [car("a", 0, 0)]), st("race", [car("a", 4, 2)]), 3)[0].x, 4, "alpha clamps at 1");
});

test("angle lerps the short way across ±π", () => {
  const h = lerpAngle(3.0, -3.0, 0.5);
  assert.ok(Math.abs(Math.cos(h) + 1) < 0.01, `h ${h}`);
  const out = lerpCars(st("race", [car("a", 0, 0, 3.0)]), st("race", [car("a", 1, 0, -3.0)]), 0.5);
  assert.ok(Math.abs(Math.cos(out[0].h) + 1) < 0.01);
});

test("v2 fields (height, bank, pitch, steer) blend too; a v1 `cars` state still reads", () => {
  const a = { ...car("a", 0, 0), z: 0, bank: 0, pitch: 0, steer: 0 }, b = { ...car("a", 2, 0), z: 2, bank: 0.1, pitch: 0.2, steer: 1 };
  const o = lerpCars(st("race", [a]), st("race", [b]), 0.5)[0];
  assert.equal(o.z, 1); assert.ok(Math.abs(o.bank - 0.05) < 1e-9 && Math.abs(o.pitch - 0.1) < 1e-9 && o.steer === 0.5);
  assert.equal(kartsOf({ cars: [a] }).length, 1); assert.equal(kartsOf(null).length, 0);
});
