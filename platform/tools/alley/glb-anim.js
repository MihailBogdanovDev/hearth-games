// @ts-check
// Animation-only GLB surgery for the Cage Night clip set (docs/33 §9.1, research "D"): read a dense Blender export, keep the tracks the game needs, reduce keys,
// and write a lean GLB. No dependencies. Output per clip: ONE shared time accessor (float32, min/max = the float32 values stored, as the spec wants them), a rotation track per joint as normalised int16 VEC4
// (no min/max), the hips translation as float32 VEC3 (no min/max), LINEAR. The skeleton (nodes, skin, inverse binds) is copied untouched from the shared rig.
import { writeGlb } from "./glb.js";

export const FPS = 30;
export const ROT_TOL = 0.0015;   // rad: a removed key may not move any joint further than this (~0.09 degrees)
export const POS_TOL = 0.0015;   // m: same for the hips translation

const COMP = /** @type {Record<string, number>} */ ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 });
const BYTES = /** @type {Record<number, number>} */ ({ 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 });
const NORM = /** @type {Record<number, number>} */ ({ 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 });

/** Finger joint (the 30 DEF-f_* / DEF-thumb.* tracks the game replaces with a static fist). @param {string} name */
export const isFinger = (name) => /^DEF-(f_|thumb)/.test(name);

/** Accessor i as a flat number array; normalised integer accessors are scaled to float (glTF 2.0 rules).
 * @param {any} json @param {Buffer} bin @param {number} i */
export function readAccessor(json, bin, i) {
  const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
  const nc = COMP[a.type], cs = BYTES[a.componentType], stride = bv.byteStride || nc * cs;
  const base = bin.byteOffset + (bv.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(bin.buffer, base, stride * (a.count - 1) + nc * cs);
  const get = /** @type {Record<number, string>} */ ({ 5126: "getFloat32", 5125: "getUint32", 5123: "getUint16", 5121: "getUint8", 5122: "getInt16", 5120: "getInt8" })[a.componentType];
  const out = new Array(a.count * nc);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < nc; c++) {
    const v = /** @type {any} */ (dv)[get](k * stride + c * cs, true);
    out[k * nc + c] = a.normalized ? Math.max(v / NORM[a.componentType], -1) : v;
  }
  return out;
}

/** @typedef {{ node: string, path: "rotation" | "translation", values: number[] }} Track */
/** @typedef {{ times: number[], tracks: Track[] }} Clip */

/** Every animation of a GLB as { name: { times, tracks } } (times from the first sampler; tracks by node name; scale tracks dropped).
 * @param {{ json: any, bin: Buffer }} glb @returns {Record<string, Clip>} */
export function readClips({ json, bin }) {
  /** @type {Record<string, Clip>} */
  const out = {};
  for (const anim of json.animations || []) {
    const clip = { times: /** @type {number[]} */ ([]), tracks: /** @type {Track[]} */ ([]) };
    for (const ch of anim.channels) {
      const path = ch.target.path;
      if (path !== "rotation" && path !== "translation") continue;
      const s = anim.samplers[ch.sampler];
      const times = readAccessor(json, bin, s.input);
      if (!clip.times.length) clip.times = times;
      else if (times.length !== clip.times.length) throw new Error(`${anim.name}: tracks have different key counts (${times.length} vs ${clip.times.length})`);
      clip.tracks.push({ node: json.nodes[ch.target.node].name, path, values: readAccessor(json, bin, s.output) });
    }
    out[anim.name] = clip;
  }
  return out;
}

/** The rotation track continuous: every quaternion in the hemisphere of the one before (so lerp takes the short way). Mutates. @param {Track} t */
export function makeContinuous(t) {
  if (t.path !== "rotation") return;
  const v = t.values;
  for (let i = 4; i < v.length; i += 4) {
    if (v[i] * v[i - 4] + v[i + 1] * v[i - 3] + v[i + 2] * v[i - 2] + v[i + 3] * v[i - 1] < 0) for (let k = 0; k < 4; k++) v[i + k] = -v[i + k];
  }
}

