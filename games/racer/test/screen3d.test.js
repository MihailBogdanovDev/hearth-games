// The 3D big screen (docs/29 §7) with a stubbed three.js (Node has no WebGL): mount + render fake v2 states with 1–4 human
// karts plus fillers → viewport rects, render calls per frame == viewports (Review Focus 3), the procedural track fallback
// when the GLB is missing, "3D not available" when THREE throws, HUD values. Every THREE call lands on a stub that never throws.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, pointAt } from "../track.js";
import { downtown } from "../tracks/downtown.js";
import { GLB_TRACK_IDS } from "../tracks/index.js";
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
const gl = { clones: 0, failRender: false, renderers: 0, rendered: 0, viewports: /** @type {number[][]} */ ([]), scissor: 0, ratios: /** @type {number[]} */ ([]), disposed: 0, failGL: false, glb: false, failV2: false, loads: /** @type {string[]} */ ([]),
  actions: /** @type {string[]} */ ([]), made: /** @type {string[]} */ ([]), failCel: false, clipTracks: /** @type {Record<string, string[]>} */ ({}) };
const CREW_CLIPS = ["Idle_Loop", "MX_Cheer", "MX_Victory", "MX_Defeated", "MX_Keeper_Throw", "MX_Hit_Legs", "MX_Spin_Move", "MX_Fallen_Idle"]
  .map((name) => ({ name, duration: 1, tracks: ["DEF-upper_armL.quaternion", "DEF-head.quaternion", "DEF-thighL.quaternion", "DEF-hips.position"].map((n) => ({ name: n })) }));
const CEL_CLIPS = ["snaps", "dart", "riot", "ringo", "silk", "christy"].map((c) => ({ name: "CEL_" + c, duration: 2.4, tracks: ["DEF-upper_armL.quaternion", "DEF-head.quaternion", "DEF-thighL.quaternion", "DEF-hips.position"].map((n) => ({ name: n })) }));
const THREE_STUB = new Proxy({}, {
  get(_t, k) {
    if (k === "GLTFLoader") {
      return class {
        loadAsync(/** @type {string} */ url) {
          gl.loads.push(String(url));
          if (gl.failV2 && String(url).includes("crew3d_v2/")) return Promise.reject(new Error("404"));
          if (gl.failCel && String(url).endsWith("celebrate.glb")) return Promise.reject(new Error("404"));
          if (String(url).includes("/tracks/") && !gl.glb) return Promise.reject(new Error("404"));
          return Promise.resolve({ scene: stub(), animations: String(url).endsWith("anims.glb") ? CREW_CLIPS : String(url).endsWith("celebrate.glb") ? CEL_CLIPS : [] });
        }
      };
    }
    if (k === "AnimationClip") return class { constructor(/** @type {string} */ name, /** @type {number} */ duration, /** @type {{ name: string }[]} */ tracks) { this.name = name; this.duration = duration; this.tracks = tracks; gl.made.push(name); gl.clipTracks[name] = tracks.map((t) => t.name); } };
    if (k === "AnimationMixer") return class { clipAction(/** @type {{ name: string }} */ clip) { gl.actions.push(clip.name); return stub(); } update() {} };
    if (k === "cloneSkinned") return () => { gl.clones++; return stub(); };
    if (k === "WebGLRenderer") {
      return class {
        constructor() {
          if (gl.failGL) throw new Error("no WebGL");
          gl.renderers++;
          return new Proxy(stub(), {
            get: (t, p) => p === "render" ? () => { if (gl.failRender) throw new Error("boom"); gl.rendered++; } : p === "setViewport" ? (/** @type {number[]} */ ...a) => { gl.viewports.push(a); } : p === "setScissor" ? () => { gl.scissor++; }
              : p === "setPixelRatio" ? (/** @type {number} */ r) => { gl.ratios.push(r); } : p === "dispose" ? () => { gl.disposed++; } : t[p],
          });
        }
      };
    }
    return stub();
  },
});
/** @type {any} */ (globalThis).__RACER_THREE__ = THREE_STUB;
/** The plain look: this file tests the 3D screen's own behaviour (Comic is the default, comic-wire.test.js covers it) with a flat stub three.js. */
const PLAIN = { search: "?look=plain" };
/** @type {any} */ (globalThis).location = PLAIN;

