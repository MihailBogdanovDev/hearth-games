// Neon 3D (docs/27 §4.1): the natural speeds and toe contacts anim3d.js plays the loops by are what the clips really do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadRig, measureClip, ANIMS } from "../tools/measure-gait.js";
import { NATURAL, CONTACTS, CLIPS_NEEDED, TURNS } from "../screen/anim3d.js";
import { pose } from "../tools/measure-gait.js";

const rig = loadRig(readFileSync(ANIMS));

test("the shipped anims.glb has every loop the gait uses", () => {
  for (const clip of Object.keys(NATURAL)) { assert.ok(rig.clips.has(clip), clip); assert.ok(CLIPS_NEEDED.includes(clip), clip); }
});

test("natural speeds in anim3d.js are within 10% of the forward-kinematics measurement", () => {
  for (const [clip, nat] of Object.entries(NATURAL)) {
    const m = measureClip(rig, clip);
    assert.ok(Math.abs(m.natural - nat) / m.natural < 0.1, `${clip}: measured ${m.natural.toFixed(2)}, anim3d says ${nat}`);
  }
});

test("the loops get faster in order: walk, dribble, trot, jog, sprint", () => {
  const n = Object.keys(NATURAL).map((c) => measureClip(rig, c).natural);
  for (let i = 1; i < n.length; i++) assert.ok(n[i] > n[i - 1], n.map((x) => x.toFixed(2)).join(" < "));
});

test("toe contacts in anim3d.js match the clips (within 0.04 of a cycle)", () => {
  const near = (/** @type {number} */ a, /** @type {number[]} */ list) => list.some((b) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b)) < 0.04);
  for (const [clip, c] of Object.entries(CONTACTS)) {
    const m = measureClip(rig, clip);
    for (const foot of /** @type {const} */ (["L", "R"])) {
      assert.ok(m.contacts[foot].length > 0, `${clip} ${foot}: none measured`);
      for (const p of c[foot]) assert.ok(near(p, m.contacts[foot]), `${clip} ${foot} ${p} not in ${m.contacts[foot]}`);
      for (const p of m.contacts[foot]) assert.ok(near(p, c[foot]), `${clip} ${foot} measured ${p} missing from CONTACTS`);
    }
  }
});

test("the tool refuses a clip or rig it can't read", () => {
  assert.throws(() => measureClip(rig, "Nope"), /no clip/);
  assert.throws(() => loadRig(Buffer.from("nope")), /GLB/);
});

test("each turn clip ends on the foot TURNS says is planted (the lower toe), and the mirrored clip on the other", () => {
  const f = (/** @type {string} */ n) => rig.nodes.findIndex((x) => x.name === n), tl = f("DEF-toe.L"), tr = f("DEF-toe.R");
  for (const [clip, t] of Object.entries(TURNS)) {
    const c = rig.clips.get(clip); assert.ok(c, clip);
    assert.ok(Math.abs(c.dur - t.dur) < 0.02, `${clip} lasts ${c.dur}`);
    const w = pose(rig, clip, t.end - 0.001), planted = w[tl][13] <= w[tr][13] ? "L" : "R";
    assert.equal(planted, t.exit, `${clip}: planted ${planted}`);
  }
});
