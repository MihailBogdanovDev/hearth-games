// @ts-check
// Load-time merge of look-alike primitives (docs/30 §3). A glTF mesh with several primitives loads as a Group of Meshes, one geometry,
// one material and one draw call each. Sunny Sprint Park's `scenery_ground` is one mesh of 822 primitives with 822 materials that
// differ only in base colour (track_gen.py's far-ground colour map). mergeColourPrims folds every set of sibling meshes whose
// materials match except for `color` into ONE mesh: positions (and other attributes) concatenated, the base colour written per
// vertex, one material (white, vertexColors on). Same pixels: the colour is the same linear value, and a ground without normals
// stays flat-shaded (the cloned material keeps flatShading). The GLB on disk is untouched.

import { THREE } from "./three.js";

/** Material keys that never decide whether two materials look alike (identity, bookkeeping, and the one thing the merge moves to vertices). */
const SKIP = new Set(["id", "uuid", "name", "color", "version", "userData", "needsUpdate"]);

/** A string that is equal for two materials exactly when they differ at most in `color` (name, uuid): type, every plain value, vector / colour
 * value, and texture identity. @param {any} m */
export function materialKey(m) {
  /** @type {string[]} */ const out = [String(m.type)];
  for (const k of Object.keys(m).sort()) {
    if (SKIP.has(k) || k.startsWith("_")) continue;
    const v = m[k];
    if (v === null || typeof v === "number" || typeof v === "string" || typeof v === "boolean") out.push(`${k}=${v}`);
    else if (v && v.isTexture) out.push(`${k}=tex:${v.uuid}`);
    else if (v && v.isColor) out.push(`${k}=#${v.getHexString()}`);
    else if (v && typeof v.toArray === "function") out.push(`${k}=${JSON.stringify(v.toArray())}`);
    else if (v === undefined) continue;
    else out.push(`${k}=?`); // an object we cannot compare: never equal to another material
  }
  return out.join("|");
}

/** Can this mesh be folded into a merged one? Plain static triangles, own material, no vertex colours yet, nothing hanging off it.
 * @param {any} o */
function mergeable(o) {
  if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || o.children.length || !o.visible) return false;
  if (/^inst_/i.test(String(o.name || ""))) return false;        // mergeInstances turns these into one InstancedMesh: do not bake them flat
  const m = o.material, g = o.geometry;
  if (!m || Array.isArray(m) || !m.isMaterial || m.vertexColors || m.transparent || m.isShaderMaterial || m.isRawShaderMaterial) return false;
  if (!g || !g.attributes?.position || g.attributes.color || g.groups?.length || Object.keys(g.morphAttributes || {}).length) return false;
  for (const a of Object.values(g.attributes)) if (/** @type {any} */ (a).isInterleavedBufferAttribute) return false;
  return true;
}

/** What the geometry and mesh must share: attribute set and layout, indexed or not, and the mesh flags that change how it draws. @param {any} o */
function layoutKey(o) {
  const g = o.geometry;
  const attrs = Object.keys(g.attributes).sort().map((n) => { const a = g.attributes[n]; return `${n}:${a.itemSize}:${a.array.constructor.name}:${a.normalized ? 1 : 0}`; });
  return [attrs.join(","), g.index ? "i" : "n", o.renderOrder, o.layers.mask, o.castShadow ? 1 : 0, o.receiveShadow ? 1 : 0, o.frustumCulled ? 1 : 0, o.matrixAutoUpdate ? 1 : 0].join(";");
}

/** One merged mesh from `list` (same parent, same layout and material key). Child matrices are baked into positions and normals.
 * @param {any[]} list @param {any} parent */
