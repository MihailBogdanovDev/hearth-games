// Neon 3D (docs/26): module smoke with a stubbed three.js (Node has no WebGL) — the court, the cast, the renderer's frame loop,
// its fallback and its clean-up — plus the asset build. Every THREE call lands on a stub that records nothing and never throws.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { CLIPS_NEEDED } from "../screen/anim3d.js";
import { parseGlb, writeGlb, trimAnims, OUT, SKINS } from "../tools/build-crew3d.js";
import { CREW_V2 } from "../screen/crew-pick.js";

/** A value that accepts any property read, call, construction and assignment. */
function stub() {
  /** @type {Record<string | symbol, any>} */ const store = {};
  return new Proxy(function () {}, {
    get(_t, k) {
      if (k === "then" || k === Symbol.iterator) return undefined;
      if (k === Symbol.toPrimitive) return () => 0;
      return (store[k] ??= stub());
    },
    set(_t, k, v) { store[k] = v; return true; },
    apply() { return stub(); },
    construct() { return stub(); },
  });
}
const log = { disposed: 0, rendered: 0, renderers: 0, forced: 0 };
/** A recording WebGL2 context for the pacing test (renderer.getContext()); null = the stub, as everywhere else. @type {any} */ let fakeGl = null;
const clip = (name) => ({ name, tracks: [{ name: "DEF-hips.position", values: new Float32Array(6), clone() { return { ...this, values: new Float32Array(this.values) }; } }], clone() { return { ...this, tracks: this.tracks.map((t) => t.clone()) }; } });
const gltf = (clips = []) => ({ animations: clips, scene: { traverse(cb) { cb({ name: "DEF-hips", position: { x: 0, y: 0.05, z: 0.9 } }); } } });
let clipNames = CLIPS_NEEDED, celebrateFails = false, v2Fails = false;
/** @type {string[]} */ const loads = [];
const THREE_STUB = new Proxy({}, {
  get(_t, k) {
    if (k === "GLTFLoader") return class { loadAsync(url) { loads.push(String(url)); if (v2Fails && String(url).includes("crew3d_v2/")) return Promise.reject(new Error("404")); if (String(url).endsWith("celebrate.glb")) return celebrateFails ? Promise.reject(new Error("404")) : Promise.resolve(gltf(["snaps", "dart", "riot", "ringo", "silk", "christy"].map((c) => clip("CEL_" + c)))); return Promise.resolve(gltf(String(url).endsWith("anims.glb") ? clipNames.map(clip) : [])); } };
    if (k === "cloneSkinned") return () => stub();
    if (k === "WebGLRenderer") return class { constructor() { log.renderers++; return new Proxy(stub(), { get: (t, p) => p === "render" ? () => { log.rendered++; fakeGl?.order.push("render"); } : p === "getContext" && fakeGl ? () => fakeGl : p === "dispose" ? () => { log.disposed++; } : p === "forceContextLoss" ? () => { log.forced++; } : p === "getPixelRatio" ? () => 1 : t[p] }); } };
    return stub();
  },
});
globalThis.__COUCH_THREE__ = THREE_STUB;
const ctx2d = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 10 }) : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
const listeners = {};
globalThis.document = /** @type {any} */ ({ createElement: () => ({ style: {}, width: 0, height: 0, getContext: () => ctx2d, addEventListener: (e, f) => { listeners[e] = f; }, parentNode: null }) });
globalThis.devicePixelRatio = 2;

const dims = { w: 1100, h: 700, goal: 180, depth: 50 };
const body = (id, side, x, y, extra = {}) => ({ id, body: id, name: id.toUpperCase(), side, ai: false, color: "#ff0", x, y, fx: 1, fy: 0, charge: 0, tackling: false, ...extra });
const state = (phase = "play", extra = {}) => ({
  phase, pitch: dims, clock: 90, score: { red: 0, blue: 0 },
  ball: { x: 500, y: 300, z: 40, vx: 200, vy: -50, vz: 0, owner: null },
  players: [body("a", "red", 300, 300), body("b", "blue", 700, 380, { ai: true }), body("c", "red", 400, 200, { ai: true }), body("d", "blue", 800, 500, { ai: true })],
  keepers: [{ team: "red", x: 20, y: 350, holding: false }, { team: "blue", x: 1080, y: 350, holding: true }],
  lastGoal: { team: "red", scorer: "a" }, celebrate: { by: "a", team: "red", siuu: false }, ...extra,
});

