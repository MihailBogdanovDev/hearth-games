// @ts-check
// The runtime half of the world contract (docs/31 §4.2, §4.4): fromGlb on the Task 1 probe fixture turns the glTF materials `world_vc` and
// `world_vc_foliage` into two shared lit materials (vertex colours + the baked second colour set, patched by screen/world-glsl.js), keeps `water`
// for ambient3d, and `tick(clock)` drives the wind uniform. The GLSL itself is compiled by the browser probe, not here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { THREE } from "../screen/three.js";
import { fromGlb } from "../screen/track3d.js";
import { loadFile } from "./glb-node.js";

const FIXTURE = new URL("./fixtures/world-probe.glb", import.meta.url);
/** The probe, through the real loader and the real fromGlb. */
async function probe() {
  const gltf = await loadFile(FIXTURE), built = fromGlb(gltf, { night: false });
  /** @type {any[]} */ const meshes = [];
  built.group.traverse((/** @type {any} */ o) => { if (o.isMesh) meshes.push(o); });
  return { built, meshes, byName: (/** @type {string} */ n) => built.group.getObjectByName(n) };
}
const std = () => /** @type {any} */ (THREE.ShaderLib).standard;
const shaderOf = (/** @type {any} */ m) => {
  const sh = { uniforms: THREE.UniformsUtils.clone(std().uniforms), vertexShader: /** @type {string} */ (std().vertexShader), fragmentShader: /** @type {string} */ (std().fragmentShader) };
  m.onBeforeCompile(sh, {});
  return sh;
};

test("fromGlb turns the world materials into two shared lit materials", async () => {
  const { meshes, byName } = await probe();
  const vc = meshes.filter((m) => m.material.name === "world_vc"), fol = meshes.filter((m) => m.material.name === "world_vc_foliage");
  assert.ok(vc.length >= 1 && fol.length >= 2, `world_vc meshes ${vc.length}, foliage meshes ${fol.length}`);
  assert.equal(new Set(vc.map((m) => m.material)).size, 1, "one world_vc material for every mesh");
  assert.equal(new Set(fol.map((m) => m.material)).size, 1, "one world_vc_foliage material for every mesh");
  const a = vc[0].material, b = fol[0].material;
  assert.notEqual(a, b);
  for (const m of [a, b]) {
    assert.ok(m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial); assert.equal(m.vertexColors, true);
    assert.equal(m.roughness, 1); assert.equal(m.metalness, 0);
    assert.equal(m.defines.WORLD_VC, "");
    assert.equal(typeof m.onBeforeCompile, "function");
  }
  assert.equal(a.flatShading, true); assert.equal(a.defines.WORLD_WIND, undefined); assert.equal(a.customProgramCacheKey(), "world:vc");
  assert.equal(b.flatShading, false); assert.equal(b.defines.WORLD_WIND, ""); assert.equal(b.customProgramCacheKey(), "world:foliage");
  assert.equal(byName("scenery_tile_0_0").material, a, "the terrain is world_vc");
  assert.equal(byName("props_probe_tree_0_0").material, b, "the instanced trees are foliage");
  const water = byName("scenery_water");
  assert.ok(water.material.isMeshBasicMaterial, "water is ambient3d's unlit material");
  assert.ok(!meshes.some((m) => /^(world_vc|world_vc_foliage)$/.test(m.material.name) && m.material.isMeshBasicMaterial));
});

test("the world shader is the patched MeshStandard one: baked channel read, live sun term kept", async () => {
  const { meshes } = await probe();
  const a = meshes.find((m) => m.material.name === "world_vc").material, b = meshes.find((m) => m.material.name === "world_vc_foliage").material;
  const sa = shaderOf(a), sb = shaderOf(b);
  for (const s of [sa, sb]) { assert.ok(s.vertexShader.includes("vWv = color_1.xy;")); assert.ok(s.fragmentShader.includes("vec3 wvDirect = reflectedLight.directDiffuse;")); }
});

test("the wind clock reaches the shader", async () => {
  const { built, meshes } = await probe();
  const fol = meshes.find((m) => m.material.name === "world_vc_foliage").material, sh = shaderOf(fol);
  assert.ok(sh.uniforms.uWvTime && "value" in sh.uniforms.uWvTime, "supplied");
  const u = sh.uniforms.uWvTime;
  assert.equal(u.value, 0);
  built.tick(4.5);
  assert.equal(u.value, 4.5, "tick sets the very object the shader holds");
  const other = shaderOf(meshes.find((m) => m.material.name === "world_vc").material);
  assert.equal(other.uniforms.uWvTime, u, "one clock for both world materials");
  built.tick(5);
  assert.equal(u.value, 5);
});

