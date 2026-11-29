// @ts-check
// The committed Mixamo clip set (docs/34 §7.1), read from the GLB JSON (no GLTFLoader, no Blender): budgets, every clip of tools/clips.js present, the research "D"
// format (normalised int16 rotations, one time accessor per clip, no min/max on outputs, float32 hips translation), tracks only for the 53 shared joints minus
// fingers unless keepFingers, 30 fps keys, pair extras, and a skeleton identical to the shared rig of the racer's anims.glb (docs/32 §2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseGlb } from "../tools/glb.js";
import { readClips, isFinger, FPS } from "../tools/glb-anim.js";
import { CLIPS, POSE_CLIPS, REQUIRED_CLIPS } from "../tools/clips.js";

const path = (/** @type {string} */ f) => fileURLToPath(new URL(`../assets/${f}`, import.meta.url));
const MiB = 1024 * 1024;
const files = { "anims.glb": 1.5 * MiB, "show.glb": 400 * 1024 };
const glb = (/** @type {string} */ f) => parseGlb(readFileSync(path(f)));
const meta = () => JSON.parse(readFileSync(path("clips.json"), "utf8"));
const jointNames = (/** @type {any} */ j) => j.skins[0].joints.map((/** @type {number} */ i) => j.nodes[i].name);

for (const [f, limit] of Object.entries(files)) {
  test(`${f} is within its budget`, () => { assert.ok(statSync(path(f)).size <= limit, `${f} is ${statSync(path(f)).size} B, limit ${limit}`); });
}

test("every clip of clips.js is in the right file and in clips.json", () => {
  const m = meta();
  for (const [f, show] of [["anims.glb", false], ["show.glb", true]]) {
    const have = new Set(glb(String(f)).json.animations.map((/** @type {any} */ a) => a.name));
    for (const c of CLIPS) assert.equal(have.has(c.name), (c.file === "show") === show, `${c.name} ${show ? "belongs in" : "does not belong in"} ${f}`);
    assert.equal(have.size, CLIPS.filter((c) => (c.file === "show") === show).length, `${f} holds exactly its clips`);
  }
  assert.deepEqual(Object.keys(m).sort(), [...CLIPS, ...POSE_CLIPS].map((c) => c.name).sort(), "clips.json: the Mixamo clips + the original pose clips (poses.glb)");
});

test("REQUIRED_CLIPS (every clip the game needs) are all defined in clips.js and present in clips.json, with the right file", () => {
  const m = meta(), defined = new Set([...CLIPS, ...POSE_CLIPS].map((c) => c.name));
  assert.equal(new Set(REQUIRED_CLIPS).size, REQUIRED_CLIPS.length, "no duplicates");
  for (const n of REQUIRED_CLIPS) { assert.ok(defined.has(n), `${n} is defined in clips.js`); assert.ok(m[n] && m[n].dur > 0, `${n} is in clips.json`); }
  for (const n of ["FT_Jump_Up", "FT_Jump_InPlace", "FT_Fall_Idle", "FT_Land", "FT_Air_Kick", "FT_Flip_Kick", "FT_Launched", "FT_Juggle_Float", "FT_Flying_Kick", "FT_Kick_Spin", "FT_Flying_Knee",
    "FT_Butterfly_Kick", "FT_Punch_Combo4", "FT_Punch_Combo8", "FT_Palm_Push", "FT_Throw_Obj", "FT_Run", "FT_Backflip_Upper", "CTR_Stance", "AIR_Hit", "WALL_Splat"]) assert.ok(REQUIRED_CLIPS.includes(n), `${n} is required`);
  for (const c of CLIPS) assert.ok(REQUIRED_CLIPS.includes(c.name), `${c.name} is in clips.js but not required: drop it or require it`);
});

test("no Cage Night (MMA) clip names remain: takedown, ground, clinch, sprawl, lock, settle, bottom, liver, slip, MMA idle", () => {
  const names = [...Object.keys(meta()), ...CLIPS.map((c) => c.name), ...POSE_CLIPS.map((c) => c.name), ...glb("anims.glb").json.animations.map((/** @type {any} */ a) => a.name), ...glb("poses.glb").json.animations.map((/** @type {any} */ a) => a.name)];
  for (const n of names) assert.ok(!/TD_|GND|GNP|GRD_|LOCK_|CLN_|SPR_|SLIP_|SUB_|Bottom_|Liver_|Idle_MMA|Stand_Fight/.test(n), `${n} is a Cage Night clip`);
});

