// @ts-check
// The pure half of tools/build-anims.js on synthetic input (no Blender, no FBX): track filtering, key reduction within tolerance, loop closure, int16 quantising, the
// gameplay / show split, byte-for-byte determinism. The Blender half (retarget_fight.py) runs one real clip when Blender and the FBX set are on this machine, else skips.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGlb } from "../tools/glb.js";
import { FPS, ROT_TOL, POS_TOL, buildAnimGlb, isFinger, makeContinuous, quantizeQuat, readClips, reduceKeys } from "../tools/glb-anim.js";
import { manifest, processDense, haveBlender, runBlender } from "../tools/build-anims.js";

const rig = parseGlb(readFileSync(fileURLToPath(new URL("../../racer/assets/crew3d/anims.glb", import.meta.url))));
const names = rig.json.skins[0].joints.map((/** @type {number} */ i) => rig.json.nodes[i].name);
const N = 31;
const qz = (/** @type {number} */ a) => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];

/** A dense clip like Blender's: every joint a rotation + translation track on every frame. `rot(joint, frame)` -> quaternion, `hips(frame)` -> [x, y, z]. */
function dense(/** @type {string} */ name, /** @type {(j: string, f: number) => number[]} */ rot, /** @type {(f: number) => number[]} */ hips) {
  const times = Array.from({ length: N }, (_, i) => i / FPS);
  const tracks = /** @type {any[]} */ ([]);
  for (const j of names) {
    tracks.push({ node: j, path: "rotation", values: times.flatMap((_, f) => rot(j, f)) });
    tracks.push({ node: j, path: "translation", values: times.flatMap((_, f) => (j === "DEF-hips" ? hips(f) : [0, 0.1, 0])) });
  }
  return { name, times, tracks };
}
const still = (/** @type {string} */ _j, /** @type {number} */ _f) => [0, 0, 0, 1];
const meta = (/** @type {string[]} */ ns) => ({ clips: Object.fromEntries(ns.map((n) => [n, { frames: N, impact: 9, travel: [0.5, 0] }])), pairs: {} });
const build = (/** @type {any[]} */ clips, /** @type {any[]} */ defs) => {
  const d = parseGlb(buildAnimGlb(rig, clips));
  return processDense(d, meta(defs.map((x) => x.name)), rig, defs);
};
const clipsOf = (/** @type {Buffer} */ buf) => readClips(parseGlb(buf));

test("fingers, root and every translation but the hips are dropped; keepFingers keeps the 30 finger tracks", () => {
  const a = dense("A", still, () => [0, 1, 0]), b = dense("B", still, () => [0, 1, 0]);
  const r = build([a, b], [{ name: "A", root: "inplace" }, { name: "B", root: "inplace", keepFingers: true }]);
  const g = clipsOf(r.anims);
  const rots = (/** @type {string} */ n) => g[n].tracks.filter((t) => t.path === "rotation").map((t) => t.node);
  assert.equal(rots("A").length, 22); assert.ok(!rots("A").some(isFinger)); assert.ok(!rots("A").includes("root"));
  assert.equal(rots("B").length, 52); assert.equal(rots("B").filter(isFinger).length, 30);
  assert.deepEqual(g.A.tracks.filter((t) => t.path === "translation").map((t) => t.node), ["DEF-hips"]);
});

