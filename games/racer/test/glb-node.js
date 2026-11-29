// Node helpers for tests that need a real GLB through the vendored three.js GLTFLoader (no WebGL, no DOM): images become inert 8 x 8
// stand-ins, so geometry, materials, skeletons, clips and node structure are the real ones; texture pixels are not.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { THREE } from "../screen/three.js";

let stubbed = false;
function stubDom() {
  if (stubbed) return;
  stubbed = true;
  const g = /** @type {any} */ (globalThis);
  g.self ??= globalThis;
  g.document ??= { createElementNS: () => { /** @type {Record<string, Function>} */ const l = {}; return { addEventListener(/** @type {string} */ e, /** @type {Function} */ f) { l[e] = f; }, removeEventListener() {}, set src(/** @type {string} */ v) { this._s = v; setTimeout(() => l.load?.({}), 0); }, get src() { return this._s; }, width: 8, height: 8 }; } };
}

/** Parse any GLB file as the game's loader would. @param {string | URL} url a file: URL (or a path) @returns {Promise<any>} */
export async function loadFile(url) {
  stubDom();
  const buf = readFileSync(typeof url === "string" && !url.startsWith("file:") ? url : fileURLToPath(url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Promise((res, rej) => new THREE.GLTFLoader().parse(ab, "", res, rej));
}

/** Parse a file under assets/ as the game's loader would. @param {string} rel e.g. "karts/kart_street.glb" @returns {Promise<any>} */
export const loadAsset = (rel) => loadFile(new URL(`../assets/${rel}`, import.meta.url));

/** @param {string} id track id */
export const loadTrackGlb = (id) => loadAsset(`tracks/${id}.glb`);
