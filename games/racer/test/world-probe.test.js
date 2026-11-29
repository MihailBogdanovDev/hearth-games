// @ts-check
// Task 1 spike (docs/31 §4.2-4.4): the world pipeline on a tiny probe scene. The fixture world-probe.glb is built by
// tools/blender/world/probe.py (Blender 5.0, `node games/racer/tools/blender.js games/racer/tools/blender/world/probe.py <out.glb>`) and proves, on the real exporter
// and the real three r186 loader, that the second colour set (baked sun / AO / wind), smoothed canopy normals, EXT_mesh_gpu_instancing and node extras survive,
// and that screen/world-glsl.js patches the plain MeshStandard shader. The GLSL itself is compiled by the browser probe (see the commit message), not here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { THREE } from "../screen/three.js";
import { parseGlb } from "../tools/glb.js";
import { WORLD_ATTR, WIND_AMP, patchWorld } from "../screen/world-glsl.js";
import { loadFile } from "./glb-node.js";

const FIXTURE = new URL("./fixtures/world-probe.glb", import.meta.url);
const glb = () => parseGlb(readFileSync(FIXTURE));
/** The glTF name of the baked channel: COLOR_1, or the custom `_BAKE` attribute when the exporter dropped it. */
const BAKE_GLTF = /** @type {string} */ (WORLD_ATTR) === "_bake" ? "_BAKE" : "COLOR_1";
const lin = (/** @type {number} */ v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const hexlin = (/** @type {string} */ h) => [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255));
/** @param {any} json @param {string} name */
const nodeOf = (json, name) => json.nodes.find((/** @type {any} */ n) => n.name === name);

test("probe.glb: EXT_mesh_gpu_instancing is used and the 5-child group is one instanced node", () => {
  const { json } = glb();
  assert.ok((json.extensionsUsed || []).includes("EXT_mesh_gpu_instancing"));
  const five = nodeOf(json, "props_probe_tree_0_0");
  assert.ok(five, "holder node");
  assert.notEqual(five.mesh, undefined, "the holder carries the mesh");
  const t = five.extensions?.EXT_mesh_gpu_instancing?.attributes?.TRANSLATION;
  assert.notEqual(t, undefined, "TRANSLATION");
  assert.equal(json.accessors[t].count, 5);
  const one = nodeOf(json, "props_probe_tree_1_0");
  assert.ok(one, "single-instance holder");
  assert.equal(one.extensions?.EXT_mesh_gpu_instancing, undefined, "a single instance is no instancing");
  assert.equal((one.children || []).length, 1);
  assert.notEqual(json.nodes[one.children[0]].mesh, undefined, "its one child is a mesh node");
});

test("probe.glb: the terrain keeps both colour sets", () => {
  const { json } = glb();
  const node = nodeOf(json, "scenery_tile_0_0");
  assert.ok(node && node.mesh !== undefined);
  const prims = json.meshes[node.mesh].primitives;
  assert.equal(prims.length, 1, "one primitive");
  const a = prims[0].attributes, acc = (/** @type {string} */ k) => json.accessors[a[k]];
  assert.ok(a.COLOR_0 !== undefined && a.NORMAL !== undefined);
  assert.equal(acc("COLOR_0").type, "VEC3"); assert.equal(acc("COLOR_0").componentType, 5126);
  assert.ok(a[BAKE_GLTF] !== undefined, `${BAKE_GLTF} present (attributes: ${Object.keys(a).join(", ")})`);
  assert.equal(acc(BAKE_GLTF).type, "VEC4");
  if (BAKE_GLTF === "COLOR_1") { assert.equal(acc(BAKE_GLTF).componentType, 5123); assert.equal(acc(BAKE_GLTF).normalized, true); }
  const tris = json.accessors[prims[0].indices].count / 3;
  assert.equal(tris, 32);
  assert.ok(acc("POSITION").count < 3 * tris, `shared vertices survive (${acc("POSITION").count} vertices for ${tris} triangles)`);
});

test("probe.glb: water has COLOR_0 and TEXCOORD_0 and no baked channel", () => {
  const { json } = glb();
  const w = json.meshes[nodeOf(json, "scenery_water").mesh].primitives[0].attributes;
  assert.ok(w.COLOR_0 !== undefined && w.TEXCOORD_0 !== undefined);
  assert.equal(w.COLOR_1, undefined); assert.equal(w._BAKE, undefined);
  assert.deepEqual(json.materials.map((/** @type {any} */ m) => m.name).sort(), ["water", "world_vc", "world_vc_foliage"]);
  assert.equal(json.images, undefined, "no textures");
});