const texts = /** @type {string[]} */ ([]);
const ctx2d = new Proxy({}, {
  get: (t, k) => (k in t ? /** @type {any} */ (t)[k] : k === "measureText" ? (/** @type {string} */ s) => ({ width: String(s).length * 8 })
    : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} })
    : (/** @type {any[]} */ ...a) => { if (k === "fillText") texts.push(String(a[0])); }),
  set: (t, k, v) => { /** @type {any} */ (t)[k] = v; return true; },
});
/** @type {Record<string, Function>} */ const listeners = {};
/** @type {Map<number, Function>} */ const frames = new Map();
let nextId = 1;
Object.assign(globalThis, {
  devicePixelRatio: 2,
  requestAnimationFrame: (/** @type {Function} */ f) => { frames.set(nextId, f); return nextId++; },
  cancelAnimationFrame: (/** @type {number} */ id) => frames.delete(id),
  document: {
    createElement: (/** @type {string} */ tag) => tag === "video" ? makeVideo() : ({ style: {}, width: 0, height: 0, getContext: () => ctx2d, addEventListener: (/** @type {string} */ e, /** @type {Function} */ f) => { listeners[e] = f; }, parentNode: null }),
  },
});
/** A fake <video> that records what it was asked to play. */
const videos = { all: /** @type {any[]} */ ([]), made: 0, plays: /** @type {string[]} */ ([]), removed: 0 };
function makeVideo() {
  videos.made++;
  const v = { style: { display: "none" }, src: "", readyState: 4, currentTime: 0, ended: false, muted: false, playsInline: false, preload: "",
    setAttribute() {}, addEventListener() {}, canPlayType: () => "maybe", pause() {}, load() {}, removeAttribute() {}, remove() { videos.removed++; },
    play() { videos.plays.push(v.src); return Promise.resolve(); } };
  videos.all.push(v);
  return v;
}
const { mount } = await import("../screen/index.js");

const W = 1440, H = 900;
const root = { innerHTML: "", firstChild: null, appendChild() {}, insertBefore() {}, getBoundingClientRect: () => ({ width: W, height: H }) };
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const runFrame = () => { const [[id, f]] = [...frames]; frames.delete(id); f(); };
const track = bakeTrack(downtown);
/** @param {string} id @param {number} seat @param {any} [extra] */
const kart = (id, seat, extra = {}) => {
  const p = pointAt(track, 40 - seat * 6, seat % 2 ? -3 : 3);
  return { id, name: id.toUpperCase(), color: "#e8663a", seat, human: seat < 4, driver: ["snaps", "dart", "riot", "ringo", "silk", "christy"][seat % 6], x: p.x, y: p.y, z: 0, h: p.h, v: 25, steer: 0.2, bank: 0, pitch: 0, air: false, vz: 0, drift: 0, driftTier: 0, boost: 0,
    slip: 0, spin: 0, shield: 0, splat: 0, item: null, cam: "chase", lap: 1, cp: 2, pos: seat + 1, finished: false, time: null, bestLap: 20, wrongWay: false, ghost: false, ...extra };
};
/** @param {number} humans @param {number} total @param {any} [st] */
const state = (humans, total = 8, st = {}) => {
  const karts = Array.from({ length: total }, (_, i) => kart(`k${i}`, i, { human: i < humans, item: i === 0 ? "nitro" : null, driftTier: i === 0 ? 2 : 0 }));
  return { phase: "race", trackId: "downtown", trackName: "Downtown Neon", laps: 3, countdown: 0, raceTime: 12, resultsLeft: 5, tally: {}, karts,
    pick: { trackId: "downtown", ready: { k0: true }, drivers: { k0: "dart" }, field: 8, items: true }, ...st };
};
/** Mount, feed `st`, let the track build, and draw one frame; returns the screen. @param {any} st */
async function boot(st) {
  const scr = mount(/** @type {any} */ (root));
  scr.render(st); scr.render(st);
  runFrame(); await tick(); // renderer loads
  runFrame(); await tick(); // track builds
  return scr;
}
const reset = () => { gl.rendered = 0; gl.viewports.length = 0; texts.length = 0; };

test("1, 2, 3 and 4 drivers: viewport rects and exactly one render call per viewport per frame", async () => {
  const want = { 1: 1, 2: 2, 3: 4, 4: 4 };
  for (const humans of /** @type {(1 | 2 | 3 | 4)[]} */ ([1, 2, 3, 4])) {
    const scr = await boot(state(humans));
    reset();
    runFrame();
    assert.equal(gl.rendered, want[humans], `${humans} drivers: ${gl.rendered} render calls`);
    assert.equal(/** @type {any} */ (globalThis).__racer3d.viewports, want[humans]);
    const vps = gl.viewports.filter((v) => v[2] < W || v[3] < H || humans === 1); // the full-screen clear viewport is W x H
    if (humans === 1) assert.deepEqual(vps.at(-1), [0, 0, W, H]);
    if (humans === 2) {
      const [a, b] = gl.viewports.slice(-2);
      assert.equal(a[1], b[1], "same row"); assert.ok(b[0] > a[0] && a[0] === 0, "side by side"); assert.equal(a[3], H); assert.ok(Math.abs(a[2] - b[2]) < 1e-9 && b[0] + b[2] <= W + 1e-9);
    }
    if (humans >= 3) {
      const quarter = gl.viewports.slice(-4);
      assert.equal(new Set(quarter.map((v) => v[0])).size, 2); assert.equal(new Set(quarter.map((v) => v[1])).size, 2);
      assert.ok(quarter.every((v) => v[2] < W / 2 && v[3] < H / 2 + 1), "2x2 quarters");
    }
    assert.ok(gl.ratios.at(-1) <= (humans >= 3 ? 1.5 : 2), `pixel ratio ${gl.ratios.at(-1)} with ${humans} drivers`);
    scr.unmount();
  }
});

