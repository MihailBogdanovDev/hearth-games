// The Comic look (the default; ?look=plain is off) through the real Neon 3D renderer (neon3d.js createNeon3d, index.js's flag) with a stubbed three.js, like neon3d.test.js, but with a small real scene graph and recording
// materials, render targets and renderer calls. With ?look=plain nothing is patched and no target exists; by default: a multisample-free canvas, one 4x two-colour target the court draws into,
// ONE post pass to the canvas, patched materials, the hit burst over the finished picture, the CSS replay / Gamebreaker filter still on the canvas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CLIPS_NEEDED } from "../screen/anim3d.js";
import { comicWanted } from "../screen/look.js";

/** A value that accepts any property read, call, construction and assignment. */
function stub() {
  /** @type {Record<string | symbol, any>} */ const store = {};
  return new Proxy(function () {}, {
    get(_t, k) { if (k === "then" || k === Symbol.iterator) return undefined; if (k === Symbol.toPrimitive) return () => 0; return (store[k] ??= stub()); },
    set(_t, k, v) { store[k] = v; return true; },
    apply() { return stub(); },
    construct() { return stub(); },
  });
}
/** A scene-graph node: real children / add / remove / traverse (the patch walk needs them), anything else is a stub. @param {Record<string, any>} [extra] */
function node(extra = {}) {
  /** @type {Record<string | symbol, any>} */ const t = { children: [], visible: true, userData: {}, isObject3D: true, parent: null, ...extra };
  t.add = (/** @type {any[]} */ ...c) => { for (const x of c) { t.children.push(x); try { x.parent = t; } catch { /* a frozen thing */ } } return t; };
  t.remove = (/** @type {any[]} */ ...c) => { for (const x of c) { const i = t.children.indexOf(x); if (i >= 0) t.children.splice(i, 1); } return t; };
  t.traverse = (/** @type {Function} */ f) => { f(t); for (const c of t.children) c?.traverse?.(f); };
  return new Proxy(t, { get: (o, k) => (k in o ? o[k] : k === "then" || k === Symbol.iterator ? undefined : k === Symbol.toPrimitive ? () => 0 : (o[k] = stub())), set: (o, k, v) => { o[k] = v; return true; } });
}
const log = { renderers: /** @type {any[]} */ ([]), targets: /** @type {any[]} */ ([]), materials: /** @type {any[]} */ ([]), calls: /** @type {any[][]} */ ([]), ratio: 1, W: 0, H: 0, compiles: 0 };
const mat = (/** @type {string} */ kind) => class { constructor(/** @type {any} */ o = {}) { Object.assign(this, { [`is${kind}`]: true, type: kind, uuid: `u${log.materials.length}`, userData: {}, name: "", transparent: false, opacity: 1, blending: 1, emissiveIntensity: 1, ...o, color: stub(), emissive: stub() }); /** @type {any} */ (this).emissiveIntensity = o.emissiveIntensity ?? 1; log.materials.push(this); } clone() { return new (/** @type {any} */ (this.constructor))({ ...this }); } dispose() {} };
const clip = (/** @type {string} */ name) => ({ name, tracks: [{ name: "DEF-hips.position", values: new Float32Array(6), clone() { return { ...this, values: new Float32Array(this.values) }; } }], clone() { return { ...this, tracks: this.tracks.map((/** @type {any} */ t) => t.clone()) }; } });
const gltf = (/** @type {any[]} */ clips = []) => ({ animations: clips, scene: { traverse(/** @type {Function} */ cb) { cb({ name: "DEF-hips", position: { x: 0, y: 0.05, z: 0.9 } }); } } });
const THREE_STUB = new Proxy({}, {
  get(_t, k) {
    switch (k) {
      case "GLTFLoader": return class { loadAsync(/** @type {string} */ url) { return Promise.resolve(gltf(String(url).endsWith("anims.glb") ? CLIPS_NEEDED.map(clip) : [])); } };
      case "cloneSkinned": return () => node();
      case "Scene": case "Group": case "Mesh": case "Points": case "Sprite": case "Object3D": case "InstancedMesh": return class { constructor(/** @type {any[]} */ ...a) { return k === "Sprite" ? node({ material: a[0], isSprite: true }) : node({ geometry: a[0], material: a[1], isMesh: k === "Mesh" }); } };
      case "MeshBasicMaterial": case "MeshStandardMaterial": case "MeshPhysicalMaterial": case "PointsMaterial": case "SpriteMaterial": return mat(String(k));
      case "Vector2": return class { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(/** @type {number} */ x, /** @type {number} */ y) { this.x = x; this.y = y; return this; } };
      case "WebGLRenderTarget": return class { constructor(/** @type {number} */ w, /** @type {number} */ h, /** @type {any} */ o) { Object.assign(this, { width: w, height: h, ...o, textures: [{}, {}], viewport: { set() {} }, scissor: { set() {} }, scissorTest: false, disposed: false }); log.targets.push(this); } dispose() { /** @type {any} */ (this).disposed = true; } };
      case "WebGLRenderer": return class {
        constructor(/** @type {any} */ o) {
          const rec = { opts: o, rt: /** @type {any} */ (null) };
          log.renderers.push(rec);
          return new Proxy(stub(), { get: (t, p) => {
            switch (p) {
              case "setPixelRatio": return (/** @type {number} */ r) => { log.ratio = r; };
              case "getPixelRatio": return () => log.ratio;
              case "setSize": return (/** @type {number} */ w, /** @type {number} */ h) => { log.W = w; log.H = h; };
              case "getDrawingBufferSize": return (/** @type {any} */ v) => { v.x = Math.floor(log.W * log.ratio); v.y = Math.floor(log.H * log.ratio); return v; };
              case "getRenderTarget": return () => rec.rt ?? null;
              case "setRenderTarget": return (/** @type {any} */ x) => { rec.rt = x; log.calls.push(["setRenderTarget", x]); };
              case "render": return (/** @type {any} */ s, /** @type {any} */ c) => { log.calls.push(["render", rec.rt ?? null, s, c]); };
              case "setViewport": return (/** @type {number[]} */ ...a) => { log.calls.push(["setViewport", rec.rt ?? null, ...a]); };
              case "setScissorTest": return (/** @type {boolean} */ b) => { log.calls.push(["setScissorTest", rec.rt ?? null, b]); };
              case "compileAsync": return (/** @type {any} */ s) => { log.compiles++; log.calls.push(["compileAsync", rec.rt, s]); return Promise.resolve(); };
              case "dispose": return () => {};
              default: return t[p];
            }
          } });
        }
      };
      default: return stub();
    }
  },
});
/** @type {any} */ (globalThis).__COUCH_THREE__ = THREE_STUB;
const ctx2d = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 10 }) : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
/** @type {any} */ (globalThis).document = { createElement: () => ({ style: {}, width: 0, height: 0, getContext: () => ctx2d, addEventListener() {}, parentNode: null }) };
/** @type {any} */ (globalThis).devicePixelRatio = 2;

