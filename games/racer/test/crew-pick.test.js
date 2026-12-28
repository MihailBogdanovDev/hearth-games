// @ts-check
// The crew v2 switch (docs/36): the v2 skin is the default for the ids that have one; only ?crew=v1 asks for the first ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { CREW_V2, crewWanted, skinPath, loadSkin } from "../screen/crew-pick.js";

test("the v2 skins are the default; only ?crew=v1 asks for the first ones", () => {
  assert.equal(crewWanted("?crew=v1"), "v1");
  assert.equal(crewWanted("?look=plain&crew=v1"), "v1");
  for (const s of ["", "?crew=v2", "?crew=V1", "?crew=", "?look=plain", null, undefined]) assert.equal(crewWanted(s), "v2", String(s));
});

test("skinPath: crew3d_v2/ only when wanted and the id has a v2 skin, and that file exists", () => {
  assert.equal(skinPath("snaps", "v2"), "crew3d_v2/snaps_skin.glb");
  assert.equal(skinPath("snaps", "v1"), "crew3d/snaps_skin.glb");
  assert.equal(skinPath("snaps"), "crew3d/snaps_skin.glb");
  assert.equal(skinPath("nobody", "v2"), "crew3d/nobody_skin.glb");
  for (const id of CREW_V2) assert.ok(existsSync(new URL(`../assets/${skinPath(id, "v2")}`, import.meta.url)), id);
});

test("loadSkin: a failed v2 file warns once and loads the v1 skin; a failed v1 file still rejects", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  /** @type {string[]} */ const asked = [];
  const get = async (/** @type {string} */ p) => { asked.push(p); if (p.startsWith("crew3d_v2/")) throw new Error("404"); return p; };
  assert.equal(await loadSkin(get, "snaps", "v2"), "crew3d/snaps_skin.glb");
  assert.deepEqual(asked, ["crew3d_v2/snaps_skin.glb", "crew3d/snaps_skin.glb"]);
  assert.equal(warn.mock.callCount(), 1);
  await assert.rejects(loadSkin(async () => { throw new Error("gone"); }, "nobody", "v2"), /gone/);
  await assert.rejects(loadSkin(async () => { throw new Error("gone"); }, "snaps", "v2"), /gone/);
});