test("pick phase: one orbit viewport; countdown and results frames draw too", async () => {
  const scr = await boot(state(2, 8, { phase: "pick" }));
  reset(); runFrame();
  assert.equal(gl.rendered, 1);
  assert.ok(texts.some((t) => t === "SOFA SPEEDWAY") && texts.some((t) => t.includes("Downtown Neon")), "pick card");
  assert.ok(texts.some((t) => t.includes("READY")), "READY shown");
  assert.ok(texts.includes("DART"), "the chosen driver is shown");
  for (const phase of ["countdown", "results"]) {
    scr.render(state(2, 8, { phase, countdown: 2.4 })); reset(); runFrame();
    assert.equal(gl.rendered, 2);
    if (phase === "countdown") assert.ok(!texts.includes("3"), "the countdown clip owns the digit");
    else assert.ok(texts.includes("RESULTS"));
  }
  scr.unmount();
});

test("no human at all (spectators only) follows the leader in one viewport; a v1 `cars` state still draws", async () => {
  const scr = await boot(state(0));
  reset(); runFrame();
  assert.equal(gl.rendered, 1);
  scr.render({ ...state(2, 2), karts: undefined, cars: state(2, 2).karts });
  reset(); runFrame();
  assert.equal(gl.rendered, 2);
  scr.unmount();
});

test("HUD values for a kart: place, lap x/3, item, drift bar, speed, banners", async () => {
  const st = state(1, 3);
  st.karts[0] = kart("k0", 0, { item: "nitro", driftTier: 2, pos: 2, lap: 1, v: 20, wrongWay: true });
  const scr = await boot(st);
  scr.onEvent({ t: "finallap", id: "k0" });
  reset(); runFrame();
  for (const want of ["2nd", "LAP 2/3", "NITRO", "DRIFT", String(Math.round(20 * 3.6 * 1.3)), "km/h", "WRONG WAY"]) assert.ok(texts.includes(want), `HUD has ${want}: ${texts.join("|")}`);
  scr.unmount();
});

test("3 drivers: the 4th quarter carries the standings over the minimap", async () => {
  const scr = await boot(state(3));
  reset(); runFrame();
  assert.ok(texts.includes("STANDINGS"));
  scr.unmount();
});

test("track: procedural fallback while the GLB is missing, the GLB when it exists", async () => {
  gl.glb = false; gl.loads.length = 0;
  const a = await boot(state(1));
  assert.equal(/** @type {any} */ (globalThis).__racer3d.track, "downtown:procedural");
  assert.ok(gl.loads.some((u) => u.endsWith("/tracks/downtown.glb")), "it tried the GLB first");
  assert.ok(gl.loads.some((u) => u.endsWith("karts/kart_street.glb")) && gl.loads.some((u) => u.endsWith("crew3d_v2/dart_skin.glb")));
  a.unmount();
  gl.glb = true;
  const b = await boot(state(1));
  assert.equal(/** @type {any} */ (globalThis).__racer3d.track, "downtown:glb");
  b.unmount();
  gl.glb = false;
});

test("a track with no GLB goes straight to the procedural mesh: no GLB request, so no 404 (the fair, unlisted for the test)", async () => {
  const at = GLB_TRACK_IDS.indexOf("fair");
  assert.ok(at >= 0, "the fair ships a GLB");
  GLB_TRACK_IDS.splice(at, 1); // the list is the loader's only switch: a track outside it is never requested
  try {
    gl.glb = true; gl.loads.length = 0; // even if a request would have succeeded, none is made
    const scr = await boot(state(1, 8, { trackId: "fair", trackName: "Hilltop Fair", pick: { trackId: "fair", ready: { k0: true }, drivers: { k0: "dart" }, field: 8, items: true } }));
    assert.equal(/** @type {any} */ (globalThis).__racer3d.track, "fair:procedural");
    assert.deepEqual(gl.loads.filter((u) => u.includes("/tracks/")), [], "no tracks/*.glb request for a track outside GLB_TRACK_IDS");
    assert.ok(gl.loads.some((u) => u.endsWith("karts/kart_street.glb")), "the rest of the scene still loads");
    scr.unmount();
  } finally { GLB_TRACK_IDS.splice(at, 0, "fair"); gl.glb = false; }
});

