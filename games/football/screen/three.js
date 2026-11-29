// @ts-check
// The Neon 3D renderer's one door to three.js (docs/26 §2): this game's own vendored bundle in the browser,
// or a stub tests put on globalThis.__COUCH_THREE__ before importing (Node has no WebGL). Only the Neon 3D
// modules import this file, and screen/index.js loads them lazily, so the 770 kB bundle loads after the first paint.
/** @type {any} */
export const THREE = /** @type {any} */ (globalThis).__COUCH_THREE__ || (await import("../vendor/three.bundle.min.js"));
