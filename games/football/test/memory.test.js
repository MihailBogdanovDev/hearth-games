// Memory: nothing on the page may hold a finished match (its renderer, scene and buffers), or a long evening fills the host's tab.
// The real vendored three.js draws on a stand-in WebGL context (fake-gl.js); after dispose and a garbage collection the canvas must be gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installDom, loseContext, collect } from "./fake-gl.js";
import { CLIPS_NEEDED } from "../screen/anim3d.js";

/** @type {WeakRef<any>[]} */ const canvases = [];
installDom(canvases);
const real = await import("../vendor/three.bundle.min.js");
/** A skin is a box with a hip bone; every other file holds the clips. */
class GLTFLoader {
  loadAsync(/** @type {string} */ url) {
    const scene = new real.Group(); scene.add(new real.Mesh(new real.BoxGeometry(), new real.MeshStandardMaterial()));
    for (const name of ["DEF-hips"]) { const b = new real.Group(); b.name = name; scene.add(b); }
    const animations = /_skin\.glb$/.test(String(url)) ? [] : CLIPS_NEEDED.map((n) => new real.AnimationClip(n, 1, [new real.VectorKeyframeTrack("DEF-hips.position", [0, 1], [0, 0, 1, 0, 0, 1])]));
    return Promise.resolve({ scene, animations });
  }
}
/** @type {any} */ (globalThis).__COUCH_THREE__ = { ...real, GLTFLoader };
const { createNeon3d } = await import("../screen/neon3d.js");

const dims = { w: 1100, h: 700, goal: 180, depth: 50 };
const body = (/** @type {string} */ id, /** @type {string} */ side, /** @type {number} */ x) => ({ id, body: id, name: id, side, ai: false, color: "#ff0", x, y: 300, fx: 1, fy: 0, charge: 0, tackling: false });
const st = { phase: "play", pitch: dims, clock: 90, score: { red: 0, blue: 0 }, ball: { x: 500, y: 300, z: 40, vx: 200, vy: -50, vz: 0, owner: null }, players: [body("a", "red", 300), body("b", "blue", 700)], keepers: [] };
const open = (/** @type {boolean} */ comic, /** @type {() => void} */ onLost = () => {}) => createNeon3d(/** @type {any} */ ({ firstChild: null, appendChild() {} }), dims, { base: "http://x/assets/crew3d/", safeName: (n) => String(n), comic, onLost });

/** One match: made, drawn, disposed. Its own function, so no local of the test holds it. @param {boolean} comic */
async function match(comic) {
  const r = await open(comic);
  r.resize(64, 64, 1);
  for (let i = 0; i < 6; i++) { r.frame({ st, dims, dt: 1 / 60, clock: i / 60, rp: null, clip: null, focus: null, shake: { x: 0, y: 0 }, ripple: null, camSnap: false }); await new Promise((ok) => setTimeout(ok, 5)); }
  assert.ok(r.stats.frames >= 6, "the frames were drawn");
  r.dispose();
}

for (const comic of [true, false]) {
  test(`a finished match is garbage: nothing on the page holds its renderer (${comic ? "comic" : "plain"} look)`, async () => {
    canvases.length = 0;
    const warn = console.warn; console.warn = () => {};
    try { await match(comic); await match(comic); } finally { console.warn = warn; }
    await collect();
    assert.equal(canvases.length, 2);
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
