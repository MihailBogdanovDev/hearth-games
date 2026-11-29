// screen/perf.js (?perf=1 overlay, docs/30 §5 Phase 0): the pure parts (percentiles, rolling frame stats, fps cap, GPU query queue, scene walk, memory
// estimate, text) and the monitor with a fake renderer, clock and window. Nothing here needs WebGL or a DOM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { percentile, describe, createSeries, createFrameStats, parseParams, createCap, createGpuTimer, drawsOf, breakdown, textureBytes, geometryBytes, memoryEstimate, formatLines, createPerf } from "../screen/perf.js";

const near = (/** @type {number} */ a, /** @type {number} */ b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("percentile is nearest-rank and describe gives median / p95 / p99", () => {
  const s = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(s, 50), 50); assert.equal(percentile(s, 95), 95); assert.equal(percentile(s, 99), 99); assert.equal(percentile(s, 100), 100);
  assert.equal(percentile([], 95), 0); assert.equal(percentile([7], 99), 7);
  const d = describe([4, 1, 3, 2]);
  assert.deepEqual([d.n, d.sum, d.mean, d.median, d.min, d.max], [4, 10, 2.5, 2.5, 1, 4]);
  assert.equal(describe([]).n, 0);
});

test("a series forgets samples older than its window and a window-less one keeps all", () => {
  const w = createSeries(1000), all = createSeries();
  for (let t = 0; t <= 5000; t += 100) { w.push(t, t); all.push(t, t); }
  assert.equal(w.size, 11); assert.deepEqual(w.values().slice(0, 2), [4000, 4100]);
  assert.equal(all.size, 51); assert.deepEqual(w.values(4900), [4900, 5000]);
  const big = createSeries(10); for (let t = 0; t < 5000; t++) big.push(t, t); // trimming keeps the tail intact
  assert.equal(big.size, 11); assert.equal(big.values()[10], 4999);
});

test("frame stats: fps, median, p95, p99, worst of the last 5 s, counts over 25 and 50 ms", () => {
  const fs = createFrameStats(10000, 5000);
  let t = 0;
  for (let i = 0; i < 200; i++) { const dt = i === 20 ? 120 : i === 150 ? 30 : i === 151 ? 27 : 16; t += dt; fs.push(dt, t); }
  const s = fs.summary(t);
  assert.equal(s.n, 200); near(s.medianMs, 16); assert.equal(s.p95Ms, 16); assert.equal(s.p99Ms, 27);
  assert.equal(s.over25, 3); assert.equal(s.over50, 1); assert.equal(s.total, 200); assert.equal(s.totalOver25, 3);
  near(s.fps, (1000 * 200) / (197 * 16 + 120 + 30 + 27), 1e-6);
  assert.equal(s.worstMs, 120); // 3.4 s ago: still inside 5 s
  for (let i = 0; i < 400; i++) { t += 16; fs.push(16, t); } // 6.4 s later the 120 has left the worst window, and the 10 s window still holds it
  const later = fs.summary(t);
  assert.equal(later.worstMs, 16); assert.equal(later.over50, 1); assert.equal(later.totalOver50, 1);
  for (let i = 0; i < 700; i++) { t += 16; fs.push(16, t); }
  assert.equal(fs.summary(t).over50, 0); assert.equal(fs.summary(t).totalOver50, 1); // gone from the rolling window, kept in the totals
});

test("params: ?perf=1 and ?fpscap=N", () => {
  assert.deepEqual(parseParams("?perf=1"), { perf: true, fpscap: 0 });
  assert.deepEqual(parseParams("?perf=1&fpscap=60"), { perf: true, fpscap: 60 });
  assert.deepEqual(parseParams("?fpscap=30"), { perf: false, fpscap: 30 });
  for (const bad of ["", "?perf=0", "?perf=", "?perf=true", "?fpscap=abc", "?fpscap=0", "?fpscap=-5", "?fpscap=99999", "?fpscap=2"]) assert.deepEqual({ ...parseParams(bad), perf: false }, { perf: false, fpscap: 0 }, bad);
});