test("the fair is a GLB track: its file is requested", async () => {
  gl.glb = true; gl.loads.length = 0;
  const scr = await boot(state(1, 8, { trackId: "fair", trackName: "Hilltop Fair", pick: { trackId: "fair", ready: { k0: true }, drivers: { k0: "dart" }, field: 8, items: true } }));
  assert.ok(gl.loads.some((u) => u.endsWith("/tracks/fair.glb")), "tracks/fair.glb was requested");
  assert.equal(/** @type {any} */ (globalThis).__racer3d.track, "fair:glb");
  scr.unmount();
  gl.glb = false;
});

test("switching tracks rebuilds the scene and still renders one pass per viewport", async () => {
  const scr = await boot(state(2));
  scr.render(state(2, 8, { trackId: "boardwalk" })); scr.render(state(2, 8, { trackId: "boardwalk" }));
  runFrame(); await tick();
  assert.equal(/** @type {any} */ (globalThis).__racer3d.track, "boardwalk:procedural");
  reset(); runFrame();
  assert.equal(gl.rendered, 2);
  scr.unmount();
});

test("WebGL failure: '3D not available on this device' and exactly one console.warn", async () => {
  const warns = /** @type {unknown[][]} */ ([]);
  const warn = console.warn; console.warn = (...a) => { warns.push(a); };
  gl.failGL = true;
  try {
    const scr = mount(/** @type {any} */ (root));
    const st = state(2);
    scr.render(st); runFrame(); await tick();
    texts.length = 0; runFrame(); scr.render(st); runFrame();
    assert.ok(texts.includes("3D not available on this device"));
    assert.equal(warns.length, 1, "one warning");
    scr.unmount();
  } finally { gl.failGL = false; console.warn = warn; }
});

test("a lost WebGL context turns it into the same message", async () => {
  const warn = console.warn; let n = 0; console.warn = () => { n++; };
  try {
    const scr = await boot(state(1));
    listeners.webglcontextlost?.({ preventDefault() {} });
    texts.length = 0; runFrame();
    assert.ok(texts.includes("3D not available on this device")); assert.equal(n, 1);
    scr.unmount();
  } finally { console.warn = warn; }
});

test("unmount releases the renderer", async () => {
  const scr = await boot(state(1));
  const before = gl.disposed;
  scr.unmount();
  assert.ok(gl.disposed > before);
  assert.equal(frames.size, 0, "the rAF loop is cancelled");
});

// ---- T7a: visual polish ----

/** A state that lights up every effect on k0: drift tier 3, boost, shield, slipstream, a paint splat; hazards and projectiles in the world. */
function busyState(humans = 2) {
  const st = state(humans, 8);
  const p = pointAt(track, 60, 0);
  st.karts[0] = kart("k0", 0, { drift: 1, driftTier: 3, boost: 1, shield: 3, slip: 0.8, splat: 1.5, item: "oil" });
  st.items = {
    boxes: [{ i: 0, x: p.x, y: p.y, z: 0, up: true }, { i: 1, x: p.x + 3, y: p.y, z: 0, up: false }],
    hazards: [{ id: 1, kind: "oil", x: p.x, y: p.y, z: 0 }],
    projectiles: [{ id: 2, kind: "paint", x: p.x, y: p.y, z: 3 }, { id: 3, kind: "drone", x: p.x + 4, y: p.y, z: 1 }],
  };
  return st;
}

test("every effect at once (sparks, flame, shield, hazards, projectiles, events) still costs one render call per viewport", async () => {
  for (const humans of [1, 2, 4]) {
    const scr = await boot(busyState(humans));
    for (const ev of [{ t: "land", id: "k0", v: 8 }, { t: "wall", id: "k0", x: 1, y: 2 }, { t: "use", id: "k0", kind: "boombox" }, { t: "hit", id: "k0", kind: "drone", by: "k1", blocked: true }, { t: "boost", id: "k0", src: "pad" }, null, { t: "wall" }]) scr.onEvent(/** @type {any} */ (ev));
    scr.render(busyState(humans));
    reset(); runFrame(); runFrame();
    assert.equal(gl.rendered / 2, /** @type {any} */ (globalThis).__racer3d.viewports, `${humans} drivers: one render per viewport`);
    scr.unmount();
  }
});

