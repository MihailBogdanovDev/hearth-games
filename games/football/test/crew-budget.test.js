// @ts-check
// The crew skin contract (docs/32 §2), read from the GLB JSON (no GLTFLoader, no DOM): one material `crew`, no images, vertex colour + kit + region + skin on every
// primitive, the budgets, the 53 shared joints in anims.glb order with the same rest pose, extra bones only after them and prefixed SPR_. Each character task
// is mandatory for all six characters. Same checks as games/racer/test/crew-budget.test.js, drawn as Couch Cup draws it (tail_kart hidden).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseGlb } from "../tools/build-crew3d.js";

const IDS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];

// HEAD_TOP lives in actors3d.js, which builds canvases: stub the document first
const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? /** @type {any} */ (t)[k] : () => {}), set: (t, k, v) => { /** @type {any} */ (t)[k] = v; return true; } });
/** @type {any} */ (globalThis).document = { createElement: () => ({ style: {}, width: 0, height: 0, getContext: () => ctx2d, addEventListener() {}, parentNode: null }) };
const { HEAD_TOP } = await import("../screen/actors3d.js");
const triangleCount = (/** @type {any} */ json) => json.nodes.filter((/** @type {any} */ n) => n.mesh !== undefined).reduce((/** @type {number} */ s, /** @type {any} */ n) => s + json.meshes[n.mesh].primitives.reduce((/** @type {number} */ t, /** @type {any} */ p) => t + (p.indices != null ? json.accessors[p.indices].count : json.accessors[p.attributes.POSITION].count) / 3, 0), 0);

const path = (/** @type {string} */ f) => fileURLToPath(new URL(`../assets/crew3d/${f}`, import.meta.url));
const COMP = /** @type {Record<string, number>} */ ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 });
const BYTES = /** @type {Record<number, number>} */ ({ 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 });

/** Accessor i as a flat array of numbers (strided views and every component type handled; normalised ones are NOT scaled).
 * @param {any} json @param {Buffer} bin @param {number} i */
function readAccessor(json, bin, i) {
  const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
  const nc = COMP[a.type], cs = BYTES[a.componentType], stride = bv.byteStride || nc * cs;
  const base = bin.byteOffset + (bv.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(bin.buffer, base, stride * (a.count - 1) + nc * cs);
  const get = /** @type {Record<number, string>} */ ({ 5126: "getFloat32", 5125: "getUint32", 5123: "getUint16", 5121: "getUint8", 5122: "getInt16", 5120: "getInt8" })[a.componentType];
  const out = new Array(a.count * nc);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < nc; c++) out[k * nc + c] = /** @type {any} */ (dv)[get](k * stride + c * cs, true);
  return out;
}

const anims = parseGlb(readFileSync(path("anims.glb")));
const nodeByName = (/** @type {any} */ json, /** @type {string} */ n) => json.nodes.find((/** @type {any} */ x) => x.name === n);
const jointNames = (/** @type {any} */ json) => json.skins[0].joints.map((/** @type {number} */ i) => json.nodes[i].name);
const near = (/** @type {number[] | undefined} */ a, /** @type {number[]} */ b) => (a || b.map((_, i) => (i === 3 ? 1 : 0))).every((x, i) => Math.abs(x - b[i]) <= 1e-4);