test("probe.glb: world_meta carries its version and json payload as node extras", () => {
  const { json } = glb();
  const m = nodeOf(json, "world_meta");
  assert.equal(m.extras.version, 1);
  assert.deepEqual(JSON.parse(m.extras.json), { probe: true });
});

test("probe through three r186: an InstancedMesh of 5 with the node's name and extras", async () => {
  const gltf = await loadFile(FIXTURE);
  const m = gltf.scene.getObjectByName("props_probe_tree_0_0");
  assert.ok(m && m.isInstancedMesh, "an InstancedMesh");
  assert.equal(m.count, 5);
  assert.equal(m.userData.kind, "probe_tree");
  assert.equal(m.userData.h, 3.4); assert.equal(m.userData.r, 1.2); assert.equal(m.userData.sink, 0.1); assert.equal(m.userData.foliage, 1);
  assert.equal(m.geometry.attributes[WORLD_ATTR].itemSize, 4);
  assert.equal(m.material.name, "world_vc_foliage");
  const one = gltf.scene.getObjectByName("props_probe_tree_1_0");
  assert.ok(one && !one.isInstancedMesh && one.children.some((/** @type {any} */ c) => c.isMesh), "the single instance is a plain mesh child");
  assert.equal(one.userData.kind, "probe_tree", "the single-instance holder keeps its extras");
  // the five instances: yaw k * 0.7, scale 0.8 + 0.1 k
  const mat = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  for (let k = 0; k < 5; k++) {
    m.getMatrixAt(k, mat); mat.decompose(p, q, s);
    assert.ok(Math.abs(s.x - (0.8 + 0.1 * k)) < 1e-4 && Math.abs(s.y - (0.8 + 0.1 * k)) < 1e-4 && Math.abs(s.z - (0.8 + 0.1 * k)) < 1e-4, `scale ${k}: ${s.toArray()}`);
  }
});

test("probe values: albedo is linear palette, the baked channel is raw", async () => {
  const gltf = await loadFile(FIXTURE);
  const g = gltf.scene.getObjectByName("scenery_tile_0_0").geometry;
  const P = g.attributes.position, C = g.attributes.color, B = g.attributes[WORLD_ATTR];
  const green = hexlin("#4F9A3A"), sand = hexlin("#C9BBA0"), near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) < 2e-3;
  let west = 0, east = 0;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), yb = -P.getZ(i); // three z = -sim y
    const want = x < -1e-6 ? green : sand;
    assert.ok([0, 1, 2].every((k) => near(C.getComponent(i, k), want[k])), `vertex ${i} (x ${x}) albedo ${[0, 1, 2].map((k) => C.getComponent(i, k))}`);
    if (x < -1e-6) { west++; assert.ok(near(B.getX(i), 0), `sun at x ${x}: ${B.getX(i)}`); } else { east++; assert.ok(near(B.getX(i), 1), `sun at x ${x}: ${B.getX(i)}`); }
    assert.ok(near(B.getY(i), yb > 1e-6 ? 1 : 0.5), `ao at y ${yb}: ${B.getY(i)}`);
    assert.ok(near(B.getZ(i), 0) && near(B.getW(i), 1));
  }
  assert.ok(west > 0 && east > 0);
});

test("probe: the tree's baked channel is (1, 1, wind) with wind 0 on the trunk rising to 1 at the crown", async () => {
  const gltf = await loadFile(FIXTURE);
  const g = gltf.scene.getObjectByName("props_probe_tree_0_0").geometry;
  const P = g.attributes.position, B = g.attributes[WORLD_ATTR];
  let top = 0;
  for (let i = 0; i < P.count; i++) {
    const t = Math.min(1, Math.max(0, (P.getY(i) - 1.2) / 2.0)), w = t * t * (3 - 2 * t);
    assert.ok(Math.abs(B.getX(i) - 1) < 2e-3 && Math.abs(B.getY(i) - 1) < 2e-3 && Math.abs(B.getZ(i) - w) < 2e-3, `vertex ${i} y ${P.getY(i)}: ${[0, 1, 2].map((k) => B.getComponent(i, k))} want wind ${w}`);
    top = Math.max(top, B.getZ(i));
  }
  assert.ok(top > 0.9, `wind reaches the crown (${top})`);
});

test("probe canopy normals are the smoothed ones", async () => {
  const gltf = await loadFile(FIXTURE);
  const g = gltf.scene.getObjectByName("props_probe_tree_0_0").geometry;
  const P = g.attributes.position, N = g.attributes.normal, c = new THREE.Vector3(0, 2.5, 0);
  let n = 0;
  for (let i = 0; i < P.count; i++) {
    if (P.getY(i) <= 1.6) continue;
    n++;
    const want = new THREE.Vector3(P.getX(i), P.getY(i), P.getZ(i)).sub(c).normalize();
    const got = new THREE.Vector3(N.getX(i), N.getY(i), N.getZ(i)).normalize();
    assert.ok(want.dot(got) > 0.95, `canopy vertex ${i}: normal ${got.toArray()} vs radial ${want.toArray()}`);
  }
  assert.ok(n >= 20, `canopy vertices found: ${n}`);
});