const { createNeon3d } = await import("../screen/neon3d.js");
const dims = { w: 1100, h: 700, goal: 180, depth: 50 };
const body = (/** @type {string} */ id, /** @type {string} */ side, /** @type {number} */ x, /** @type {number} */ y, /** @type {any} */ extra = {}) => ({ id, body: id, name: id.toUpperCase(), side, ai: false, color: "#ff0", x, y, fx: 1, fy: 0, charge: 0, tackling: false, ...extra });
const state = (/** @type {string} */ phase = "play", /** @type {any} */ extra = {}) => ({
  phase, pitch: dims, clock: 90, score: { red: 0, blue: 0 },
  ball: { x: 500, y: 300, z: 40, vx: 200, vy: -50, vz: 0, owner: null },
  players: [body("a", "red", 300, 300), body("b", "blue", 700, 380, { ai: true }), body("c", "red", 400, 200, { ai: true }), body("d", "blue", 800, 500, { ai: true })],
  keepers: [{ team: "red", x: 20, y: 350, holding: false }, { team: "blue", x: 1080, y: 350, holding: true }],
  lastGoal: { team: "red", scorer: "a" }, celebrate: { by: "a", team: "red", siuu: false }, ...extra,
});
const root = { innerHTML: "", firstChild: null, appendChild() {}, insertBefore() {} };
const safeName = (/** @type {unknown} */ n) => String(n).slice(0, 12);
const frameArgs = (/** @type {any} */ st, /** @type {any} */ extra = {}) => ({ st, dims, dt: 1 / 60, clock: 1, rp: null, clip: null, focus: null, shake: { x: 0, y: 0 }, ripple: null, camSnap: false, ...extra });
const reset = () => { for (const k of ["renderers", "targets", "materials", "calls"]) /** @type {any} */ (log)[k].length = 0; log.compiles = 0; };
const patched = () => log.materials.filter((m) => typeof m.onBeforeCompile === "function");