test("fps cap: 60 on a 60, 144 and 240 Hz screen averages 60 without drifting; no cap passes everything; a stall does not burst", () => {
  for (const hz of [60, 144, 240]) {
    const cap = createCap(60), step = 1000 / hz;
    let n = 0, drawn = 0;
    for (let t = 0.3; t < 10000; t += step) { n++; if (cap.pass(t)) drawn++; }
    assert.ok(Math.abs(drawn - 600) <= 2, `${hz} Hz drew ${drawn}`);
    assert.ok(n >= drawn);
  }
  const none = createCap(0);
  assert.ok([0, 1, 2, 3].every((t) => none.pass(t)));
  const c = createCap(30);
  assert.ok(c.pass(0)); assert.ok(!c.pass(16.7)); assert.ok(c.pass(33.4));
  assert.ok(c.pass(5000)); assert.ok(!c.pass(5016)); assert.ok(c.pass(5034)); // after a 5 s stall: one frame, then back on the 33 ms grid
});

/** A GL fake whose queries become available after `delay` polls. */
function fakeGl(delay = 2) {
  const calls = /** @type {string[]} */ ([]);
  let id = 0;
  const q = new Map(), gl = {
    QUERY_RESULT_AVAILABLE: 1, QUERY_RESULT: 2, disjoint: false, calls,
    createQuery() { const o = { id: ++id, polls: 0, ns: 4e6 + id * 1e6 }; q.set(o.id, o); return o; },
    beginQuery(/** @type {any} */ _t, /** @type {any} */ o) { calls.push(`begin${o.id}`); },
    endQuery() { calls.push("end"); },
    getParameter() { return gl.disjoint; },
    getQueryParameter(/** @type {any} */ o, /** @type {number} */ p) { if (p === 1) return ++o.polls > delay; return o.ns; },
    deleteQuery(/** @type {any} */ o) { calls.push(`del${o.id}`); q.delete(o.id); },
    q,
  };
  return gl;
}

test("GPU timer: results arrive later, never block, disjoint samples are dropped, at most N in flight", () => {
  const gl = fakeGl(2), got = /** @type {number[]} */ ([]);
  const t = createGpuTimer(gl, { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }, (ms) => got.push(ms));
  t.begin(); t.end(); t.poll(); assert.equal(got.length, 0); assert.equal(t.pending, 1); // not ready yet: nothing read, nothing waited for
  t.poll(); assert.equal(got.length, 0);
  t.poll(); assert.deepEqual(got, [5]); assert.equal(t.pending, 0); assert.equal(gl.q.size, 0); // 5e6 ns = 5 ms, query deleted
  gl.disjoint = true; t.begin(); t.end(); t.poll(); t.poll(); t.poll();
  assert.equal(got.length, 1); assert.equal(t.dropped, 1);
  gl.disjoint = false;
  const busy = createGpuTimer(fakeGl(1e9), { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }, () => {}, 3);
  for (let i = 0; i < 10; i++) { busy.begin(); busy.end(); }
  assert.equal(busy.pending, 3);
  const broken = createGpuTimer({ createQuery() { throw new Error("nope"); } }, {}, () => {});
  broken.begin(); broken.end(); broken.poll();
  assert.match(broken.failed, /nope/); // a throwing driver turns the timer off, nothing else
});

// a tiny scene graph with just the fields the walk reads
const geo = (/** @type {number} */ verts, /** @type {number[][]} */ groups = [], index = 0) => ({ attributes: { position: { count: verts } }, index: index ? { count: index } : null, groups: groups.map(([start, count, materialIndex]) => ({ start, count, materialIndex })), drawRange: { start: 0, count: Infinity } });
const mesh = (/** @type {any} */ geometry, /** @type {any} */ material = {}, /** @type {any} */ extra = {}) => ({ isMesh: true, visible: true, layers: { mask: 1 }, geometry, material, children: [], ...extra });
const node = (/** @type {any[]} */ children, extra = {}) => ({ visible: true, children, ...extra });

