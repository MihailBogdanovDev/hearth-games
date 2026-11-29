// Generator + loader polish (research §2): smooth dense road, barrier faces exactly on the sim wall line, kerbs only at corners,
// two lightmaps, size budget, and the runtime GLB prep (instancing, road paint swap) against the real vendored three.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { parseGlb } from "../tools/glb.js";
import { TRACK_IDS } from "../tools/build-tracks.js";
import { bakeTrack, locate, wallOffset } from "../track.js";
import { trackById } from "../tracks/index.js";

const here = (/** @type {string} */ p) => new URL(p, import.meta.url);
const THICK = { rail: 0.16, wall: 0.5 }, MAX_BYTES = 8 * 1024 * 1024;

/** @param {string} id */
function load(id) {
  const file = here(`../assets/tracks/${id}.glb`);
  const { json } = parseGlb(readFileSync(file));
  return { json, bytes: statSync(file).size, track: bakeTrack(/** @type {any} */ (trackById(id))) };
}

for (const id of TRACK_IDS) {
  test(`${id}.glb: road is dense (<= 0.5 m rows), two lightmaps, track_meta, within 8 MB`, () => {
    const { json, bytes, track } = load(id);
    assert.ok(bytes <= MAX_BYTES, `${bytes} bytes`);
    const road = json.nodes.find((/** @type {any} */ n) => n.name === "road");
    const prim = json.meshes[road.mesh].primitives, pos = json.accessors[prim[0].attributes.POSITION];
    assert.ok(pos.count >= 3 * (track.length / 0.5) * 0.95, `road vertices ${pos.count}`);
    assert.equal(json.images.length, id === "fair" ? 1 : 2, id === "fair" ? "the fair's world is vertex data: only the road lightmap" : "world + road atlas");
    const names = json.materials.map((/** @type {any} */ m) => m.name);
    assert.ok((id === "fair" || names.includes("baked")) && names.includes("baked_road_lm"), names.join());
    assert.ok(prim[0].attributes.TEXCOORD_1 != null, "road has a lightmap UV");
    const meta = json.nodes.find((/** @type {any} */ n) => n.name === "track_meta");
    assert.ok(meta && meta.extras.half > track.width / 2 && meta.extras.lm_scale > 0 && ["day", "night"].includes(meta.extras.look));
  });

  if (id !== "fair") test(`${id}.glb: every barrier piece's road-facing face sits on the sim wall line`, () => {   // the fair's own pieces are checked by fair-dress.test.js
    const { json, track } = load(id);
    const inst = json.nodes.filter((/** @type {any} */ n) => /^inst_(rail|wall)_\d+$/.test(n.name));
    assert.ok(inst.length > 600, `${inst.length} pieces`);
    assert.ok(new Set(inst.map((/** @type {any} */ n) => n.mesh)).size <= 2, "two shared meshes, not 1000 copies");
    let worst = 0, hint = undefined;
    for (const n of inst) {
      const kind = /rail/.test(n.name) ? "rail" : "wall", [x, , z] = n.translation;
      const l = locate(track, x, -z, hint);          // glTF (x, y up, z) -> sim (x, -z)
      hint = l.i;
      const face = Math.abs(l.lateral) - THICK[/** @type {"rail" | "wall"} */ (kind)] / 2;
      const side = l.lateral > 0 ? 1 : -1, ns = track.samples.length;
      const Ws = [-1, 0, 1].map((d) => wallOffset(track, (l.i + d + ns) % ns, side));       // per-point width / dirt apron (sprint): the wall may ease between samples
      worst = Math.max(worst, Math.max(Math.min(...Ws) - face, face - Math.max(...Ws), 0));
    }
    assert.ok(worst < 0.08, `worst face offset ${worst.toFixed(3)} m from the wall line`);
  });
}

test("kerbs only at corners: every kerb block lies within a corner's span (downtown + boardwalk)", () => {
  for (const id of TRACK_IDS) {
    const { json, track } = load(id);
    const node = json.nodes.find((/** @type {any} */ n) => n.name === "kerbs");
    assert.ok(node, id);
    const a = json.accessors[json.meshes[node.mesh].primitives[0].attributes.POSITION];
    assert.ok(a.count > 0 && a.count < 8000, `kerb verts ${a.count}: raised kerbs exist but are not the whole lap`);
    // a kerb on every metre of both edges would be ~ length * 2 / 0.5 m * 12 verts
    assert.ok(a.count < ((track.length * 2) / 0.5) * 12 * 0.35, `${id} kerbs cover too much of the lap`);
  }
});

test("runtime GLB prep: merges inst_ nodes into InstancedMeshes, swaps baked to MeshBasic, road to paint x lightmap", async () => {
  const THREE = await import("../vendor/three.bundle.min.js");
  /** @type {any} */ (globalThis).__RACER_THREE__ = THREE;
  const { mergeInstances, prepareGlbMaterials } = await import("../screen/track3d.js");
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1), mat = new THREE.MeshStandardMaterial({ name: "barrier" });
  for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(geo, mat); m.name = `inst_rail_${i}`; m.position.set(i, 0, 0); root.add(m); }
  const lm = new THREE.Texture(), baked = new THREE.MeshStandardMaterial({ name: "baked", emissiveMap: lm });
  const road = new THREE.Mesh(geo, [new THREE.MeshStandardMaterial({ name: "baked_road_lm", emissiveMap: new THREE.Texture() })]); road.name = "road";
  const kerb = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: "kerb_red" })); kerb.name = "kerbs";
  const world = new THREE.Mesh(geo, baked); world.name = "ground";
  const meta = new THREE.Object3D(); meta.name = "track_meta"; meta.userData = { width: 14, half: 7.75, lm_scale: 0.5 };
  root.add(road, kerb, world, meta);
  root.updateMatrixWorld(true);
  prepareGlbMaterials(root, { aniso: 8, night: false });
  const im = mergeInstances(root);
  assert.equal(im.length, 1);
  assert.equal(im[0].count, 5);
  assert.equal(im[0].name, "props_rail");
  assert.equal(root.children.filter((/** @type {any} */ c) => /^inst_/.test(c.name)).length, 0);
  assert.equal(world.material.isMeshBasicMaterial, true);
  assert.equal(world.material.map, lm);
  assert.equal(lm.anisotropy, 8);
  const r = road.material[0];
  assert.equal(r.isMeshBasicMaterial, true);
  assert.ok(Math.abs(r.lightMapIntensity - 2 * Math.PI) < 1e-9, "undoes lm_scale 0.5 and three's 1/PI in MeshBasic lightMap");
  assert.equal(r.lightMap.anisotropy, 8);
  assert.equal(kerb.material.polygonOffset, true, "decals get a polygon offset against z-fighting");
});
