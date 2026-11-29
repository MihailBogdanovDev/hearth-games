// Smoke test of the Couch Cup big screen with stub canvas / document / rAF globals and a stand-in 3D renderer (no DOM or
// WebGL in node): every phase on the old 1600×1000 and the new 1100×700 court, the HUD pieces, synthetic trick events and
// the "3D not available" message. A frame that throws is caught by the renderer and logged, so console.error fails the test.
import { test } from "node:test";
import assert from "node:assert/strict";

const calls = { text: /** @type {string[]} */ ([]), fills: 0, pattern: 0, composite: /** @type {string[]} */ ([]), images: /** @type {string[]} */ ([]) };
const grad = () => ({ addColorStop() {} });
const ctx = new Proxy({}, {
  get: (t, k) => {
    if (k in t) return t[k];
    if (k === "measureText") return (s) => ({ width: String(s).length * 10 });
    if (k === "createLinearGradient" || k === "createRadialGradient") return grad;
    if (k === "createPattern") return () => { calls.pattern++; return {}; };
    if (k === "getImageData") return (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
    return (...a) => {
      if (k === "fillText" || k === "strokeText") calls.text.push(String(a[0]));
      if (k === "fill") calls.fills++;
      if (k === "drawImage" && a[0] && a[0]._s) calls.images.push(String(a[0]._s));
      return a;
    };
  },
  set: (t, k, v) => { t[k] = v; if (k === "globalCompositeOperation") calls.composite.push(v); return true; },
});
const frames = new Map();
let nextId = 1;
class FakeImage { constructor() { this.complete = false; this.naturalWidth = 0; } set src(v) { this._s = v; } }
Object.assign(globalThis, {
  devicePixelRatio: 1,
  Image: FakeImage,
  requestAnimationFrame: (f) => { frames.set(nextId, f); return nextId++; },
  cancelAnimationFrame: (id) => frames.delete(id),
  document: { createElement: () => ({ style: {}, width: 0, height: 0, getContext: () => ctx, canPlayType: () => "", addEventListener() {}, load() {} }) },
});
let reduce = false;
globalThis.matchMedia = () => ({ matches: reduce });
const errors = [];
console.error = (...a) => errors.push(a.join(" "));
const { mount } = await import("../screen/index.js");
const { WAIT_MS } = await import("../screen/pace.js");

/** @type {any[]} */ const r3calls = [];
/** A 3D renderer that only projects (a plain oblique view of the court), so the HUD, popups and minimap have somewhere to draw. */
const fake3d = async () => ({
  ok: true, show() {}, resize() {}, look() {}, onState() {}, onEvent() {}, dispose() { r3calls.push("dispose"); },
  frame(f) { r3calls.push(f.rp ? "replay" : "frame"); },
  project: (x, y, z = 0) => ({ x: 200 + x * 0.9, y: 700 - y * 0.5 - z * 0.6, d: 1, s: 0.9 }),
  visibleX: () => [150, 900],
});
const tick = () => new Promise((r) => setImmediate(r));
/** Mount with the stand-in renderer and let it finish loading. */
async function mounted(make = fake3d) {
  const scr = mount(/** @type {any} */ (root), { createNeon3d: make });
  scr.render(state("pick")); runFrames(1); await tick();
  return scr;
}

const root = { innerHTML: "", appendChild() {}, getBoundingClientRect: () => ({ width: 1440, height: 900 }) };
const runFrames = (n) => { for (let i = 0; i < n; i++) { const [[id, f]] = [...frames]; frames.delete(id); f(); } };

const pitch = (w, h) => ({ w, h, goal: 200, depth: 50 });
const state = (phase, p = pitch(1100, 700), extra = {}) => ({
  phase, pitch: p, clock: 83, pickLeft: 5, golden: false, score: { red: 1, blue: 2 }, bots: [{ name: "Bot", side: "red" }],
  ball: { x: p.w * 0.9, y: p.h / 2, z: 0, vx: 200, vy: 0, owner: null },
  players: [
    { id: "a", name: "Ann\u0000<b>very long name here", side: "red", x: p.w * 0.4, y: p.h * 0.4, fx: 1, fy: 0, color: "#ff0", ai: false, number: 7, ready: true, charge: 0.5 },
    { id: "b", name: "Bo", side: "blue", x: p.w * 0.6, y: p.h * 0.6, fx: -1, fy: 0, color: "#0ff", ai: true, number: 9 },
  ],
  keepers: [{ team: "red", x: 20, y: p.h / 2, holding: false }, { team: "blue", x: p.w - 20, y: p.h / 2 }],
  lastGoal: { team: "red", scorer: "a" }, result: { winner: "blue", red: 1, blue: 2 }, ...extra,
});

test("mounts and renders every phase on a 1100×700 cage and a 1600×1000 pitch without throwing", async () => {
  const scr = await mounted();
  for (const p of [pitch(1100, 700), pitch(1600, 1000)]) {
    for (const phase of ["pick", "kickoff", "play", "golden", "celebrate", "replay", "fulltime"]) {
      scr.render(state(phase, p)); scr.render(state(phase, p));
      calls.fills = 0;
      runFrames(3);
      assert.ok(calls.fills > 0, `${phase}: ${calls.fills} fills`);
    }
  }
  assert.deepEqual(errors, []);
  scr.unmount();
});

test("HUD: RED/BLUE team names, style bars only with state.style, Gamebreaker banner", async () => {
  const scr = await mounted();
  calls.text.length = 0;
  scr.render(state("play")); scr.render(state("play")); runFrames(2);
  const txt = () => calls.text.join(" | ");
  assert.match(txt(), /RED 1/); assert.match(txt(), /2 BLUE/);
  assert.doesNotMatch(txt(), /STYLE/, "no style in state: no meter bars");
  assert.doesNotMatch(txt(), /<b>very long name/, "names are capped and control-stripped");
  calls.text.length = 0; calls.composite.length = 0;
  const s = state("play", pitch(1100, 700), { style: { red: { meter: 40 }, blue: { meter: 100 } }, gamebreaker: { team: "blue", left: 6.5 } });
  scr.render(s); scr.render(s); runFrames(2);
  assert.match(txt(), /STYLE/); assert.match(txt(), /GAMEBREAKER\s+6\.5s/);
  assert.deepEqual(errors, []);
  scr.unmount();
});

test("synthetic trick events draw pop-ups and survive missing fields; reduced motion survives", async () => {
  const scr = await mounted();
  const s = state("play", pitch(1100, 700), { style: { red: { meter: 10, bank: 40 } } });
  scr.render(s); scr.render(s); runFrames(1);
  calls.text.length = 0;
  for (const e of [{ t: "trick", kind: "panna", ok: true, by: "a" }, { t: "skinned", on: "b" }, { t: "trick", kind: "rainbow", ok: true },
    { t: "wallpass", x: 100, y: 100 }, { t: "style", team: "red", add: 8 }, { t: "goal", team: "red" }, { t: "trick" }, {}, null, 5]) scr.onEvent(e);
  runFrames(2);
  const txt = calls.text.join(" | ");
  for (const w of ["PANNA! +20", "SKINNED!", "RAINBOW +15", "WALL PASS", "+8 STYLE", "STYLE +40"]) assert.ok(txt.includes(w), w);
  reduce = true;
  scr.onEvent({ t: "trick", kind: "panna", ok: true });
  runFrames(2);
  reduce = false;
  assert.deepEqual(errors, []);
  scr.unmount();
});

test("team pick: roster, countdown, READY hint and the Classic / Street Events mode line; no look or arena choice any more", async () => {
  const scr = await mounted();
  calls.text.length = 0;
  const s = state("pick"); scr.render(s); scr.render(s); runFrames(3);
  const txt = calls.text.join(" | ");
  assert.match(txt, /PICK YOUR TEAM/); assert.match(txt, /stick ◀ RED/); assert.match(txt, /tap any other button when ready/);
  assert.doesNotMatch(txt, /look|arena|NIGHT CREW|NEON|L1|TACKLE/i);
  assert.match(txt, /CLASSIC/); assert.match(txt, /STREET EVENTS/); assert.match(txt, /press TRICK on a phone to change the mode/);
  assert.deepEqual(errors, []);
  scr.unmount();
});

test("no 3D (WebGL or assets fail): says so instead of drawing anything else", async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    const scr = await mounted(async () => { throw new Error("no webgl"); });
    calls.text.length = 0;
    for (const phase of ["pick", "play", "replay", "fulltime"]) { const s = state(phase); scr.render(s); scr.render(s); runFrames(2); }
    const txt = calls.text.join(" | ");
    assert.match(txt, /3D not available on this device/);
    assert.doesNotMatch(txt, /RED 1|GAMEBREAKER|FULL TIME/);
    assert.deepEqual(errors, []);
    scr.unmount();
  } finally { console.warn = warn; }
});

