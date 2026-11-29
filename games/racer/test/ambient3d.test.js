// Ambient motion of a generated track (screen/ambient3d.js): sails turn, balloons bob and drift within a small radius, water scrolls.
import { test } from "node:test";
import assert from "node:assert/strict";

class MeshBasicMaterial { constructor(o = {}) { Object.assign(this, o); this.disposed = false; } dispose() { this.disposed = true; } }
/** @type {any} */ (globalThis).__RACER_THREE__ = { MeshBasicMaterial, CanvasTexture: class {}, SRGBColorSpace: "srgb", RepeatWrapping: 1000 };
const { createAmbient, SAIL_RATE, BOB, DRIFT } = await import("../screen/ambient3d.js");

/** @param {string} name @param {any} [extra] */
const node = (name, extra = {}) => ({
  name, rotation: { x: 0, y: 0, z: 0 }, isMesh: false,
  position: { x: 0, y: 0, z: 0, set(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) { this.x = x; this.y = y; this.z = z; } }, ...extra,
});
const sails = node("windmill_sails", { isMesh: true }), b0 = node("balloon_0"), b1 = node("balloon_1"), old = new MeshBasicMaterial({ name: "water" });
const reset = () => { b0.position.set(100, 30, -50); b1.position.set(10, 40, 20); sails.rotation.z = 0; };
reset();
const water = node("scenery_water", { isMesh: true, material: old });
const root = { traverse(/** @type {(o: any) => void} */ f) { for (const o of [node("road"), sails, b0, b1, water]) f(o); } };

test("createAmbient finds the sails, balloons and water by name", () => {
  const a = createAmbient(root);
  assert.equal(a.sails, 1);
  assert.equal(a.balloons, 2);
  assert.equal(a.water, 1);
  assert.ok(old.disposed, "the exported water material is replaced");
  assert.ok(water.material.vertexColors === true, "vertex-coloured (deep -> shallow tint)");
});

test("the sails turn about their local Z at SAIL_RATE", () => {
  reset();
  const a = createAmbient(root);
  a.tick(0);
  assert.equal(sails.rotation.z, 0);
  a.tick(1);
  assert.ok(Math.abs(sails.rotation.z - SAIL_RATE) < 1e-9);
  a.tick(1000);
  assert.ok(sails.rotation.z >= 0 && sails.rotation.z < Math.PI * 2, "wrapped");
});

test("balloons bob and drift inside their small circle and never leave it", () => {
  reset();
  const a = createAmbient(root);
  let lo = Infinity, hi = -Infinity;
  for (let t = 0; t < 400; t += 0.5) {
    a.tick(t);
    assert.ok(Math.hypot(b0.position.x - 100, b0.position.z + 50) <= DRIFT.radius + 1e-9);
    assert.ok(Math.abs(b0.position.y - 30) <= BOB.amp + 1e-9);
    lo = Math.min(lo, b0.position.y); hi = Math.max(hi, b0.position.y);
  }
  assert.ok(hi - lo > BOB.amp, "it actually bobs");
  a.tick(0);
  const p0 = { x: b0.position.x, z: b0.position.z }, q0 = { x: b1.position.x, z: b1.position.z };
  a.tick(30);
  assert.ok(Math.hypot(b0.position.x - p0.x, b0.position.z - p0.z) > 0.5, "drifts");
  assert.notDeepEqual([p0.x - 100, p0.z + 50], [q0.x - 10, q0.z - 20], "each balloon has its own phase");
});