/** Boot a renderer and run `n` live frames, letting the warm-up and the priming finish. @param {any} opts */
async function boot(opts, n = 30) {
  reset();
  const r = await createNeon3d(/** @type {any} */ (root), dims, { base: "file:///x/", safeName, ...opts });
  r.resize(1920, 1080, 2);
  for (let i = 0; i < n; i++) { r.frame(frameArgs(state())); await new Promise((res) => setTimeout(res, 0)); }
  return r;
}
/** The render calls and what they drew into, for one more frame. @param {any} r @param {any} [st] */
function oneFrame(r, st = state()) { log.calls.length = 0; r.frame(frameArgs(st)); return log.calls.filter((c) => c[0] === "render"); }

test("with ?look=plain: a multisampled canvas, no render target, nothing patched, one render per frame, no post pass, and comic.js is only ever a dynamic import", async () => {
  const r = await boot({ comic: comicWanted("?look=plain") });
  assert.equal(log.renderers[0].opts.antialias, true);
  assert.equal(log.targets.length, 0, "no render target");
  assert.equal(patched().length, 0, "nothing is patched");
  assert.equal(log.materials.filter((m) => m.userData.comic).length, 0);
  const renders = oneFrame(r);
  assert.equal(renders.length, 1); assert.equal(renders[0][1], null, "straight to the canvas");
  assert.equal(log.compiles, 0, "no extra warm-up");
  assert.equal(/** @type {any} */ (globalThis).__couch3d.comic, undefined);
  assert.equal(r.perf.extra, undefined, "perf.js is handed nothing extra");
  r.look(0.5);
  assert.equal(r.canvas.style.filter, "saturate(0.50)");
  r.dispose();
  const src = readFileSync(new URL("../screen/neon3d.js", import.meta.url), "utf8"), idx = readFileSync(new URL("../screen/index.js", import.meta.url), "utf8");
  assert.ok(!/^import .*comic/m.test(src) && /await import\("\.\/comic\.js"\)/.test(src), "neon3d.js imports comic.js only when Comic is on");
  assert.ok(!/import .*comic\.js/.test(idx) && /comicWanted\(globalThis\.location\?\.search\)/.test(idx), "index.js only reads the flag (look.js)");
});

test("with no flag: Comic, the same as ?look=comic (and an unknown value too)", async () => {
  for (const search of ["", "?look=other"]) {
    const r = await boot({ comic: comicWanted(search) });
    assert.equal(log.renderers[0].opts.antialias, false, "the target's MSAA is the only MSAA");
    assert.equal(log.targets.length, 1, "one render target");
    assert.ok(patched().length > 20, "materials are patched");
    const renders = oneFrame(r);
    assert.equal(renders.length, 2, "the court and the post pass");
    assert.equal(renders[0][1], log.targets[0]); assert.equal(renders[1][1], null);
    r.dispose();
  }
});