test("the world is drawn by the 3D renderer every frame; unmount disposes it", async () => {
  r3calls.length = 0;
  const scr = await mounted();
  const s = state("play"); scr.render(s); scr.render(s); runFrames(3);
  assert.ok(r3calls.includes("frame"));
  scr.unmount();
  assert.ok(r3calls.includes("dispose"));
});

test("pacing (task 17): while the renderer says the GPU is behind, the frame first waits WAIT_MS on the clock, then draws the 3D frame and the HUD as usual", async () => {
  let clock = 1000, behind = false, asked = 0, askedAt = 0;
  /** @type {number[]} */ const drawnAt = [];
  const real = Object.getOwnPropertyDescriptor(globalThis, "performance");
  Object.defineProperty(globalThis, "performance", { value: { now: () => (clock += 0.001) }, configurable: true }); // every read moves the clock a microsecond
  /** @type {any} */ let scr = null;
  try {
    scr = await mounted(async () => ({ ...(await fake3d()), gpuBehind: (/** @type {number} */ t) => { assert.equal(typeof t, "number"); asked++; askedAt = clock; return behind; }, frame() { drawnAt.push(clock); } }));
    const s = state("play"); scr.render(s); scr.render(s);
    const frameMs = () => { const t0 = clock; runFrames(1); return clock - t0; };
    const free = frameMs();
    assert.ok(free < WAIT_MS, `not behind: no wait (${free} ms)`);
    behind = true;
    const text0 = calls.text.length, n0 = drawnAt.length;
    const waited = frameMs();
    assert.ok(waited >= WAIT_MS, `behind: the frame waits ${WAIT_MS} ms (${waited})`);
    assert.equal(drawnAt.length, n0 + 1, "and still draws the 3D frame");
    assert.ok(drawnAt[n0] - askedAt >= WAIT_MS, `the wait comes before the draw, not after it (${drawnAt[n0] - askedAt} ms between)`);
    assert.ok(calls.text.length > text0, "and the HUD");
    assert.ok(asked >= 1, "the loop asks the renderer");
    assert.deepEqual(errors, []);
  } finally { scr?.unmount(); if (real) Object.defineProperty(globalThis, "performance", real); }
});

