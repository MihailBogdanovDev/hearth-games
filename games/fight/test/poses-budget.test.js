// @ts-check
// The original pose clips (docs/34 §7.1, tools/blender/poses_fight*.py): poses.glb is within budget, holds exactly the gap clips, same format and rig as anims.glb, the additive
// ones are flagged in clips.json and really are deltas (they start on the rest pose), fingers only where the clip uses them, 30 fps keys, deterministic. No Blender needed
// (the one test that rebuilds the file skips without it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGlb } from "../tools/glb.js";
import { FPS, isFinger, readClips } from "../tools/glb-anim.js";
import { CLIPS, POSE_CLIPS } from "../tools/clips.js";
import { haveBlender, processPoses, runBlender } from "../tools/build-anims.js";

const here = (/** @type {string} */ p) => fileURLToPath(new URL(p, import.meta.url));
const POSES = here("../assets/poses.glb");
const glb = () => parseGlb(readFileSync(POSES));
const meta = () => JSON.parse(readFileSync(here("../assets/clips.json"), "utf8"));
const rig = () => parseGlb(readFileSync(here("../../racer/assets/crew3d/anims.glb")));
const NAMES = ["HIT_Leg", "HIT_Block", "CTR_Stance", "AIR_Hit", "WALL_Splat", "FIST", "SNP_Tail_Whip", "SNP_Dive", "SNP_Roll_A", "SNP_Roll_B", "SNP_Chomp", "SNP_Jaws", "SNP_Spin_A", "SNP_Spin_B"];
const ADDITIVE = ["HIT_Leg", "HIT_Block"];

test("poses.glb is within 300 KB and holds exactly the gap clips of clips.js", () => {
  assert.ok(statSync(POSES).size <= 300 * 1024, `poses.glb is ${statSync(POSES).size} B`);
  assert.deepEqual(POSE_CLIPS.map((c) => c.name).sort(), NAMES.slice().sort());
  assert.deepEqual(glb().json.animations.map((/** @type {any} */ a) => a.name).sort(), NAMES.slice().sort());
});

test("clips.json: every pose clip has dur / loop / root, the additive ones are flagged additive and only those; the Mixamo entries are untouched", () => {
  const m = meta();
  for (const n of NAMES) {
    const e = m[n];
    assert.ok(e && e.dur > 0, `${n} in clips.json`);
    assert.equal(typeof e.loop, "boolean"); assert.equal(e.root, "inplace");
    if (ADDITIVE.includes(n)) assert.equal(e.additive, true, `${n} is additive`); else assert.equal(e.additive, undefined, `${n} is not additive`);
  }
  for (const c of CLIPS) assert.ok(m[c.name], `${c.name} is still in clips.json`);
  assert.equal(Object.keys(m).length, CLIPS.length + NAMES.length);
  for (const d of POSE_CLIPS) assert.equal(!!d.additive, ADDITIVE.includes(d.name), `${d.name} flag in clips.js`);
});

test("durations: HIT_Leg 0.35 s, HIT_Block 0.2 s (the research table), CTR_Stance 1.2 s, AIR_Hit 0.5 s, WALL_Splat 0.4 s, Snaps' own as long as their moves; dur is the last key", () => {
  const m = meta(), clips = readClips(glb());
  for (const [n, d] of /** @type {[string, number][]} */ ([["HIT_Leg", 0.35], ["HIT_Block", 0.2], ["CTR_Stance", 1.2], ["AIR_Hit", 0.5], ["WALL_Splat", 0.4], ["SNP_Jaws", 1], ["SNP_Spin_A", 2.5], ["SNP_Spin_B", 2.5], ["SNP_Tail_Whip", 27 / 30], ["SNP_Dive", 34 / 30], ["SNP_Roll_A", 22 / 30], ["SNP_Roll_B", 20 / 30], ["SNP_Chomp", 25 / 30]])) assert.ok(Math.abs(m[n].dur - d) < 0.02, `${n} dur ${m[n].dur}`);
  for (const n of NAMES) { const t = clips[n].times; assert.ok(Math.abs(m[n].dur - t[t.length - 1]) < 1e-3, `${n} dur`); }
});

