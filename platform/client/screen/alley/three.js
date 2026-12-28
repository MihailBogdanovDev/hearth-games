// @ts-check
// The alley's one door to three.js (docs/40 §6): the platform's own vendored bundle (the same file as in games/fight/vendor; recipe in its README),
// or what a test puts on globalThis.__ALLEY_THREE__ before importing. Only the scene's modules import this, and they load after the first paint.
/** @type {any} */
export const THREE = /** @type {any} */ (globalThis).__ALLEY_THREE__ || (await import("./vendor/three.bundle.min.js"));
