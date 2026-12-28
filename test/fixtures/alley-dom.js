// Test helper (not a test): just enough of a page for the alley in Node. three.js itself is the real bundle: it needs no page until it draws.
import { readFile } from "node:fs/promises";
import { El as Plain } from "./fake-dom.js";

const nothing = () => {};
/** A 2D context that draws nowhere. */
const ctx2d = () => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (/** @type {string} */ s) => ({ width: String(s).length * 10 })
    : k === "getImageData" ? (/** @type {number} */ _x, /** @type {number} */ _y, /** @type {number} */ w, /** @type {number} */ h) => read(w, h)
    : /^create(Linear|Radial)Gradient$/.test(String(k)) ? () => ({ addColorStop: nothing }) : nothing),
  set: () => true,
});

/** An honest browser gives back the one pixel signs.js draws to try it; a guarded one (`page.blank`) gives white whatever was drawn. */
function read(/** @type {number} */ w, /** @type {number} */ h) {
  page.reads.push(w);
  const data = new Uint8ClampedArray(w * h * 4);
  if (page.blank) data.fill(255); else if (w === 2 && h === 1) data.set([0x12, 0x34, 0x56, 255]);
  return { data };
}

/** Listeners can go again, and be counted. @template {new (...a: any[]) => any} T @param {T} Base */
const heard = (Base) => class extends Base {
  /** @type {[string, Function][]} */ on = [];
  addEventListener(/** @type {string} */ ev, /** @type {Function} */ fn) { this.on.push([ev, fn]); }
  removeEventListener(/** @type {string} */ ev, /** @type {Function} */ fn) { this.on = this.on.filter(([e, f]) => e !== ev || f !== fn); }
  dispatch(/** @type {string} */ ev) { for (const [e, fn] of [...this.on]) if (e === ev) fn({ preventDefault: nothing }); }
};
export class Page extends heard(Object) {
  hidden = false;
  fonts = { load: async () => [] };
  createElement(/** @type {string} */ t) { const el = new El(t); if (t === "canvas") page.canvases.push(el); return el; }
}
export class El extends heard(Plain) {
  /** @param {string} tag */
  constructor(tag) { super(tag); this.width = this.height = 0; this.clientWidth = 1280; this.clientHeight = 720; }
  getContext(/** @type {string} */ kind) { return kind === "2d" ? ctx2d() : page.webgl ? { getExtension: () => null, isContextLost: () => page.lost } : null; }
}

/** What a test can change or count. @type {any} */
export const page = { blank: false, /** @type {number[]} */ reads: [], webgl: true, lost: false, /** @type {El[]} */ canvases: [], /** @type {any[]} */ images: [], /** @type {Map<number, Function>} */ frames: new Map(), next: 1, /** @type {any} */ doc: null, /** @type {string[]} */ fetched: [], missing: "",
  /** Runs what waits for the next frame. */
  tick(/** @type {number} */ now) { const f = [...this.frames.values()]; this.frames.clear(); for (const fn of f) fn(now); } };

const real = globalThis.fetch;
export function installPage() {
  const g = /** @type {any} */ (globalThis);
  page.doc = new Page();
  g.document = page.doc;
  g.requestAnimationFrame = (/** @type {Function} */ fn) => { page.frames.set(page.next, fn); return page.next++; };
  g.cancelAnimationFrame = (/** @type {number} */ id) => { page.frames.delete(id); };
  g.Image = class extends El { constructor() { super("img"); page.images.push(this); } };
  g.devicePixelRatio = 1;
  g.fetch = async (/** @type {any} */ url, /** @type {any} */ o) => { // the alley's own files, from the disk
    if (!String(url).startsWith("file:")) return real(url, o);
    page.fetched.push(String(url)); o?.signal?.throwIfAborted();
    if (page.missing && String(url).includes(page.missing)) return new Response("", { status: 404 });
    const file = await readFile(new URL(url)); o?.signal?.throwIfAborted();
    return new Response(new Uint8Array(file));
  };
}
