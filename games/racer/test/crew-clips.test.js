// Crew one-shots and holds (docs/29 §7): which clip an event or a finish plays; seated drivers only move the upper body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCrewClips } from "../screen/crew3d.js";
import { CLIPS, CLIPS_NEEDED, isUpperTrack, oneShotFor, holdFor } from "../screen/crew-clips.js";

test("events map to one-shot clips: throw on use of throwables, spin-out on an unblocked hit, spin-move on a trick", () => {
  for (const kind of ["oil", "paint", "drone", "boombox"]) assert.deepEqual(oneShotFor({ t: "use", id: "a", kind }), { id: "a", clip: "throwItem" });
  assert.equal(oneShotFor({ t: "use", id: "a", kind: "nitro" }), null);
  assert.equal(oneShotFor({ t: "use", id: "a", kind: "shield" }), null);
  assert.deepEqual(oneShotFor({ t: "hit", id: "b", kind: "oil", by: "a" }), { id: "b", clip: "spinOut" });
  assert.equal(oneShotFor({ t: "hit", id: "b", kind: "drone", by: "a", blocked: true }), null);
  assert.deepEqual(oneShotFor({ t: "trick", id: "c" }), { id: "c", clip: "trick" });
  assert.equal(oneShotFor({ t: "lap", id: "c" }), null);
  assert.equal(oneShotFor(null), null);
  assert.equal(oneShotFor({ t: "use", kind: "oil" }), null, "no id, no clip");
});

test("every clip key resolves to a clip the build script keeps", () => {
  for (const key of ["throwItem", "spinOut", "trick", "cheer", "victory", "defeated"]) assert.ok(CLIPS_NEEDED.includes(/** @type {any} */ (CLIPS)[key]), key);
});

test("holds: 1st-3rd celebrate after finishing, last is defeated, the podium celebrates 1st-3rd (docs/32 §8)", () => {
  assert.equal(holdFor({ phase: "race", finished: false, pos: 1, field: 6 }), null);
  for (const pos of [1, 2, 3]) assert.equal(holdFor({ phase: "race", finished: true, pos, field: 6 }), "celebrate", "race pos " + pos);
  for (const pos of [1, 2, 3]) assert.equal(holdFor({ phase: "results", finished: true, pos, field: 6 }), "celebrate", "results pos " + pos);
  assert.equal(holdFor({ phase: "race", finished: true, pos: 4, field: 6 }), null);
  assert.equal(holdFor({ phase: "race", finished: true, pos: 6, field: 6 }), "defeated");
  assert.equal(holdFor({ phase: "results", finished: true, pos: 6, field: 6 }), "defeated");
  for (const pos of [1, 2, 3]) assert.equal(holdFor({ phase: "podium", finished: true, pos, field: 6 }), "celebrate", "podium pos " + pos);
  assert.equal(holdFor({ phase: "podium", finished: false, pos: 6, field: 6 }), "defeated");
  assert.equal(holdFor({ phase: "podium", finished: true, pos: 5, field: 6 }), null);
  assert.equal(holdFor({ phase: "race", finished: true, pos: 1, field: 1 }), "celebrate", "alone: 1st wins over last");
  assert.equal(holdFor({ phase: "pick", finished: true, pos: 1, field: 6 }), null);
});

test("seated drivers keep their legs: only upper-body rotation tracks pass, with or without the dots three.js strips", () => {
  for (const n of ["DEF-upper_armL.quaternion", "DEF-upper_arm.L.quaternion", "DEF-spine003.quaternion", "DEF-head.quaternion", "DEF-f_index01L.quaternion", "DEF-hand.R.quaternion"]) assert.ok(isUpperTrack(n), n);
  for (const n of ["DEF-hips.quaternion", "DEF-thighL.quaternion", "DEF-shin.R.quaternion", "DEF-foot.L.quaternion", "root.quaternion", "DEF-head.scale", "DEF-head.position", "DEF-neck.translation"]) assert.ok(!isUpperTrack(n), n);
});

test("buildCrewClips: celebrate is CEL_<name> with upper-body tracks only, else the MX_Cheer clip", () => {
  const trk = (/** @type {string} */ n) => ({ name: n, times: new Float32Array([0, 1]), values: new Float32Array(8), getValueSize: () => 4, validate: () => true, optimize() {}, clone() { return this; }, createInterpolant() {} });
  const mixed = ["DEF-spine.quaternion", "DEF-upper_arm.L.quaternion", "DEF-thigh.L.quaternion", "DEF-hips.position"].map(trk);
  const anims = [{ name: "MX_Cheer", duration: 2, tracks: mixed }, { name: "MX_Victory", duration: 2, tracks: mixed }, { name: "CEL_riot", duration: 2.4, tracks: mixed }];
  const riot = buildCrewClips(anims, "riot").get("celebrate");
  assert.equal(riot.name, "CEL_riot");
  assert.deepEqual(riot.tracks.map((/** @type {any} */ t) => t.name), ["DEF-spine.quaternion", "DEF-upper_arm.L.quaternion"], "legs and hips translation stay on the seat");
  assert.equal(buildCrewClips(anims, "silk").get("celebrate").name, "MX_Cheer", "no CEL_silk: the cheer clip");
  assert.equal(buildCrewClips(anims).get("celebrate").name, "MX_Cheer", "no name: the cheer clip");
  assert.equal(buildCrewClips(anims.slice(2), "riot").get("celebrate").name, "CEL_riot");
  assert.equal(buildCrewClips([], "riot").has("celebrate"), false);
});