test("crew one-shots: throw on use, spin on hit, spin-move on a trick; legs never animate (upper-body tracks only)", async () => {
  const scr = await boot(state(1, 3));
  gl.actions.length = 0;
  scr.onEvent({ t: "use", id: "k0", kind: "oil" });
  scr.onEvent({ t: "hit", id: "k1", kind: "drone", by: "k0" });
  scr.onEvent({ t: "trick", id: "k2" });
  scr.onEvent({ t: "use", id: "k0", kind: "nitro" }); // no arm swing
  runFrame();
  assert.ok(gl.actions.includes("MX_Keeper_Throw"), "throw");
  assert.ok(gl.actions.includes("MX_Hit_Legs"), "spin-out");
  assert.ok(gl.actions.includes("MX_Spin_Move"), "trick");
  for (const [name, tracks] of Object.entries(gl.clipTracks)) {
    assert.ok(tracks.length > 0 && tracks.every((t) => /upper_arm|head/.test(t)), `${name}: ${tracks.join(",")}`);
  }
  scr.unmount();
});

test("finish holds: 1st celebrates, last is defeated (from the state, no event needed)", async () => {
  const st = state(1, 3);
  st.karts[0] = kart("k0", 0, { finished: true, pos: 1 });
  st.karts[2] = kart("k2", 2, { finished: true, pos: 3 });
  const scr = await boot(st);
  gl.actions.length = 0;
  runFrame();
  assert.deepEqual([...new Set(gl.actions.filter((n) => n.startsWith("CEL_")))], ["CEL_snaps"], "1st (snaps) plays its own clip, nobody else does: " + gl.actions.join());
  assert.ok(gl.actions.includes("MX_Defeated"), gl.actions.join());
  scr.unmount();
});

test("celebrate clips are built once per driver character (memoised) however many karts share it", async () => {
  gl.made.length = 0;
  const scr = await boot(state(1, 8)); runFrame(); await tick(); runFrame(); // eight karts, six characters: snaps and dart appear twice
  for (const n of ["snaps", "dart", "riot", "ringo", "silk", "christy"]) assert.ok(gl.made.filter((m) => m === "CEL_" + n).length <= 1, n + " built more than once: " + gl.made.join());
  assert.ok(gl.made.filter((m) => m.startsWith("CEL_")).length >= 1, "some celebrate clip was built: " + gl.made.join() + " " + gl.actions.length);
  scr.unmount();
});

test("celebrate.glb failing to load warns once, the drivers fall back to MX_Cheer", async () => {
  gl.failCel = true;
  const warns = /** @type {string[]} */ ([]); const w = console.warn; console.warn = (...a) => { warns.push(a.join(" ")); };
  try {
    const st = state(1, 3);
    st.karts[0] = kart("k0", 0, { finished: true, pos: 1 });
    const scr = await boot(st);
    gl.actions.length = 0; runFrame();
    assert.ok(gl.actions.includes("MX_Cheer") && !gl.actions.some((n) => n.startsWith("CEL_")), gl.actions.join());
    scr.unmount();
  } finally { console.warn = w; gl.failCel = false; }
  assert.equal(warns.filter((m) => /celebrate.glb/.test(m)).length, 1, warns.join(" | "));
});

test("podium phase: one viewport, the top three on their steps with their own celebrations, caption over it", async () => {
  const st = state(2, 6, { phase: "podium", podiumLeft: 9, tally: { k2: 1 } });
  st.karts.forEach((k, i) => { k.finished = true; k.pos = i + 1; });
  st.karts.reverse(); // seats are not in finishing order
  st.results = st.karts.map((k) => ({ id: k.id, name: `N${k.id}`, color: "#abc", driver: k.driver, human: k.human, pos: k.pos, time: 60 + k.pos, bestLap: 20 }));
  const scr = await boot(state(2, 6, { phase: "race" }));
  scr.render(st); scr.render(st);
  gl.actions.length = 0; reset();
  runFrame();
  assert.equal(gl.rendered, 1, "a single viewport");
  assert.equal(/** @type {any} */ (globalThis).__racer3d.viewports, 1);
  assert.ok(texts.includes("PODIUM"), texts.join("|"));
  assert.ok(texts.includes("1  Nk0") && texts.includes("2  Nk1") && texts.includes("3  Nk2"), "caption lists the top three");
  assert.deepEqual([...new Set(gl.actions.filter((n) => n.startsWith("CEL_")))].sort(), ["CEL_dart", "CEL_riot", "CEL_snaps"], "the top three (snaps, dart, riot) each play their own clip: " + gl.actions.join());
  assert.ok(!gl.actions.includes("MX_Victory"), "the podium plays the personal clip, not the shared victory");
  assert.ok(!texts.includes("RESULTS"), "the table does not cover the podium");
  scr.render(state(2, 6, { phase: "race" })); scr.render(state(2, 6, { phase: "race" })); reset(); runFrame();
  assert.equal(gl.rendered, 2, "back to split screen");
  scr.unmount();
});

