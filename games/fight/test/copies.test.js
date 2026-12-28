// The shared screen files and the vendored bundle stay byte-identical to Couch Cup's (docs/33 §9, docs/32 §5): games never import each other, so they are copies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const bytes = (f) => readFileSync(fileURLToPath(new URL(`../../${f}`, import.meta.url)));

for (const f of ["comic.js", "comic-glsl.js", "crew-glsl.js", "spring.js"]) {
  test(`screen/${f} is Couch Cup's file`, () => assert.ok(bytes(`fight/screen/${f}`).equals(bytes(`football/screen/${f}`))));
}
test("the vendored three bundle is Couch Cup's file", () => assert.ok(bytes("fight/vendor/three.bundle.min.js").equals(bytes("football/vendor/three.bundle.min.js"))));
for (const id of ["snaps", "dart", "riot", "ringo", "silk", "christy"]) {
  test(`${id}_skin.glb is the racer's file`, () => assert.ok(bytes(`fight/assets/crew3d/${id}_skin.glb`).equals(bytes(`racer/assets/crew3d/${id}_skin.glb`))));
}
test("celebrate.glb is the racer's file", () => assert.ok(bytes("fight/assets/crew3d/celebrate.glb").equals(bytes("racer/assets/crew3d/celebrate.glb"))));
test("assets/crew3d holds exactly the six skins and celebrate.glb", () => {
  assert.deepEqual(readdirSync(fileURLToPath(new URL("../assets/crew3d", import.meta.url))).sort(), ["celebrate.glb", ...["christy", "dart", "riot", "ringo", "silk", "snaps"].map((i) => `${i}_skin.glb`)].sort());
});
test("assets/faces holds the platform's six character pictures", () => {
  const names = ["christy", "dart", "ringo", "riot", "silk", "snaps"].map((i) => `${i}.webp`);
  assert.deepEqual(readdirSync(fileURLToPath(new URL("../assets/faces", import.meta.url))).sort(), names);
  for (const f of names) assert.ok(bytes(`fight/assets/faces/${f}`).equals(bytes(`../platform/client/crew/${f}`)), f);
});
