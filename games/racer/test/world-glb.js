// @ts-check
// Test helpers for the generated Hilltop Fair GLB (docs/31 §3-4): the real file through the real loader and track3d's fromGlb (cached), the sim<->three
// axis map, a terrain height sampler over the loaded tile meshes, GPU-instance decoding, the world_meta record and the road height from the baked samples.
// three.js axes are (x, z, -y) of the sim: sim (x, y, z) -> three (x, z, -y).
import { readFileSync } from "node:fs";
import { THREE } from "../screen/three.js";
import { fromGlb } from "../screen/track3d.js";
import { parseGlb } from "../tools/glb.js";
import { bakeTrack, indexAt } from "../track.js";
import { fair } from "../tracks/fair.js";
import { loadTrackGlb } from "./glb-node.js";

export const FAIR_GLB = new URL("../assets/tracks/fair.glb", import.meta.url);

/** @type {Promise<{ gltf: any, ready: any, json: any, meta: any, track: import("../track.js").Track }> | null} */
let cached = null;

/** The fair GLB as the game loads it: `gltf` (loader output), `ready` (fromGlb result: group, inst, tick ...), `json` (the file's JSON chunk), `meta` (world_meta), `track` (the baked sim track).
 * Cached: every test file shares one load. */
export function loadFairReady() {
  cached ??= (async () => {
    const gltf = await loadTrackGlb("fair");
    const json = parseGlb(readFileSync(FAIR_GLB)).json;
    const ready = fromGlb(gltf, { aniso: 1, night: false });
    return { gltf, ready, json, meta: worldMeta(json), track: bakeTrack(/** @type {any} */ (fair)) };
  })();
  return cached;
}

/** three (x, y, z) -> sim (x, y, z). @param {{ x: number, y: number, z: number }} v */
export const simOf = (v) => ({ x: v.x, y: -v.z, z: v.y });

/** The parsed `world_meta` payload (node extras.json). @param {any} json */
export function worldMeta(json) {
  const n = json.nodes.find((/** @type {any} */ o) => o.name === "world_meta");
  if (!n) throw new Error("no world_meta node");
  return JSON.parse(n.extras.json);
}

/** Road surface height at (s, lat) from the baked samples: centreline z (linear in s) + lat * sin(bank) (+ lat = left, + bank = left side up).
 * @param {import("../track.js").Track} track @param {number} s @param {number} lat */
export function roadZ(track, s, lat) {
  const S = track.samples, n = S.length, L = track.length, w = ((s % L) + L) % L, i = indexAt(track, w), j = (i + 1) % n, a = S[i], b = S[j];
  const sb = j === 0 ? L : b.s, f = Math.min(1, Math.max(0, (w - a.s) / (sb - a.s || 1)));
  const bank = ((a.bank + (b.bank - a.bank) * f) * Math.PI) / 180;
  return a.z + (b.z - a.z) * f + lat * Math.sin(bank);
}

/** Is this mesh one of the terrain tiles (`scenery_tile_<i>_<j>`) or the far mesh (`scenery_far`)? A multi-primitive glTF mesh loads as a Group of meshes, so the parent's name counts too.
 * @param {any} o */
const isTerrain = (o) => o.isMesh && /^scenery_(tile_\d+_\d+|far)$/.test(String(o.name || o.parent?.name || ""));

/** A height sampler over the loaded terrain: every triangle of `scenery_tile_*` / `scenery_far` (world transform applied), binned on a 2 m grid in sim xy,
 * barycentric z. Where triangles overlap (a landmark standing on a tile) the LOWEST surface wins: that is the ground. Returns null off the terrain.
 * @param {any} root @returns {(x: number, y: number) => number | null} */