test("drawsOf: one call per material group, array materials draw only their groups, instancing is one call", () => {
  assert.deepEqual(drawsOf(mesh(geo(300))), { draws: 1, tris: 100 });
  assert.deepEqual(drawsOf(mesh(geo(0, [], 600))), { draws: 1, tris: 200 });
  assert.deepEqual(drawsOf(mesh(geo(900, [[0, 300, 0], [300, 300, 1], [600, 300, 2]]), [{}, { visible: false }, {}])), { draws: 2, tris: 200 });
  assert.deepEqual(drawsOf(mesh(geo(900), [{}, {}])), { draws: 0, tris: 0 }); // an array material with no geometry groups draws nothing
  assert.deepEqual(drawsOf(mesh(geo(30), { visible: false })), { draws: 0, tris: 0 });
  assert.deepEqual(drawsOf(mesh(geo(30), {}, { isInstancedMesh: true, count: 50 })), { draws: 1, tris: 500 });
  const g = geo(300); g.drawRange = { start: 0, count: 60 };
  assert.deepEqual(drawsOf(mesh(g)), { draws: 1, tris: 20 });
  assert.deepEqual(drawsOf({ isPoints: true, geometry: geo(1000), material: {} }), { draws: 1, tris: 0 });
});

test("breakdown: visible meshes by group, roots switch the group, classify overrides, hidden subtrees and other layers are skipped", () => {
  const world = mesh(geo(30)), wall = mesh(geo(60, [[0, 30, 0], [30, 30, 1]]), [{}, {}]);
  const body = mesh(geo(30)), driver = mesh(geo(60)), hull = mesh(geo(30), { side: 1 }, { userData: { outline: true } }), spark = mesh(geo(3)), sky = mesh(geo(30)), hidden = mesh(geo(30)), beacon = mesh(geo(30), {}, { layers: { mask: 2 } });
  const track = node([world, wall, node([hidden], { visible: false })]), driverNode = node([driver, hull]), kartRoot = node([body, driverNode, spark]);
  const scene = node([track, kartRoot, sky, beacon]);
  const spec = {
    names: ["track", "karts", "drivers", "outlines", "fx", "other"], fallback: "other",
    roots: () => new Map([[track, "track"], [kartRoot, "karts"], [driverNode, "drivers"]]),
    classify: (/** @type {any} */ m) => (m.userData?.outline ? "outlines" : m === spark ? "fx" : null),
  };
  const b = breakdown(scene, spec);
  assert.deepEqual(Object.fromEntries(Object.entries(b.groups).map(([n, c]) => [n, c.draws])), { track: 3, karts: 1, drivers: 1, outlines: 1, fx: 1, other: 1 });
  assert.equal(b.total.draws, 8); assert.equal(b.total.meshes, 7); assert.equal(b.groups.track.tris, 10 + 20);
  assert.equal(breakdown(node([]), spec).total.draws, 0);
});

