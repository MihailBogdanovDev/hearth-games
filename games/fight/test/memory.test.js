// Memory: nothing on the page may hold a finished match (its renderer, scene and buffers), or a long evening fills the host's tab.
// The real vendored three.js draws on a stand-in WebGL context (fake-gl.js); after dispose and a garbage collection the canvas must be gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom, loseContext, collect } from "./fake-gl.js";
import { CLIPS_NEEDED } from "../screen/anim3d.js";

/** @type {WeakRef<any>[]} */ const canvases = [];
installDom(canvases);
const real = await import("../vendor/three.bundle.min.js");
const meta = JSON.parse(readFileSync(new URL("../assets/clips.json", import.meta.url), "utf8"));
/** @type {any} */ (globalThis).fetch = async () => ({ ok: true, json: async () => meta });
/** A skin is a box with the bones the gloves and Silk's cane need; every other file holds the clips. */
class GLTFLoader {
  loadAsync(/** @type {string} */ url) {
    const scene = new real.Group(); scene.add(new real.Mesh(new real.BoxGeometry(), new real.MeshStandardMaterial()));
    const bone = (/** @type {string} */ name, /** @type {any} */ parent, /** @type {number} */ x, /** @type {number} */ y) => { const b = new real.Group(); b.name = `DEF-${name}`; b.position.set(x, y, 0); parent.add(b); return b; };
    bone("hips", scene, 0, 1);
    for (const [s, x] of /** @type {[string, number][]} */ ([["L", 1], ["R", -1]])) {
      const hand = bone(`hand${s}`, bone(`forearm${s}`, bone(`upper_arm${s}`, scene, 0.2 * x, 1.4), 0.3 * x, 0), 0.3 * x, 0);
      bone(`f_index01${s}`, hand, 0.08 * x, 0.03); bone(`f_pinky01${s}`, hand, 0.08 * x, -0.03);
    }
    const animations = /_skin\.glb$/.test(String(url)) ? [] : CLIPS_NEEDED.map((n) => new real.AnimationClip(n, 1, [new real.VectorKeyframeTrack("DEF-hips.position", [0, 1], [0, 0, 1, 0, 0, 1])]));
    return Promise.resolve({ scene, animations });
  }
}
/** @type {any} */ (globalThis).__FIGHT_THREE__ = { ...real, GLTFLoader };
const { createNeon3d } = await import("../screen/neon3d.js");

const fighter = (/** @type {string} */ id, /** @type {string} */ side, /** @type {string} */ char, /** @type {number} */ x) => ({ id, char, side, team: side, x, y: 0, facing: side === "a" ? 1 : -1, state: "idle", move: null, mt: 0, hpPct: 100, red: 0, guard: 100, ult: 0, lastStand: null, active: true });
const state = (/** @type {string} */ a, /** @type {string} */ b, /** @type {string} */ phase) => ({ phase: "match", mode: "duel", match: { round: 1, phase, result: null }, fighters: [fighter("a", "a", a, -1), fighter("b", "b", b, 1)], projectiles: [{ owner: "a", x: 0, y: 1, dir: 1 }] });
/** Every fighter: what only one of them carries (Silk's cane) must go too. @type {[string, string][]} */
const CASTS = [["snaps", "dart"], ["riot", "ringo"], ["silk", "christy"]];
const open = (/** @type {boolean} */ comic, /** @type {() => void} */ onLost = () => {}) => createNeon3d(/** @type {any} */ ({ firstChild: null, appendChild() {} }), { base: "http://x/assets/", comic, onLost });

/** One match: made, drawn, disposed. Its own function, so no local of the test holds it. @param {boolean} comic @param {[string, string]} cast */
async function match(comic, [a, b]) {
  const r = await open(comic);
  r.resize(64, 64, 1);
  for (let i = 0; i < 6; i++) { r.frame({ st: state(a, b, i < 2 ? "intro" : "fight"), dt: 1 / 60, clock: i / 60 }); await new Promise((ok) => setTimeout(ok, 5)); }
  assert.ok(r.drawn, "the frames were drawn");
  assert.equal(!!r.stats.actors.get("a").canes, a === "silk", "Silk has his cane");
  r.dispose();
}

for (const comic of [true, false]) {
  test(`a finished match is garbage: nothing on the page holds its renderer (${comic ? "comic" : "plain"} look)`, async () => {
    canvases.length = 0;
    const warn = console.warn; console.warn = () => {};
    try { for (const cast of [...CASTS, ...CASTS]) await match(comic, cast); } finally { console.warn = warn; }
    await collect();
    assert.equal(canvases.length, 6);
    assert.equal(canvases.filter((c) => c.deref()).length, 0, "canvases still held after dispose");
  });
}

test("a lost WebGL context is reported once; the one dispose() drops on purpose is not", async () => {
  const warn = console.warn, error = console.error; console.warn = console.error = () => {};
  try {
    let lost = 0;
    const a = await open(true, () => { lost++; });
    loseContext(a.canvas);
    assert.equal(lost, 1); assert.equal(a.ok, false);
    const b = await open(true, () => { lost++; });
    b.dispose(); loseContext(b.canvas); // the browser sends it a moment after forceContextLoss()
    assert.equal(lost, 1, "no false alarm after the match");
    a.dispose();
  } finally { console.warn = warn; console.error = error; }
});