test("photo finish: two finishes within 0.1 s show the replay panel for about 1.5 s, then it goes", async () => {
  /** @param {number} t */
  const raceAt = (t) => {
    const st = state(1, 3, { raceTime: t });
    const at = (/** @type {number} */ s, /** @type {number} */ lat) => pointAt(track, (s + track.length) % track.length, lat);
    st.karts[0] = { ...kart("k0", 0), ...at(-30 * (10 - t), -2) };
    st.karts[1] = { ...kart("k1", 1), ...at(-30 * (10 - t) - 1, 2) };
    return st;
  };
  const scr = await boot(raceAt(9.2));
  for (let t = 9.2; t <= 10.0001; t += 1 / 30) scr.render(raceAt(t));
  scr.onEvent({ t: "finish", id: "k0", lap: 3, time: 10.0 });
  scr.onEvent({ t: "finish", id: "k1", lap: 3, time: 10.04 });
  reset(); runFrame();
  assert.ok(texts.includes("PHOTO FINISH"), texts.join("|"));
  scr.unmount();
  // no second panel for a later, wider finish
  const scr2 = await boot(raceAt(9.2));
  for (let t = 9.2; t <= 10.0001; t += 1 / 30) scr2.render(raceAt(t));
  scr2.onEvent({ t: "finish", id: "k0", lap: 3, time: 10.0 });
  scr2.onEvent({ t: "finish", id: "k1", lap: 3, time: 10.4 });
  reset(); runFrame();
  assert.ok(!texts.includes("PHOTO FINISH"));
  scr2.unmount();
});

test("stingers: the countdown and podium clips play on the phase change; reduced motion plays none; unmount removes the videos", async () => {
  videos.plays.length = 0;
  const scr = await boot(state(1, 3, { phase: "pick" }));
  videos.plays.length = 0;
  scr.render(state(1, 3, { phase: "countdown", countdown: 2.9 }));
  assert.ok(videos.plays.some((u) => u.endsWith("fx/countdown.webm")), videos.plays.join());
  scr.onEvent({ t: "lap", id: "k0", lap: 2, time: 20 });
  assert.ok(videos.plays.some((u) => u.endsWith("fx/finallap.webm")), "final lap");
  scr.render(state(1, 3, { phase: "race" }));
  scr.onEvent({ t: "finish", id: "k0", lap: 3, time: 60 });
  assert.ok(videos.plays.some((u) => u.endsWith("fx/finish.webm")), "finish");
  scr.render(state(1, 3, { phase: "podium" }));
  assert.ok(videos.plays.some((u) => u.endsWith("fx/podium.webm")), "podium");
  const removed = videos.removed;
  scr.unmount();
  assert.ok(videos.removed > removed, "videos are removed on unmount");
  // reduced motion
  /** @type {any} */ (globalThis).matchMedia = () => ({ matches: true });
  try {
    const calm = await boot(state(1, 3, { phase: "pick" }));
    videos.plays.length = 0;
    calm.render(state(1, 3, { phase: "countdown", countdown: 2.9 }));
    calm.onEvent({ t: "finish", id: "k0", lap: 3, time: 60 });
    assert.deepEqual(videos.plays, []);
    calm.unmount();
  } finally { delete /** @type {any} */ (globalThis).matchMedia; }
});

test("countdown: the HUD digit is drawn only when the countdown clip is not playing; stale clips are cleared on phase changes", async () => {
  const first = videos.all.length;
  const scr = await boot(state(1, 3, { phase: "pick" }));
  scr.render(state(1, 3, { phase: "countdown", countdown: 2.9 }));
  reset(); runFrame();
  assert.ok(!texts.includes("3"), "clip shows the digit; no doubled HUD digit");
  const finish = () => scr.onEvent({ t: "finish", id: "k0", lap: 3, time: 60 });
  scr.render(state(1, 3, { phase: "race" }));
  finish(); // finish clip up during the race
  const shown = () => videos.all.slice(first).filter((v) => v.style.display === "block").map((v) => v.src.split("/").pop());
  assert.deepEqual(shown(), ["finish.webm"]);
  scr.render(state(1, 3, { phase: "pick" })); // no cue for pick
  assert.deepEqual(shown(), [], "nothing leaks into pick");
  scr.unmount();
  // no clip (reduced motion): the fallback digit is drawn
  /** @type {any} */ (globalThis).matchMedia = () => ({ matches: true });
  try {
    const calm = await boot(state(1, 3, { phase: "pick" }));
    calm.render(state(1, 3, { phase: "countdown", countdown: 2.9 }));
    reset(); runFrame();
    assert.ok(texts.includes("3"), "fallback digit when no clip plays");
    calm.unmount();
  } finally { delete /** @type {any} */ (globalThis).matchMedia; }
});

