// @ts-check
// The bodies in the alley (docs/40 §3, §4): one figure for each, with the real skins; feet that stay where they are; nothing left behind.
import test from "node:test";
import assert from "node:assert/strict";
import { installPage, page } from "./fixtures/alley-dom.js";
import { CREW_IDS } from "../shared/crew.js";

installPage();
const THREE = /** @type {any} */ (await import("../platform/client/screen/alley/vendor/three.bundle.min.js"));
/** @type {any} */ (globalThis).__ALLEY_THREE__ = THREE;
const { buildScene } = await import("../platform/client/screen/alley/scene.js");
const { createCrew } = await import("../platform/client/screen/alley/crew.js");
const { withLegs } = await import("../platform/client/screen/alley/dance.js");

const player = (/** @type {number} */ n, o = {}) => ({ id: `p${n}`, char: CREW_IDS[n % 6], connected: true, color: "#FF3D8B", ...o });
const crowd = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => player(i));
function made(o = {}) {
  const s = buildScene(THREE), mats = new Set(), crew = createCrew({ kit: s.kit, comic: { patchMaterial: (/** @type {any} */ m) => mats.add(m) }, place: s, reduced: false, ...o });
  return { s, crew, mats, figures: () => s.scene.children.filter((/** @type {any} */ c) => c.getObjectByName("DEF-hips")) };
}
/** @param {any} crew */
async function loaded(crew) { for (let i = 0; i < 1600 && crew.loading(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(!crew.loading()); }
const run = (/** @type {any} */ crew, /** @type {number} */ s) => { for (let i = 0; i < s * 60; i++) { crew.step(1 / 60); crew.drawn(); } };
/** Everything of the bodies that holds memory. @param {any[]} figures */
function parts(figures) { const all = new Set(); for (const f of figures) f.traverse((/** @type {any} */ o) => { if (o.isMesh) { all.add(o.geometry); all.add(o.material); } }); return all; }

test("eight people: a figure each, materials of their own, one geometry for each character", async () => {
  const { crew, figures, s } = made();
  crew.update(crowd(8)); await loaded(crew); run(crew, 8);
  const all = figures().filter((/** @type {any} */ f) => f.visible);
  assert.equal(all.length, 8);
  const [a, b] = all.filter((/** @type {any} */ f) => Math.hypot(f.position.x - s.spots[0][0], f.position.z - s.spots[0][1]) < 0.05 || Math.hypot(f.position.x - s.spots[6][0], f.position.z - s.spots[6][1]) < 0.05);
  const [ma, mb] = [a, b].map((f) => { const m = /** @type {any[]} */ ([]); f.traverse((/** @type {any} */ o) => { if (o.isSkinnedMesh) m.push(o); }); return m[0]; }); // both the first character
  assert.equal(ma.geometry, mb.geometry); assert.notEqual(ma.material, mb.material); assert.notEqual(ma.skeleton, mb.skeleton);
  crew.dispose(); s.dispose();
});

test("a body that goes frees what was its own; dispose() frees the rest", async () => {
  const { crew, mats, s, figures } = made(), gone = new Set();
  crew.update(crowd(8)); await loaded(crew); run(crew, 8);
  const all = parts(figures()); // the eight, and the unseen one that keeps the shader
  assert.ok([...all].filter((/** @type {any} */ x) => mats.has(x)).length > 8);
  for (const x of all) /** @type {any} */ (x).addEventListener("dispose", () => gone.add(x));
  const before = gone.size;
  crew.update(crowd(7)); run(crew, 6);
  assert.ok(gone.size > before, "its materials");
  assert.equal(figures().filter((/** @type {any} */ f) => f.visible).length, 7);
  crew.dispose();
  assert.deepEqual([...all].filter((/** @type {any} */ x) => !gone.has(x)).map((/** @type {any} */ x) => x.type || x.name), []);
  assert.equal(figures().length, 0);
  s.dispose();
});

test("a skin that does not come: asked for twice, one word in the console, the others play on", async () => {
  const warned = /** @type {string[]} */ ([]), was = console.warn;
  console.warn = (/** @type {any[]} */ ...a) => warned.push(a.join(" "));
  page.missing = "dart_skin"; page.fetched.length = 0;
  const { crew, s } = made();
  try {
    crew.update(crowd(2)); await loaded(crew); run(crew, 8);
    assert.deepEqual(crew.cast.bodies().map((/** @type {any} */ b) => b.char), ["snaps"]);
    assert.equal(warned.length, 1); assert.match(warned[0], /dart_skin/);
    assert.equal(page.fetched.filter((/** @type {string} */ u) => u.includes("dart_skin")).length, 2);
  } finally { page.missing = ""; console.warn = was; crew.dispose(); s.dispose(); }
});

test("disposed while the skins are on their way: nothing appears, nothing is said", async () => {
  const was = console.warn; let warned = 0; console.warn = () => { warned++; };
  try {
    const { crew, s, figures } = made();
    crew.update(crowd(3)); crew.dispose(); s.dispose();
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual([figures().length, warned], [0, 0]);
  } finally { console.warn = was; }
});

test("feet: a dance leaves them where they stand, on the ground; the run ends before the wall", async () => {
  const load = async (/** @type {string} */ f) => new THREE.GLTFLoader().parseAsync(await (await fetch(new URL(`../platform/client/screen/alley/assets/${f}`, import.meta.url))).arrayBuffer(), "");
  const file = await load("anims.glb"), clips = Object.fromEntries(file.animations.map((/** @type {any} */ c) => [c.name, c]));
  for (const id of CREW_IDS.filter((c) => c !== "dart")) {
    const { scene } = await load(`crew/${id}_skin.glb`), dance = withLegs(THREE, file.scene, clips[`CEL_${id}`], clips.Idle_Loop), mixer = new THREE.AnimationMixer(scene);
    const feet = (/** @type {any} */ clip, /** @type {number} */ t) => { mixer.stopAllAction(); const a = mixer.clipAction(clip).play(); a.time = t; mixer.update(0); scene.updateMatrixWorld(true); return ["L", "R"].map((x) => scene.getObjectByName(`DEF-foot${x}`).getWorldPosition(new THREE.Vector3())); };
    const home = feet(clips.Idle_Loop, 0);
    for (let t = 0; t < dance.duration; t += 0.07) for (const [k, p] of feet(dance, t).entries()) assert.ok(p.distanceTo(home[k]) < 0.035, `${id} at ${t.toFixed(2)}: ${p.distanceTo(home[k]).toFixed(3)} m`);
  }
  const { crew, s, figures } = made();
  crew.update(crowd(8)); await loaded(crew); run(crew, 8);
  crew.leave();
  for (let t = 0; t < 1.3; t += 1 / 60) { crew.step(1 / 60); for (const f of figures()) if (f.visible && f.position.y > -1) assert.ok(f.position.z > -0.9); }
  crew.dispose(); s.dispose();
});

test("a skin that comes but cannot be used: one word in the console with the reason, the others play on", async () => {
  const warned = /** @type {string[]} */ ([]), was = console.warn;
  console.warn = (/** @type {any[]} */ ...a) => warned.push(a.join(" "));
  let first = true;
  const { crew, s } = made({ comic: { patchMaterial() { if (first) { first = false; throw new Error("no such chunk"); } } } });
  try {
    crew.update(crowd(2)); await loaded(crew); run(crew, 8);
    assert.equal(crew.cast.bodies().length, 1);
    assert.equal(warned.length, 1); assert.match(warned[0], /(snaps|dart).*no such chunk/);
  } finally { console.warn = was; crew.dispose(); s.dispose(); }
});

test("back from a game and off to the next: the wait for skins of the first time opens no door in the second", async () => {
  const { crew, s } = made(), was = globalThis.setTimeout;
  /** @type {{ f: () => void, ms: number }[]} */ const set = [];
  const cleared = new Set(), clear = globalThis.clearTimeout;
  crew.update(crowd(2)); await loaded(crew);
  try {
    /** @type {any} */ (globalThis).setTimeout = (/** @type {() => void} */ f, /** @type {number} */ ms) => set.push({ f, ms });
    /** @type {any} */ (globalThis).clearTimeout = (/** @type {number} */ n) => cleared.add(n);
    crew.update([player(0, { char: "snaps" })]); crew.comeBack();
    assert.equal(set.length, 1);
    crew.leave();
    assert.ok(cleared.has(1), "the timer is still running");
  } finally { globalThis.setTimeout = was; globalThis.clearTimeout = clear; crew.dispose(); s.dispose(); }
});

test("a ring at the spot of everyone who is here: empty while they choose, and until they have walked in to it", async () => {
  const scene = buildScene(THREE), sheets = /** @type {Map<number, any>[]} */ ([]); // what lies where on each sheet; the second one is the rings
  const sheet = (/** @type {number} */ n, /** @type {any} */ o) => { const real = scene.kit.sheet(n, o), on = new Map(); sheets.push(on); return { ...real, set: (/** @type {number} */ i, /** @type {any} */ uv, /** @type {any} */ o) => { on.set(i, o); real.set(i, uv, o); } }; };
  const { crew, s } = made({ kit: { ...scene.kit, sheet }, place: scene });
  const rings = () => [...sheets[1].values()].filter(Boolean), at = (/** @type {number} */ x, /** @type {number} */ z) => rings().filter((r) => Math.hypot(r.x - x, r.z - z) < 0.05).length;
  crew.update([player(0), player(1), player(2, { char: null })]); await loaded(crew); crew.step(1 / 60);
  assert.equal(rings().length, 3); // everybody is still on the way, or choosing
  for (const n of [0, 1, 2]) assert.equal(at(s.spots[n][0], s.spots[n][1]), 1, `spot ${n}`);
  run(crew, 1);
  assert.equal(rings().length, 3);
  for (const n of [0, 1, 2]) assert.equal(at(s.spots[n][0], s.spots[n][1]), 1, `spot ${n}`);
  run(crew, 6);
  assert.deepEqual([rings().length, crew.cast.bodies().length], [3, 2]);
  crew.update([player(0), player(1)]); crew.step(1 / 60);
  assert.equal(rings().length, 2);
  crew.leave(); run(crew, 1.5);
  assert.equal(rings().length, 0);
  crew.dispose(); s.dispose(); scene.dispose();
});

test("a cheer shows the face: no head is thrown back to the throat", async () => {
  const { crew, s, figures } = made(), up = new THREE.Vector3(), q = new THREE.Quaternion();
  crew.update(crowd(6)); await loaded(crew); run(crew, 8);
  const heads = figures().filter((/** @type {any} */ f) => f.visible).map((/** @type {any} */ f) => f.getObjectByName("DEF-head"));
  const rest = heads.map((/** @type {any} */ h) => h.getWorldQuaternion(new THREE.Quaternion()).invert()), most = /** @type {number[]} */ (heads.map(() => 0));
  for (let i = 0; i < 6; i++) crew.react(`p${i}`, "cheer");
  for (let t = 0; t < 2.6; t += 1 / 60) {
    crew.step(1 / 60);
    for (const [i, h] of heads.entries()) most[i] = Math.max(most[i], Math.asin(up.set(0, 0, 1).applyQuaternion(h.getWorldQuaternion(q).multiply(rest[i])).y) * 57.3);
  }
  assert.equal(heads.length, 6);
  assert.ok(most.every((m) => m > 8 && m < 40), most.map((m) => m.toFixed(0)).join()); // all of them look up a little
  crew.dispose(); s.dispose();
});

test("the squirrel's dance: hands and ears stay clear of the code, the QRs and the posters, at every spot and shape", async () => {
  const { crew, s, figures } = made(), v = new THREE.Vector3();
  const game = (/** @type {number} */ n) => /** @type {any} */ ({ id: `g${n}`, name: "G", title: "G", content: "family", thumb: null, players: "", note: "", enabled: true, online: false });
  s.signs.setCode("WMWMWM"); s.signs.setQr("data:,"); s.signs.setWifi("data:,"); s.signs.setGames([0, 1, 2, 3, 4, 5].map(game));
  crew.update(Array.from({ length: 8 }, (_, i) => player(i, { char: "dart" }))); await loaded(crew); run(crew, 8);
  const SHAPES = [[1024, 768], [1280, 720], [1920, 1080], [2560, 1080]], bad = new Set();
  for (let seat = 0; seat < 8; seat++) {
    crew.react(`p${seat}`, "dance");
    for (let i = 0; i < 40; i++) {
      for (let k = 0; k < 6; k++) crew.step(1 / 60);
      const [x, z] = s.spots[seat], f = figures().filter((/** @type {any} */ f) => f.visible).sort((/** @type {any} */ a, /** @type {any} */ b) => Math.hypot(a.position.x - x, a.position.z - z) - Math.hypot(b.position.x - x, b.position.z - z))[0];
      const pts = /** @type {any[]} */ ([]);
      f.updateMatrixWorld(true);
      f.traverse((/** @type {any} */ o) => { if (o.isSkinnedMesh && o.visible) for (let n = 0; n < o.geometry.attributes.position.count; n += 23) pts.push(o.getVertexPosition(n, v).applyMatrix4(o.matrixWorld).clone()); });
      for (const [W, H] of SHAPES) {
        s.fit(W, H); s.scene.updateMatrixWorld(); s.camera.updateMatrixWorld();
        const on = (/** @type {any} */ p) => { const q = p.clone().project(s.camera); return [(q.x * 0.5 + 0.5) * W, (0.5 - q.y * 0.5) * H]; };
        const signs = /** @type {[string, any[]][]} */ ([...Object.entries(s.signs.areas()), ...s.posters().map((p) => [p.id, p.corners])]).map(([k, c]) => { const l = c.map(on); return { k, l: Math.min(...l.map((p) => p[0])), r: Math.max(...l.map((p) => p[0])), t: Math.min(...l.map((p) => p[1])), b: Math.max(...l.map((p) => p[1])) }; });
        for (const p of pts) { const [a, b] = on(p); for (const g of signs) if (a > g.l && a < g.r && b > g.t && b < g.b) bad.add(`spot ${seat}, ${W}x${H}: ${g.k}`); }
      }
    }
    run(crew, 3);
  }
  assert.deepEqual([...bad], []);
  crew.dispose(); s.dispose();
});
