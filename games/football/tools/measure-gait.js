// @ts-check
// Measures how fast each locomotion clip in assets/crew3d/anims.glb really travels (docs/27 §4.1), so the renderer can
// play it at speed ÷ natural speed and the planted foot stays on the ground instead of skating.
//
//   node games/football/tools/measure-gait.js [anims.glb]
//
// Plain forward kinematics over the file's own rig (no three.js): per clip, every 1/120 s, the world position of both
// toes relative to the hips' horizontal position (the renderer strips the hips' travel, so this is the in-place
// pose). The stance foot (the toe within STANCE m of its lowest point) slides backward at the speed the body would
// have to move to keep it planted: that is the clip's natural speed. Touch-downs of each toe, as a fraction of the cycle,
// are the phases a dribble touch and a phase-matched clip switch hang on (anim3d.js CONTACTS).
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGlb } from "./build-crew3d.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ANIMS = join(HERE, "..", "assets", "crew3d", "anims.glb");
const STEP = 1 / 120, STANCE = 0.05, MERGE = 0.07, MIN_RUN = 0.04;

/** @typedef {{ name: string, parent: number, t: number[], r: number[], s: number[] }} RigNode */
/** @typedef {{ nodes: RigNode[], order: number[], clips: Map<string, { dur: number, chans: { node: number, path: string, times: Float32Array, values: Float32Array }[] }> }} Rig */

/** @param {any} json @param {Buffer} bin @param {number} i */
function accessor(json, bin, i) {
  const a = json.accessors[i], bv = json.bufferViews[a.bufferView];
  if (a.componentType !== 5126) throw new Error("measure-gait: only float accessors are supported");
  const n = a.count * { SCALAR: 1, VEC3: 3, VEC4: 4 }[/** @type {"SCALAR" | "VEC3" | "VEC4"} */ (a.type)];
  const at = bin.byteOffset + (bv.byteOffset || 0) + (a.byteOffset || 0);
  return new Float32Array(bin.buffer.slice(at, at + n * 4));
}

/** Parse a GLB's rig and clips. @param {Buffer} buf @returns {Rig} */
export function loadRig(buf) {
  const { json, bin } = parseGlb(buf);
  /** @type {RigNode[]} */
  const nodes = json.nodes.map((/** @type {any} */ n) => ({ name: n.name || "", parent: -1, t: n.translation || [0, 0, 0], r: n.rotation || [0, 0, 0, 1], s: n.scale || [1, 1, 1] }));
  json.nodes.forEach((/** @type {any} */ n, /** @type {number} */ i) => { for (const c of n.children || []) nodes[c].parent = i; });
  /** @type {number[]} */ const order = [];
  const visit = (/** @type {number} */ i) => { order.push(i); json.nodes[i].children?.forEach(visit); };
  nodes.forEach((n, i) => { if (n.parent < 0) visit(i); });
  /** @type {Rig["clips"]} */ const clips = new Map();
  for (const an of json.animations || []) {
    const chans = an.channels.map((/** @type {any} */ c) => {
      const s = an.samplers[c.sampler];
      return { node: c.target.node, path: c.target.path, times: accessor(json, bin, s.input), values: accessor(json, bin, s.output) };
    });
    clips.set(an.name, { dur: Math.max(...chans.map((/** @type {any} */ c) => c.times[c.times.length - 1])), chans });
  }
  return { nodes, order, clips };
}

/** @param {Float32Array} times @param {number} t @returns {[number, number, number]} index before, index after, blend */
function bracket(times, t) {
  const n = times.length;
  if (t <= times[0]) return [0, 0, 0];
  if (t >= times[n - 1]) return [n - 1, n - 1, 0];
  let i = 0; while (times[i + 1] < t) i++;
  return [i, i + 1, (t - times[i]) / (times[i + 1] - times[i])];
}

/** @param {number[]} a @param {number[]} b @param {number} k */
function slerp(a, b, k) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sg = d < 0 ? -1 : 1; d *= sg;
  let w0 = 1 - k, w1 = k;
  if (d < 0.9995) { const th = Math.acos(d), sn = Math.sin(th); w0 = Math.sin((1 - k) * th) / sn; w1 = Math.sin(k * th) / sn; }
  const q = [0, 1, 2, 3].map((i) => w0 * a[i] + sg * w1 * b[i]), l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return q.map((v) => v / l);
}

