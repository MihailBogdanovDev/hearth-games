// @ts-check
// The generated street kart (docs/29 §9): material slots, empties, triangle and size budget; plus findBlender.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseGlb, triangleCount } from "../tools/glb.js";
import { findBlender } from "../tools/blender.js";

const file = fileURLToPath(new URL("../assets/karts/kart_street.glb", import.meta.url));
const { json } = parseGlb(readFileSync(file));
const nodeNames = new Set(json.nodes.map((/** @type {any} */ n) => n.name));

test("kart_street.glb has the five recolourable materials", () => {
  const mats = json.materials.map((/** @type {any} */ m) => m.name);
  for (const m of ["paint", "trim", "glow", "tyre", "rim"]) assert.ok(mats.includes(m), `material ${m}`);
});

test("kart_street.glb has the seat, wheel, exhaust and underglow empties", () => {
  for (const n of ["seat", "wheel_FL", "wheel_FR", "wheel_RL", "wheel_RR", "exhaust", "underglow"]) assert.ok(nodeNames.has(n), `node ${n}`);
});

test("wheel meshes hang under their wheel empties", () => {
  const byName = (/** @type {string} */ n) => json.nodes.findIndex((/** @type {any} */ x) => x.name === n);
  for (const w of ["wheel_FL", "wheel_FR", "wheel_RL", "wheel_RR"]) {
    const node = json.nodes[byName(w)];
    assert.equal(node.mesh, undefined, `${w} is an empty`);
    assert.ok(node.children?.length, `${w} has a child mesh`);
  }
});

test("kart_street.glb stays inside the budget", () => {
  assert.ok(triangleCount(json) <= 3000, `tris ${triangleCount(json)}`);
  assert.ok(statSync(file).size <= 400 * 1024);
});

test("findBlender: env wins, then D:\\Blender, then the macOS app, then PATH", () => {
  assert.equal(findBlender({ env: { HEARTH_BLENDER: "X:\\b.exe" }, exists: () => true }), "X:\\b.exe");
  assert.equal(findBlender({ env: {}, exists: (p) => p === "D:\\Blender\\blender.exe" }), "D:\\Blender\\blender.exe");
  const mac = "/Applications/Blender.app/Contents/MacOS/Blender";
  assert.equal(findBlender({ env: {}, exists: (p) => p === mac }), mac);
  assert.equal(findBlender({ env: {}, exists: () => false }), "blender");
});