export function terrainSampler(root) {
  /** @type {number[]} */ const tri = [];
  /** @type {Map<number, number[]>} */ const bins = new Map();
  const CELL = 2, key = (/** @type {number} */ cx, /** @type {number} */ cy) => (cx + 32768) * 65536 + (cy + 32768);
  const v = new THREE.Vector3();
  root.updateMatrixWorld?.(true);
  root.traverse((/** @type {any} */ o) => {
    if (!isTerrain(o)) return;
    const g = o.geometry, P = g.attributes.position, I = g.index;
    const W = new Float64Array(P.count * 3);
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); W[i * 3] = v.x; W[i * 3 + 1] = -v.z; W[i * 3 + 2] = v.y; }
    const nt = (I ? I.count : P.count) / 3;
    for (let t = 0; t < nt; t++) {
      const ids = [0, 1, 2].map((k) => (I ? I.getX(t * 3 + k) : t * 3 + k));
      const base = tri.length / 9;
      for (const id of ids) tri.push(W[id * 3], W[id * 3 + 1], W[id * 3 + 2]);
      const xs = ids.map((id) => W[id * 3]), ys = ids.map((id) => W[id * 3 + 1]);
      for (let cx = Math.floor(Math.min(...xs) / CELL); cx <= Math.floor(Math.max(...xs) / CELL); cx++) {
        for (let cy = Math.floor(Math.min(...ys) / CELL); cy <= Math.floor(Math.max(...ys) / CELL); cy++) {
          const k = key(cx, cy);
          const list = bins.get(k);
          if (list) list.push(base); else bins.set(k, [base]);
        }
      }
    }
  });
  return (x, y) => {
    const list = bins.get(key(Math.floor(x / CELL), Math.floor(y / CELL)));
    if (!list) return null;
    let best = /** @type {number | null} */ (null);
    for (const b of list) {
      const o = b * 9, x0 = tri[o], y0 = tri[o + 1], x1 = tri[o + 3], y1 = tri[o + 4], x2 = tri[o + 6], y2 = tri[o + 7];
      const d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(d) < 1e-12) continue;
      const a = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / d, c = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / d, e = 1 - a - c;
      if (a < -1e-9 || c < -1e-9 || e < -1e-9) continue;
      const z = a * tri[o + 2] + c * tri[o + 5] + e * tri[o + 8];
      if (best === null || z < best) best = z;
    }
    return best;
  };
}

/** Every instance of the meshes whose name matches `re`: GPU instances of an InstancedMesh (world matrix = mesh x instance matrix) and plain meshes (one instance).
 * `x, y, z` = the instance origin in sim axes, `yaw` = heading of its local x axis about sim z, `s` = scale along local x, `matrix` = its world matrix.
 * @param {any} root @param {RegExp} re
 * @returns {{ name: string, kind: string, x: number, y: number, z: number, yaw: number, s: number, geometry: any, matrix: any }[]} */
export function instancesOf(root, re) {
  /** @type {any[]} */ const out = [];
  root.updateMatrixWorld?.(true);
  root.traverse((/** @type {any} */ o) => {
    if (!o.isMesh || !re.test(String(o.name || ""))) return;
    const kind = o.userData?.kind ?? String(o.name).replace(/^props_/, "").replace(/_\d+_\d+$/, "");
    const n = o.isInstancedMesh ? o.count : 1;
    for (let i = 0; i < n; i++) {
      const m = new THREE.Matrix4();
      if (o.isInstancedMesh) { o.getMatrixAt(i, m); m.premultiply(o.matrixWorld); } else m.copy(o.matrixWorld);
      const e = m.elements;
      out.push({ name: o.name, kind, x: e[12], y: -e[14], z: e[13], yaw: Math.atan2(-e[2], e[0]), s: Math.hypot(e[0], e[1], e[2]), geometry: o.geometry, matrix: m });
    }
  });
  return out;
}

/** The prop records of `world_meta` decoded: `meta.props` rows are [kindIndex, x, y, z, yaw, s, sz] in sim axes (z = the base of the prop, the sink already applied),
 * `meta.kindNames[kindIndex]` names the kind and `meta.kinds[name]` = { h, r, sink, hard, cover, foliage, inst, landmark? } (unit height / radius: the record's h = h * s * sz, r = r * s).
 * @param {any} meta
 * @returns {{ k: string, x: number, y: number, z: number, yaw: number, s: number, sz: number, h: number, r: number, sink: number, inst: boolean, landmark: boolean }[]} */
export function worldProps(meta) {
  return meta.props.map((/** @type {number[]} */ p) => {
    const k = meta.kindNames[p[0]], d = meta.kinds[k];
    return { k, x: p[1], y: p[2], z: p[3], yaw: p[4], s: p[5], sz: p[6], h: d.h * p[5] * p[6], r: d.r * p[5], sink: d.sink * p[5], inst: !!d.inst, landmark: !!d.landmark };
  });
}
