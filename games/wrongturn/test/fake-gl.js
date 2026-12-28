// Test helper (not a test; copied from the racer): just enough of a WebGL2 context for the real vendored three.js to draw in Node, which has no WebGL.
// Every program reports two active uniforms, the samplers `map` and `dfgLUT`, so a draw uploads the textures a material holds and three.js's own lookup texture.

const NAMES = ["map", "dfgLUT"];
const VALUES = /** @type {Record<string, any>} */ ({
  getContextAttributes: () => ({ alpha: false, antialias: false }), getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
  getParameter: (/** @type {string} */ p) => (p === "VERSION" ? "WebGL 2.0" : p === "SHADING_LANGUAGE_VERSION" ? "WebGL GLSL ES 3.00" : /VIEWPORT|SCISSOR/.test(String(p)) ? [0, 0, 64, 64] : 16),
  getProgramParameter: (/** @type {any} */ _p, /** @type {string} */ what) => (what === "ACTIVE_UNIFORMS" ? NAMES.length : what === "ACTIVE_ATTRIBUTES" ? 0 : true),
  getActiveUniform: (/** @type {any} */ _p, /** @type {number} */ i) => ({ name: NAMES[i], type: 0x8b5e, size: 1 }), getUniformLocation: () => ({}), getShaderParameter: () => true, getProgramInfoLog: () => "", getShaderInfoLog: () => "",
  getExtension: (/** @type {string} */ n) => (n === "WEBGL_lose_context" ? { loseContext() {}, restoreContext() {} } : n === "EXT_color_buffer_float" ? {} : null), getError: () => 0, isContextLost: () => false, checkFramebufferStatus: () => "FRAMEBUFFER_COMPLETE",
});

/** A context whose constants are their own names and whose calls do nothing. Like a real one it holds its canvas: that is how a leaked context keeps a whole match. @param {any} canvas */
const fakeGl = (canvas) => new Proxy({}, { get: (_t, k) => (typeof k !== "string" ? undefined : k === "canvas" ? canvas : k in VALUES ? VALUES[k] : /^[A-Z0-9_]+$/.test(k) ? k : k.startsWith("create") || k === "fenceSync" ? () => ({}) : () => {}) });
const ctx2d = () => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 10 }) : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : k === "getImageData" ? (/** @type {any} */ _x, /** @type {any} */ _y, /** @type {number} */ w, /** @type {number} */ h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }) : () => {}), set: () => true });

/** A document whose canvases are these stand-ins; `made` gets a WeakRef to every canvas that was asked for a WebGL context. @param {WeakRef<any>[]} made */
export function installDom(made) {
  const el = () => {
    /** @type {any} */ const c = { width: 64, height: 64, style: {}, parentNode: null, on: [], addEventListener(/** @type {string} */ t, /** @type {any} */ f) { c.on.push([t, f]); }, removeEventListener(/** @type {string} */ t, /** @type {any} */ f) { c.on = c.on.filter((/** @type {any[]} */ x) => x[0] !== t || x[1] !== f); }, getContext: (/** @type {string} */ kind) => (kind === "2d" ? ctx2d() : (made.push(new WeakRef(c)), fakeGl(c))) };
    return c;
  };
  /** @type {any} */ (globalThis).document = { createElement: el, createElementNS: (/** @type {any} */ _n, /** @type {string} */ _t) => el() };
  /** @type {any} */ (globalThis).devicePixelRatio = 1;
}

/** The browser's "context lost" event, as it reaches a canvas. @param {any} canvas */
export function loseContext(canvas) { for (const [t, f] of canvas.on) if (t === "webglcontextlost") f({ preventDefault() {} }); }

/** Full garbage collection, a few turns apart (a WeakRef stays alive until the turn that made or read it ends). */
export async function collect() {
  const { setFlagsFromString } = await import("node:v8"), { runInNewContext } = await import("node:vm");
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc");
  for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 5)); gc(); }
}