test("memory estimate: geometry bytes and texture bytes, shared buffers and textures once, hidden things and extra roots included", () => {
  const f32 = (/** @type {number} */ n) => new Float32Array(n);
  const sharedTex = { isTexture: true, image: { width: 256, height: 256 }, generateMipmaps: true, minFilter: 1008 };
  assert.equal(textureBytes(sharedTex), Math.round(256 * 256 * 4 * (4 / 3)));
  assert.equal(textureBytes({ isTexture: true, image: { width: 64, height: 64 }, generateMipmaps: false, minFilter: 1006, type: 1016 }), 64 * 64 * 4 * 2);
  assert.equal(textureBytes({ isTexture: true, image: { data: new Uint8Array(100) }, generateMipmaps: false }), 100);
  assert.equal(textureBytes({ isTexture: true, image: [{ width: 8, height: 8 }, { width: 8, height: 8 }], minFilter: 1006 }), 8 * 8 * 4 * 2);
  assert.equal(textureBytes({ isCompressedTexture: true, mipmaps: [{ data: new Uint8Array(40) }, { data: new Uint8Array(10) }] }), 50);
  assert.equal(textureBytes(null), 0);
  const pos = { array: f32(300) }, g1 = { attributes: { position: pos, uv: { array: f32(200) } }, index: { array: new Uint16Array(100) } };
  const inter = { data: { array: f32(50) } }, g2 = { attributes: { a: { isInterleavedBufferAttribute: true, data: inter.data }, b: { isInterleavedBufferAttribute: true, data: inter.data } } };
  assert.equal(geometryBytes(g1, new Set()), 1200 + 800 + 200); assert.equal(geometryBytes(g2, new Set()), 200);
  const a = mesh(g1, { map: sharedTex }), b = mesh(g1, { map: sharedTex }, { visible: false }), c = mesh(g2, [{ uniforms: { t: { value: sharedTex } } }, { aoMap: { isTexture: true, image: { width: 4, height: 4 }, generateMipmaps: false } }]);
  const scene = node([a, b], { environment: { isTexture: true, image: { width: 2, height: 2 }, generateMipmaps: false } });
  const m = memoryEstimate([scene], []);
  assert.deepEqual([m.geometries, m.textures, m.geometryBytes, m.textureBytes], [1, 2, 2200, Math.round(256 * 256 * 4 * (4 / 3)) + 16]);
  const m2 = memoryEstimate([scene, c]); // a track kept out of the scene still costs memory
  assert.deepEqual([m2.geometries, m2.textures, m2.geometryBytes], [2, 3, 2400]); assert.equal(m2.bytes, m2.geometryBytes + m2.textureBytes);
  const sk = mesh(geo(3), {}, { skeleton: { boneTexture: { isTexture: true, image: { width: 4, height: 4 }, generateMipmaps: false } }, isInstancedMesh: true, instanceMatrix: { array: f32(16) } });
  assert.equal(memoryEstimate([sk]).textures, 1); assert.equal(memoryEstimate([sk]).geometryBytes, 64);
});

// ---- the monitor ----

/** A renderer fake with three's info semantics: render() zeroes the counters first when autoReset is on. */
function fakeRenderer(gl = fakeGl(0)) {
  const r = {
    info: { autoReset: true, render: { calls: 0, triangles: 0, points: 0, lines: 0 }, memory: { geometries: 12, textures: 7 }, programs: [1, 2, 3], reset() { r.info.render.calls = r.info.render.triangles = r.info.render.points = r.info.render.lines = 0; } },
    domElement: { width: 1920, height: 1080 }, getPixelRatio: () => 1,
    ext: /** @type {any} */ ({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }), noExt: false,
    getContext: () => ({ ...gl, RENDERER: 3, VENDOR: 4, getExtension: (/** @type {string} */ n) => (n === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 5, UNMASKED_VENDOR_WEBGL: 6 } : n === "EXT_disjoint_timer_query_webgl2" && !r.noExt ? r.ext : null), getParameter: (/** @type {number} */ p) => (p === 5 ? "ANGLE (Fake GPU)" : p === 6 ? "Fake Inc" : false) }),
    /** @param {number} calls @param {number} tris */
    render(calls, tris) { if (r.info.autoReset) r.info.reset(); r.info.render.calls += calls; r.info.render.triangles += tris; },
  };
  return r;
}
function setup(/** @type {any} */ extra = {}) {
  let clock = 1000;
  const keys = /** @type {Record<string, (e: any) => void>} */ ({}), made = /** @type {any[]} */ ([]);
  const doc = { body: { appendChild(/** @type {any} */ n) { n.parentNode = { removeChild() {} }; made.push(n); } }, createElement: () => ({ style: {}, textContent: "", parentNode: null }) };
  const win = { addEventListener: (/** @type {string} */ k, /** @type {any} */ f) => { keys[k] = f; }, removeEventListener: (/** @type {string} */ k) => { delete keys[k]; }, location: { href: "http://x/?perf=1" } };
  const global = /** @type {any} */ ({});
  const perf = createPerf({ game: "test", now: () => clock, win, doc, global, ...extra });
  const scene = node([mesh(geo(30)), mesh(geo(60))]), renderer = fakeRenderer();
  const target = { renderer, scene, spec: { names: ["a", "b"], fallback: "a", roots: () => new Map(), classify: (/** @type {any} */ m) => (m === scene.children[1] ? "b" : null) } };
  const frame = (/** @type {number} */ dt, /** @type {number[]} */ viewports = [10], render = 3) => {
    clock += dt; perf.frameStart(clock); perf.renderBegin();
    for (const c of viewports) renderer.render(c, c * 100);
    clock += render; perf.renderEnd(); clock += 1; perf.frameEnd();
  };
  return { perf, renderer, target, scene, frame, keys, global, made, advance: (/** @type {number} */ ms) => { clock += ms; } };
}