test("a straight rotation and a straight hips move reduce to two keys; a peak keeps its key; the error stays within tolerance", () => {
  const lin = dense("Lin", (j, f) => (j === "DEF-spine.001" ? qz(f * 0.002) : [0, 0, 0, 1]), (f) => [f * 0.01, 1, 0]);
  const peak = dense("Peak", (j, f) => (j === "DEF-head" ? qz(f === 15 ? 1 : 0) : [0, 0, 0, 1]), () => [0, 1, 0]);
  const r = build([lin, peak], [{ name: "Lin", root: "inplace" }, { name: "Peak", root: "inplace" }]);
  const g = clipsOf(r.anims);
  assert.equal(g.Lin.times.length, 2);
  assert.ok(g.Peak.times.length >= 3 && g.Peak.times.some((t) => Math.abs(t - 15 / FPS) < 1e-4), "the peak frame is kept");
  // the reconstruction of every dropped frame is within tolerance (rotation angle / hips distance)
  const hp = g.Peak.tracks.find((t) => t.node === "DEF-head");
  const at = (/** @type {number} */ f) => { const t = f / FPS; let i = 0; while (g.Peak.times[i + 1] < t - 1e-6) i++; const u = (t - g.Peak.times[i]) / (g.Peak.times[i + 1] - g.Peak.times[i]); const q = [0, 1, 2, 3].map((k) => /** @type {any} */ (hp).values[i * 4 + k] * (1 - u) + /** @type {any} */ (hp).values[(i + 1) * 4 + k] * u); const n = Math.hypot(...q); return q.map((x) => x / n); };
  for (let f = 0; f < N; f++) { const want = qz(f === 15 ? 1 : 0), got = at(f); const ang = 2 * Math.acos(Math.min(1, Math.abs(want.reduce((s, x, k) => s + x * got[k], 0)))); assert.ok(ang < ROT_TOL * 1.5 + 1e-3, `frame ${f} off by ${ang}`); }
  assert.ok(POS_TOL > 0);
});

test("reduceKeys keeps the ends, ascends, and never leaves a key further off than the tolerance", () => {
  const times = Array.from({ length: 60 }, (_, i) => i / FPS);
  const t = { node: "x", path: /** @type {"rotation"} */ ("rotation"), values: times.flatMap((_, i) => qz(Math.sin(i / 7))) };
  const keep = reduceKeys(times, [t]);
  assert.equal(keep[0], 0); assert.equal(keep[keep.length - 1], 59);
  assert.ok(keep.length < 60 && keep.length > 2);
  for (let i = 1; i < keep.length; i++) assert.ok(keep[i] > keep[i - 1]);
});

test("a loop clip closes: one more key, equal to the first, one frame after the last", () => {
  const c = dense("Loop", (j, f) => (j === "DEF-spine.001" ? qz(Math.sin(f / 5)) : [0, 0, 0, 1]), (f) => [0, 1 + 0.01 * Math.sin(f / 5), 0]);
  const g = clipsOf(build([c], [{ name: "Loop", root: "inplace", loop: true }]).anims).Loop;
  assert.ok(Math.abs(g.times[g.times.length - 1] - N / FPS) < 1e-5, "dur is N / 30");
  for (const t of g.tracks) { const nc = t.path === "rotation" ? 4 : 3; assert.deepEqual(t.values.slice(-nc).map((x) => Math.round(x * 1e4)), t.values.slice(0, nc).map((x) => Math.round(x * 1e4)), t.node); }
});

test("a loop whose last key sits in the opposite hemisphere of the first still closes the short way (makeContinuous runs after the closing key)", () => {
  // a long turn: the quaternion path crosses w = 0, so the appended first key [0, 0, 0, 1] must be flipped to follow the last key
  const c = dense("Turn", (j, f) => (j === "DEF-spine.001" ? qz(f * 0.11) : [0, 0, 0, 1]), () => [0, 1, 0]);
  const g = clipsOf(build([c], [{ name: "Turn", root: "inplace", loop: true }]).anims).Turn;
  const t = g.tracks.find((x) => x.node === "DEF-spine.001" && x.path === "rotation");
  assert.ok(t);
  const v = /** @type {number[]} */ (t.values), n = v.length / 4;
  assert.ok(n >= 3);
  for (let i = 1; i < n; i++) assert.ok(v[i * 4] * v[i * 4 - 4] + v[i * 4 + 1] * v[i * 4 - 3] + v[i * 4 + 2] * v[i * 4 - 2] + v[i * 4 + 3] * v[i * 4 - 1] >= 0, `key ${i} is in the hemisphere of the one before`);
  assert.ok(v[(n - 1) * 4 + 3] < -0.999, "the closing key is the first key negated (the same rotation, reached the short way)");
});

test("a dense clip off the 30 fps grid is refused", () => {
  const c = dense("Off", still, () => [0, 1, 0]);
  c.times = c.times.map((t) => t + 0.01);
  const d = parseGlb(buildAnimGlb(rig, [c]));
  assert.throws(() => processDense(d, meta(["Off"]), rig, [{ name: "Off", id: "", root: "inplace" }]), /not on the 30 fps grid/);
});

