// Per-track render budget after the runtime make-ready step (docs/30 §5 Phase 0: "budgets become tests"). The real generated GLB goes through the
// real loader and track3d's fromGlb (materials swapped, look-alike primitives merged, barriers instanced); then draws (one per mesh x material
// group, an InstancedMesh is one), distinct materials, geometries and triangles are counted and held to a budget. Sunny Sprint Park's ground
// once cost 822 draws and 822 materials by itself: that is what this guards. Limits are the measured value plus ~25 % headroom for the
// generator's next tweak; lower them when a track gets cheaper, and raise one only with a reason in the PR.
// Counts are of the whole scene without frustum culling (what perf.js's "est draws" means), not of what one camera sees.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fromGlb } from "../screen/track3d.js";
import { breakdown } from "../screen/perf.js";
import { TRACK_IDS } from "../tools/build-tracks.js";
import { loadTrackGlb } from "./glb-node.js";

/** @type {Record<string, { draws: number, materials: number, geometries: number, tris: number, rawDraws: number }>} measured 2026-11-02: sprint 42 / 13 / 42 / 220k, downtown 23 / 18 / 23 / 239k, boardwalk 15 / 12 / 15 / 226k */
const BUDGET = {
  sprint: { draws: 55, materials: 18, geometries: 55, tris: 275000, rawDraws: 2400 },
  downtown: { draws: 30, materials: 24, geometries: 30, tris: 300000, rawDraws: 1100 },
  boardwalk: { draws: 20, materials: 16, geometries: 20, tris: 285000, rawDraws: 1400 },
  fair: { draws: 120, materials: 14, geometries: 68, tris: 372500, rawDraws: 1790 }, // measured 2026-11-06 after make-ready: 109 draws / 11 materials / 54 geometries / 297,994 tris, 1427 raw draws, GLB 5.55 MB; +25 % (draws capped at the spec's 120, docs/31 §4.3)
};

/** @param {any} root */
function count(root) {
  const b = breakdown(root, { names: ["all"], fallback: "all", roots: () => new Map() });
  const mats = new Set(), geos = new Set();
  root.traverse((/** @type {any} */ o) => { if (o.isMesh) { geos.add(o.geometry); for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.add(m); } });
  return { draws: b.total.draws, tris: Math.round(b.total.tris), materials: mats.size, geometries: geos.size };
}

test("every track has a budget", () => {
  assert.deepEqual(Object.keys(BUDGET).sort(), [...TRACK_IDS].sort());
});

for (const id of TRACK_IDS) {
  test(`${id}.glb after make-ready: draws, materials, geometries and triangles stay within budget`, async () => {
    const gltf = await loadTrackGlb(id), B = BUDGET[id];
    const raw = count(gltf.scene);
    const ready = fromGlb(gltf, { aniso: 1, night: id === "downtown" });
    const got = count(ready.group);
    assert.ok(got.draws <= B.draws, `${id}: ${got.draws} draws (budget ${B.draws}; the GLB alone is ${raw.draws})`);
    assert.ok(got.materials <= B.materials, `${id}: ${got.materials} materials (budget ${B.materials}; the GLB has ${raw.materials})`);
    assert.ok(got.geometries <= B.geometries, `${id}: ${got.geometries} geometries (budget ${B.geometries})`);
    assert.ok(got.tris <= B.tris, `${id}: ${got.tris} triangles (budget ${B.tris})`);
    assert.ok(raw.draws <= B.rawDraws, `${id}.glb itself draws ${raw.draws} meshes before make-ready (budget ${B.rawDraws}): re-export it leaner`);
    assert.ok(ready.inst.length >= 1 && ready.inst.length <= 40, `${id}: pieces are instanced, not copied (${ready.inst.length} InstancedMeshes)`);
  });
}

test("sprint: make-ready folds the 822-piece ground into one draw and keeps the park's other looks", async () => {
  const gltf = await loadTrackGlb("sprint");
  const before = count(gltf.scene).draws;
  const ready = fromGlb(gltf, { aniso: 1, night: false });
  const ground = ready.group.getObjectByName("scenery_ground");
  assert.equal(ground.children.length, 1);
  assert.equal(ground.children[0].material.vertexColors, true);
  assert.ok(count(ready.group).draws < before / 20, `${before} -> ${count(ready.group).draws}`);
  assert.equal(ready.merged.groups >= 1, true);
  assert.ok(ready.group.getObjectByName("road"), "the road is still there");
  assert.ok(ready.dressing.length > 0, "dressing nodes are still found for the minimap");
});
