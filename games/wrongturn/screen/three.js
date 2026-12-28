// @ts-check
// The 3D renderer's one door to three.js (docs/29 §7): this game's own vendored bundle in the browser, or a stub
// tests put on globalThis.__WRONGTURN_THREE__ before importing (Node has no WebGL). Only the 3D modules import this
// file, and screen/index.js loads them lazily, so the 770 kB bundle arrives after the first paint.
/** @type {any} */
export const THREE = /** @type {any} */ (globalThis).__WRONGTURN_THREE__ || (await import("../vendor/three.bundle.min.js"));