test("stripY clips (played while the sim lifts the actor): no vertical hips motion in the GLB, rotation tracks kept, flagged in clips.json; the grounded clips keep their hop", () => {
  const m = meta(), clips = readClips(glb("anims.glb"));
  const ys = (/** @type {string} */ n) => { const t = clips[n].tracks.find((x) => x.path === "translation"); assert.ok(t, `${n} hips translation`); const v = []; for (let i = 2; i < t.values.length; i += 3) v.push(t.values[i]); return v; };
  const fa = (/** @type {string} */ n) => { const t = clips[n].tracks.find((x) => x.path === "translation"); assert.ok(t); const v = []; for (let i = 1; i < t.values.length; i += 3) v.push(t.values[i]); return v; };
  const stand = ys("FT_Idle")[0];
  const strip = CLIPS.filter((c) => c.stripY).map((c) => c.name);
  assert.deepEqual(strip.sort(), ["FT_Air_Kick", "FT_Fall_Idle", "FT_Flip_Kick", "FT_Juggle_Float", "FT_Jump_InPlace", "FT_Jump_Up", "FT_Launched"]);
  for (const n of strip) {
    const v = ys(n);
    assert.ok(Math.max(...v) - Math.min(...v) < 1e-6, `${n} hips vertical (z) is constant`);
    assert.ok(Math.max(...fa(n)) - Math.min(...fa(n)) < 0.5, `${n} fore / aft (y) follows the inplace root mode (the lean stays)`);
    assert.ok(Math.abs(v[0] - stand) < 1e-6, `${n} hips vertical is the standing height`);
    assert.equal(m[n].stripY, true);
    assert.ok(clips[n].tracks.filter((t) => t.path === "rotation").length >= 22, `${n} keeps its rotations`);
  }
  for (const n of ["FT_Flying_Kick", "FT_Butterfly_Kick", "FT_Flying_Knee", "FT_Backflip_Upper"]) assert.equal(m[n].stripY, undefined, `${n} is grounded`);
  for (const n of ["FT_Flying_Kick", "FT_Butterfly_Kick", "FT_Flying_Knee", "FT_Backflip_Upper"]) { const v = ys(n); assert.ok(Math.max(...v) - Math.min(...v) > 0.05, `${n} keeps a visible hop`); }
  for (const n of ["FT_Run", "FT_Jump_Up", "FT_Air_Kick", "FT_Launched", "FT_Palm_Push", "FT_Backflip_Upper"]) assert.equal(m[n].root, "inplace", `${n}: the sim owns x`);
});

test("rotations are normalised int16, one shared time accessor per clip, no min/max on outputs, hips translation float32", () => {
  for (const f of Object.keys(files)) {
    const { json } = glb(f);
    for (const a of json.animations) {
      const inputs = new Set(a.samplers.map((/** @type {any} */ s) => s.input));
      assert.equal(inputs.size, 1, `${a.name}: ${inputs.size} time accessors`);
      const t = json.accessors[[...inputs][0]];
      assert.equal(t.componentType, 5126); assert.ok(t.min && t.max, "the time accessor has min/max (the spec requires it)");
      for (const ch of a.channels) {
        const o = json.accessors[a.samplers[ch.sampler].output];
        assert.equal(o.min, undefined, `${a.name}: output min`); assert.equal(o.max, undefined, `${a.name}: output max`);
        assert.equal(o.count, t.count);
        if (ch.target.path === "rotation") { assert.equal(o.componentType, 5122, "SHORT"); assert.equal(o.normalized, true); assert.equal(o.type, "VEC4"); }
        else { assert.equal(ch.target.path, "translation"); assert.equal(json.nodes[ch.target.node].name, "DEF-hips"); assert.equal(o.componentType, 5126); assert.equal(o.type, "VEC3"); }
      }
    }
  }
});

test("tracks: the 53 shared joints minus fingers (unless keepFingers), rotation on each, translation on the hips only", () => {
  const joints = jointNames(glb("anims.glb").json);
  assert.equal(joints.length, 53);
  const nonFinger = joints.filter((/** @type {string} */ n) => !isFinger(n) && n !== "root");
  assert.equal(nonFinger.length, 22);
  for (const f of Object.keys(files)) {
    const g = glb(f), clips = readClips(g);
    for (const c of CLIPS) {
      const clip = clips[c.name];
      if (!clip) continue;
      const rot = clip.tracks.filter((t) => t.path === "rotation").map((t) => t.node).sort();
      const want = (c.keepFingers ? joints.filter((/** @type {string} */ n) => n !== "root") : nonFinger).slice().sort();
      assert.deepEqual(rot, want, `${c.name} rotation tracks`);
      assert.deepEqual(clip.tracks.filter((t) => t.path === "translation").map((t) => t.node), ["DEF-hips"], `${c.name} translation tracks`);
    }
  }
});

