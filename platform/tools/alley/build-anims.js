// @ts-check
// Builds the back alley's clip file and skins (docs/40 §5, §6): platform/client/screen/alley/assets/{anims.glb, crew/<id>_skin.glb}.
//
//   node platform/tools/alley/build-anims.js [--wave <dense.glb>]     --wave: skip Blender, use the file of an earlier wave.py run
//
// `Wave` is keyed by wave.py in Blender; everything else is cut from clip files the games already ship (never from raw Mixamo files). Every clip is made to play in place,
// loops are closed, the borrowed reactions are stood on the ground where Idle_Loop stands, then keys are reduced and quantised (glb-anim.js, a copy of Bonk Brawl's).
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGlb } from "./glb.js";
import { buildAnimGlb, makeContinuous, pickKeys, readAccessor, reduceKeys } from "./glb-anim.js";

/** @typedef {import("./glb-anim.js").Clip} Clip @typedef {import("./glb-anim.js").Track} Track */

const HERE = fileURLToPath(new URL(".", import.meta.url)), ROOT = join(HERE, "..", "..", "..");
const OUT = join(ROOT, "platform/client/screen/alley/assets");
const IDS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
const FOOTBALL = join(ROOT, "games/football/assets/crew3d/anims.glb"), PARTY = join(ROOT, "games/football/assets/crew3d/celebrate.glb"), SHOW = join(ROOT, "games/fight/assets/show.glb");
const LOOPS = ["Idle_Loop", "Walk_Loop", "Jog_Fwd_Loop"], GROUNDED = ["MX_Cheer", "FT_Taunt"];

const width = (/** @type {Track} */ t) => (t.path === "rotation" ? 4 : 3);
const unit = (/** @type {number[]} */ q) => { const n = Math.hypot(...q) || 1; return q.map((x) => x / n); };

/** One value of a glTF sampler at time t (STEP, LINEAR with nlerp, CUBICSPLINE). @param {{ times: number[], values: number[], mode: string, n: number }} s @param {number} t */
function valueAt({ times, values, mode, n }, t) {
  let i = 0;
  while (i < times.length - 2 && times[i + 1] <= t) i++;
  const j = Math.min(i + 1, times.length - 1), dt = times[j] - times[i], u = dt ? Math.min(1, Math.max(0, (t - times[i]) / dt)) : 0;
  const cubic = mode === "CUBICSPLINE", at = (/** @type {number} */ k, part = 1) => { const o = cubic ? (k * 3 + part) * n : k * n; return values.slice(o, o + n); };
  const a = at(i), b = at(j);
  if (mode === "STEP") return u < 1 ? a : b;
  if (cubic) {
    const m0 = at(i, 2), m1 = at(j, 0), u2 = u * u, u3 = u2 * u;
    return a.map((x, k) => (2 * u3 - 3 * u2 + 1) * x + (u3 - 2 * u2 + u) * dt * m0[k] + (3 * u2 - 2 * u3) * b[k] + (u3 - u2) * dt * m1[k]);
  }
  const sign = n === 4 && a.reduce((s, x, k) => s + x * b[k], 0) < 0 ? -1 : 1;
  return a.map((x, k) => x + (sign * b[k] - x) * u);
}

/** A clip of a GLB with every track on one time line, that of its densest track: joint rotations and the hips' place (nothing else moves in our clips).
 * @param {{ json: any, bin: Buffer }} glb @param {string} name @returns {Clip & { end: number }} end: when its longest track ends */