test("renderer.info is summed over a frame's render calls (split-screen) and autoReset is restored", () => {
  const { perf, renderer, target, frame } = setup();
  perf.use(target);
  assert.equal(renderer.info.autoReset, false);
  frame(16, [100, 80, 60, 20]); // four viewports: 260 calls, not the last one's 20
  assert.equal(perf.snapshot().info.calls, 260); assert.equal(perf.snapshot().info.triangles, 26000);
  frame(16, [50]); // the next frame starts from zero again
  assert.equal(perf.snapshot().info.calls, 50);
  assert.deepEqual([perf.snapshot().info.geometries, perf.snapshot().info.textures, perf.snapshot().info.programs], [12, 7, 3]);
  perf.dispose();
  assert.equal(renderer.info.autoReset, true);
});

test("snapshot: frame stats, cpu in the render call vs the whole frame, GPU string, breakdown by group, overlay text, __perf", () => {
  const { perf, target, frame, global, made } = setup();
  perf.use(target);
  for (let i = 0; i < 40; i++) frame(16, [10], 3);
  frame(60, [10], 3);
  const s = perf.snapshot();
  assert.equal(s.frame.over25, 1); assert.equal(s.frame.over50, 1); near(s.frame.medianMs, 20, 5);
  near(s.cpu.renderMs, 3); near(s.cpu.jsMs, 4); // render() took 3 ms of a 4 ms frame callback
  assert.equal(s.gl.renderer, "ANGLE (Fake GPU)"); assert.equal(s.canvas.w, 1920);
  assert.deepEqual(Object.fromEntries(Object.entries(s.groups).map(([n, c]) => [n, c.draws])), { a: 1, b: 1 }); assert.equal(s.groupsTotal.draws, 2);
  assert.ok(s.gpu.ms > 0 && s.gpu.samples > 0);
  const text = formatLines(s).join("\n");
  assert.match(text, /fps /); assert.match(text, /calls 10/); assert.match(text, /est draws a 1 {2}b 1 {2}= 2/); assert.match(text, /Fake GPU/); assert.match(text, /vram ~/); assert.match(text, /gpu \d/);
  assert.equal(global.__perf, perf); assert.ok(global.__perf.frame.fps > 0); assert.equal(global.__perf.gl.renderer, "ANGLE (Fake GPU)");
  assert.match(made[0].textContent, /PERF test/); // the box was filled by the 4 Hz refresh
  assert.equal(made[0].style.cssText.includes("pointer-events:none"), true); // never takes input
  perf.dispose(); assert.equal(global.__perf, undefined);
});

test("GPU time shows up when the extension exists and polls complete", () => {
  const { perf, renderer, target, frame } = setup();
  perf.use(target);
  for (let i = 0; i < 12; i++) frame(16);
  assert.ok(perf.snapshot().gpu.ms !== null && perf.snapshot().gpu.ms > 0);
  assert.match(formatLines(perf.snapshot()).join("\n"), /gpu \d/);
  const other = setup(); other.renderer.noExt = true; other.perf.use(other.target); other.frame(16);
  assert.equal(other.perf.snapshot().gpu.ms, null); assert.match(other.perf.snapshot().gpu.reason, /EXT_disjoint/);
  assert.ok(renderer);
});

test("the breakdown walk runs at most once a second", () => {
  let walks = 0;
  const { perf, target, frame } = setup();
  const spec = target.spec, roots = spec.roots;
  spec.roots = () => { walks++; return roots(); };
  perf.use(target);
  for (let i = 0; i < 100; i++) frame(10); // 100 x 11 ms = 1.1 s
  assert.ok(walks >= 1 && walks <= 2, `${walks}`);
});