test("goal sequence: celebration with the SIUU prompt, then the replay twice (broadcast, then the low cam) with the REPLAY bug and slow-mo", async () => {
  let fake = 1000;
  const real = Object.getOwnPropertyDescriptor(globalThis, "performance");
  Object.defineProperty(globalThis, "performance", { value: { now: () => fake }, configurable: true });
  const step = (n, ms = 100) => { for (let i = 0; i < n; i++) { fake += ms; runFrames(1); } };
  try {
    const scr = await mounted();
    const p = pitch(1100, 700);
    const at = (phase, x, extra = {}) => state(phase, p, { ball: { x, y: 350, z: 0, vx: 600, vy: 0, owner: null }, ...extra });
    for (let i = 0; i < 40; i++) { scr.render(at("play", 900 + i * 6)); step(1, 33); } // the run-up fills the buffer
    scr.onEvent({ t: "goal", team: "red", style: 0 });
    const net = at("celebrate", 1140, { celebrate: { by: "a", team: "red", siuu: false } });
    scr.render(net); scr.render(net);
    calls.text.length = 0;
    step(5);
    let txt = calls.text.join(" | ");
    assert.match(txt, /DOUBLE-TAP PASS: SIUU!/);
    assert.doesNotMatch(txt, /REPLAY/);
    scr.onEvent({ t: "siuu", by: "a" });
    calls.text.length = 0; step(2);
    assert.match(calls.text.join(" | "), /SIUUU!/);
    step(20); // the pile has formed
    const rep = at("replay", 1140);
    scr.render(rep); scr.render(rep);
    calls.text.length = 0; calls.composite.length = 0;
    step(3);
    txt = calls.text.join(" | ");
    assert.match(txt, /REPLAY/); assert.match(txt, /BROADCAST · 1\/2/);
    step(15); // 1.5 s in: the slow-mo stretch
    assert.match(calls.text.join(" | "), /SLOW-MO 0\.4x/);
    calls.text.length = 0;
    step(25); // 4 s in: second pass
    assert.match(calls.text.join(" | "), /LOW CAM · 2\/2/);
    step(40); // past the end: holds the last frame, still draws
    reduce = true;
    scr.render(at("kickoff", 550));
    for (let i = 0; i < 40; i++) { scr.render(at("play", 900 + i * 6)); step(1, 33); }
    scr.render(net); scr.render(net); scr.render(rep); scr.render(rep);
    calls.text.length = 0; step(3);
    assert.match(calls.text.join(" | "), /REPLAY/);
    assert.doesNotMatch(calls.text.join(" | "), /LOW CAM/, "reduced motion: a single plain pass");
    reduce = false;
    scr.render(at("kickoff", 550)); scr.render(rep); step(2); // no clip any more: the live state draws, nothing throws
    assert.deepEqual(errors, []);
    scr.unmount();
  } finally { if (real) Object.defineProperty(globalThis, "performance", real); }
});

