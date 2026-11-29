// arena3d.js and the screen's three.js wiring (docs/33 §9), with a stubbed three (Node has no WebGL).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeThree, countDraws, installDom, counts } from "./three-stub.js";

import { CLIPS_NEEDED } from "../screen/anim3d.js";
const log = { clips: [...CLIPS_NEEDED, "FIST"], touched: new Set() };
/** @type {any} */ (globalThis).__FIGHT_THREE__ = makeThree(log);
const metaText = readFileSync(fileURLToPath(new URL("../assets/clips.json", import.meta.url)), "utf8");
/** @type {any} */ (globalThis).fetch = async () => ({ ok: true, json: async () => JSON.parse(metaText) });
installDom();
const { THREE } = await import("../screen/three.js");
const { createArena, ARENA_DRAWS_MAX } = await import("../screen/arena3d.js");
const { STAGE_HALF } = await import("../screen/cam3d.js");

test("three.js is the stub hook when present (the bundle is only for the browser)", () => assert.equal(THREE, globalThis.__FIGHT_THREE__));

test("the arena is at most 120 draws, in the Comic look and the plain one", () => {
  for (const comic of [true, false]) {
    const scene = new THREE.Scene();
    const arena = createArena(scene, { comic });
    const n = countDraws(scene);
    assert.ok(n > 8 && n <= 120, `comic ${comic}: ${n} draws`);
    assert.ok(arena.draws <= ARENA_DRAWS_MAX && ARENA_DRAWS_MAX <= 120);
    assert.equal(arena.draws, n, "the arena reports what it adds");
    arena.dispose();
  }
});

test("the arena has no near fence: the fence is the far side, its diagonals and the two end walls at x = +-4.5; nothing on the camera's side", async () => {
  const { cagePoly, wireEdges, WALLS, NEAR_Z, CAGE } = await import("../screen/arena3d.js");
  assert.equal(STAGE_HALF, 4.5); assert.deepEqual(WALLS, [-4.5, 4.5]); assert.equal(CAGE.x, 4.5);
  const poly = cagePoly(), w = wireEdges(poly), mid = (i) => [(poly[i][0] + poly[(i + 1) % 8][0]) / 2, (poly[i][1] + poly[(i + 1) % 8][1]) / 2];
  assert.equal(w.far.length + w.near.length, 8);
  assert.equal(w.near.length, 3, "the camera's side and its two diagonals");
  for (const i of w.near) assert.ok(mid(i)[1] >= NEAR_Z);
  for (const i of w.far) assert.ok(mid(i)[1] < NEAR_Z, "every edge that exists is away from the camera");
  const ends = w.far.filter((i) => Math.abs(mid(i)[0]) === 4.5);
  assert.deepEqual(ends.map((i) => mid(i)[0]).sort(), [-4.5, 4.5], "the two end panels sit at the bounce walls");
  const scene = new THREE.Scene();
  const arena = createArena(scene, { comic: true });
  assert.deepEqual(arena.fence.edges, w.far); assert.deepEqual(arena.fence.none, w.near); assert.deepEqual(arena.fence.walls, WALLS);
  arena.update(0.016, { cheer: 0, clock: 1 }); arena.update(0.016, { cheer: 1, clock: 2 });
  arena.dispose();
  assert.equal(scene.children.length, 0, "everything it added is removed");
});

test("the Comic look is imported lazily: no screen module (other than comic.js itself) imports comic.js statically", () => {
  const dir = fileURLToPath(new URL("../screen/", import.meta.url));
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".js") || f === "comic.js") continue;
    const src = readFileSync(dir + f, "utf8");
    assert.ok(!/^\s*import[^(\n]*from\s+["']\.\/comic\.js["']/m.test(src), `${f} must not statically import comic.js`);
  }
});