const { createCourt } = await import("../screen/court3d.js");
const { createActors, charFor, makeInPlace, CHARS, HEAD_TOP, plateY } = await import("../screen/actors3d.js");
const { createNeon3d, loadCrew } = await import("../screen/neon3d.js");

test("the court builds from the state's pitch and cleans up", () => {
  const c = createCourt(dims);
  assert.ok(c.scene && c.ball && Math.abs(c.scale.L - 28) < 1e-9);
  c.setBall({ x: 1, y: 0.2, z: 2 }, { x: 3, z: 0 }, 1 / 60);
  c.ripple("left", 0.2, 1); c.ripple("right", 0, 0);
  c.dispose();
  const wide = createCourt({ w: 1600, h: 1000, goal: 200, depth: 50 });
  assert.ok(Math.abs(wide.scale.D - 17.5) < 0.01);
  wide.dispose();
});

test("the cast: a body per player and keeper, kits and clips, cues, clean-up", () => {
  const scene = { added: 0, removed: 0, add() { this.added++; }, remove() { this.removed++; } };
  const clips = Object.fromEntries(CLIPS_NEEDED.map((n) => [n, clip(n)]));
  const skins = Object.fromEntries(CHARS.map((c) => [c, gltf()]));
  const cast = createActors({ scene, assets: { skins, clips }, blob: stub() });
  const ctx = { dims, dt: 1 / 60, animDt: 1 / 60, clock: 1, snap: false, safeName: (n) => String(n).slice(0, 12) };
  const st = state();
  cast.sync(st, ctx);
  assert.equal(cast.actors.size, 6);
  assert.ok(cast.actors.has("keeper:red") && cast.actors.has("a"));
  cast.cueEvent({ t: "kick", by: "a" }, st);
  assert.equal(cast.actors.get("a").machine.shot.kind, "kick");
  cast.cueEvent({ t: "save", team: "blue", caught: false, x: 1080, y: 400 }, st);
  assert.equal(cast.actors.get("keeper:blue").machine.shot.kind, "dive");
  cast.cue([{ body: "ghost", kind: "kick" }]);
  for (const phase of ["celebrate", "pick", "fulltime", "kickoff"]) cast.sync(state(phase, { result: { winner: "red", red: 1, blue: 0 } }), ctx);
  cast.sync({ ...st, players: st.players.slice(0, 2), keepers: [] }, ctx);
  assert.equal(cast.actors.size, 2, "bodies that left are removed");
  cast.dispose();
  assert.equal(cast.actors.size, 0);
  assert.ok(scene.removed >= 6);
});

test("each body gets one of the six; keepers a fixed one per side; clips go in-place", () => {
  assert.equal(CHARS.length, 6);
  assert.ok(CHARS.every((c) => HEAD_TOP[c] > 1 && plateY(c) >= HEAD_TOP[c] + 0.2 && plateY(c) >= 2.25), "a name plate clears every head");
  assert.deepEqual([charFor("keeper:red"), charFor("keeper:blue")], ["riot", "snaps"]);
  assert.equal(new Set(Array.from({ length: 300 }, (_, i) => charFor(`bot${i}`))).size, 6, "every skin gets drawn");
  assert.ok(CHARS.includes(charFor("bot2")) && CHARS.includes(charFor("x1")));
  assert.equal(charFor("bot2"), charFor("bot2"));
  assert.notEqual(charFor("keeper:red"), charFor("keeper:blue"));
  const [c] = makeInPlace([clip("Idle_Loop")], { x: 5, y: 7 });
  assert.deepEqual([...c.tracks[0].values], [5, 7, 0, 5, 7, 0], "hips x/y pinned to the rest pose, height kept");
});