for (const id of IDS) {
  test(`${id}: one material crew, no images, vertex colour + kit + region + skin on every primitive, within budget`, () => {
    const file = path(`${id}_skin.glb`);
    const { json, bin } = parseGlb(readFileSync(file));
    assert.deepEqual(json.materials.map((/** @type {any} */ m) => m.name), ["crew"]);
    assert.ok(!json.images?.length && !json.textures?.length, "no images / textures");
    const meshNodes = json.nodes.filter((/** @type {any} */ n) => n.mesh !== undefined);
    const prims = meshNodes.flatMap((/** @type {any} */ n) => json.meshes[n.mesh].primitives.map((/** @type {any} */ p) => ({ node: n.name, p })));
    assert.ok(prims.length <= 3, `${prims.length} primitives in the file (limit 3)`);
    for (const { node, p } of prims) {
      for (const k of ["COLOR_0", "_KIT", "_REGION", "JOINTS_0", "WEIGHTS_0"]) assert.ok(p.attributes[k] !== undefined, `${node} has ${k}`);
      assert.equal(p.attributes.TEXCOORD_0, undefined, `${node} has no UVs`);
      assert.deepEqual(Object.keys(p.attributes).filter((k) => /^COLOR_/.test(k)), ["COLOR_0"], `${node}: only COLOR_0 (a COLOR_1 means the exporter wrote the colour elsewhere)`);
      const col = readAccessor(json, bin, p.attributes.COLOR_0), seen = new Set();
      for (let k = 0; k < col.length; k += 4) seen.add(`${col[k]},${col[k + 1]},${col[k + 2]}`);
      assert.ok(seen.size > 1, `${node}: COLOR_0 holds ${seen.size} distinct colour(s)`);
      assert.equal(p.material, 0, `${node} uses the one material`);
    }
    assert.ok(triangleCount(json) <= 20000, `${triangleCount(json)} triangles (limit 20000)`);
    assert.ok(statSync(file).size <= 1048576, `${statSync(file).size} bytes (limit 1 MiB)`);
    const drawn = meshNodes.filter((/** @type {any} */ n) => n.name !== "tail_kart").reduce((/** @type {number} */ s, /** @type {any} */ n) => s + json.meshes[n.mesh].primitives.length, 0);
    assert.ok(drawn <= 2, `${drawn} primitives drawn in Couch Cup (limit 2)`);

    let anyShirt = false;
    for (const { node, p } of prims) {
      const kit = readAccessor(json, bin, p.attributes._KIT), region = readAccessor(json, bin, p.attributes._REGION);
      assert.ok(kit.every((/** @type {number} */ v) => v === 0 || v === 1 || v === 2), `${node}: _KIT in {0, 1, 2}`);
      anyShirt = anyShirt || kit.includes(1);
      assert.ok(region.every((/** @type {number} */ v) => Number.isInteger(v) && v >= 0 && v <= 31), `${node}: _REGION integers 0..31`);
      const idx = readAccessor(json, bin, p.indices);
      for (let t = 0; t < idx.length; t += 3) {
        assert.ok(kit[idx[t]] === kit[idx[t + 1]] && kit[idx[t]] === kit[idx[t + 2]], `${node}: triangle ${t / 3} spans two kits`);
        assert.ok(region[idx[t]] === region[idx[t + 1]] && region[idx[t]] === region[idx[t + 2]], `${node}: triangle ${t / 3} spans two regions`);
      }
    }
    assert.ok(anyShirt, "at least one vertex has _KIT 1 (the shirt)");
  });

  test(`${id}: the 53 shared joints in anims.glb order with the same rest pose; extra bones only after them, prefixed SPR_; the node layout`, () => {
    const { json } = parseGlb(readFileSync(path(`${id}_skin.glb`)));
    const want = jointNames(anims.json), got = jointNames(json);
    assert.equal(want.length, 53);
    assert.deepEqual(got.slice(0, 53), want, "first 53 joints");
    assert.ok(got.slice(53).every((/** @type {string} */ n) => n.startsWith("SPR_")), "extra joints are SPR_*");
    for (const n of want) {
      const a = nodeByName(anims.json, n), b = nodeByName(json, n);
      assert.ok(near(b.translation, a.translation || [0, 0, 0]), `${n} translation`);
      assert.ok(near(b.rotation, a.rotation || [0, 0, 0, 1]), `${n} rotation`);
    }
    const rig = nodeByName(json, "Rig");
    assert.ok(rig, "node Rig");
    const kids = (rig.children || []).map((/** @type {number} */ i) => json.nodes[i].name);
    assert.ok(kids.includes("body") && kids.includes("root"), `Rig parents body and root (${kids})`);
    const wantScale = id === "dart" ? [1.12, 0.8, 1.12] : [1, 1, 1];
    assert.ok((rig.scale || [1, 1, 1]).length === 3 && (rig.scale || [1, 1, 1]).every((/** @type {number} */ v, /** @type {number} */ i) => Math.abs(v - wantScale[i]) < 1e-6), `Rig scale ${rig.scale}`);
    const meshes = json.nodes.filter((/** @type {any} */ n) => n.mesh !== undefined).map((/** @type {any} */ n) => n.name);
    assert.ok(meshes.includes("body"));
    assert.equal(meshes.includes("tail"), id !== "dart");
    assert.equal(meshes.includes("tail_kart"), id !== "dart");
  });

  test(`${id}: the name plate height HEAD_TOP is within 0.06 m of the skin's bind-pose top`, () => {
    const { json } = parseGlb(readFileSync(path(`${id}_skin.glb`)));
    const sy = (nodeByName(json, "Rig").scale || [1, 1, 1])[1];
    let top = -Infinity;
    for (const n of json.nodes) if ((n.name === "body" || n.name === "tail") && n.mesh !== undefined) for (const p of json.meshes[n.mesh].primitives) top = Math.max(top, json.accessors[p.attributes.POSITION].max[1] * sy);
    assert.ok(Math.abs(HEAD_TOP[id] - top) <= 0.06, `${id}: HEAD_TOP ${HEAD_TOP[id]} vs measured top ${top.toFixed(3)}`);
  });
}