test("a clip that cannot play never breaks the screen", async () => {
  const warn = console.warn; console.warn = () => {};
  const orig = globalThis.document.createElement;
  try {
    /** @type {any} */ (globalThis.document).createElement = (/** @type {string} */ tag) => { const v = orig(tag); if (tag === "video") v.play = () => Promise.reject(new Error("blocked")); return v; };
    const scr = await boot(state(1, 3, { phase: "pick" }));
    scr.render(state(1, 3, { phase: "countdown", countdown: 2.9 }));
    runFrame(); await tick();
    scr.unmount();
  } finally { /** @type {any} */ (globalThis.document).createElement = orig; console.warn = warn; }
});

// ---- review fixes ----

test("a renderer error gives up on 3D once (one warn, the message) and the rAF loop keeps running", async () => {
  const warns = /** @type {unknown[][]} */ ([]);
  const warn = console.warn; console.warn = (...a) => { warns.push(a); };
  try {
    const scr = await boot(state(1));
    gl.failRender = true;
    assert.doesNotThrow(() => runFrame());
    gl.failRender = false;
    assert.equal(frames.size, 1, "the next frame is still scheduled");
    texts.length = 0; runFrame(); runFrame();
    assert.ok(texts.includes("3D not available on this device"));
    assert.equal(warns.length, 1);
    scr.unmount();
  } finally { gl.failRender = false; console.warn = warn; }
});

test("an actor is rebuilt when its driver changes, a filler id is reused with a new driver, or the track palette flips", async () => {
  const scr = await boot(state(1, 3));
  runFrame(); // actors exist
  const same = () => { const n = gl.clones; runFrame(); return gl.clones - n; };
  assert.equal(same(), 0, "steady state builds nothing");
  const s2 = state(1, 3); s2.karts[0].driver = s2.karts[0].driver === "snaps" ? "dart" : "snaps";
  scr.render(s2); scr.render(s2);
  assert.equal(same(), 2, "one kart rebuilt (body + driver) after a driver switch");
  const s3 = state(1, 3); s3.karts[1].color = "#00ff88"; s3.karts[1].human = true; s3.karts[1].driver = s2.karts[1].driver;
  scr.render(s3); scr.render(s3);
  assert.equal(same(), 4, "kart 0 flips back, kart 1 recolours");
  assert.equal(same(), 0);
  scr.render(state(1, 3, { trackId: "boardwalk" })); scr.render(state(1, 3, { trackId: "boardwalk" }));
  runFrame(); await tick(); runFrame(); // the day track builds (night palette flips for every actor)
  assert.ok(gl.clones > 0);
  const n = gl.clones; runFrame();
  assert.equal(gl.clones, n, "…and then it settles");
  scr.unmount();
});

test("flicking back to a track already built reuses it: no new GLB request, no rebuild", async () => {
  gl.glb = false; gl.loads.length = 0;
  const scr = await boot(state(1));
  const trackLoads = () => gl.loads.filter((u) => u.includes("/tracks/")).length;
  assert.equal(trackLoads(), 1);
  const to = async (/** @type {string} */ id) => { const st = state(1, 8, { trackId: id, phase: "pick" }); scr.render(st); scr.render(st); runFrame(); await tick(); runFrame(); };
  await to("boardwalk"); assert.equal(trackLoads(), 2);
  for (let i = 0; i < 4; i++) { await to("downtown"); await to("boardwalk"); }
  assert.equal(trackLoads(), 2, "a missing GLB (404) is remembered per track");
  assert.equal(/** @type {any} */ (globalThis).__racer3d.track, "boardwalk:procedural");
  scr.unmount();
});