test("Street Events: blackout, spotlights, meteors, big goals and a blast draw without throwing, and the goals ease to size", async () => {
  const root = { firstChild: null, insertBefore() {}, appendChild() {} };
  const r = await createNeon3d(/** @type {any} */ (root), dims, { base: "file:///x/crew3d/", safeName: (n) => String(n) });
  r.resize(1600, 900, 1);
  const base = { dims, dt: 1 / 60, clock: 1, rp: null, clip: null, focus: null, shake: { x: 0, y: 0 }, ripple: null, camSnap: false };
  const before = log.rendered;
  const evs = [
    { kind: "blackout", stage: "warn", left: 0.5, dur: 3 },
    { kind: "blackout", stage: "live", left: 15, dur: 20, sp: [{ x: 400, y: 300, t: 0.9, d: 1.5, f: 0 }, { x: 600, y: 200, t: 0.1, d: 1.2, f: 1 }] },
    { kind: "meteor", stage: "live", left: 6, dur: 12, m: [{ x: 300, y: 300, t: 1.1 }, { x: 800, y: 400, t: 0.2 }] },
    { kind: "biggoal", stage: "live", left: 10, dur: 20, gw: 1.6, gh: 1.3 },
  ];
  for (const ev of evs) for (let i = 0; i < 3; i++) r.frame({ ...base, st: state("play", { ev }) });
  r.onEvent({ t: "meteor", x: 300, y: 300, hit: [], ball: false }, state("play"));
  r.frame({ ...base, st: state("play", { ev: evs[2] }) });
  r.frame({ ...base, st: state("celebrate", { ev: evs[1] }) }); // lights back on in a celebration
  r.frame({ ...base, st: state("play", { players: state().players.map((q) => ({ ...q, down: true })) }) });
  assert.equal(log.rendered - before, 16, "15 frames + the one-off plain warm-up draw");
  r.dispose();
});

test("the plain look draws every hidden thing once (the warm-up), on the first frame with a cast, so no program variant is first built mid-match", async () => {
  const root = { firstChild: null, insertBefore() {}, appendChild() {} };
  const r = await createNeon3d(/** @type {any} */ (root), dims, { base: "file:///x/crew3d/", safeName: (n) => String(n) });
  r.resize(1600, 900, 1);
  const base = { dims, dt: 1 / 60, clock: 1, rp: null, clip: null, focus: null, shake: { x: 0, y: 0 }, ripple: null, camSnap: false };
  const before = log.rendered;
  r.frame({ ...base, st: state("play") });
  assert.equal(log.rendered - before, 2, "the first frame: the warm-up draw, then the real one");
  for (let i = 0; i < 3; i++) r.frame({ ...base, st: state("play") });
  assert.equal(log.rendered - before, 5, "after that, one draw per frame");
  r.dispose();
});

test("the court eases the goals to the size the state says and lights the ball in a blackout", () => {
  const c = createCourt(dims);
  const f = (o) => c.setEvent({ dark: 0, spots: [], meteors: [], goal: { w: 1, h: 1 }, dt: 1 / 30, rad: 2.3, ...o });
  f({}); assert.deepEqual(c.goalScale(), { w: 1, h: 1 });
  for (let i = 0; i < 90; i++) f({ goal: { w: 1.6, h: 1.3 } });
  assert.ok(Math.abs(c.goalScale().w - 1.6) < 0.01 && Math.abs(c.goalScale().h - 1.3) < 0.01);
  f({ goal: { w: 1.6, h: 1.3 } });
  const mid = (() => { const d = createCourt(dims); for (let i = 0; i < 3; i++) d.setEvent({ dark: 0, spots: [], meteors: [], goal: { w: 1.6, h: 1.3 }, dt: 1 / 30, rad: 2.3 }); return d.goalScale().w; })();
  assert.ok(mid > 1 && mid < 1.5, "animated, not a snap");
  for (let i = 0; i < 90; i++) f({});
  assert.ok(Math.abs(c.goalScale().w - 1) < 0.01);
  f({ dark: 1, spots: [{ x: 1, z: 1, a: 1 }], meteors: [{ x: 2, z: 2, u: 0.5 }] }); c.impact(2, 2); f({ dark: 0 });
  c.dispose();
});