test("with ?look=comic: canvas antialias off, one 4x two-colour target, the court into it, ONE post pass to the canvas, everything patched", async () => {
  const r = await boot({ comic: true });
  assert.equal(log.renderers[0].opts.antialias, false, "the target has its own MSAA: a multisampled canvas would pay twice");
  assert.equal(log.targets.length, 1);
  const T = log.targets[0];
  assert.equal(T.count, 2); assert.equal(T.samples, 4); assert.deepEqual([T.width, T.height], [1920 * 1, 1080 * 1].map((v) => v * log.ratio / 1), "sized to the drawing buffer");
  assert.ok(log.compiles >= 3, "warmed: the court into the target, the post pass and the burst to the canvas");
  const c = /** @type {any} */ (globalThis).__couch3d.comic;
  assert.ok(c && c.patched > 20, `${c?.patched} patched`); assert.equal(c.primed, c.primeTotal, "every program variant first-drawn before play");
  const renders = oneFrame(r);
  assert.equal(renders.length, 2, "the court and the post pass");
  assert.equal(renders[0][1], T, "the court draws into the target"); assert.equal(renders[1][1], null, "the post pass draws to the canvas");
  assert.equal(log.targets.length, 1, "and no second target is made");
  assert.ok(log.materials.length > 40 && log.materials.every((m) => typeof m.onBeforeCompile === "function"), "every material the game built is patched before it is drawn");
  assert.ok(r.perf.extra && r.perf.extra().groups.post.draws === 1, "perf.js is handed the target's memory and the post draw");
  r.look(0.7);
  assert.equal(r.canvas.style.filter, "saturate(0.70)", "the replay / Gamebreaker CSS filter still works on the canvas");
  r.look(1);
  assert.equal(r.canvas.style.filter, "");
  r.dispose();
});

test("the court's lights and shader variants are the same every frame of a match, through a blackout with spotlights, meteors and Big Goals", async () => {
  const r = await boot({ comic: true });
  const T = log.targets[0];
  const before = log.materials.length, compiled = log.compiles;
  const evs = [{ kind: "blackout", stage: "live", left: 10, dur: 20, sp: [{ x: 300, y: 300, t: 1, d: 1.5, f: 0 }] }, { kind: "meteor", stage: "live", left: 8, dur: 12, m: [{ x: 200, y: 200, t: 0.6 }] }, { kind: "biggoal", stage: "live", left: 8, dur: 20, gw: 1.6, gh: 1.3 }];
  for (const ev of evs) for (let i = 0; i < 6; i++) { const rr = oneFrame(r, state("play", { ev, mode: "street" })); assert.equal(rr.length, 2); assert.equal(rr[0][1], T); }
  r.onEvent({ t: "meteor", x: 200, y: 200 }, state());
  oneFrame(r, state("play", { ev: evs[1], mode: "street" }));
  assert.equal(log.materials.length, before, "no material is made mid-match");
  assert.equal(log.compiles, compiled, "and nothing more is compiled");
  assert.equal(log.targets.length, 1);
  r.dispose();
});

test("the hit burst: a tackle fires one over the finished picture (own scene, to the canvas, after the post pass), and it ends", async () => {
  const r = await boot({ comic: true });
  const T = log.targets[0];
  r.onEvent({ t: "duel", result: "won", x: 500, y: 300, by: "a", on: "b" }, state());
  const renders = oneFrame(r);
  assert.equal(renders.length, 3, "the court, the post pass, the burst");
  assert.equal(renders[0][1], T); assert.equal(renders[1][1], null); assert.equal(renders[2][1], null, "the burst goes to the canvas");
  assert.notEqual(renders[2][2], renders[0][2], "from a scene of its own"); assert.equal(renders[2][3], renders[0][3], "through the same camera");
  const order = log.calls.map((c) => c[0] === "render" ? (c[1] === T ? "court" : c[2] === renders[1][2] ? "post" : "burst") : "").filter(Boolean);
  assert.deepEqual(order, ["court", "post", "burst"], "after the post pass: no ink runs through it");
  for (let i = 0; i < 60; i++) r.frame(frameArgs(state()));
  assert.equal(oneFrame(r).length, 2, "gone after its life");
  r.onEvent({ t: "duel", result: "missed", x: 500, y: 300 }, state());
  assert.equal(oneFrame(r).length, 2, "a missed tackle draws none");
  r.dispose();
  // reduced motion: none
  const q = await boot({ comic: true, reduced: () => true });
  q.onEvent({ t: "duel", result: "won", x: 500, y: 300 }, state());
  assert.equal(oneFrame(q).length, 2, "none under reduced motion");
  q.dispose();
});

test("a goal's replay and celebration frames draw through the same pass", async () => {
  const r = await boot({ comic: true });
  const T = log.targets[0];
  for (const st of [state("celebrate"), state("replay"), state("pick"), state("kickoff")]) { const rr = oneFrame(r, st); assert.equal(rr.length, 2, st.phase); assert.equal(rr[0][1], T); assert.equal(rr[1][1], null); }
  r.dispose();
});
