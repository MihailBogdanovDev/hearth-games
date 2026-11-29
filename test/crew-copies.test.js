// @ts-check
// Files shared by copy between games (games never import each other): each must stay the same file in every game that carries it (docs/32 section 5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