function build(list, parent) {
  const first = list[0], names = Object.keys(first.geometry.attributes);
  let verts = 0, idx = 0;
  const indexed = !!first.geometry.index;
  for (const o of list) { verts += o.geometry.attributes.position.count; idx += indexed ? o.geometry.index.count : o.geometry.attributes.position.count; }
  /** @type {Record<string, { arr: any, size: number, norm: boolean }>} */ const out = {};
  for (const n of names) { const a = first.geometry.attributes[n]; out[n] = { arr: new a.array.constructor(verts * a.itemSize), size: a.itemSize, norm: !!a.normalized }; }
  const colour = new Float32Array(verts * 3), index = new Uint32Array(idx);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  let vo = 0, io = 0;
  for (const o of list) {
    o.updateMatrix?.();
    const g = o.geometry, n = g.attributes.position.count, m = o.matrix, identity = m.equals(new THREE.Matrix4());
    nm.getNormalMatrix(m);
    for (const name of names) {
      const a = g.attributes[name], dst = out[name];
      if (identity || (name !== "position" && name !== "normal")) { dst.arr.set(a.array, vo * dst.size); continue; }
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(a, i);
        if (name === "position") v.applyMatrix4(m); else v.applyMatrix3(nm).normalize();
        dst.arr[(vo + i) * 3] = v.x; dst.arr[(vo + i) * 3 + 1] = v.y; dst.arr[(vo + i) * 3 + 2] = v.z;
      }
    }
    const c = o.material.color;
    for (let i = 0; i < n; i++) { colour[(vo + i) * 3] = c.r; colour[(vo + i) * 3 + 1] = c.g; colour[(vo + i) * 3 + 2] = c.b; }
    if (indexed) { const src = g.index.array; for (let i = 0; i < src.length; i++) index[io + i] = src[i] + vo; io += src.length; }
    else { for (let i = 0; i < n; i++) index[io + i] = vo + i; io += n; }
    vo += n;
  }
  const geo = new THREE.BufferGeometry();
  for (const n of names) geo.setAttribute(n, new THREE.BufferAttribute(out[n].arr, out[n].size, out[n].norm));
  geo.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  geo.setIndex(new THREE.BufferAttribute(verts > 65535 ? index : new Uint16Array(index), 1));
  const mat = first.material.clone();
  mat.color.setRGB(1, 1, 1);
  mat.vertexColors = true;
  const stem = new Set(list.map((o) => String(o.material.name || "").replace(/_\d+$/, "")));
  mat.name = stem.size === 1 && [...stem][0] ? [...stem][0] : `${parent.name || "prims"}_merged`;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = String(parent.name || first.name || "merged");
  mesh.renderOrder = first.renderOrder; mesh.layers.mask = first.layers.mask;
  mesh.castShadow = first.castShadow; mesh.receiveShadow = first.receiveShadow; mesh.frustumCulled = first.frustumCulled;
  return mesh;
}

/** Fold sibling meshes of a primitive Group whose materials differ only by base colour into one vertex-coloured mesh each. Only a Group whose children are all
 * plain leaf meshes (what a multi-primitive glTF mesh loads as) is touched, so unrelated scene nodes are never baked together.
 * @param {any} root the loaded scene @param {{ min?: number }} [opts] min: fewest meshes worth merging (default 2)
 * @returns {{ groups: number, meshesBefore: number, meshesAfter: number, materialsBefore: number, materialsAfter: number }} */
export function mergeColourPrims(root, opts = {}) {
  const min = Math.max(2, opts.min ?? 2);
  /** @type {any[]} */ const parents = [];
  root.traverse((/** @type {any} */ o) => { if (o !== root && !o.isScene && o.isGroup && o.children.length >= min && o.children.every(mergeable)) parents.push(o); });
  const mats = (/** @type {any[]} */ list) => new Set(list.map((o) => o.material)).size;
  const st = { groups: 0, meshesBefore: 0, meshesAfter: 0, materialsBefore: 0, materialsAfter: 0 };
  for (const p of parents) {
    const kids = p.children.slice();
    /** @type {Map<string, any[]>} */ const buckets = new Map();
    for (const c of kids) { const k = `${layoutKey(c)}#${materialKey(c.material)}`; const list = buckets.get(k) || []; list.push(c); buckets.set(k, list); }
    st.meshesBefore += kids.length; st.materialsBefore += mats(kids);
    let after = 0; /** @type {any[]} */ const remaining = [];
    for (const list of buckets.values()) {
      if (list.length < min) { after += list.length; remaining.push(...list); continue; }
      const mesh = build(list, p);
      for (const o of list) { p.remove(o); o.geometry.dispose(); o.material.dispose?.(); }
      p.add(mesh); after++; remaining.push(mesh); st.groups++;
    }
    st.meshesAfter += after; st.materialsAfter += mats(remaining);
  }
  return st;
}