export function readDense({ json, bin }, name) {
  const anim = (json.animations || []).find((/** @type {any} */ a) => a.name === name);
  if (!anim) throw new Error(`no clip ${name}`);
  const joints = new Set(json.skins?.[0]?.joints.map((/** @type {number} */ j) => json.nodes[j].name));
  /** @type {{ node: string, path: "rotation" | "translation", s: { times: number[], values: number[], mode: string, n: number } }[]} */ const raw = [];
  for (const ch of anim.channels) {
    const node = json.nodes[ch.target.node].name, path = ch.target.path, sm = anim.samplers[ch.sampler];
    if (node === "root" || (joints.size && !joints.has(node)) || !(path === "rotation" || (path === "translation" && node === "DEF-hips"))) continue;
    raw.push({ node, path, s: { times: readAccessor(json, bin, sm.input), values: readAccessor(json, bin, sm.output), mode: sm.interpolation || "LINEAR", n: path === "rotation" ? 4 : 3 } });
  }
  const at = raw.reduce((/** @type {number[]} */ best, r) => (r.s.times.length > best.length ? r.s.times : best), []);
  const tracks = raw.map(({ node, path, s }) => ({ node, path, values: at.flatMap((t) => { const v = valueAt(s, t); return path === "rotation" ? unit(v) : v; }) }));
  tracks.forEach(makeContinuous);
  return { times: at.map((t) => t - at[0]), tracks, end: Math.max(...raw.map((r) => r.s.times[r.s.times.length - 1])) - at[0] };
}

/** The last key of a loop is the first one: Jog_Fwd_Loop was sampled only up to 1/60 s before its end, so it gets that key. @param {Clip & { end: number }} clip */
export function closeLoop(clip) {
  if (clip.end - clip.times[clip.times.length - 1] > 1e-4) clip.times.push(clip.end);
  for (const t of clip.tracks) { t.values.length = (clip.times.length - 1) * width(t); t.values.push(...t.values.slice(0, width(t))); makeContinuous(t); }
}

/** @param {number[]} a @param {number[]} b quaternions x y z w */
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const back = (/** @type {number[]} */ q) => [-q[0], -q[1], -q[2], q[3]];

/** World place and rotation of a node at key k (y up, the figure looks along +z). @param {any} json the skeleton @param {Clip} clip @param {string} name @param {number} k */
export function worldOf(json, clip, name, k) {
  const nodes = json.nodes, tr = new Map(clip.tracks.map((t) => [`${t.node}/${t.path}`, t]));
  let i = nodes.findIndex((/** @type {any} */ n) => n.name === name), p = [0, 0, 0], q = [0, 0, 0, 1];
  while (i >= 0) {
    const local = (/** @type {"rotation" | "translation"} */ path, /** @type {number[]} */ none) => { const t = tr.get(`${nodes[i].name}/${path}`), n = none.length; return t ? t.values.slice(k * n, k * n + n) : nodes[i][path] || none; };
    const r = local("rotation", [0, 0, 0, 1]), o = local("translation", [0, 0, 0]);
    p = qmul(qmul(r, [...p, 0]), back(r)).slice(0, 3).map((x, j) => x + o[j]); q = qmul(r, q);
    const child = i;
    i = nodes.findIndex((/** @type {any} */ n) => (n.children || []).includes(child));
  }
  return { p, q };
}

/** Turn both upper arms outwards by `deg` in the picture plane: our crew has bigger heads and hands than the body the clip was made for. @param {any} json @param {Clip} clip @param {number} deg */
export function spreadArms(json, clip, deg) {
  for (const [side, sign] of /** @type {[string, number][]} */ ([["L", -1], ["R", 1]])) {
    const t = clip.tracks.find((x) => x.node === `DEF-upper_arm.${side}` && x.path === "rotation"), h = sign * deg * Math.PI / 360;
    if (!t) throw new Error("spreadArms: no upper arm track");
    clip.times.forEach((_, k) => {
      const up = worldOf(json, clip, `DEF-shoulder.${side}`, k).q, q = qmul(qmul(qmul(back(up), [0, 0, Math.sin(h), Math.cos(h)]), up), t.values.slice(k * 4, k * 4 + 4));
      unit(q).forEach((x, j) => { t.values[k * 4 + j] = x; });
    });
    makeContinuous(t);
  }
}

/** Stand a clip whose feet never leave the floor on the spot where `idle` stands: at every key the middle of the feet is idle's, the lower toe as high as idle's. The body sways over
 * still feet instead of the feet sliding under it. The hips' parent is Z-up: world (x, y, z) is hips (x, -z, y). @param {any} json @param {Clip} clip @param {Clip} idle */