// ---- found with the real-GPU screenshot harness (it freezes Math.random, so every three.js uuid is equal and GLTFLoader's "ClonedMaterial:<uuid>" cache hands the fair's
// barrier the world_vc clone: a world shader on a geometry with no baked set read (0, 0, 0, 0) and drew solid black) ----
test("a world_vc mesh whose geometry has no baked set gets the neutral bake (sun 1, AO 1, wind 0), one that has it keeps its own", async () => {
  const { prepareGlbMaterials } = await import("../screen/track3d.js");
  const { WORLD_ATTR } = await import("../screen/world-glsl.js");
  const geo = (/** @type {number} */ n) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(new Array(n * 3).fill(0), 3)); return g; };
  const bare = geo(5), baked = geo(3);
  baked.setAttribute(WORLD_ATTR, new THREE.Float32BufferAttribute([0.25, 0.5, 0.75, 1, 0.25, 0.5, 0.75, 1, 0.25, 0.5, 0.75, 1], 4));
  const root = new THREE.Group();
  const mk = (/** @type {any} */ g, /** @type {string} */ name, /** @type {string} */ mat) => { const m = new THREE.Mesh(g, Object.assign(new THREE.MeshStandardMaterial(), { name: mat })); m.name = name; root.add(m); return m; };
  mk(bare, "a", "world_vc"); mk(baked, "b", "world_vc_foliage"); const plain = mk(geo(2), "c", "barrier");
  prepareGlbMaterials(root, { aniso: 1, night: false });
  const a = bare.attributes[WORLD_ATTR];
  assert.ok(a && a.itemSize === 4 && a.count === 5, "the bare geometry got one");
  for (let i = 0; i < 5; i++) assert.deepEqual([a.getX(i), a.getY(i), a.getZ(i), a.getW(i)], [1, 1, 0, 1]);
  assert.deepEqual([baked.attributes[WORLD_ATTR].getX(0), baked.attributes[WORLD_ATTR].getY(0)], [0.25, 0.5], "a real bake is never overwritten");
  assert.equal(plain.geometry.attributes[WORLD_ATTR], undefined, "a live-lit mesh is left alone");
});

test("the neutral bake fill warns once on the console (a track exported without its bake is noticed), a baked mesh never does", async () => {
  const { prepareGlbMaterials, resetNeutralWarning } = await import("../screen/track3d.js");
  const { WORLD_ATTR } = await import("../screen/world-glsl.js");
  const geo = (/** @type {boolean} */ baked) => {
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    if (baked) g.setAttribute(WORLD_ATTR, new THREE.Float32BufferAttribute(new Array(12).fill(0.5), 4));
    return g;
  };
  const run = (/** @type {boolean[]} */ list) => {
    const root = new THREE.Group();
    for (const b of list) { const m = new THREE.Mesh(geo(b), Object.assign(new THREE.MeshStandardMaterial(), { name: "world_vc" })); root.add(m); }
    const warn = console.warn, got = /** @type {string[]} */ ([]);
    console.warn = (/** @type {any[]} */ ...a) => { got.push(a.join(" ")); };
    try { prepareGlbMaterials(root, { aniso: 1, night: false }); } finally { console.warn = warn; }
    return got;
  };
  resetNeutralWarning();
  assert.deepEqual(run([true, true]), [], "a fully baked track is silent");
  const first = run([false, false, true]);
  assert.equal(first.length, 1, "two unbaked meshes: one warning");
  assert.match(first[0], /baked set/);
  assert.deepEqual(run([false]), [], "and only once per session");
});

test("the clouds' world_sky material is unlit in both looks: vertex colour only (MeshBasic, fogged), no halftone, a light outline, its own priming draw", async () => {
  const { prepareGlbMaterials } = await import("../screen/track3d.js");
  const C = await import("../screen/comic.js");
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)); geo.setAttribute("color", new THREE.Float32BufferAttribute(new Array(9).fill(0.9), 3));
  const root = new THREE.Group();
  const mk = (/** @type {string} */ name) => { const m = new THREE.Mesh(geo, Object.assign(new THREE.MeshStandardMaterial(), { name })); root.add(m); return m; };
  const a = mk("world_sky"), b = mk("world_sky"), v = mk("world_vc");
  prepareGlbMaterials(root, { aniso: 1, night: false });
  const m = a.material;
  assert.equal(a.material, b.material, "one shared sky material");
  assert.ok(m.isMeshBasicMaterial && !m.isMeshStandardMaterial, "plain look: MeshBasic (no light reaches it)");
  assert.equal(m.name, "world_sky"); assert.equal(m.vertexColors, true); assert.equal(m.fog, true);
  assert.ok(!m.onBeforeCompile.toString().includes("patchWorld") && !m.defines?.WORLD_VC, "no world bake patch");
  const f = C.flagsOf(m, "basic");
  assert.equal(f.dots, 0, "Comic look: no halftone band");
  assert.ok(f.ink > 0 && f.ink < 1, `only a light outline (${f.ink})`);
  assert.equal(f.glow, 0);
  assert.notEqual(C.primeKey(a), C.primeKey(v), "its own priming draw");
  const skyGeo = new THREE.BufferGeometry(); skyGeo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  const sky = new THREE.Mesh(skyGeo, Object.assign(new THREE.MeshStandardMaterial(), { name: "world_sky" })); root.add(sky);
  prepareGlbMaterials(root, { aniso: 1, night: false });
  assert.equal(skyGeo.attributes.color_1, undefined, "the sky needs no baked set: the neutral fill is for world_vc only");
});

test("mergeInstances groups by the geometry and material objects, not their uuids (a frozen Math.random makes every uuid equal)", async () => {
  const { mergeInstances } = await import("../screen/track3d.js");
  const root = new THREE.Group(), gA = new THREE.BoxGeometry(1, 1, 1), gB = new THREE.BoxGeometry(2, 1, 1), mat = new THREE.MeshStandardMaterial();
  gA.uuid = gB.uuid = "same";
  for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(i < 2 ? gA : gB, mat); m.name = `inst_${i < 2 ? "hedge" : "board"}_${i}`; root.add(m); }
  const im = mergeInstances(root);
  assert.deepEqual(im.map((o) => [o.name, o.count]).sort(), [["props_board", 1], ["props_hedge", 2]]);
  assert.notEqual(im[0].geometry, im[1].geometry);
});