// ---- patchWorld (the plain shader) ----
/** Resolve #include <chunk> the way three.js does. @param {string} src */
function resolve(src) {
  const re = /^[ \t]*#include +<([\w./]+)>/gm;
  let s = src;
  for (let i = 0; i < 30 && /#include/.test(s); i++) s = s.replace(re, (_m, n) => { const c = /** @type {any} */ (THREE.ShaderChunk)[n]; if (c === undefined) throw new Error(`no chunk ${n}`); return c; });
  return s;
}
const count = (/** @type {string} */ s, /** @type {string} */ c) => s.split(c).length - 1;
/** Open minus close of braces and parentheses: three's own chunks are not balanced as text (#if branches), so the patch is judged by what it adds. */
const skew = (/** @type {string} */ s) => [count(s, "{") - count(s, "}"), count(s, "(") - count(s, ")")];
const plain = () => { const L = /** @type {any} */ (THREE.ShaderLib).standard; return { vertexShader: /** @type {string} */ (L.vertexShader), fragmentShader: /** @type {string} */ (L.fragmentShader) }; };

test("patchWorld: plain shader resolves, reads the attribute, moves before project_vertex", () => {
  const sh = plain();
  assert.equal(patchWorld(sh, { attr: WORLD_ATTR }), true);
  assert.ok(sh.vertexShader.includes("#include <begin_vertex>") && sh.vertexShader.includes("#include <project_vertex>") && sh.fragmentShader.includes("#include <lights_fragment_end>"), "the includes stay (Comic's later replacements still find them)");
  const vs = resolve(sh.vertexShader), fs = resolve(sh.fragmentShader);
  assert.ok(!/#include/.test(vs + fs));
  assert.ok(vs.includes(`attribute vec4 ${WORLD_ATTR};`));
  assert.ok(vs.includes(`vWv = ${WORLD_ATTR}.xy;`));
  assert.ok(fs.includes("reflectedLight.indirectDiffuse *= vWv.y;"));
  assert.ok(fs.includes("reflectedLight.directDiffuse *= vWv.x;") && fs.includes("vec3 wvDirect = reflectedLight.directDiffuse;"));
  assert.ok(fs.indexOf("vec3 wvDirect") < fs.indexOf("reflectedLight.directDiffuse *= vWv.x;"), "the live term is kept before the bake");
  assert.ok(fs.indexOf("RE_IndirectDiffuse") < fs.indexOf("vec3 wvDirect"), "after the lights are summed");
  const a = vs.indexOf("vec3 transformed = vec3( position );"), w = vs.indexOf("#ifdef WORLD_WIND", a), m = vs.indexOf("transformed.x += wvW"), p = vs.indexOf("vec4 mvPosition = vec4( transformed, 1.0 );");
  assert.ok(a >= 0 && w > a && m > w && p > m, `the WORLD_WIND block sits between begin_vertex and project_vertex (${a} ${w} ${m} ${p})`);
  assert.ok(vs.includes("uniform float uWvTime;") && vs.includes("instanceMatrix"));
  assert.ok(vs.includes(`float wvW = ${WORLD_ATTR}.z * ${WIND_AMP};`), "WIND_AMP is written at full precision");
  const base = plain();
  assert.deepEqual(skew(vs), skew(resolve(base.vertexShader)), "the vertex additions are balanced");
  assert.deepEqual(skew(fs), skew(resolve(base.fragmentShader)), "the fragment additions are balanced");
  assert.ok(vs.includes("varying vec2 vWv;") && fs.includes("varying vec2 vWv;"));
});

test("patchWorld: a missing include returns false and leaves the shader as it was", () => {
  for (const [stage, inc] of /** @type {const} */ ([["fragmentShader", "#include <lights_fragment_end>"], ["fragmentShader", "#include <common>"], ["vertexShader", "#include <begin_vertex>"], ["vertexShader", "#include <common>"]])) {
    const sh = plain();
    sh[stage] = sh[stage].replace(inc, "");
    const before = { v: sh.vertexShader, f: sh.fragmentShader };
    const warn = console.warn; console.warn = () => {};
    try { assert.equal(patchWorld(sh, { attr: WORLD_ATTR }), false, inc); } finally { console.warn = warn; }
    assert.deepEqual({ v: sh.vertexShader, f: sh.fragmentShader }, before, `${inc}: untouched`);
  }
});