test("same format as anims.glb: normalised int16 rotations, one float32 time accessor with min/max, no min/max on outputs, float32 hips translation; keys on the 30 fps grid", () => {
  const { json } = glb();
  for (const a of json.animations) {
    const inputs = new Set(a.samplers.map((/** @type {any} */ s) => s.input));
    assert.equal(inputs.size, 1, `${a.name}: one time accessor`);
    const t = json.accessors[[...inputs][0]];
    assert.ok(t.min && t.max && t.componentType === 5126);
    for (const ch of a.channels) {
      const o = json.accessors[a.samplers[ch.sampler].output];
      assert.equal(o.min, undefined); assert.equal(o.max, undefined);
      if (ch.target.path === "rotation") { assert.equal(o.componentType, 5122); assert.equal(o.normalized, true); assert.equal(o.type, "VEC4"); }
      else { assert.equal(json.nodes[ch.target.node].name, "DEF-hips"); assert.equal(o.componentType, 5126); assert.equal(o.type, "VEC3"); }
    }
  }
  for (const [n, c] of Object.entries(readClips(glb()))) {
    assert.ok(Math.abs(c.times[0]) < 1e-6, `${n} starts at 0`);
    c.times.forEach((x, i) => { assert.ok(Math.abs(x * FPS - Math.round(x * FPS)) < 1e-3, `${n} key ${i} off the grid`); if (i) assert.ok(x > c.times[i - 1]); });
  }
});

test("tracks: 22 body joints + the hips translation; FIST is the 30 finger joints only (no pose keeps fingers)", () => {
  const clips = readClips(glb());
  const joints = glb().json.skins[0].joints.map((/** @type {number} */ i) => glb().json.nodes[i].name);
  const body = joints.filter((/** @type {string} */ n) => n !== "root" && !isFinger(n)), fingers = joints.filter(isFinger);
  assert.equal(body.length, 22); assert.equal(fingers.length, 30);
  const rot = (/** @type {string} */ n) => clips[n].tracks.filter((t) => t.path === "rotation").map((t) => t.node).sort();
  const pos = (/** @type {string} */ n) => clips[n].tracks.filter((t) => t.path === "translation").map((t) => t.node);
  for (const n of NAMES) {
    if (n === "FIST") { assert.deepEqual(rot(n), fingers.slice().sort()); assert.deepEqual(pos(n), []); continue; }
    assert.deepEqual(rot(n), body.slice().sort(), `${n} rotation tracks`);
    assert.deepEqual(pos(n), ["DEF-hips"], `${n} translation tracks`);
  }
  assert.equal(POSE_CLIPS.filter((c) => c.keepFingers).length, 0);
});

test("additive clips are deltas: they start on the rest pose (the nodes' own rest rotations, the rest hips translation) and move", () => {
  const g = glb(), clips = readClips(g);
  const node = (/** @type {string} */ n) => g.json.nodes.find((/** @type {any} */ x) => x.name === n);
  const rest = node("DEF-hips").translation;
  /** angle (rad) between key k of a rotation track and the node's rest rotation */
  const off = (/** @type {import("../tools/glb-anim.js").Track} */ t, /** @type {number} */ k) => { const r = node(t.node).rotation || [0, 0, 0, 1]; let d = 0; for (let c = 0; c < 4; c++) d += t.values[k * 4 + c] * r[c]; return 2 * Math.acos(Math.min(1, Math.abs(d))); };
  for (const n of ADDITIVE) {
    let moved = 0;
    for (const t of clips[n].tracks) {
      if (t.path === "rotation") {
        assert.ok(off(t, 0) < 0.02, `${n} ${t.node} starts on the rest rotation`);
        for (let k = 1; k < t.values.length / 4; k++) moved = Math.max(moved, off(t, k));
      } else rest.forEach((/** @type {number} */ x, /** @type {number} */ k) => assert.ok(Math.abs(t.values[k] - x) < 1e-4, `${n} hips starts at rest`));
    }
    assert.ok(moved > 0.1, `${n} moves (${moved.toFixed(3)} rad)`);
  }
  for (const n of ADDITIVE) {     // these fall back to rest
    for (const t of clips[n].tracks) if (t.path === "rotation") assert.ok(off(t, t.values.length / 4 - 1) < 0.02, `${n} ${t.node} ends at rest`);
  }
});