/** Error of key i against the lerp of keys a and b of one track: a rotation angle (rad) or a distance (m). */
function keyError(/** @type {Track} */ t, /** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ i, /** @type {number} */ u) {
  const v = t.values;
  if (t.path === "translation") {
    let s = 0;
    for (let k = 0; k < 3; k++) { const d = v[a * 3 + k] + (v[b * 3 + k] - v[a * 3 + k]) * u - v[i * 3 + k]; s += d * d; }
    return Math.sqrt(s);
  }
  // both sides unit length (the stored keys are float32 or int16, a norm error of 1e-5 would read as 0.009 rad through acos), then the stable angle 2 atan2(|a - b|, |a + b|)
  const q = [0, 0, 0, 0], w = [0, 0, 0, 0];
  let n = 0, m = 0;
  for (let k = 0; k < 4; k++) { q[k] = v[a * 4 + k] + (v[b * 4 + k] - v[a * 4 + k]) * u; n += q[k] * q[k]; w[k] = v[i * 4 + k]; m += w[k] * w[k]; }
  n = Math.sqrt(n) || 1; m = Math.sqrt(m) || 1;
  let dot = 0;
  for (let k = 0; k < 4; k++) { q[k] /= n; w[k] /= m; dot += q[k] * w[k]; }
  const sgn = dot < 0 ? -1 : 1;
  let dm = 0, dp = 0;
  for (let k = 0; k < 4; k++) { dm += (q[k] - sgn * w[k]) ** 2; dp += (q[k] + sgn * w[k]) ** 2; }
  return 2 * Math.atan2(Math.sqrt(dm), Math.sqrt(dp));
}

/** Indices of the keys to keep (shared by every track, since a clip has one time accessor): start from the ends (and any `pin`ned key, e.g. where a hold's pulse starts)
 * and add the key the current reconstruction misses most, until no key is off by more than the tolerance on any track.
 * @param {number[]} times @param {Track[]} tracks @param {{ rotTol?: number, posTol?: number, pin?: number[] }} [o] @returns {number[]} */
export function reduceKeys(times, tracks, { rotTol = ROT_TOL, posTol = POS_TOL, pin = [] } = {}) {
  const n = times.length;
  if (n <= 2) return times.map((_, i) => i);
  const keep = new Set([0, n - 1, ...pin.filter((i) => i > 0 && i < n - 1)]);
  for (;;) {
    const ks = [...keep].sort((x, y) => x - y);
    let worst = 0, at = -1;
    for (let s = 0; s + 1 < ks.length; s++) {
      const a = ks[s], b = ks[s + 1];
      for (let i = a + 1; i < b; i++) {
        const u = (times[i] - times[a]) / (times[b] - times[a]);
        for (const t of tracks) {
          const e = keyError(t, a, b, i, u) / (t.path === "translation" ? posTol : rotTol);
          if (e > worst) { worst = e; at = i; }
        }
      }
    }
    if (worst <= 1 || at < 0) return ks;
    keep.add(at);
  }
}

/** @param {Track} t @param {number[]} idx @returns {Track} */
export function pickKeys(t, idx) {
  const nc = t.path === "rotation" ? 4 : 3;
  const values = [];
  for (const i of idx) for (let k = 0; k < nc; k++) values.push(t.values[i * nc + k]);
  return { node: t.node, path: t.path, values };
}

/** Normalised int16 of a quaternion (renormalised first so the decode error stays ~1e-5). @param {number[]} q */
export function quantizeQuat(q) {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return q.map((x) => Math.round((x / n) * 32767));
}