test("?look=plain really loads nothing of the Comic look: comic:false builds, and never touches what comic.js builds from", async () => {
  const { lookOf, createNeon3d } = await import("../screen/neon3d.js");
  assert.equal(lookOf("?look=plain"), "plain"); assert.equal(lookOf(""), "comic"); assert.equal(lookOf("?debug=1&look=comic"), "comic");
  const root = { firstChild: null, appendChild() {}, insertBefore() {} };
  const comicOnly = ["ShaderMaterial", "OrthographicCamera"];
  log.touched.clear();
  const plain = await createNeon3d(/** @type {any} */ (root), { base: "http://x/assets/", comic: false });
  assert.equal(plain.stats.comic, undefined, "no Comic stats = comic.js never ran");
  for (const k of comicOnly) assert.ok(!log.touched.has(k), `plain look touched ${k}`);
  plain.dispose();
  log.touched.clear();
  const comic = await createNeon3d(/** @type {any} */ (root), { base: "http://x/assets/", comic: true });
  assert.ok(comic.stats.comic, "the Comic look is on");
  for (const k of comicOnly) assert.ok(log.touched.has(k), `the Comic look builds from ${k}`);
  comic.dispose();
});

test("arena.dispose disposes every instanced mesh it made", () => {
  const before = { made: counts.instMade, gone: counts.instDisposed };
  const scene = new THREE.Scene(), arena = createArena(scene, { comic: false });
  arena.dispose();
  const made = counts.instMade - before.made;
  assert.ok(made >= 8);
  assert.equal(counts.instDisposed - before.gone, made);
});

test("a build that fails frees the renderer; disposeGltf frees textures too", async () => {
  const { createNeon3d, disposeGltf } = await import("../screen/neon3d.js");
  const r0 = counts.renderers, d0 = counts.disposed;
  const failing = makeThree({ failLoad: true });
  void failing; // (the stub on the hook is fixed at import: fail the build the other way)
  /** @type {any} */ (globalThis).fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  await assert.rejects(createNeon3d(/** @type {any} */ ({ firstChild: null, appendChild() {} }), { base: "http://x/assets/", comic: false }), /clips.json/);
  assert.equal(counts.renderers - r0, 1); assert.equal(counts.disposed - d0, 1, "the renderer was disposed");
  /** @type {any} */ (globalThis).fetch = async () => ({ ok: true, json: async () => JSON.parse(metaText) });
  const gone = [];
  const tex = (n) => ({ dispose: () => gone.push(n) });
  disposeGltf({ scene: { traverse(f) { f({ geometry: { dispose: () => gone.push("geo") }, material: { map: tex("map"), normalMap: tex("normal"), dispose: () => gone.push("mat") } }); } } });
  assert.deepEqual(gone.sort(), ["geo", "map", "mat", "normal"]);
});

test("the plain look's floor is toned down (it read overexposed): its tone is darker than the Comic look's, which the post pass already grades", async () => {
  const { FLOOR_TONE, PLAIN_LIGHT } = await import("../screen/arena3d.js");
  assert.ok(PLAIN_LIGHT < 1 && PLAIN_LIGHT > 0.3, "and its lights are scaled down");
  const lum = (/** @type {number} */ c) => ((c >> 16) & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11;
  assert.ok(lum(FLOOR_TONE.plain) <= lum(FLOOR_TONE.comic) * 0.8, "plain floor at most 80% as bright");
  assert.ok(lum(FLOOR_TONE.plain) > 60, "but not black");
});

test("createArena applies FLOOR_TONE and PLAIN_LIGHT for the plain look only", async () => {
  const { FLOOR_TONE, PLAIN_LIGHT } = await import("../screen/arena3d.js");
  const built = (comic) => {
    const scene = new THREE.Scene(), arena = createArena(scene, { comic });
    let floor = null; scene.traverse((o) => { if (o.isMesh && o.material && o.material.opts && "map" in o.material.opts && "color" in o.material.opts) floor = o.material.opts; });
    const out = { floor, spot: arena.lights.find((l) => l.args.length >= 6).args[1], hemi: arena.lights[0].args[2] };
    arena.dispose(); return out;
  };
  const plain = built(false), comic = built(true);
  assert.equal(plain.floor.color, FLOOR_TONE.plain); assert.equal(comic.floor.color, FLOOR_TONE.comic);
  assert.ok(Math.abs(plain.spot - comic.spot * PLAIN_LIGHT) < 1e-9 && Math.abs(plain.hemi - comic.hemi * PLAIN_LIGHT) < 1e-9, `spot ${plain.spot} vs ${comic.spot}, hemi ${plain.hemi} vs ${comic.hemi}`);
});