test("the renderer draws live, replay, celebrate and pick frames, projects points, and disposes", async () => {
  const root = { firstChild: null, insertBefore() {}, appendChild() {} };
  const r = await createNeon3d(/** @type {any} */ (root), dims, { base: "file:///x/crew3d/", safeName: (n) => String(n) });
  assert.equal(r.ok, true);
  r.resize(1600, 900, 2);
  const base = { dims, dt: 1 / 60, clock: 1, rp: null, clip: null, focus: null, shake: { x: 0, y: 0 }, ripple: null, camSnap: false };
  r.frame({ ...base, st: state("play") });
  const p = r.project(550, 350, 0);
  for (const v of [p.x, p.y, p.d, p.s]) assert.ok(Number.isFinite(v));
  assert.ok(p.d > 0 && p.s > 0 && p.x > 0 && p.x < 1600);
  const [x0, x1] = r.visibleX();
  assert.ok(Number.isFinite(x0) && Number.isFinite(x1) && x1 > x0);
  r.onEvent({ t: "kick", by: "a" }, state("play"));
  r.onState(state("play"), state("play", { players: state().players.map((q) => ({ ...q, tackling: true })) }));
  r.frame({ ...base, st: state("play"), ripple: { side: "left", t: 0.6 } });
  r.frame({ ...base, st: state("celebrate"), focus: { x: 300, y: 300 } });
  r.frame({ ...base, st: state("pick") });
  const frames = [{ t: 0, s: state("play") }, { t: 0.033, s: state("play", { ball: { x: 510, y: 300, z: 0, vx: 900, vy: 0, vz: 0, owner: null } }) }, { t: 0.1, s: state("play") }];
  for (const tc of [0.01, 0.05, 0.09, 0.02]) r.frame({ ...base, st: state("replay"), rp: { pass: tc > 0.05 ? 1 : 0, tc }, clip: { frames, team: "red" } });
  r.look(0.7); r.look(1); r.show(false); r.frame({ ...base, st: state("play") }); r.show(true);
  assert.ok(log.rendered >= 8, "frames reached the renderer (and a hidden one did not)");
  r.frame({ ...base, st: state("play"), dims: { w: 1600, h: 1000, goal: 200, depth: 50 } }); // a different court rebuilds the scene
  listeners.webglcontextlost?.({ preventDefault() {} });
  assert.equal(r.ok, false, "a lost context turns it off (index.js then draws the flat court)");
  r.dispose();
  assert.ok(log.disposed >= 1 && log.forced >= 1);
});

test("pacing (task 17): each frame fences the GPU after its last render and flushes; three unfinished frames make gpuBehind true; dispose deletes the fences", async () => {
  let next = 0, done = 0;
  const live = new Set();
  fakeGl = { order: [], SYNC_GPU_COMMANDS_COMPLETE: 0x9117, SYNC_STATUS: 0x9114, SIGNALED: 0x9119,
    fenceSync() { const f = { n: ++next }; live.add(f); this.order.push("fence"); return f; },
    flush() { this.order.push("flush"); },
    getSyncParameter(f) { return f.n <= done ? 0x9119 : 0x9118; },
    deleteSync(f) { assert.ok(live.delete(f), "a fence is deleted once"); },
    isContextLost: () => false };
  try {
    { const comic = false; // the plain path (the stub three.js cannot build the Comic target); submitted() runs after both looks' draws
      fakeGl.order.length = 0; next = 0; done = 0;
      const root = { firstChild: null, insertBefore() {}, appendChild() {} };
      const r = await createNeon3d(/** @type {any} */ (root), dims, { base: "file:///x/crew3d/", safeName: (n) => String(n), comic });
      r.resize(1600, 900, 2);
      const base = { dims, dt: 1 / 60, clock: 1, rp: null, clip: null, focus: null, shake: { x: 0, y: 0 }, ripple: null, camSnap: false };
      assert.equal(r.gpuBehind(0), false, "nothing queued yet");
      for (let i = 0; i < 3; i++) {
        const from = fakeGl.order.length;
        r.frame({ ...base, st: state("play") });
        const o = fakeGl.order.slice(from);
        assert.ok(o.includes("render"), "the frame rendered");
        assert.deepEqual(o.slice(o.lastIndexOf("render") + 1), ["fence", "flush"], `frame ${i}: one fence, after the last render, then a flush (${o.join(",")})`);
      }
      assert.equal(r.gpuBehind(1), true, "three frames still on the GPU");
      done = 1;
      assert.equal(r.gpuBehind(2), false, "the oldest finished");
      r.frame({ ...base, st: state("play") });
      r.show(false); assert.equal(r.gpuBehind(3), false, "a hidden canvas never waits"); r.show(true);
      assert.ok(live.size > 0);
      r.dispose();
      assert.equal(live.size, 0, "dispose deletes every fence");
    }
  } finally { fakeGl = null; }
});