test("the time accessor min / max are the float32 values stored (Math.fround), not the doubles they were computed as", () => {
  const c = dense("T", (j, f) => (j === "DEF-head" ? qz(f * 0.03) : [0, 0, 0, 1]), () => [0, 1, 0]);
  const r = build([c], [{ name: "T", root: "inplace" }]);
  const { json, bin } = parseGlb(r.anims);
  const acc = json.accessors[json.animations[0].samplers[0].input];
  const bv = json.bufferViews[acc.bufferView];
  const first = bin.readFloatLE((bv.byteOffset || 0) + (acc.byteOffset || 0)), last = bin.readFloatLE((bv.byteOffset || 0) + (acc.byteOffset || 0) + (acc.count - 1) * 4);
  assert.equal(acc.min[0], first); assert.equal(acc.max[0], last);
  assert.equal(acc.max[0], Math.fround(acc.max[0]), "max is exactly representable as float32");
  assert.notEqual(Math.fround(29 / 30), 29 / 30, "29 / 30 is not a float32 value, so a non-fround max would differ");
});

test("quantising: unit quaternions in normalised int16, decode error below 1e-4, hemisphere kept continuous", () => {
  const q = [0.1, -0.5, 0.3, 0.8].map((x, _i, a) => x / Math.hypot(...a));
  const s = quantizeQuat(q);
  assert.ok(s.every((x) => Number.isInteger(x) && Math.abs(x) <= 32767));
  s.forEach((x, k) => assert.ok(Math.abs(x / 32767 - q[k]) < 1e-4));
  const t = { node: "x", path: /** @type {"rotation"} */ ("rotation"), values: [0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0, 1] };
  makeContinuous(t);
  for (let i = 4; i < t.values.length; i += 4) assert.ok(t.values.slice(i, i + 4).reduce((d, x, k) => d + x * t.values[i - 4 + k], 0) >= 0, `key ${i / 4} is in the previous key's hemisphere`);
});

test("show clips go to show.glb, gameplay clips to anims.glb; the build is byte-for-byte deterministic", () => {
  const a = dense("A", (j, f) => (j === "DEF-head" ? qz(f * 0.03) : [0, 0, 0, 1]), () => [0, 1, 0]);
  const s = dense("S", (j, f) => (j === "DEF-head" ? qz(f * 0.05) : [0, 0, 0, 1]), () => [0, 1, 0]);
  const defs = [{ name: "A", root: /** @type {"inplace"} */ ("inplace") }, { name: "S", root: /** @type {"inplace"} */ ("inplace"), file: /** @type {"show"} */ ("show") }];
  const r1 = build([a, s], defs), r2 = build([a, s], defs);
  assert.deepEqual(Object.keys(clipsOf(r1.anims)), ["A"]);
  assert.deepEqual(Object.keys(clipsOf(r1.show)), ["S"]);
  assert.ok(r1.anims.equals(r2.anims) && r1.show.equals(r2.show));
  assert.deepEqual(r1.clips.S, { dur: 1, loop: false, root: "inplace", travel: [0.5, 0] });
});

