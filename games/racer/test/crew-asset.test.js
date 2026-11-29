// @ts-check
// The racer's crew assets (docs/29 §7): six skins and an anims.glb holding exactly CLIPS_NEEDED.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CLIPS_NEEDED } from "../screen/crew-clips.js";
import { parseGlb } from "../tools/glb.js";
import { CREW_IDS } from "../tools/build-crew.js";
import { DRIVERS, setTails } from "../screen/karts3d.js";

const dir = (/** @type {string} */ f) => fileURLToPath(new URL(`../assets/crew3d/${f}`, import.meta.url));

const SIX = ["snaps", "dart", "riot", "ringo", "silk", "christy"];

test("six crew skins exist, parse, carry body + tail meshes (tail_kart on all but Dart) and stay <= 1 MB", () => {
  assert.deepEqual([...DRIVERS], SIX, "server and screen list the same six, in order");
  assert.deepEqual([...CREW_IDS], SIX, "build-crew builds the same six");
  for (const id of SIX) {
    const f = `${id}_skin.glb`;
    const { json } = parseGlb(readFileSync(dir(f)));
    assert.ok(json.skins?.length, `${f} has a skin`);
    const meshes = json.nodes.filter((/** @type {any} */ n) => n.mesh !== undefined).map((/** @type {any} */ n) => n.name);
    assert.ok(meshes.includes("body"), `${f} has body`);
    assert.equal(meshes.includes("tail_kart"), id !== "dart", `${f} tail_kart`);
    assert.equal(meshes.includes("tail"), id !== "dart", `${f} tail`);
    assert.ok(statSync(dir(f)).size <= 1024 * 1024, `${f} <= 1 MB`);
  }
});

test("setTails hides a Group `tail` (multi-material) with its children and shows `tail_kart`, by name on any node", () => {
  const mk = (/** @type {string} */ name, /** @type {any[]} */ kids = []) => ({ name, visible: true, kids, traverse(/** @type {Function} */ f) { f(this); kids.forEach((k) => k.traverse(f)); } });
  const t1 = mk("tail_1"), tail = mk("tail", [t1, mk("tail_2")]), tk = mk("tail_kart", [mk("tail_kart_1")]);
  tk.visible = false;
  const root = mk("root", [mk("body"), tail, tk]);
  setTails(root);
  assert.equal(tail.visible, false);
  assert.equal(tk.visible, true);
  assert.equal(root.kids[0].visible, true, "body untouched");
});

test("anims.glb holds exactly CLIPS_NEEDED and stays under 1.5 MB", () => {
  const { json } = parseGlb(readFileSync(dir("anims.glb")));
  const names = json.animations.map((/** @type {any} */ a) => a.name).sort();
  assert.deepEqual(names, [...CLIPS_NEEDED].sort());
  assert.ok(statSync(dir("anims.glb")).size <= 1.5 * 1024 * 1024);
});