test("a missing clip or skin is a failure to load, listing the names", async () => {
  clipNames = CLIPS_NEEDED.filter((n) => n !== "MX_Trip" && n !== "MX_Victory");
  await assert.rejects(() => loadCrew("file:///x/"), /MX_Trip, MX_Victory/);
  const before = log.disposed;
  await assert.rejects(() => createNeon3d(/** @type {any} */ ({ firstChild: null, appendChild() {} }), dims, { base: "file:///x/", safeName: String }), /MX_Trip/);
  assert.equal(log.disposed, before + 1, "the half-built renderer is released");
  clipNames = CLIPS_NEEDED;
  const ok = await loadCrew("file:///x/");
  assert.deepEqual(Object.keys(ok.skins), ["snaps", "dart", "riot", "ringo", "silk", "christy"]);
  assert.equal(Object.keys(ok.clips).length, CLIPS_NEEDED.length + 6, "the needed clips plus the six CEL_");
});

test("celebrate.glb adds the six CEL_ clips; when it fails to load the game warns once and loads without them", async () => {
  const ok = await loadCrew("file:///x/");
  for (const c of ["snaps", "dart", "riot", "ringo", "silk", "christy"]) assert.ok(ok.clips["CEL_" + c], "CEL_" + c);
  celebrateFails = true;
  const warns = []; const w = console.warn; console.warn = (...a) => warns.push(a.join(" "));
  try { const no = await loadCrew("file:///x/"); assert.equal(Object.keys(no.clips).length, CLIPS_NEEDED.length); assert.ok(!no.clips.CEL_riot); } finally { console.warn = w; celebrateFails = false; }
  assert.equal(warns.length, 1);
});

test("crew v2: Snaps loads from assets/crew3d_v2/, and from crew3d/ with one warning a skin when that fails; a loader told no crew asks for no v2 file", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const snaps = () => loads.filter((u) => u.endsWith("snaps_skin.glb"));
  loads.length = 0; assert.equal((await loadCrew("file:///x/assets/crew3d/")).v2.size, 0);
  assert.deepEqual(snaps(), ["file:///x/assets/crew3d/snaps_skin.glb"]);
  loads.length = 0; assert.deepEqual([...(await loadCrew("file:///x/assets/crew3d/", "v2")).v2], CREW_V2);
  assert.deepEqual(snaps(), ["file:///x/assets/crew3d_v2/snaps_skin.glb"]);
  assert.equal(warn.mock.callCount(), 0);
  loads.length = 0; v2Fails = true;
  try { const got = await loadCrew("file:///x/assets/crew3d/", "v2"); assert.ok(got.skins.snaps); assert.equal(got.v2.size, 0, "the fallback counts as v1"); } finally { v2Fails = false; }
  assert.deepEqual(snaps(), ["file:///x/assets/crew3d_v2/snaps_skin.glb", "file:///x/assets/crew3d/snaps_skin.glb"]);
  assert.equal(warn.mock.callCount(), CREW_V2.length);
});

// ---------- the asset build ----------

/** A tiny GLB: two clips each with an input (times) and output (values) accessor, plus a skin's inverse bind matrices. */
function toyGlb() {
  const f = (n, seed) => Buffer.from(new Float32Array(n).fill(seed).buffer);
  const parts = [f(2, 1), f(6, 2), f(2, 3), f(6, 4), f(16, 5)];
  let at = 0; const bufferViews = parts.map((b) => { const v = { buffer: 0, byteOffset: at, byteLength: b.length }; at += b.length; return v; });
  const accessors = [{ bufferView: 0, componentType: 5126, count: 2, type: "SCALAR" }, { bufferView: 1, componentType: 5126, count: 2, type: "VEC3" }, { bufferView: 2, componentType: 5126, count: 2, type: "SCALAR" }, { bufferView: 3, componentType: 5126, count: 2, type: "VEC3" }, { bufferView: 4, componentType: 5126, count: 1, type: "MAT4" }];
  const json = {
    asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ name: "n" }], skins: [{ joints: [0], inverseBindMatrices: 4 }], accessors, bufferViews, buffers: [{ byteLength: at }],
    animations: [
      { name: "Keep", samplers: [{ input: 0, output: 1 }], channels: [{ sampler: 0, target: { node: 0, path: "translation" } }] },
      { name: "Drop", samplers: [{ input: 2, output: 3 }], channels: [{ sampler: 0, target: { node: 0, path: "translation" } }] },
    ],
  };
  return parseGlb(writeGlb(json, Buffer.concat(parts)));
}

