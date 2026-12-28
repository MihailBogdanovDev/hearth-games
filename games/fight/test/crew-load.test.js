// loadCrew and the crew switch (docs/36): which skin files are asked for, and the fallback. Stubbed three.js, no DOM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeThree, gltfLoader } from "./three-stub.js";
import { CLIPS_NEEDED } from "../screen/anim3d.js";
import { CREW_V2, skinPath } from "../screen/crew-pick.js";

const Stub = gltfLoader([...CLIPS_NEEDED, "FIST"]);
/** @type {string[]} */ const asked = [];
let failV2 = false;
class Loader extends Stub { loadAsync(url) { asked.push(String(url).replace("http://x/assets/", "")); return failV2 && String(url).includes("crew3d_v2/") ? Promise.reject(new Error("404")) : super.loadAsync(url); } }
const base3 = makeThree({});
globalThis.__FIGHT_THREE__ = new Proxy({}, { get: (_t, k) => (k === "GLTFLoader" ? Loader : base3[k]) });
const metaText = readFileSync(new URL("../assets/clips.json", import.meta.url), "utf8");
globalThis.fetch = /** @type {any} */ (async () => ({ ok: true, json: async () => JSON.parse(metaText) }));
const { loadCrew } = await import("../screen/neon3d.js");
const skins = () => asked.filter((u) => u.endsWith("_skin.glb"));
const IDS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
const V1 = IDS.map((c) => `crew3d/${c}_skin.glb`), V2 = IDS.map((c) => skinPath(c, "v2"));

test("loadCrew: v1 when no crew is named; v2 swaps only the ids in CREW_V2; each failed v2 file warns once and the v1 skin loads", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  assert.deepEqual([...(await loadCrew("http://x/assets/")).v2], []);
  assert.deepEqual(skins(), V1);
  asked.length = 0;
  assert.deepEqual([...(await loadCrew("http://x/assets/", "v2")).v2], CREW_V2);
  assert.deepEqual(skins(), V2);
  assert.equal(warn.mock.callCount(), 0);
  asked.length = 0; failV2 = true;
  const got = await loadCrew("http://x/assets/", "v2");
  assert.ok(got.skins.snaps);
  assert.equal(got.v2.size, 0, "the fallback counts as v1");
  assert.deepEqual(skins(), [...V2, ...CREW_V2.map((c) => `crew3d/${c}_skin.glb`)]);
  assert.equal(warn.mock.callCount(), CREW_V2.length);
});
