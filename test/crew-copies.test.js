// @ts-check
// Files shared by copy between games (games never import each other): each must stay the same file in every game that carries it (docs/32 section 5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (/** @type {string} */ f) => readFileSync(fileURLToPath(new URL(`../games/${f}`, import.meta.url)), "utf8").replace(/\r\n/g, "\n");

test("crew-glsl.js is the same file in both games", () => {
  assert.equal(read("football/screen/crew-glsl.js"), read("racer/screen/crew-glsl.js"));
});

test("spring.js is the same file in both games", () => {
  assert.equal(read("football/screen/spring.js"), read("racer/screen/spring.js"));
});

// Binary and test copies: a racer rebuild must be copied to football byte for byte (no CRLF normalisation: a GLB is binary).
const bytes = (/** @type {string} */ f) => readFileSync(fileURLToPath(new URL(`../games/${f}`, import.meta.url)));

test("spring.test.js is the same file in both games", () => {
  assert.equal(read("football/test/spring.test.js"), read("racer/test/spring.test.js"));
});

for (const id of ["snaps", "dart", "riot", "ringo", "silk", "christy"]) {
  test(`${id}_skin.glb is the same file in both games`, () => {
    assert.ok(bytes(`racer/assets/crew3d/${id}_skin.glb`).equals(bytes(`football/assets/crew3d/${id}_skin.glb`)));
  });
}

test("celebrate.glb is the same file in both games", () => {
  assert.ok(bytes("racer/assets/crew3d/celebrate.glb").equals(bytes("football/assets/crew3d/celebrate.glb")));
});

// Cage Night (docs/33 §9) carries the same crew modules, the Comic look and the cast.
for (const f of ["crew-glsl.js", "spring.js", "comic.js", "comic-glsl.js"]) {
  test(`${f} in games/fight is the same file as in football`, () => {
    assert.equal(read(`fight/screen/${f}`), read(`football/screen/${f}`));
  });
}

for (const id of ["snaps", "dart", "riot", "ringo", "silk", "christy"]) {
  test(`${id}_skin.glb in games/fight is the racer's file`, () => {
    assert.ok(bytes(`racer/assets/crew3d/${id}_skin.glb`).equals(bytes(`fight/assets/crew3d/${id}_skin.glb`)));
  });
}

test("celebrate.glb in games/fight is the racer's file", () => {
  assert.ok(bytes("racer/assets/crew3d/celebrate.glb").equals(bytes("fight/assets/crew3d/celebrate.glb")));
});

// The crew v2 skins (docs/36): one switch module and one set of v2 skins in all three games (node games/racer/tools/copy-crew-v2.js).
for (const g of ["football", "fight"]) {
  test(`crew-pick.js in games/${g} is the racer's file`, () => {
    assert.equal(read(`${g}/screen/crew-pick.js`), read("racer/screen/crew-pick.js"));
  });
  test(`assets/crew3d_v2 in games/${g} holds the racer's GLBs`, () => {
    const glbs = (/** @type {string} */ id) => readdirSync(fileURLToPath(new URL(`../games/${id}/assets/crew3d_v2`, import.meta.url))).filter((f) => f.endsWith(".glb")).sort();
    assert.deepEqual(glbs(g), glbs("racer"));
    for (const f of glbs("racer")) assert.ok(bytes(`${g}/assets/crew3d_v2/${f}`).equals(bytes(`racer/assets/crew3d_v2/${f}`)), f);
  });
}

// The back alley (docs/40): the platform's own copies of the skins and of the GLB tools that build its clips.
for (const id of ["snaps", "dart", "riot", "ringo", "silk", "christy"]) {
  test(`${id}_skin.glb in the alley is the racer's v2 file`, () => {
    assert.ok(bytes(`../platform/client/screen/alley/assets/crew/${id}_skin.glb`).equals(bytes(`racer/assets/crew3d_v2/${id}_skin.glb`)));
  });
}
for (const f of ["glb.js", "glb-anim.js"]) {
  test(`${f} in platform/tools/alley is the same file as in games/fight`, () => {
    assert.equal(read(`../platform/tools/alley/${f}`), read(`fight/tools/${f}`));
  });
}
for (const f of ["comic.js", "comic-glsl.js", "crew-glsl.js", "spring.js"]) {
  test(`${f} in the alley is the same file as in games/fight`, () => {
    assert.equal(read(`../platform/client/screen/alley/${f}`), read(`fight/screen/${f}`));
  });
}
test("three.bundle.min.js in the alley is the same file as in games/fight", () => {
  assert.ok(bytes("../platform/client/screen/alley/vendor/three.bundle.min.js").equals(bytes("fight/vendor/three.bundle.min.js")));
});