test("CTR_Stance loops: it closes and sways (more than the two end keys); nothing else loops; no pose keeps a hold-pulse any more", () => {
  const m = meta(), clips = readClips(glb());
  assert.deepEqual(NAMES.filter((n) => m[n].loop).sort(), ["CTR_Stance"]);
  for (const t of clips.CTR_Stance.tracks) { const nc = t.path === "rotation" ? 4 : 3; assert.deepEqual(t.values.slice(-nc).map((x) => Math.round(x * 1e3)), t.values.slice(0, nc).map((x) => Math.round(x * 1e3)), `CTR_Stance ${t.node} closes`); }
  assert.ok(clips.CTR_Stance.times.length > 4, "CTR_Stance sways");
  for (const n of NAMES) assert.equal(m[n].loopFrom, undefined, `${n} has no loopFrom`);
});

test("the full-body poses are real poses: AIR_Hit, WALL_Splat and Snaps' own leave the rest pose, are not additive and start in the guard (not the T-pose)", () => {
  const g = glb(), clips = readClips(g);
  const node = (/** @type {string} */ n) => g.json.nodes.find((/** @type {any} */ x) => x.name === n);
  for (const n of ["AIR_Hit", "WALL_Splat", "CTR_Stance", "SNP_Tail_Whip", "SNP_Dive", "SNP_Chomp"]) {
    const t = clips[n].tracks.find((x) => x.path === "rotation" && x.node === "DEF-upper_arm.L");
    assert.ok(t); const r = node("DEF-upper_arm.L").rotation || [0, 0, 0, 1];
    let d = 0; for (let c = 0; c < 4; c++) d += t.values[c] * r[c];
    assert.ok(2 * Math.acos(Math.min(1, Math.abs(d))) > 0.3, `${n} frame 0 is not the T-pose`);
  }
});

test("the skeleton is the shared rig (same joints, nodes, rest pose and inverse-bind bytes as the racer's anims.glb)", () => {
  const a = glb(), r = rig();
  assert.deepEqual(a.json.nodes, r.json.nodes); assert.deepEqual(a.json.skins[0].joints, r.json.skins[0].joints);
  const ibm = (/** @type {any} */ g) => { const acc = g.json.accessors[g.json.skins[0].inverseBindMatrices], bv = g.json.bufferViews[acc.bufferView]; const o = (bv.byteOffset || 0) + (acc.byteOffset || 0); return g.bin.subarray(o, o + acc.count * 64); };
  assert.ok(ibm(a).equals(ibm(r)), "inverse-bind matrices are byte-identical");
});

test("processPoses is a pure function of the dense GLB (byte-identical twice) and flags additive from clips.js", () => {
  const dense = glbOf();
  const a = processPoses(dense.d, dense.meta, rig()), b = processPoses(dense.d, dense.meta, rig());
  assert.ok(a.poses.equals(b.poses));
  assert.equal(a.clips.HIT_Leg.additive, true); assert.equal(a.clips.AIR_Hit.additive, undefined); assert.equal(a.clips.CTR_Stance.loop, true);
});

/** A tiny synthetic dense GLB for two defs, to run processPoses without Blender. */
function glbOf() {
  const skel = rig();
  const names = skel.json.skins[0].joints.map((/** @type {number} */ i) => skel.json.nodes[i].name);
  return { d: dense(skel, names), meta: { clips: {} } };
}
import { buildAnimGlb } from "../tools/glb-anim.js";
/** @param {any} skel @param {string[]} names */
function dense(skel, names) {
  const N = 12, times = Array.from({ length: N }, (_, i) => i / FPS);
  const mk = (/** @type {string} */ name) => ({ name, times, tracks: names.flatMap((j) => [
    { node: j, path: /** @type {"rotation"} */ ("rotation"), values: times.flatMap((_, f) => (j === "DEF-head" ? [0, 0, Math.sin(f * 0.02), Math.cos(f * 0.02)] : [0, 0, 0, 1])) },
    { node: j, path: /** @type {"translation"} */ ("translation"), values: times.flatMap(() => [0, 1, 0]) }]) });
  return parseGlb(buildAnimGlb(skel, POSE_CLIPS.map((c) => mk(c.name))));
}

const BLENDER = haveBlender() && existsSync(here("../../racer/assets/crew3d/riot_skin.glb"));
test("rebuilding with Blender gives the committed poses.glb byte for byte", { skip: BLENDER ? false : "Blender not installed" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "fight-poses-test-"));
  try {
    await runBlender(here("../tools/blender/poses_fight_build.py"), ["--anims", here("../../racer/assets/crew3d/anims.glb"), "--out", dir]);
    const res = processPoses(parseGlb(readFileSync(join(dir, "dense.glb"))), JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")), rig());
    assert.ok(res.poses.equals(readFileSync(POSES)), "poses.glb differs from a fresh build");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