test("outside the pick screen only the current track stays built; one still loading is dropped when it lands", async () => {
  gl.glb = false;
  const g = /** @type {any} */ (globalThis), tracks = () => g.__racer3d.tracks;
  const scr = await boot(state(1, 8, { phase: "pick", trackId: "downtown" }));
  const to = async (/** @type {string} */ id, /** @type {string} */ phase = "pick") => { const st = state(1, 8, { trackId: id, phase }); scr.render(st); scr.render(st); runFrame(); await tick(); runFrame(); };
  await to("boardwalk"); await to("sprint");
  assert.equal(tracks(), 3, "the pick screen keeps what it visited: flicking back is instant");
  await to("sprint", "countdown");
  assert.equal(tracks(), 1, "the countdown leaves only the track about to be raced");
  await to("sprint", "race"); await to("sprint", "results"); await to("sprint", "podium");
  assert.equal(tracks(), 1);
  // back to pick: other tracks are rebuilt on demand (the GLB comes from the browser's cache) and trimmed again after
  await to("downtown"); assert.equal(tracks(), 2);
  await to("sprint", "countdown"); assert.equal(tracks(), 1);
  // flick twice quickly, then start: the track that was still loading is dropped when it lands, never kept
  const pick = (/** @type {string} */ id) => { const st = state(1, 8, { trackId: id, phase: "pick" }); scr.render(st); scr.render(st); runFrame(); };
  pick("downtown"); pick("boardwalk");
  const go = state(1, 8, { trackId: "boardwalk", phase: "countdown" }); scr.render(go); scr.render(go); runFrame();
  await tick(); runFrame(); await tick(); runFrame();
  assert.equal(tracks(), 1, "only boardwalk");
  assert.equal(g.__racer3d.track, "boardwalk:procedural");
  scr.unmount();
});

test("events queued while the track loads are dropped, not replayed as one burst", async () => {
  const scr = mount(/** @type {any} */ (root));
  const st = state(1, 3);
  scr.render(st); scr.render(st);
  runFrame(); await tick(); // the renderer is up, the track is not built yet
  scr.onEvent({ t: "trick", id: "k2" });
  gl.actions.length = 0;
  runFrame(); await tick(); runFrame();
  assert.ok(!gl.actions.includes("MX_Spin_Move"), gl.actions.join());
  scr.unmount();
});

test("item boxes: a server box (z already road + 0.8) sits ~1 m up, a fallback anchor keeps its own lift", async () => {
  const { boxCentre } = await import("../screen/track3d.js");
  assert.ok(Math.abs(boxCentre(0.8, true) - 1.0) < 0.05, "road + ~1 m for a server box");
  assert.ok(boxCentre(0, false) > 1, "anchors unchanged");
});

test("?perf=1 (perf.js) wires in without breaking a frame, and without the flag nothing is created", async () => {
  const g = /** @type {any} */ (globalThis);
  const plain = await boot(state(1));
  runFrame(); await tick();
  assert.equal(g.__perf, undefined); plain.unmount();
  g.location = { search: "?look=plain&perf=1", href: "http://localhost/?look=plain&perf=1" };
  try {
    const scr = await boot(state(2));
    await tick(); // perf.js is a dynamic import
    for (let i = 0; i < 3; i++) { runFrame(); await tick(); }
    assert.ok(g.__perf?.enabled, "__perf is there");
    assert.ok(g.__perf.target?.spec.names.includes("drivers"));
    assert.deepEqual(g.__perf.target.spec.names, ["track/world", "karts", "drivers", "outlines", "fx", "other"]);
    assert.ok(g.__perf.target.spec.roots() instanceof Map);
    scr.unmount();
    assert.equal(g.__perf, undefined, "unmount removes it");
  } finally { g.location = PLAIN; }
});

test("crew v2 (docs/36): Snaps loads from crew3d_v2/, and from crew3d/ with one warning a skin when that fails; a loader told no crew asks for no v2 file", async (t) => {
  const { loadKartAssets } = await import("../screen/karts3d.js");
  const warn = t.mock.method(console, "warn", () => {});
  const snaps = () => gl.loads.filter((u) => u.endsWith("snaps_skin.glb"));
  gl.loads.length = 0; await loadKartAssets("file:///x/");
  assert.deepEqual(snaps(), ["file:///x/crew3d/snaps_skin.glb"]);
  gl.loads.length = 0; await loadKartAssets("file:///x/", "v2");
  assert.deepEqual(snaps(), ["file:///x/crew3d_v2/snaps_skin.glb"]);
  assert.equal(warn.mock.callCount(), 0);
  gl.loads.length = 0; gl.failV2 = true;
  try { assert.ok((await loadKartAssets("file:///x/", "v2")).skins.snaps); } finally { gl.failV2 = false; }
  assert.deepEqual(snaps(), ["file:///x/crew3d_v2/snaps_skin.glb", "file:///x/crew3d/snaps_skin.glb"]);
  assert.equal(warn.mock.callCount(), CREW_V2.length);
});

test("unmount drops the WebGL context on purpose: no 'context lost' warning", async () => {
  const warn = console.warn; let n = 0; console.warn = () => { n++; };
  try {
    const scr = await boot(state(1));
    const lost = listeners.webglcontextlost;
    scr.unmount();
    lost({ preventDefault() {} }); // the browser sends it a moment after forceContextLoss()
    assert.equal(n, 0);
  } finally { console.warn = warn; }
});