export function plant(json, clip, idle) {
  const hips = clip.tracks.find((t) => t.path === "translation");
  if (!hips) throw new Error("plant: the clip has no hips track");
  const mid = (/** @type {number[][]} */ f, /** @type {number} */ a) => (f[0][a] + f[1][a]) / 2;
  const at = (/** @type {Clip} */ c, /** @type {number} */ k) => ({ feet: ["L", "R"].map((x) => worldOf(json, c, `DEF-foot.${x}`, k).p), low: Math.min(...["L", "R"].map((x) => worldOf(json, c, `DEF-toe.${x}`, k).p[1])) });
  const want = at(idle, 0);
  clip.times.forEach((_, k) => {
    const is = at(clip, k);
    hips.values[k * 3] += mid(want.feet, 0) - mid(is.feet, 0);
    hips.values[k * 3 + 1] -= mid(want.feet, 2) - mid(is.feet, 2);
    hips.values[k * 3 + 2] += want.low - is.low;
  });
}

/** Wave from Blender. @param {string} out */
function keyWave(out) {
  const mac = "/Applications/Blender.app/Contents/MacOS/Blender", exe = process.env.HEARTH_BLENDER || (existsSync(mac) ? mac : "blender");
  const r = spawnSync(exe, ["-b", "--factory-startup", "-P", join(HERE, "wave.py"), "--", "--anims", FOOTBALL, "--out", out], { stdio: ["ignore", "ignore", "inherit"] });
  if (r.status !== 0 || !existsSync(out)) throw new Error(`Blender (${exe}) wrote no Wave; HEARTH_BLENDER names another one`);
}

/** @param {string} [waveFile] */
export function build(waveFile) {
  const load = (/** @type {string} */ f) => parseGlb(readFileSync(f));
  const tmp = mkdtempSync(join(tmpdir(), "alley-wave-"));
  try {
    const wave = waveFile || join(tmp, "wave.glb");
    if (!waveFile) keyWave(wave);
    const base = load(FOOTBALL), party = load(PARTY), show = load(SHOW), json = base.json;
    /** @type {[string, { json: any, bin: Buffer }][]} */ const plan = [...LOOPS.map((n) => /** @type {[string, any]} */ ([n, base])), ["Wave", load(wave)], ["MX_Cheer", base], ["FT_Taunt", show],
      ...IDS.map((id) => /** @type {[string, any]} */ ([`CEL_${id}`, party]))];
    const idle = readDense(base, "Idle_Loop");
    const clips = plan.map(([name, glb]) => {
      const clip = readDense(glb, name);
      if (LOOPS.includes(name)) closeLoop(clip);
      if (GROUNDED.includes(name)) plant(json, clip, idle);
      if (name === "MX_Cheer") spreadArms(json, clip, 17);   // the hands beside the head, not in front of the eyes
      const keep = reduceKeys(clip.times, clip.tracks);
      return { name, times: keep.map((i) => clip.times[i]), tracks: clip.tracks.map((t) => pickKeys(t, keep)) };
    });
    mkdirSync(join(OUT, "crew"), { recursive: true });
    const file = buildAnimGlb(base, clips);
    writeFileSync(join(OUT, "anims.glb"), file);
    for (const id of IDS) copyFileSync(join(ROOT, `games/racer/assets/crew3d_v2/${id}_skin.glb`), join(OUT, "crew", `${id}_skin.glb`));
    for (const c of clips) console.log(`${c.name.padEnd(13)} ${c.times[c.times.length - 1].toFixed(2)} s  ${String(c.times.length).padStart(3)} keys  ${c.tracks.length} tracks`);
    console.log(`anims.glb ${(file.length / 1024).toFixed(0)} KB`);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const i = process.argv.indexOf("--wave");
  build(i > 0 ? resolve(process.argv[i + 1]) : undefined);
}