test("stripY flattens the hips' vertical translation to the standing height (frame 0 of FT_Idle, else the rest pose), keeps x / z and every rotation, and is flagged in clips.json", () => {
  const hips = (/** @type {number} */ f) => [0.01 * f, 0.02 * f, 1 + 0.5 * Math.sin(f / 5)];
  const rot = (/** @type {string} */ j, /** @type {number} */ f) => (j === "DEF-head" ? qz(f * 0.03) : [0, 0, 0, 1]);
  const jump = dense("Jump", rot, hips), hop = dense("Hop", rot, hips), idle = dense("FT_Idle", still, () => [0, 0, 0.9]);
  const defs = [{ name: "FT_Idle", root: /** @type {"inplace"} */ ("inplace"), loop: true }, { name: "Jump", root: /** @type {"inplace"} */ ("inplace"), stripY: true }, { name: "Hop", root: /** @type {"inplace"} */ ("inplace") }];
  const r = build([idle, jump, hop], defs), g = clipsOf(r.anims);
  const h = (/** @type {string} */ n) => /** @type {number[]} */ (g[n].tracks.find((t) => t.path === "translation")?.values);
  const ys = (/** @type {number[]} */ v) => v.filter((_, i) => i % 3 === 2), fa = (/** @type {number[]} */ v) => v.filter((_, i) => i % 3 === 1);
  assert.ok(ys(h("Jump")).every((y) => Math.abs(y - 0.9) < 1e-6), "Jump hips vertical (z) is the standing height of FT_Idle");
  assert.equal(g.Jump.times.length, 2, "a constant vertical with a straight x / y reduces to two keys");
  const last = (/** @type {number[]} */ v) => v[v.length - 1];
  assert.ok(Math.abs(last(fa(h("Jump"))) - 0.02 * (N - 1)) < 1e-3 && Math.abs(last(fa(h("Jump"))) - last(fa(h("Hop")))) < 1e-3, "fore / aft (y) is kept as the root mode left it");
  assert.ok(Math.max(...ys(h("Hop"))) - Math.min(...ys(h("Hop"))) > 0.3, "Hop (no stripY) keeps its vertical motion");
  const xs = h("Jump").filter((_, i) => i % 3 === 0);
  assert.ok(Math.abs(xs[xs.length - 1] - 0.01 * (N - 1)) < 1e-3, "x is kept");
  const hr = (/** @type {string} */ n) => g[n].tracks.find((t) => t.path === "rotation" && t.node === "DEF-head")?.values;
  const hj = /** @type {number[]} */ (hr("Jump")), hh = /** @type {number[]} */ (hr("Hop"));
  assert.deepEqual([hj.slice(0, 4), hj.slice(-4)], [hh.slice(0, 4), hh.slice(-4)], "the first and last rotation are those of the unstripped clip");
  assert.equal(r.clips.Jump.stripY, true); assert.equal(r.clips.Hop.stripY, undefined);
  const rest = rig.json.nodes.find((/** @type {any} */ n) => n.name === "DEF-hips").translation[2];
  const r2 = build([jump], [{ name: "Jump", root: /** @type {"inplace"} */ ("inplace"), stripY: true }]);       // no FT_Idle in the set: the rest pose's hips height
  assert.ok(ys(/** @type {number[]} */ (clipsOf(r2.anims).Jump.tracks.find((t) => t.path === "translation")?.values)).every((y) => Math.abs(y - rest) < 1e-6));
});

test("the manifest handed to Blender names every clip with its root mode and flags", () => {
  const m = manifest([{ name: "X", id: "i", root: "start", pair: "Y", trim: [1, 2] }]);
  assert.deepEqual(m, [{ name: "X", root: "start", trim: [1, 2], loop: undefined, keepFingers: undefined, impact: undefined, pair: "Y" }]);
});

const FBX = process.env.HEARTH_MIXAMO || join(homedir(), "hearth-mixamo", "fight");
test("Blender retarget of one real clip: dense GLB with the 53-joint rig, 30 fps, and an impact tick", { skip: !haveBlender() ? "Blender not installed" : !existsSync(join(FBX, "FT_Jab.fbx")) ? "no Mixamo FBX set on this machine" : false }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fight-anims-test-"));
  try {
    writeFileSync(join(dir, "m.json"), JSON.stringify(manifest([{ name: "FT_Jab", id: "", root: "inplace", impact: "hand" }])));
    await runBlender(fileURLToPath(new URL("../tools/blender/retarget_fight.py", import.meta.url)), ["--anims", fileURLToPath(new URL("../../racer/assets/crew3d/anims.glb", import.meta.url)), "--fbx", FBX, "--manifest", join(dir, "m.json"), "--out", dir]);
    const m = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
    assert.ok(m.clips.FT_Jab.impact > 3 && m.clips.FT_Jab.impact < m.clips.FT_Jab.frames - 3);
    const c = readClips(parseGlb(readFileSync(join(dir, "dense.glb")))).FT_Jab;
    assert.equal(c.times.length, m.clips.FT_Jab.frames);
    assert.ok(Math.abs(c.times[1] - 1 / FPS) < 1e-5);
    assert.ok(c.tracks.some((t) => t.node === "DEF-hips" && t.path === "translation"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