test("keys sit on the 30 fps grid, start at 0, and clips.json dur is the last key", () => {
  const m = meta();
  for (const f of Object.keys(files)) {
    const clips = readClips(glb(f));
    for (const [name, clip] of Object.entries(clips)) {
      assert.ok(Math.abs(clip.times[0]) < 1e-6, `${name} starts at 0`);
      for (let i = 0; i < clip.times.length; i++) {
        const fr = clip.times[i] * FPS;
        assert.ok(Math.abs(fr - Math.round(fr)) < 1e-3, `${name} key ${i} at ${clip.times[i]} s is off the 1/30 grid`);
        if (i) assert.ok(clip.times[i] > clip.times[i - 1], `${name} times ascend`);
      }
      assert.ok(Math.abs(m[name].dur - clip.times[clip.times.length - 1]) < 1e-3, `${name} dur`);
      assert.ok(clip.times.length >= 2);
    }
  }
});

test("clips.json: dur, loop, root, impact on the strikes, pair extras on both mates", () => {
  const m = meta();
  for (const c of CLIPS) {
    const e = m[c.name];
    assert.ok(e.dur > 0.2 && e.dur < 10, `${c.name} dur ${e.dur}`);
    assert.equal(e.loop, !!c.loop); assert.equal(e.root, c.root);
    if (c.stripY) assert.equal(e.stripY, true, `${c.name} stripY`); else assert.equal(e.stripY, undefined, `${c.name} has no stripY`);
    if (c.impact) {
      assert.ok(Number.isInteger(e.impact) && e.impact > 0 && e.impact < Math.round(e.dur * FPS), `${c.name} impact ${e.impact} within the clip`);
    } else assert.equal(e.impact, undefined, `${c.name} has no impact`);
    if (c.pair) {
      assert.equal(e.pair.mate, c.pair);
      for (const k of ["dx", "dz", "dyaw"]) assert.ok(Number.isFinite(e.pair[k]), `${c.name} pair.${k}`);
      assert.equal(m[c.pair].pair.mate, c.name, "pairs are mutual");
      assert.ok(Math.abs(e.pair.dyaw + m[c.pair].pair.dyaw) < 0.05, "the mate's dyaw is the opposite");
      for (const k of ["dx", "dz", "dyaw"]) assert.ok(Number.isFinite(e.pair.fit[k]), `${c.name} pair.fit.${k}`);   // the offset that interlocks the clips (the frame-0 offset need not)
      assert.ok(Math.abs(Math.abs(e.pair.fit.dyaw) - Math.PI) < 0.5, "the fitted mates face each other");
    } else assert.equal(e.pair, undefined);
  }
});

test("the skeleton is the shared rig of the racer's anims.glb (same joints, same order, same rest pose, same inverse binds)", () => {
  const racer = parseGlb(readFileSync(fileURLToPath(new URL("../../racer/assets/crew3d/anims.glb", import.meta.url))));
  for (const f of Object.keys(files)) {
    const { json } = glb(f);
    assert.deepEqual(jointNames(json), jointNames(racer.json));
    assert.deepEqual(json.nodes, racer.json.nodes, `${f} nodes (names, hierarchy, rest TRS)`);
    assert.deepEqual(json.skins[0].joints, racer.json.skins[0].joints);
    const ibm = (/** @type {{ json: any, bin: Buffer }} */ g) => { const acc = g.json.accessors[g.json.skins[0].inverseBindMatrices], bv = g.json.bufferViews[acc.bufferView], o = (bv.byteOffset || 0) + (acc.byteOffset || 0); return g.bin.subarray(o, o + acc.count * 64); };
    assert.ok(ibm(glb(f)).equals(ibm(racer)), `${f} inverse-bind matrices are byte-identical to the racer's`);
  }
});

test("the time accessor min / max of every clip are the float32 values stored", () => {
  for (const f of Object.keys(files)) {
    const { json, bin } = glb(f);
    for (const a of json.animations) {
      const acc = json.accessors[a.samplers[0].input], bv = json.bufferViews[acc.bufferView], o = (bv.byteOffset || 0) + (acc.byteOffset || 0);
      assert.equal(acc.min[0], bin.readFloatLE(o), `${f} ${a.name} min`);
      assert.equal(acc.max[0], bin.readFloatLE(o + (acc.count - 1) * 4), `${f} ${a.name} max`);
    }
  }
});