test("unmount cancels the loop", async () => {
  const scr = await mounted();
  scr.unmount();
  assert.equal(frames.size, 0);
});

test("the real neon3d without WebGL (node): one warning, no errors, the unavailable message", async () => {
  const warns = [];
  const warn = console.warn; console.warn = (...a) => warns.push(a.join(" "));
  try {
    const scr = mount(/** @type {any} */ (root)); // no stand-in: the lazy import runs and the fake canvas has no GL
    calls.text.length = 0;
    for (let i = 0; i < 4; i++) { scr.render(state("play")); runFrames(2); }
    await new Promise((r) => setTimeout(r, 400)); // the lazy import settles and fails
    for (let i = 0; i < 4; i++) { scr.render(state("play")); runFrames(2); }
    assert.equal(warns.filter((w) => /Neon 3D unavailable/.test(w)).length, 1, warns.join("\n"));
    assert.ok(calls.text.some((t) => /3D not available on this device/.test(t)));
    scr.unmount();
  } finally { console.warn = warn; }
  assert.deepEqual(errors, []);
});

// ---- Street Events HUD (events.js) ----
test("street: the pick screen shows the mode and its explainer; events get a 3-2-1 banner, then a plate with the time left", async () => {
  const scr = await mounted();
  const text = (s) => { calls.text.length = 0; scr.render(s); scr.render(s); runFrames(3); return calls.text.join(" | "); };
  assert.match(text(state("pick", pitch(1100, 700), { mode: "street" })), /Every ~45 s an EVENT hits the arena/);
  assert.match(text(state("play", pitch(1100, 700), { mode: "street" })), /STREET EVENTS/);
  const warn = text(state("play", pitch(1100, 700), { mode: "street", ev: { kind: "meteor", stage: "warn", left: 2.2, dur: 3 } }));
  assert.match(warn, /METEOR SHOWER!/); assert.match(warn, /\| 3 \|/); assert.match(warn, /Watch the rings/);
  assert.match(text(state("play", pitch(1100, 700), { mode: "street", ev: { kind: "biggoal", stage: "live", left: 11.2, dur: 20, gw: 1.6, gh: 1.3 } })), /BIG GOALS {2}12s/);
  assert.doesNotMatch(text(state("play", pitch(1100, 700), { mode: "classic" })), /STREET EVENTS|BLACKOUT|METEOR/);
  assert.doesNotMatch(text(state("replay", pitch(1100, 700), { mode: "street", ev: { kind: "biggoal", stage: "live", left: 9, dur: 20 } })), /BIG GOALS/, "no plate over a replay");
  scr.render(state("play", pitch(1100, 700), { mode: "street", ev: { kind: "meteor", stage: "live", left: 6, dur: 12, m: [{ x: 500, y: 300, t: 1.1 }] } }));
  scr.onEvent({ t: "meteor", x: 500, y: 300, hit: [], ball: false }); scr.onEvent({ t: "event", kind: "blackout", stage: "warn" }); runFrames(2);
  assert.deepEqual(errors, []);
  scr.unmount();
});

test("the screen asks the renderer for Comic by default and not with ?look=plain", async () => {
  const g = /** @type {any} */ (globalThis), was = g.location;
  try {
    for (const [search, want] of [["", true], ["?look=comic", true], ["?look=plain", false]]) {
      g.location = { search };
      /** @type {any} */ let got = null;
      const scr = await mounted(async (_root, _dims, opts) => { got = opts; return fake3d(); });
      assert.equal(got?.comic, want, `"${search}"`);
      scr.unmount();
    }
  } finally { g.location = was; }
});