test("record(seconds) resolves with a summary of just those frames", async () => {
  const { perf, target, frame } = setup();
  perf.use(target);
  for (let i = 0; i < 20; i++) frame(16);
  const p = perf.record(1);
  for (let i = 0; i < 40; i++) frame(30, [40, 40], 5); // 40 frames x 35 ms = 1.4 s: more than the second asked for
  const r = await p;
  assert.equal(r.game, "test"); assert.ok(r.frames >= 26 && r.frames <= 30, `${r.frames}`);
  near(r.frameMs.median, 36); // dt 30 + render 5 + 1 assert.equal(r.over25, r.frames); assert.equal(r.over50, 0);
  assert.equal(r.calls.mean, 80); near(r.cpuRenderMs.median, 5); assert.deepEqual(r.estDraws, { a: 1, b: 1 });
  assert.equal(r.gl.renderer, "ANGLE (Fake GPU)"); assert.equal(r.vramNote, "estimate");
  assert.doesNotThrow(() => JSON.stringify(r));
});

test("P logs one JSON line and shows it; other keys, repeats and typing in a field do nothing", () => {
  const { perf, target, frame, keys, made } = setup();
  perf.use(target); frame(16); frame(16);
  const logged = /** @type {string[]} */ ([]), real = console.log;
  console.log = (/** @type {string} */ s) => { logged.push(s); };
  try {
    keys.keydown({ key: "x" }); keys.keydown({ key: "p", repeat: true }); keys.keydown({ key: "p", ctrlKey: true }); keys.keydown({ key: "p", target: { tagName: "INPUT" } });
    assert.equal(logged.length, 0);
    keys.keydown({ key: "P" });
  } finally { console.log = real; }
  assert.equal(logged.length, 1); assert.ok(!logged[0].includes("\n"));
  const j = JSON.parse(logged[0]);
  assert.equal(j.game, "test"); assert.ok(j.fps > 0); assert.equal(j.calls, 10); assert.equal(j.gl.renderer, "ANGLE (Fake GPU)"); assert.equal(j.url, "http://x/?perf=1");
  const box = made[1]; assert.equal(box.textContent, logged[0]); assert.equal(box.style.display, "block");
  assert.equal(box.style.cssText.includes("user-select:all"), true);
  perf.dispose(); assert.equal(keys.keydown, undefined);
});

test("?fpscap alone caps the loop and touches nothing else", () => {
  let clock = 0;
  const global = /** @type {any} */ ({}), keys = {};
  const p = createPerf({ game: "test", params: { perf: false, fpscap: 60 }, now: () => clock, win: { addEventListener: (/** @type {string} */ k) => { /** @type {any} */ (keys)[k] = 1; } }, doc: { body: { appendChild() { throw new Error("no overlay"); } }, createElement: () => ({ style: {} }) }, global });
  const r = fakeRenderer();
  p.use({ renderer: r, scene: node([]), spec: { names: [], fallback: "a", roots: () => new Map() } });
  assert.equal(r.info.autoReset, true); assert.equal(global.__perf, undefined); assert.deepEqual(keys, {});
  let drawn = 0;
  for (clock = 0; clock < 1000; clock += 1000 / 144) if (p.gate(clock)) { drawn++; p.frameStart(clock); p.renderBegin(); p.renderEnd(); p.frameEnd(); }
  assert.ok(Math.abs(drawn - 60) <= 1, `${drawn}`);
});

test("no flag, no change: index.js loads perf.js only by dynamic import behind ?perf / ?fpscap, and the renderer only hands over a target (neon3d.js)", () => {
  const index = readFileSync(new URL("../screen/index.js", import.meta.url), "utf8");
  assert.ok(!/^import .*perf\.js/m.test(index), "perf.js must not be a static import");
  assert.match(index, /q\.get\("perf"\) === "1" \|\| q\.has\("fpscap"\)\) import\("\.\/perf\.js"\)/);
  const r3 = readFileSync(new URL("../screen/neon3d.js", import.meta.url), "utf8");
  assert.ok(!/from "\.\/perf\.js"|import\("\.\/perf\.js"\)/.test(r3));
  assert.match(r3, /stats, perf,/);
});