/** Column-major 4×4 from translation, quaternion, scale. @param {number[]} t @param {number[]} q @param {number[]} s */
function compose(t, q, s) {
  const [x, y, z, w] = q, x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [(1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0, (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0, (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0, t[0], t[1], t[2], 1];
}
/** @param {number[]} a @param {number[]} b */
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}

/** World matrices of every node for a clip at time `t`. @param {Rig} rig @param {string} clip @param {number} t @returns {number[][]} */
export function pose(rig, clip, t) {
  const c = rig.clips.get(clip);
  if (!c) throw new Error(`measure-gait: no clip ${clip}`);
  const local = rig.nodes.map((n) => ({ t: n.t, r: n.r, s: n.s }));
  for (const ch of c.chans) {
    const [i, j, k] = bracket(ch.times, t), v = ch.values;
    if (ch.path === "rotation") local[ch.node].r = slerp([...v.subarray(i * 4, i * 4 + 4)], [...v.subarray(j * 4, j * 4 + 4)], k);
    else { const o = [0, 1, 2].map((m) => v[i * 3 + m] + (v[j * 3 + m] - v[i * 3 + m]) * k); if (ch.path === "translation") local[ch.node].t = o; else if (ch.path === "scale") local[ch.node].s = o; }
  }
  /** @type {number[][]} */ const world = [];
  for (const i of rig.order) { const l = compose(local[i].t, local[i].r, local[i].s), p = rig.nodes[i].parent; world[i] = p < 0 ? l : mul(world[p], l); }
  return world;
}

/** @typedef {{ dur: number, natural: number, contacts: { L: number[], R: number[] } }} GaitMeasure */
/** Natural speed (m/s) and toe touch-down phases of a looping clip.
 * @param {Rig} rig @param {string} clip @returns {GaitMeasure} */
export function measureClip(rig, clip) {
  const c = rig.clips.get(clip);
  if (!c) throw new Error(`measure-gait: no clip ${clip}`);
  const find = (/** @type {string} */ n) => rig.nodes.findIndex((x) => x.name === n);
  const hips = find("DEF-hips"), toeL = find("DEF-toe.L"), toeR = find("DEF-toe.R");
  if (hips < 0 || toeL < 0 || toeR < 0) throw new Error("measure-gait: the rig has no DEF-hips / DEF-toe.L / DEF-toe.R");
  const n = Math.max(8, Math.round(c.dur / STEP));
  const up = (/** @type {number[]} */ m) => m; // the file is Y-up: world y is height
  /** @type {{ y: number, x: number, z: number }[][]} */ const toes = [[], []];
  for (let i = 0; i < n; i++) {
    const w = pose(rig, clip, (i / n) * c.dur), h = up(w[hips]);
    [toeL, toeR].forEach((ti, f) => { const m = w[ti]; toes[f].push({ y: m[13], x: m[12] - h[12], z: m[14] - h[14] }); });
  }
  /** @type {number[]} */ const speeds = [];
  /** @type {{ L: number[], R: number[] }} */ const contacts = { L: [], R: [] };
  const gap = Math.round(MERGE / STEP);
  [0, 1].forEach((f) => {
    const a = toes[f], lowest = Math.min(...a.map((p) => p.y)), planted = a.map((p) => p.y - lowest < STANCE);
    // a toe that flickers off the floor for a few frames mid-stance is still planted: close short gaps
    for (let i = 0; i < n; i++) if (!planted[i]) {
      let j = i, run = 0; while (run <= gap && !planted[(j + 1) % n] && run < n) { j++; run++; }
      if (run > 0 && run <= gap && planted[(i + n - 1) % n] && planted[(j + 1) % n]) for (let m = i; m <= j; m++) planted[m % n] = true;
      i = j;
    }
    // each stance run (start → end, wrapping): the toe's average slide speed over the middle of the run (heel-strike and toe-off roll trimmed)
    const start = planted.findIndex((p, i) => p && !planted[(i + n - 1) % n]);
    if (start < 0) return;
    for (let k = 0; k < n; ) {
      const i = (start + k) % n;
      if (!planted[i]) { k++; continue; }
      let e = k; while (e + 1 < n && planted[(start + e + 1) % n]) e++;
      const len = e - k, trim = Math.round(len * 0.15), p0 = a[(start + k + trim) % n], p1 = a[(start + e - trim) % n], t = (len - 2 * trim) * STEP;
      if (len * STEP < MIN_RUN) { k = e + 1; continue; }
      if (t > 0) speeds.push(Math.hypot(p1.x - p0.x, p1.z - p0.z) / t);
      contacts[f ? "R" : "L"].push(+(i / n).toFixed(3));
      k = e + 1;
    }
  });
  speeds.sort((x, y) => x - y);
  return { dur: c.dur, natural: speeds.length ? speeds[Math.floor(speeds.length / 2)] : 0, contacts };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const rig = loadRig(readFileSync(process.argv[2] || ANIMS));
  for (const name of ["Walk_Loop", "MX_Dribble", "MX_Jog_Fwd", "Jog_Fwd_Loop", "Sprint_Loop"]) {
    if (!rig.clips.has(name)) { console.log(`${name.padEnd(14)} (not in file)`); continue; }
    const m = measureClip(rig, name);
    console.log(`${name.padEnd(14)} cycle ${m.dur.toFixed(2)} s  natural ${m.natural.toFixed(2)} m/s  L ${m.contacts.L.join(",")}  R ${m.contacts.R.join(",")}`);
  }
}
