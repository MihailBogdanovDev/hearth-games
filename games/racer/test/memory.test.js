// Memory: nothing on the page may hold a finished race (its renderer, scene and buffers), or a long evening fills the host's tab.
// The real vendored three.js draws on a stand-in WebGL context (fake-gl.js); after dispose and a garbage collection the canvas must be gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installDom, collect } from "./fake-gl.js";

/** @type {WeakRef<any>[]} */ const canvases = [];
installDom(canvases);
const real = await import("../vendor/three.bundle.min.js");
/** Every model is one plain standard-material box (tracks fail, so they are built from code). */
class GLTFLoader {
  loadAsync(/** @type {string} */ url) {
    if (String(url).includes("/tracks/")) return Promise.reject(new Error("404"));
    const scene = new real.Group(); scene.add(new real.Mesh(new real.BoxGeometry(), new real.MeshStandardMaterial()));
    return Promise.resolve({ scene, animations: [] });
  }
}
/** @type {any} */ (globalThis).__RACER_THREE__ = { ...real, GLTFLoader };
const { createRenderer3d } = await import("../screen/renderer3d.js");

const kart = (/** @type {number} */ i) => ({ id: `k${i}`, name: `K${i}`, color: "#ff8800", human: i < 2, driver: "snaps", x: i * 4, y: 0, z: 0, h: 0, v: 20, steer: 0, bank: 0, pitch: 0, drift: 0, driftTier: 0, boost: 0, cam: "chase", pos: i + 1, lap: 1 });

/** One race: made, drawn, disposed. Its own function, so no local of the test holds it. @param {boolean} comic @param {string} trackId */
async function race(comic, trackId) {
  const root = /** @type {any} */ ({ firstChild: null, appendChild() {} });
  const r = await createRenderer3d(root, { base: "file:///x/", comic });
  r.resize(64, 64, 1);
  const karts = [0, 1, 2, 3].map(kart), st = { trackId, mode: "race", items: null, karts };
  let drawn = 0;
  for (const phase of ["pick", "pick", "countdown", "race", "race", "podium"]) {
    r.event({ t: "hit", id: "k0", by: "k1" }); // a hit burst: a sprite
    if (r.frame({ st: { ...st, phase, results: [] }, karts, dt: 1 / 60, clock: 1 }).ready) drawn++;
    await new Promise((ok) => setTimeout(ok, 5));
  }
  assert.ok(drawn >= 4, "the frames were drawn");
  r.dispose();
}

for (const comic of [true, false]) {
  test(`a finished race is garbage: nothing on the page holds its renderer (${comic ? "comic" : "plain"} look)`, async () => {
    canvases.length = 0;
    const warn = console.warn; console.warn = () => {};
    try { await race(comic, "downtown"); await race(comic, "fair"); } finally { console.warn = warn; } // a night track (underglow) and a day one
    await collect();
    assert.equal(canvases.length, 2);
    assert.equal(canvases.filter((c) => c.deref()).length, 0, "canvases still held after dispose");
  });
}