/**
 * The GLB: the shared skeleton and one animation per clip. Tracks are written in skeleton joint order, rotation before translation.
 * @param {{ json: any, bin: Buffer }} skeleton the shared rig GLB (nodes, skin, inverse binds are copied; its animations and meshes are dropped)
 * @param {{ name: string, times: number[], tracks: Track[] }[]} clips
 */
export function buildAnimGlb(skeleton, clips) {
  const sj = skeleton.json;
  const skin = sj.skins[0];
  const ibmAcc = sj.accessors[skin.inverseBindMatrices], ibmBv = sj.bufferViews[ibmAcc.bufferView];
  const ibm = skeleton.bin.subarray((ibmBv.byteOffset || 0) + (ibmAcc.byteOffset || 0), (ibmBv.byteOffset || 0) + (ibmAcc.byteOffset || 0) + ibmAcc.count * 64);
  const nodeIndex = new Map(sj.nodes.map((/** @type {any} */ n, /** @type {number} */ i) => [n.name, i]));
  const order = new Map(skin.joints.map((/** @type {number} */ j, /** @type {number} */ i) => [sj.nodes[j].name, i]));
  /** @type {Buffer[]} */ const parts = [];
  let off = 0;                                   // offset inside bufferView 1 (the animation data); bufferView 0 is the inverse binds
  /** @param {Buffer} b */ const push = (b) => { const at = off; parts.push(b); off += b.length; return at; };
  /** @type {any[]} */ const accessors = [{ ...ibmAcc, bufferView: 0, byteOffset: 0 }];
  const animations = [];
  for (const clip of clips) {
    const tb = Buffer.alloc(clip.times.length * 4);
    clip.times.forEach((t, i) => tb.writeFloatLE(t, i * 4));
    accessors.push({ bufferView: 1, byteOffset: push(tb), componentType: 5126, count: clip.times.length, type: "SCALAR", min: [Math.fround(clip.times[0])], max: [Math.fround(clip.times[clip.times.length - 1])] });
    const timeAcc = accessors.length - 1;
    const tracks = [...clip.tracks].sort((a, b) => ((order.get(a.node) ?? 1e9) - (order.get(b.node) ?? 1e9)) || (a.path === "rotation" ? -1 : 1));
    const samplers = [], channels = [];
    for (const t of tracks) {
      const node = nodeIndex.get(t.node);
      if (node === undefined) throw new Error(`${clip.name}: no node ${t.node} in the skeleton`);
      /** @type {Buffer} */ let buf;
      /** @type {any} */ let acc;
      if (t.path === "rotation") {
        const n = t.values.length / 4;
        buf = Buffer.alloc(n * 8);
        for (let i = 0; i < n; i++) quantizeQuat(t.values.slice(i * 4, i * 4 + 4)).forEach((x, k) => buf.writeInt16LE(x, i * 8 + k * 2));
        acc = { componentType: 5122, normalized: true, count: n, type: "VEC4" };
      } else {
        const n = t.values.length / 3;
        buf = Buffer.alloc(n * 12);
        t.values.forEach((x, i) => buf.writeFloatLE(x, i * 4));
        acc = { componentType: 5126, count: n, type: "VEC3" };
      }
      accessors.push({ bufferView: 1, byteOffset: push(buf), ...acc });
      samplers.push({ input: timeAcc, output: accessors.length - 1 });
      channels.push({ sampler: samplers.length - 1, target: { node, path: t.path } });
    }
    animations.push({ name: clip.name, samplers, channels });
  }
  const anim = Buffer.concat(parts);
  const bin = Buffer.concat([ibm, anim]);
  const json = {
    asset: { version: "2.0", generator: "hearth fight build-anims" },
    scene: sj.scene, scenes: sj.scenes, nodes: sj.nodes,
    skins: [{ ...skin, inverseBindMatrices: 0 }],
    animations, accessors,
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: ibm.length }, { buffer: 0, byteOffset: ibm.length, byteLength: anim.length }],
    buffers: [{ byteLength: bin.length }],
  };
  return writeGlb(json, bin);
}