test("the trimmer keeps only the named clips and their data, and the result is a valid GLB", () => {
  const out = trimAnims(toyGlb(), ["Keep"]);
  assert.deepEqual(out.json.animations.map((a) => a.name), ["Keep"]);
  assert.equal(out.json.accessors.length, 3, "two for the clip + the skin's matrices");
  assert.equal(out.json.skins[0].inverseBindMatrices, 2);
  assert.ok(out.bin.length < toyGlb().bin.length);
  assert.deepEqual([...new Float32Array(out.bin.buffer, out.bin.byteOffset + out.json.bufferViews[1].byteOffset, 6)], [2, 2, 2, 2, 2, 2]);
  const again = parseGlb(writeGlb(out.json, out.bin));
  assert.equal(again.json.buffers[0].byteLength, out.bin.length);
  assert.throws(() => trimAnims(toyGlb(), ["Keep", "Nope", "Nada"]), /missing clips: Nope, Nada[\s\S]*Drop, Keep/);
  assert.throws(() => parseGlb(Buffer.from("not a glb at all, really")), /GLB/);
});

test("the six shipped skins parse, wear the kit materials, fit the budget; the animation file has exactly the clips we use", () => {
  const rig = parseGlb(readFileSync(`${OUT}/anims.glb`)).json, rigNames = rig.skins[0].joints.map((i) => rig.nodes[i].name);
  assert.equal(rigNames.length, 53);
  assert.deepEqual(Object.keys(SKINS).sort(), ["christy", "dart", "ringo", "riot", "silk", "snaps"].map((c) => `${c}_skin.glb`));
  for (const f of Object.keys(SKINS)) {
    const buf = readFileSync(`${OUT}/${f}`), { json } = parseGlb(buf);
    assert.equal(json.skins.length, 1, f); assert.ok(json.skins[0].joints.length >= 53, `${f}: the shared rig plus any SPR_ bones`);
    assert.deepEqual(json.skins[0].joints.slice(0, 53).map((i) => json.nodes[i].name), rigNames, `${f}: the first 53 joints are the shared rig, in order`);
    assert.deepEqual(json.materials.map((m) => m.name), ["crew"], `${f}: one material, the kit is the _KIT attribute (docs/32)`);
    assert.ok(json.meshes.every((m) => m.primitives.every((p) => p.attributes._KIT !== undefined)), `${f}: _KIT on every primitive`);
    assert.ok(json.meshes.some((m) => m.name === "body"), `${f}: body mesh`);
    assert.ok(buf.length <= 1024 * 1024, `${f} is ${buf.length} bytes`);
    let tris = 0;
    for (const m of json.meshes) if (m.name !== "tail_kart") for (const p of m.primitives) tris += (p.indices != null ? json.accessors[p.indices].count : json.accessors[p.attributes.POSITION].count) / 3;
    assert.ok(tris <= 21000, `${f}: ${tris} tris`);
  }
  const buf = readFileSync(`${OUT}/anims.glb`), { json } = parseGlb(buf);
  assert.deepEqual(json.animations.map((a) => a.name).sort(), [...CLIPS_NEEDED].sort());
  assert.ok(buf.length <= 2 * 1024 * 1024, `anims.glb is ${buf.length} bytes`);
  assert.ok(isAbsolute(fileURLToPath(new URL("../assets/crew3d/", import.meta.url))));
});

test("the renderer hands perf.js (?perf=1) its renderer, scene and group spec, and nothing runs by itself", async () => {
  const root = { firstChild: null, insertBefore() {}, appendChild() {} };
  const r = await createNeon3d(/** @type {any} */ (root), dims, { base: "file:///x/crew3d/", safeName: (n) => String(n) });
  r.resize(1600, 900, 1);
  r.frame({ dims, dt: 1 / 60, clock: 1, rp: null, clip: null, focus: null, shake: { x: 0, y: 0 }, ripple: null, camSnap: false, st: state("play") });
  assert.ok(r.perf.renderer && r.perf.scene);
  assert.deepEqual(r.perf.spec.names, ["court", "characters", "ball", "fx"]); assert.equal(r.perf.spec.fallback, "court");
  const roots = r.perf.spec.roots();
  assert.ok(roots instanceof Map && [...roots.values()].includes("characters") && [...roots.values()].includes("ball") && [...roots.values()].includes("fx"));
  r.dispose();
});
