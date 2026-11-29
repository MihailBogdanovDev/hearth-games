// @ts-check
// The 3D screen's one door to three.js (docs/33 §9): this game's own vendored bundle in the browser (the same file as Couch Cup's),
// or a stub tests put on globalThis.__FIGHT_THREE__ before importing (Node has no WebGL). Only the 3D modules import this file,
// and index.js loads them lazily, so the 770 kB bundle arrives after the first paint.
/** @type {any} */
export const THREE = /** @type {any} */ (globalThis).__FIGHT_THREE__ || (await import("../vendor/three.bundle.min.js"));