const TAIL_N = { riot: 4, snaps: 6, ringo: 8, christy: 6 };
// The recipes' TAIL_PATH (Blender axes, crew/recipes/<id>.py), copied here because the test must not run Python; the chain joints are TAIL_PATH resampled to N + 1 points by arc length (shapes.resample).
const TAIL_PATH = /** @type {Record<string, number[][]>} */ ({
  riot: [[0, .10, .955], [0, .25, .975], [0, .40, .915], [0, .52, .80], [0, .585, .67]],
  snaps: [[0, .10, .95], [0, .27, .93], [0, .46, .84], [0, .64, .69], [0, .76, .52]],
  ringo: [[0, .10, .95], [0, .26, .93], [0, .42, .84], [0, .55, .71], [0, .66, .60], [0, .77, .55], [0, .87, .58], [0, .91, .67], [0, .86, .75], [0, .78, .73]],
  christy: [[0, .10, .95], [0, .24, .90], [0, .40, .80], [0, .56, .64], [0, .70, .46], [0, .83, .30], [0, .96, .18], [0, 1.10, .10]],
});
/** @param {number[][]} P @param {number} n n + 1 points evenly spaced by arc length */
function resample(P, n) {
  const d = [0]; for (let i = 1; i < P.length; i++) d.push(d[i - 1] + Math.hypot(...P[i].map((v, k) => v - P[i - 1][k])));
  return Array.from({ length: n + 1 }, (_, j) => { const t = (d[d.length - 1] * j) / n; let i = 1; while (i < d.length - 1 && d[i] < t) i++; const u = (t - d[i - 1]) / (d[i] - d[i - 1]); return P[i - 1].map((v, k) => v + (P[i][k] - v) * u); });
}
test("tail chains: riot 57, snaps 59, ringo 61, christy 59 joints; the extras are SPR_tail_1..N in order; dart 53", () => {
  for (const id of ["riot", "snaps", "ringo", "christy", "dart"]) {
    const { json, bin } = parseGlb(readFileSync(path(`${id}_skin.glb`)));
    const got = jointNames(json), n = /** @type {any} */ (TAIL_N)[id] || 0;
    assert.equal(got.length, 53 + n, `${id} joints`);
    assert.deepEqual(got.slice(53), Array.from({ length: n }, (_, i) => `SPR_tail_${i + 1}`), `${id} extras`);
    if (n) {
      const parent = (/** @type {string} */ nm) => { const i = json.nodes.findIndex((/** @type {any} */ x) => x.name === nm); const q = json.nodes.find((/** @type {any} */ x) => (x.children || []).includes(i)); return q && q.name; };
      assert.equal(parent("SPR_tail_1"), "DEF-hips");
      for (let i = 2; i <= n; i++) assert.equal(parent(`SPR_tail_${i}`), `SPR_tail_${i - 1}`);
      assert.ok(json.nodes.find((/** @type {any} */ x) => x.name === `SPR_tail_${n}`).extras.sprTip, `${id} sprTip`);
      // each bone head is the bind-pose position (inverse of its inverse-bind matrix: -R^T t) and lies on the resampled TAIL_PATH (Blender (x, y, z) is glTF (x, z, -y)); 1 mm covers float32 and the bone round trip
      const ibm = readAccessor(json, bin, json.skins[0].inverseBindMatrices), want = resample(TAIL_PATH[id], n);
      for (let i = 1; i <= n; i++) {
        const m = ibm.slice((52 + i) * 16, (53 + i) * 16), t = [m[12], m[13], m[14]];
        const head = [0, 1, 2].map((r) => -(m[r * 4] * t[0] + m[r * 4 + 1] * t[1] + m[r * 4 + 2] * t[2]));
        const w = [want[i - 1][0], want[i - 1][2], -want[i - 1][1]];
        assert.ok(head.every((v, k) => Math.abs(v - w[k]) < 1e-3), `${id} SPR_tail_${i} head ${head.map((v) => v.toFixed(4))} vs path ${w.map((v) => v.toFixed(4))}`);
      }
      const tip = want[n], sp = json.nodes.find((/** @type {any} */ x) => x.name === `SPR_tail_${n}`).extras.sprTip;
      assert.ok([tip[0], tip[2], -tip[1]].every((v, k) => Math.abs(v - sp[k]) < 1e-3), `${id} sprTip is the end of TAIL_PATH`);
    }
  }
});

