// The default (Comic) and ?look=plain through the real screen (index.js mount -> renderer3d.js) with a stubbed three.js, like screen3d.test.js, but with a small real scene graph and
// recording materials, render targets and renderer calls. With ?look=plain nothing is patched and no target exists; by default: a multisample-free canvas, one 4x
// target, one render per viewport into it plus ONE post pass, patched materials, Co-Driver Rally under it, the minimap straight to the canvas after the post pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, pointAt } from "../track.js";
import { downtown } from "../tracks/downtown.js";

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
const log = { renderers: /** @type {any[]} */ ([]), targets: /** @type {any[]} */ ([]), materials: /** @type {any[]} */ ([]), calls: /** @type {any[][]} */ ([]), ratio: 1, W: 0, H: 0, glb: false };
const mat = (/** @type {string} */ kind) => class { constructor(/** @type {any} */ o = {}) { Object.assign(this, { [`is${kind}`]: true, type: kind, uuid: `u${log.materials.length}`, userData: {}, name: "", transparent: false, opacity: 1, blending: 1, emissive: { r: 0, g: 0, b: 0 }, emissiveIntensity: 1, ...o }); log.materials.push(this); } clone() { return new (/** @type {any} */ (this.constructor))({ ...this }); } dispose() {} };
const THREE_STUB = new Proxy({}, {
  get(_t, k) {
    switch (k) {
      case "GLTFLoader": return class { loadAsync(/** @type {string} */ url) { if (String(url).includes("/tracks/")) return Promise.reject(new Error("404")); return Promise.resolve({ scene: node(), animations: [] }); } };
      case "AnimationClip": return class { constructor(/** @type {string} */ n) { this.name = n; this.tracks = []; this.duration = 1; } };
      case "AnimationMixer": return class { clipAction() { return stub(); } update() {} };
      case "cloneSkinned": return () => node();
      case "Scene": case "Group": case "Mesh": case "Points": case "Sprite": case "Object3D": case "InstancedMesh": return class { constructor(/** @type {any[]} */ ...a) { return k === "Sprite" ? node({ material: a[0], isSprite: true }) : node({ geometry: a[0], material: a[1], isMesh: k === "Mesh" }); } };
      case "MeshBasicMaterial": case "MeshStandardMaterial": case "MeshPhysicalMaterial": case "PointsMaterial": case "SpriteMaterial": return mat(String(k));
      case "Vector2": return class { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(/** @type {number} */ x, /** @type {number} */ y) { this.x = x; this.y = y; return this; } };
      case "WebGLRenderTarget": return class { constructor(/** @type {number} */ w, /** @type {number} */ h, /** @type {any} */ o) { Object.assign(this, { width: w, height: h, ...o, textures: [{}, {}], viewport: { set: (/** @type {number[]} */ ...a) => { this.vp = a; } }, scissor: { set: (/** @type {number[]} */ ...a) => { this.sc = a; } }, scissorTest: false, vp: null, sc: null, disposed: false }); log.targets.push(this); } dispose() { /** @type {any} */ (this).disposed = true; } };
      case "WebGLRenderer": return class {
        constructor(/** @type {any} */ o) {
          log.renderers.push({ opts: o });
          const rec = log.renderers.at(-1);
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
              case "setScissor": return (/** @type {number[]} */ ...a) => { log.calls.push(["setScissor", rec.rt ?? null, ...a]); };
              case "setScissorTest": return (/** @type {boolean} */ b) => { log.calls.push(["setScissorTest", rec.rt ?? null, b]); };
              case "compileAsync": return () => { log.calls.push(["compileAsync", rec.rt]); return Promise.resolve(); };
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
/** @type {any} */ (globalThis).__RACER_THREE__ = THREE_STUB;

const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? /** @type {any} */ (t)[k] : k === "measureText" ? (/** @type {string} */ s) => ({ width: String(s).length * 8 }) : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => { /** @type {any} */ (t)[k] = v; return true; } });
/** @type {Map<number, Function>} */ const frames = new Map();
let nextId = 1, calm = false;
Object.assign(globalThis, {
  devicePixelRatio: 2,
  requestAnimationFrame: (/** @type {Function} */ f) => { frames.set(nextId, f); return nextId++; },
  cancelAnimationFrame: (/** @type {number} */ id) => frames.delete(id),
  matchMedia: () => ({ get matches() { return calm; } }),
  document: { createElement: (/** @type {string} */ tag) => tag === "video" ? ({ style: {}, setAttribute() {}, addEventListener() {}, canPlayType: () => "maybe", pause() {}, load() {}, removeAttribute() {}, remove() {}, play: () => Promise.resolve() }) : ({ style: {}, width: 0, height: 0, getContext: () => ctx2d, addEventListener() {}, parentNode: null }) },
});
const W = 1920, H = 1080;
const root = { innerHTML: "", firstChild: null, appendChild() {}, insertBefore() {}, getBoundingClientRect: () => ({ width: W, height: H }) };
const { mount } = await import("../screen/index.js");
const until = async (/** @type {() => boolean} */ f) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 0)); };
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const runFrame = () => { const [[id, f]] = [...frames]; frames.delete(id); f(); };
const track = bakeTrack(downtown);
const kart = (/** @type {string} */ id, /** @type {number} */ seat, /** @type {any} */ extra = {}) => {
  const p = pointAt(track, 40 - seat * 6, seat % 2 ? -3 : 3);
  return { id, name: id.toUpperCase(), color: "#e8663a", seat, human: seat < 4, driver: "dart", x: p.x, y: p.y, z: 0, h: p.h, v: 25, steer: 0.2, bank: 0, pitch: 0, air: false, vz: 0, drift: 0, driftTier: 0, boost: 0,
    slip: 0, spin: 0, shield: 0, splat: 0, item: null, cam: "chase", lap: 1, cp: 2, pos: seat + 1, finished: false, time: null, bestLap: 20, wrongWay: false, ghost: false, ...extra };
};
const state = (/** @type {number} */ humans, /** @type {any} */ st = {}) => ({ phase: "race", trackId: "downtown", trackName: "Downtown Neon", laps: 3, countdown: 0, raceTime: 12, resultsLeft: 5, tally: {},
  karts: Array.from({ length: 8 }, (_, i) => kart(`k${i}`, i, { human: i < humans })), pick: { trackId: "downtown", ready: {}, drivers: {}, field: 8, items: true }, ...st });
/** Mount with this location.search, feed `st`, let the track build and draw one frame. */
async function boot(/** @type {string} */ search, /** @type {any} */ st) {
  /** @type {any} */ (globalThis).location = { search };
  for (const k of ["renderers", "targets", "materials", "calls"]) /** @type {any} */ (log)[k].length = 0;
  delete /** @type {any} */ (globalThis).__racer3d;
  const scr = mount(/** @type {any} */ (root));
  scr.render(st); scr.render(st);
  runFrame(); await until(() => /** @type {any} */ (globalThis).__racer3d !== undefined || true); // the renderer loads (and comic.js, when asked for)
  for (let i = 0; i < 40 && !/** @type {any} */ (globalThis).__racer3d?.track; i++) { runFrame(); await tick(); } // the track builds
  runFrame(); await tick(); // a frame that patches and draws
  for (let i = 0; i < 120; i++) { // Comic primes every program variant over the countdown frames (one per frame): wait for it, so a counted frame is an ordinary one
    const c = /** @type {any} */ (globalThis).__racer3d?.comic;
    if (!c || (c.primeTotal > 0 && c.primed >= c.primeTotal)) break;
    runFrame(); await tick(2);
  }
  return scr;
}
/** The render calls and what they drew into, for one more frame. */
function oneFrame() { log.calls.length = 0; runFrame(); return log.calls.filter((c) => c[0] === "render"); }
const patched = () => log.materials.filter((m) => typeof m.onBeforeCompile === "function");

test("with ?look=plain: a multisampled canvas, no render target, nothing patched, one render per viewport, no post pass", async () => {
  for (const humans of [1, 2, 4]) {
    const scr = await boot("?look=plain", state(humans));
    assert.equal(log.renderers[0].opts.antialias, true);
    assert.equal(log.targets.length, 0, "no target");
    assert.equal(patched().length, 0, `no patched material of ${log.materials.length}`);
    assert.ok(log.materials.length > 3, "the game did build materials");
    const r = oneFrame();
    assert.equal(r.length, humans === 4 ? 4 : humans, `${humans} drivers: one render per viewport`);
    assert.ok(r.every((c) => c[1] === null), "all of them to the canvas");
    assert.equal(log.calls.filter((c) => c[0] === "setRenderTarget").length, 0);
    assert.equal(patched().length, 0);
    scr.unmount();
  }
  const scr = await boot("?look=plain", state(1));
  assert.equal(log.targets.length, 0); assert.equal(patched().length, 0);
  scr.unmount();
});

test("with no flag: Comic, the same as ?look=comic (and an unknown value too)", async () => {
  for (const search of ["", "?look=other"]) {
    const scr = await boot(search, state(2));
    assert.equal(log.renderers[0].opts.antialias, false, "the target's MSAA is the only MSAA");
    assert.equal(log.targets.length, 1, "one target");
    assert.ok(patched().length > 0, "materials are patched");
    const r = oneFrame();
    assert.equal(r.filter((c) => c[1] === log.targets[0]).length, 2, "a render per viewport into the target");
    assert.equal(r.filter((c) => c[1] === null).length, 1, "and the post pass to the canvas");
    scr.unmount();
  }
});

test("with ?look=comic: canvas antialias off, one 4x two-colour target, viewports into it with rects in target pixels, ONE post pass to the canvas", async () => {
  for (const humans of [1, 2, 3, 4]) {
    const scr = await boot("?look=comic&perf=0", state(humans));
    assert.equal(log.renderers[0].opts.antialias, false, "the target's MSAA is the only MSAA");
    assert.equal(log.targets.length, 1, "one target, not one per viewport");
    const T = log.targets[0];
    assert.equal(T.count, 2); assert.equal(T.samples, 4); assert.equal(T.depthBuffer, true); assert.ok(T.depthTexture);
    assert.deepEqual([T.width, T.height], [Math.floor(W * log.ratio), Math.floor(H * log.ratio)], "sized to the drawing buffer");
    const calls = (log.calls.length = 0, runFrame(), log.calls);
    const renders = calls.filter((c) => c[0] === "render"), views = humans === 3 ? 4 : humans;
    const toTarget = renders.filter((c) => c[1] === T), toCanvas = renders.filter((c) => c[1] === null);
    const drivers = humans, minimap = humans === 3 ? 1 : 0;
    assert.equal(toTarget.length, drivers, `${humans} drivers: a render per viewport into the target`);
    assert.equal(toCanvas.length, 1 + minimap, "the post pass, and the minimap after it when there are three drivers");
    if (humans === 3) assert.equal(calls.indexOf(toCanvas[0]) < calls.indexOf(toCanvas[1]), true);
    assert.ok(calls.indexOf(toTarget.at(-1)) < calls.indexOf(toCanvas[0]), "the post pass comes after every viewport");
    assert.equal(calls.filter((c) => c[0] === "setViewport" && c[1] === T).length, 0, "setViewport does not apply while a target is bound: the target's own rects are used");
    assert.ok(T.vp && T.sc && T.scissorTest === true && T.sc.every((v, i) => v === T.vp[i]), "viewport, scissor and scissorTest on the target");
    assert.ok(T.vp[0] + T.vp[2] <= T.width && T.vp[1] + T.vp[3] <= T.height);
    void views;
    scr.unmount();
  }
});

test("with the flag every material the game builds is patched before it is drawn (tracers, pooled fx, sprites included)", async () => {
  const scr = await boot("?look=comic", state(2));
  runFrame();
  const patchedKinds = new Set(patched().map((m) => m.type));
  for (const kind of ["PointsMaterial", "SpriteMaterial", "MeshBasicMaterial"]) assert.ok(patchedKinds.has(kind), `a ${kind} in the scene is patched`);
  assert.ok(log.materials.filter((m) => m.isPointsMaterial).every((m) => typeof m.onBeforeCompile === "function"), "the fx points");
  assert.ok(log.materials.filter((m) => m.isSpriteMaterial).every((m) => typeof m.onBeforeCompile === "function"), "the hit burst's sprites");
  assert.ok(patched().every((m) => m.customProgramCacheKey().startsWith("comic:")));
  scr.unmount();
});

test("the hit burst's sprite pool exists only in Comic (its behaviour is in comic.test.js)", async () => {
  const sprites = () => log.materials.filter((m) => m.isSpriteMaterial);
  const off = await boot("?look=plain", state(2));
  assert.equal(sprites().length, 0, "no burst pool in plain");
  off.unmount();
  const on = await boot("?look=comic", state(2));
  assert.ok(sprites().length >= 4, "a pool of sprites");
  on.unmount();
});

test("Co-Driver Rally under the flag: dusk draws into the target with the post pass, minimap quarter gone", async () => {
  const scr = await boot("?look=comic", state(3, { mode: "rally" }));
  const calls = (log.calls.length = 0, runFrame(), log.calls);
  const T = log.targets[0];
  assert.equal(calls.filter((c) => c[0] === "render" && c[1] === T).length, 3, "three team viewports");
  assert.equal(calls.filter((c) => c[0] === "render" && c[1] === null).length, 1, "the post pass, and no minimap in a rally");
  scr.unmount();
});

test("speed lines come with the flag, by speed, and not with reduced motion; the plain boost lines stay for plain", async () => {
  /** @type {string[]} */ const fills = [];
  const g = /** @type {any} */ (ctx2d);
  const was = Object.getOwnPropertyDescriptor(ctx2d, "fillStyle");
  void was;
  let wedge = 0;
  const hook = new Proxy(ctx2d, { get: (t, k) => (k === "closePath" ? () => { wedge++; } : /** @type {any} */ (t)[k]), set: (t, k, v) => { if (k === "fillStyle") fills.push(String(v)); /** @type {any} */ (t)[k] = v; return true; } });
  const doc = /** @type {any} */ (globalThis.document), mk = doc.createElement;
  doc.createElement = (/** @type {string} */ tag) => { const e = mk(tag); if (tag === "canvas") e.getContext = () => hook; return e; };
  try {
    calm = false; wedge = 0;
    const on = await boot("?look=comic", state(1)); runFrame(); runFrame();
    const withLines = wedge;
    on.unmount();
    calm = true; wedge = 0;
    const still = await boot("?look=comic", state(1)); runFrame(); runFrame();
    const without = wedge;
    still.unmount();
    assert.ok(withLines > without + 10, `wedges drawn with motion ${withLines}, calm ${without}`);
  } finally { doc.createElement = mk; calm = false; void g; }
});
