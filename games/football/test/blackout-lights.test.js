// The court's light set is the same in every look and at every moment of a match (court3d.js): three.js bakes the number of lights into every lit program, so a blackout
// spotlight appearing mid-match recompiled every lit material (a >1 s freeze at blackout start). Plain look (no opts) here; comic.test.js covers the Comic look in depth.
import { test } from "node:test";
import assert from "node:assert/strict";

const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? /** @type {any} */ (t)[k] : k === "measureText" ? () => ({ width: 10 }) : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => { /** @type {any} */ (t)[k] = v; return true; } });
/** @type {any} */ (globalThis).document = { createElement: () => ({ style: {}, width: 0, height: 0, getContext: () => ctx2d, addEventListener() {}, parentNode: null }) };

const { createCourt } = await import("../screen/court3d.js");

const DIMS = { w: 1100, h: 700, goal: 180, depth: 50 };
/** Every light in the scene: how many, and which are visible (by traversal order). */
const snap = (/** @type {any} */ scene) => { /** @type {boolean[]} */ const vis = []; scene.traverse((/** @type {any} */ o) => { if (o.isLight) vis.push(o.visible); }); return { count: vis.length, vis }; };
const EV = (/** @type {Record<string, any>} */ o = {}) => ({ dark: 0, spots: [], meteors: [], goal: { w: 1, h: 1 }, dt: 1 / 60, rad: 1.5, ...o });

test("plain look: no light appears or disappears across a blackout, and the floor owns its emissive map from the start", () => {
  const court = createCourt(DIMS);
  const floor = court.scene.children.find((/** @type {any} */ c) => c.isMesh && c.material.isMeshStandardMaterial && c.material.map && c.geometry.parameters.width > 30);
  assert.ok(floor, "found the floor");
  assert.ok(floor.material.emissiveMap, "the floor has its emissive map before any event");
  const before = snap(court.scene);
  assert.ok(before.count >= 3 && before.vis.every(Boolean), "every light, the three blackout spotlights included, is counted from the start");
  court.setEvent(EV({ dark: 1, spots: [{ x: 0, z: 0, a: 1 }, { x: 3, z: 1, a: 0.5 }, { x: -3, z: -1, a: 1 }] }));
  const during = snap(court.scene);
  court.setEvent(EV());
  const after = snap(court.scene);
  assert.deepEqual(during, before, "same lights, same visibility, in the blackout");
  assert.deepEqual(after, before, "and once it is over");
});

test("the Comic look has the same light count as the plain one", () => {
  assert.equal(snap(createCourt(DIMS, { comic: true }).scene).count, snap(createCourt(DIMS).scene).count);
});