test("silk: 68 joints, the 15 after the 53 are SPR_neck_1..5 then SPR_tail_1..10", () => {
  const { json } = parseGlb(readFileSync(path("silk_skin.glb")));
  const got = jointNames(json);
  assert.equal(got.length, 68);
  assert.deepEqual(got.slice(53), [...[1, 2, 3, 4, 5].map((i) => `SPR_neck_${i}`), ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => `SPR_tail_${i}`)]);
  // the hierarchy Tasks 11-12 rely on: the neck chain and DEF-head are both children of DEF-neck (siblings, never in series), the tail chain hangs off DEF-hips, each chain linked in order
  const parent = (/** @type {string} */ n) => { const i = json.nodes.findIndex((/** @type {any} */ x) => x.name === n); const p = json.nodes.find((/** @type {any} */ x) => (x.children || []).includes(i)); return p && p.name; };
  assert.equal(parent("SPR_neck_1"), "DEF-neck");
  assert.equal(parent("DEF-head"), "DEF-neck");
  assert.equal(parent("SPR_tail_1"), "DEF-hips");
  for (let i = 2; i <= 5; i++) assert.equal(parent(`SPR_neck_${i}`), `SPR_neck_${i - 1}`);
  for (let i = 2; i <= 10; i++) assert.equal(parent(`SPR_tail_${i}`), `SPR_tail_${i - 1}`);
  // glTF has joint heads only: the rest tip of each chain is in the last bone's extras (character space, glTF axes)
  // Silk: the neck chain ends at NECK_PTS[-1] and the tail chain at TAIL_PATH[-1] of crew/recipes/silk.py (Blender (x, y, z) is glTF (x, z, -y)); 1 mm covers float32
  const SILK_TIP = /** @type {Record<string, number[]>} */ ({ SPR_neck_5: [0.0, 0.005, 1.925], SPR_tail_10: [0.24, -0.20, 0.04] });
  for (const n of ["SPR_neck_5", "SPR_tail_10"]) {
    const tip = nodeByName(json, n).extras?.sprTip, w = SILK_TIP[n];
    assert.ok(Array.isArray(tip) && tip.length === 3 && tip.every(Number.isFinite), `${n}.extras.sprTip`);
    assert.ok([w[0], w[2], -w[1]].every((v, k) => Math.abs(v - tip[k]) < 1e-3), `${n} sprTip is the end of its recipe path, got ${tip}`);
  }
});
