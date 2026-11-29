// Load-time merge of look-alike primitives (screen/glb-merge.js): Sunny Sprint Park's 822-material ground becomes one vertex-coloured mesh with the
// same colours, other materials and nodes are left alone, and the real GLBs come out right (docs/30 §3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { THREE } from "../screen/three.js";
import { mergeColourPrims, materialKey } from "../screen/glb-merge.js";
import { TRACK_IDS } from "../tools/build-tracks.js";
import { loadTrackGlb } from "./glb-node.js";

/** A one-triangle indexed mesh at x offset `x`. @param {any} mat @param {number} x @param {string} [name] */
function tri(mat, x, name = "p") {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([x, 0, 0, x + 1, 0, 0, x, 0, 1], 3));
  g.setIndex([0, 1, 2]);
  const m = new THREE.Mesh(g, mat); m.name = name;
  return m;
}
const mat = (/** @type {number} */ hex, /** @type {any} */ extra = {}) => new THREE.MeshStandardMaterial({ color: hex, flatShading: true, roughness: 1, ...extra });
/** A Group of meshes, as a multi-primitive glTF mesh loads. @param {any[]} kids @param {string} [name] */
function group(kids, name = "scenery_ground") { const g = new THREE.Group(); g.name = name; for (const k of kids) g.add(k); const root = new THREE.Group(); root.add(g); return { root, g }; }

test("materials that differ only in colour merge into one vertex-coloured mesh with the same colours", () => {
  const cols = [0xff0000, 0x00ff00, 0x0000ff];
  const { root, g } = group(cols.map((c, i) => tri(mat(c), i * 2, `ground_${i}`)));
  const exp = cols.map((c) => new THREE.Color(c));
  const st = mergeColourPrims(root);
  assert.equal(g.children.length, 1);
  assert.deepEqual([st.meshesBefore, st.meshesAfter, st.materialsBefore, st.materialsAfter], [3, 1, 3, 1]);
  const m = g.children[0];
  assert.equal(m.name, "scenery_ground");
  assert.equal(m.material.vertexColors, true);
  assert.equal(m.material.color.getHex(), 0xffffff, "the material is white: the colour lives in the vertices");
  assert.equal(m.material.flatShading, true, "a normal-less ground stays flat-shaded");
  assert.equal(m.geometry.attributes.position.count, 9);
  assert.deepEqual([...m.geometry.index.array], [0, 1, 2, 3, 4, 5, 6, 7, 8], "indices offset per piece");
  const c = m.geometry.attributes.color.array;
  cols.forEach((_, i) => { for (let v = 0; v < 3; v++) assert.deepEqual([c[(i * 3 + v) * 3], c[(i * 3 + v) * 3 + 1], c[(i * 3 + v) * 3 + 2]], [exp[i].r, exp[i].g, exp[i].b], `piece ${i} vertex ${v}`); });
  assert.equal(m.geometry.attributes.normal, undefined, "no normals were invented");
});

test("materials that differ in anything but colour stay apart", () => {
  const { root, g } = group([tri(mat(0xff0000), 0), tri(mat(0x00ff00), 2), tri(mat(0x0000ff, { roughness: 0.3 }), 4), tri(mat(0x123456, { side: THREE.DoubleSide }), 6)]);
  mergeColourPrims(root);
  assert.equal(g.children.length, 3, "red + green merge; rough and double-sided do not");
  assert.notEqual(materialKey(mat(1)), materialKey(mat(1, { roughness: 0.2 })));
  assert.equal(materialKey(mat(1)), materialKey(mat(2)));
  const t = new THREE.Texture();
  assert.notEqual(materialKey(mat(1, { map: t })), materialKey(mat(1)));
  assert.equal(materialKey(mat(1, { map: t })), materialKey(mat(2, { map: t })));
});

test("only a Group of plain sibling meshes is touched: transparent, vertex-coloured and inst_ nodes are left", () => {
  const root = new THREE.Group();
  const lone = group([tri(mat(1), 0), tri(mat(2), 2)], "ok");
  const glass = group([tri(mat(1, { transparent: true, opacity: 0.5 }), 0), tri(mat(2, { transparent: true, opacity: 0.5 }), 2)], "glass");
  const vc = group([tri(mat(1, { vertexColors: true }), 0), tri(mat(2, { vertexColors: true }), 2)], "vc");
  const shared = mat(5), pieces = group([tri(shared, 0, "inst_wall_0"), tri(shared, 2, "inst_wall_1")], "pieces");
  const mixed = group([tri(mat(1), 0), new THREE.Group()], "mixed");   // a non-mesh child: not a primitive group
  for (const x of [lone, glass, vc, pieces, mixed]) root.add(x.root);
  mergeColourPrims(root);
  assert.equal(lone.g.children.length, 1);
  for (const x of [glass, vc, pieces]) assert.equal(x.g.children.length, 2, x.g.name);
  assert.equal(mixed.g.children.length, 2);
  // a scene root with unrelated meshes is never baked together
  const flat = new THREE.Group(); flat.add(tri(mat(1), 0, "a"), tri(mat(2), 2, "b"));
  const st = mergeColourPrims(flat);
  assert.equal(flat.children.length, 2); assert.equal(st.groups, 0);
});

test("a child's own transform is baked into the merged positions, and uvs and normals carry over", () => {
  const mk = (/** @type {number} */ hex, /** @type {number} */ x) => {
    const m = tri(mat(hex), 0);
    m.geometry.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    m.geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
    m.position.set(x, 5, 0);
    return m;
  };
  const { root, g } = group([mk(1, 10), mk(2, 20)]);
  mergeColourPrims(root);
  const geo = g.children[0].geometry, p = geo.attributes.position.array;
  assert.deepEqual([p[0], p[1], p[2]], [10, 5, 0]);
  assert.deepEqual([p[9], p[10], p[11]], [20, 5, 0]);
  assert.equal(geo.attributes.uv.count, 6); assert.equal(geo.attributes.normal.count, 6);
});

for (const id of TRACK_IDS) {
  test(`${id}.glb: merging keeps every ground vertex colour exactly, and leaves no fan of look-alike materials`, async () => {
    const gltf = await loadTrackGlb(id);
    /** @type {{ n: number, c: any }[]} */ const exp = [];
    gltf.scene.traverse((/** @type {any} */ o) => { if (o.isMesh && o.parent?.name === "scenery_ground") exp.push({ n: o.geometry.attributes.position.count, c: o.material.color.clone() }); });
    mergeColourPrims(gltf.scene);
    const ground = gltf.scene.getObjectByName("scenery_ground");
    if (exp.length) {
      assert.equal(ground.children.length, 1, "one ground mesh");
      const col = ground.children[0].geometry.attributes.color.array;
      let off = 0, bad = 0;
      for (const e of exp) { for (let i = 0; i < e.n; i++) { const j = (off + i) * 3; if (col[j] !== e.c.r || col[j + 1] !== e.c.g || col[j + 2] !== e.c.b) bad++; } off += e.n; }
      assert.equal(bad, 0, `${bad} vertices changed colour`);
      assert.equal(col.length, off * 3);
    }
    // nothing like the 822-material ground may come back: no primitive group holds a pile of meshes
    gltf.scene.traverse((/** @type {any} */ o) => {
      if (o.isGroup && o.children.length > 1 && o.children.every((/** @type {any} */ c) => c.isMesh)) assert.ok(o.children.length <= 8, `${id}/${o.name} still has ${o.children.length} primitives`);
    });
  });
}
