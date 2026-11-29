// @ts-check
// The six personal celebrations (docs/32 §8): crew3d/celebrate.glb, read from the GLB JSON (no GLTFLoader). Its own budget (Couch Cup's anims.glb sits at its 2 MiB limit),
// one `CEL_<id>` clip per character, tracks only on the 53 shared joints, rotation everywhere and translation only on the hips, a closed loop, 2-3 s.
// Racer only: every clip has upper-body rotation tracks (drivers stay seated, `isUpperTrack`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseGlb } from "../tools/glb.js";
import { CREW_IDS } from "../tools/build-crew.js";
import { isUpperTrack } from "../screen/crew-clips.js";

const dir = (/** @type {string} */ f) => fileURLToPath(new URL(`../assets/crew3d/${f}`, import.meta.url));
const COMP = /** @type {Record<string, number>} */ ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 });

/** @param {any} json @param {Buffer} bin @param {number} i @returns {number[]} */
function acc(json, bin, i) {
  const a = json.accessors[i], bv = json.bufferViews[a.bufferView], n = COMP[a.type];
  assert.equal(a.componentType, 5126, "float accessors only");
  const base = bin.byteOffset + (bv.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(bin.buffer, base);
  const stride = bv.byteStride || n * 4;
  const out = [];
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out.push(dv.getFloat32(k * stride + c * 4, true));
  return out;
}

const cel = parseGlb(readFileSync(dir("celebrate.glb")));
const rig = parseGlb(readFileSync(dir("anims.glb")));
const JOINTS = new Set(rig.json.skins[0].joints.map((/** @type {number} */ i) => rig.json.nodes[i].name));

test("celebrate.glb stays within its own 300 KB budget", () => {
  assert.ok(statSync(dir("celebrate.glb")).size <= 307200);
});

test("one CEL_<id> clip per character", () => {
  assert.deepEqual(cel.json.animations.map((/** @type {any} */ a) => a.name).sort(), CREW_IDS.map((id) => "CEL_" + id).sort());
});

test("tracks: the 53 joints only, rotation anywhere, translation on DEF-hips only, no scale; 2-3 s; the loop closes", () => {
  assert.equal(JOINTS.size, 53);
  for (const a of cel.json.animations) {
    let dur = 0;
    for (const c of a.channels) {
      const name = cel.json.nodes[c.target.node].name;
      assert.ok(JOINTS.has(name), `${a.name}: ${name} is one of the 53 joints`);
      assert.notEqual(c.target.path, "scale", `${a.name}: no scale tracks`);
      if (c.target.path === "translation") assert.equal(name, "DEF-hips", `${a.name}: translation only on the hips`);
      else assert.equal(c.target.path, "rotation");
      const s = a.samplers[c.sampler];
      const t = acc(cel.json, cel.bin, s.input);
      dur = Math.max(dur, t[t.length - 1]);
      const v = acc(cel.json, cel.bin, s.output), n = c.target.path === "rotation" ? 4 : 3, last = v.length - n;
      if (n === 4) {
        const dot = v.slice(0, 4).reduce((p, x, i) => p + x * v[last + i], 0);
        assert.ok(Math.abs(Math.abs(dot) - 1) < 1e-3, `${a.name}/${name}: first and last rotation keys agree (dot ${dot})`);
      } else for (let i = 0; i < 3; i++) assert.ok(Math.abs(v[i] - v[last + i]) < 1e-3, `${a.name}/${name}: hips translation closes`);
    }
    assert.ok(dur >= 2 - 1e-3 && dur <= 3 + 1e-3, `${a.name}: ${dur} s in [2, 3]`);
  }
});

test("every clip has upper-body rotation tracks for the seated racer drivers", () => {
  for (const a of cel.json.animations) {
    const names = a.channels.filter((/** @type {any} */ c) => c.target.path === "rotation").map((/** @type {any} */ c) => cel.json.nodes[c.target.node].name.replace(/\./g, "") + ".quaternion");
    assert.ok(names.some(isUpperTrack), `${a.name}: at least one isUpperTrack track`);
  }
});
