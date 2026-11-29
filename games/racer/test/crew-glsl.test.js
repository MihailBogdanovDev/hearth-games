// @ts-check
// screen/crew-glsl.js (docs/32 §5) with the real vendored three.js (no WebGL): the one-material crew hook patches MeshStandard, every include still resolves,
// it is idempotent and chains a prior onBeforeCompile, Comic chains on top and keys its own program, uniforms are per material and survive a clone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { THREE } from "../screen/three.js";
import { crewMaterial, patchCrewShader, setCrewKit, setCrewGlow, crewKitOf, isCrewMaterial } from "../screen/crew-glsl.js";
import { createComic } from "../screen/comic.js";

/** @param {string} src */
function resolve(src) {
  const re = /^[ \t]*#include +<([\w./]+)>/gm;
  let s = src;
  for (let i = 0; i < 30 && /#include/.test(s); i++) s = s.replace(re, (_m, n) => { const c = /** @type {any} */ (THREE.ShaderChunk)[n]; if (c === undefined) throw new Error(`no chunk ${n}`); return c; });
  return s;
}
/** @param {any} m @param {string} lib */
function build(m, lib) {
  const L = /** @type {any} */ (THREE.ShaderLib)[lib];
  const shader = { uniforms: THREE.UniformsUtils.clone(L.uniforms), vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(shader, {});
  return shader;
}
/** Brace / paren balance of a stage, relative to the unpatched three.js stage (the stock fragment has one stray brace in a chunk). @param {string} s @param {string} base */
const balanced = (s, base) => { const d = (/** @type {string} */ x, /** @type {string} */ a, /** @type {string} */ b) => x.split(a).length - x.split(b).length; return d(s, "{", "}") === d(base, "{", "}") && d(s, "(", ")") === d(base, "(", ")"); };
const crewMat = () => new THREE.MeshStandardMaterial({ name: "crew", vertexColors: true });
const fakeRenderer = () => /** @type {any} */ ({ getPixelRatio: () => 1, getDrawingBufferSize: (/** @type {any} */ v) => v.set(1920, 1080), getRenderTarget: () => null, setRenderTarget() {}, setScissorTest() {}, setViewport() {}, setScissor() {}, setClearColor() {}, clear() {}, render() {}, compileAsync: () => Promise.resolve() });

test("crewMaterial patches MeshStandard: attributes, varyings, kit mix and glow in, every include still resolves", () => {
  const m = crewMat();
  assert.equal(isCrewMaterial(m), true);
  const L = /** @type {any} */ (THREE.ShaderLib).standard;
  for (const s of [L.vertexShader, L.fragmentShader]) assert.equal((s.match(/#include <common>/g) || []).length, 1);
  assert.equal(crewMaterial(m), m);
  assert.equal(m.defines.CREW_VC, "");
  const sh = build(m, "standard"), vs = resolve(sh.vertexShader), fs = resolve(sh.fragmentShader);
  assert.ok(!/#include/.test(vs + fs));
  assert.ok(vs.includes("attribute float _kit") && vs.includes("vCrewRegion = _region"));
  assert.ok(fs.includes("crewShirt * uKitOn") && fs.includes("uKitGlow * (crewShirt * 0.5 + crewTrim * 0.3)"));
  assert.ok(balanced(vs, resolve(L.vertexShader)) && balanced(fs, resolve(L.fragmentShader)));
  for (const n of ["uKitShirt", "uKitTrim", "uKitOn", "uKitGlow"]) assert.ok(n in sh.uniforms, n);
});

test("idempotent and chains a prior hook", () => {
  const m = crewMat();
  let sawCrew = true;
  m.onBeforeCompile = (/** @type {any} */ s) => { sawCrew = s.fragmentShader.includes("crewShirt"); s.fragmentShader += "\n// prior"; };
  crewMaterial(m); const wrapper = m.onBeforeCompile; crewMaterial(m);
  assert.equal(m.onBeforeCompile, wrapper, "one wrapper");
  assert.ok(build(m, "standard").fragmentShader.includes("// prior"));
  assert.equal(sawCrew, false, "the prior hook runs before the crew edits");
});

test("Comic chains on top, with its own region ink id and a program of its own", () => {
  const m = crewMat();
  crewMaterial(m);
  const scene = new THREE.Scene(); scene.add(new THREE.Mesh(new THREE.BoxGeometry(), m));
  createComic({ renderer: fakeRenderer() }).patchScene(scene);
  assert.equal(m.customProgramCacheKey(), "comic:standard");
  assert.equal(m.defines.CREW_VC, "");
  const fs = resolve(build(m, "standard").fragmentShader);
  assert.ok(fs.includes("crewShirt") && fs.includes("fract(uCmId + vCmInst + cmRg)"));
  assert.ok(!/#include/.test(fs));
  // an old multi-material skin under Comic has the same custom key: only the define (part of three.js's program key) keeps its program apart from the crew one
  const old = new THREE.MeshStandardMaterial({ name: "top" });
  const scene2 = new THREE.Scene(); scene2.add(new THREE.Mesh(new THREE.BoxGeometry(), old));
  createComic({ renderer: fakeRenderer() }).patchScene(scene2);
  assert.equal(old.customProgramCacheKey(), m.customProgramCacheKey());
  assert.notDeepEqual(old.defines, m.defines);
  assert.equal(old.defines.CREW_VC, undefined);
  assert.ok(!resolve(build(old, "standard").fragmentShader).includes("crewShirt"), "the old skin's shader is untouched");
});

test("uniforms survive a clone", () => {
  const m = crewMaterial(crewMat());
  const c = crewMaterial(m.clone());
  assert.equal(crewKitOf(c).on, 0);
  setCrewKit(c, 0xff0000, 0x00ff00);
  assert.equal(crewKitOf(c).on, 1);
  assert.equal(crewKitOf(m).on, 0);
});

test("setCrewKit / setCrewGlow write linear colours", () => {
  const m = crewMaterial(crewMat());
  setCrewKit(m, 0x881a06, 0x561006);
  const k = crewKitOf(m);
  assert.equal(k.on, 1);
  const near = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  assert.ok(near(k.shirt, new THREE.Color(0x881a06).toArray()) && near(k.trim, new THREE.Color(0x561006).toArray()));
  setCrewGlow(m, 0xe5512f, 0.5);
  assert.ok(near(crewKitOf(m).glow, new THREE.Color(0xe5512f).toArray().map((/** @type {number} */ v) => v * 0.5)));
  setCrewKit(m, null, null);
  assert.equal(crewKitOf(m).on, 0);
  assert.throws(() => setCrewKit(m, 0xff0000, null), TypeError);
  assert.throws(() => setCrewKit(m, null, 0xff0000), TypeError);
});

test("missing anchor fails loudly", () => {
  assert.throws(() => patchCrewShader({ vertexShader: "void main(){}", fragmentShader: "", uniforms: {} }), /crew: no #include <common>/);
});

test("every anchor is checked", () => {
  const L = /** @type {any} */ (THREE.ShaderLib).standard;
  const without = (/** @type {string} */ src, /** @type {string} */ inc) => src.replace(`#include <${inc}>`, "");
  for (const inc of ["common", "color_fragment", "emissivemap_fragment"]) assert.throws(() => patchCrewShader({ vertexShader: L.vertexShader, fragmentShader: without(L.fragmentShader, inc), uniforms: {} }), new RegExp(`crew: no #include <${inc}>`));
  assert.throws(() => patchCrewShader({ vertexShader: without(L.vertexShader, "begin_vertex"), fragmentShader: L.fragmentShader, uniforms: {} }), /crew: no #include <begin_vertex>/);
});
