// The big screen (docs/41 §7): what the HUD says and where it may draw, and the screen itself on the real vendored three.js
// over a stand-in WebGL context (fake-gl.js): one view per person, nothing over the road, memory given back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { installDom, collect, loseContext } from "./fake-gl.js";
import { hudFor, noteTrapSet, drawHud, drawResults, drawReady } from "../screen/hud.js";
import { viewportPlan } from "../screen/layout3d.js";

const FORKS = Array.from({ length: 5 }, () => ({ left: "sewer", right: "roofs" }));
/** @param {string} id @param {any} [o] */
const kart = (id, o = {}) => ({ id, name: id, color: "#e8663a", driver: "snaps", human: true, x: 100, y: 0, z: 0, h: 0, v: 20, steer: 0, bank: 0, pitch: 0,
  air: false, vz: 0, drift: 0, driftTier: 0, boost: 0, spin: 0, ghost: false, leg: 0, side: 0, s: 100, toFork: 200, pos: 1, finished: false, time: null, caught: false, ...o });
const trap = (o = {}) => ({ phase: "idle", trapper: null, clue: 0, debris: 0, side: 0, ...o });
/** @param {any} [o] */
const state = (o = {}) => ({ phase: "race", countdown: 0, raceTime: 12, endsIn: null, forks: FORKS, traps: FORKS.map(() => trap()), karts: [kart("Ana"), kart("Bo", { pos: 2 })],
  ready: {}, tally: {}, results: [], players: [], ...o });
const withTrap = (/** @type {any} */ t, /** @type {any} */ o = {}) => state({ traps: [trap(t), ...FORKS.slice(1).map(() => trap())], ...o });

test("signs show from 260 m, with both road names and whose home each is", () => {
  assert.deepEqual(hudFor(state(), "Ana").signs, { left: { name: "SEWER", home: "snaps" }, right: { name: "ROOFTOPS", home: "dart" } });
  assert.equal(hudFor(state({ karts: [kart("Ana", { toFork: 300 })] }), "Ana").signs, null);
  // the leader is within 260 m (the job is out): the signs are up in every view (docs/41 §3)
  assert.ok(hudFor(withTrap({ phase: "choosing", trapper: "Bo" }, { karts: [kart("Ana", { toFork: 300 })] }), "Ana").signs);
  assert.equal(hudFor(state({ karts: [kart("Ana", { leg: 1, side: 1, toFork: null })] }), "Ana").signs, null);
  assert.equal(hudFor(state({ phase: "results" }), "Ana").signs, null);
});

test("messages: one at a time, and never the side", () => {
  const players = [{ id: "Ana", trap: "" }, { id: "Bo", trap: "YOU'RE LAST! ◀ SEWER or ROOFTOPS ▶" }];
  const choosing = withTrap({ phase: "choosing", trapper: "Bo" }, { players });
  assert.equal(hudFor(choosing, "Ana").message, "Bo is setting a trap");
  assert.equal(hudFor(choosing, "Bo").message, JOB);
  const armed = withTrap({ phase: "armed", trapper: "Bo", clue: -1 });
  assert.equal(hudFor(armed, "Ana").message, "ONE ROAD IS TRAPPED");
  assert.equal(hudFor(armed, "Bo").message, "ONE ROAD IS TRAPPED");
  assert.deepEqual(hudFor(armed, "Ana"), hudFor(withTrap({ phase: "armed", trapper: "Bo", clue: 1 }), "Ana"), "the HUD does not depend on the side");
  const onFork = { ...choosing, karts: [kart("Ana", { leg: 1, side: 1, toFork: null }), kart("Bo", { leg: 1, side: -1, toFork: null })] };
  assert.equal(hudFor(onFork, "Ana").message, null, "only the one with the job is told on a fork road");
  assert.equal(hudFor(onFork, "Bo").message, JOB);
  assert.equal(hudFor(state({ karts: [kart("Ana", { finished: true, time: 100 })], endsIn: 9 }), "Ana").message, null);
  assert.equal(hudFor(state({ endsIn: 8.2 }), "Ana").timer, "9 s to finish");
  assert.equal(hudFor(state({ raceTime: 0.5 }), "Ana").message, "GO!");
});

const JOB = "YOU'RE LAST! TRAP ONE ON YOUR PHONE";

test("the job is told at once on any road, then TRAP SET for 2 s, and never the side", () => {
  const phone = (/** @type {string} */ text) => [{ id: "Ana", trap: "" }, { id: "Bo", trap: text }];
  for (const leg of [0, 1]) {
    const karts = [kart("Bo", { leg, side: leg, toFork: leg ? null : 200, pos: 2 })];
    const at = (/** @type {number} */ raceTime, /** @type {string} */ text, /** @type {any} */ t = {}) => withTrap({ phase: "choosing", trapper: "Bo", ...t }, { karts, raceTime, players: phone(text), endsIn: 9 });
    /** @type {Map<string, number>} */ const setAt = new Map();
    const job = at(30, "YOU'RE LAST! ◀ SEWER or ROOFTOPS ▶"), set = at(31, "TRAP SET");
    assert.equal(hudFor(job, "Bo").message, JOB);
    noteTrapSet(setAt, job, set);
    noteTrapSet(setAt, set, at(32, "TRAP SET"));
    for (const t of [31, 32.9]) assert.equal(hudFor(at(t, "TRAP SET"), "Bo", setAt.get("Bo")).message, "TRAP SET", `leg ${leg} at ${t}`);
    // afterwards their own choosing trap says nothing more: no "Bo is setting a trap" to Bo
    assert.equal(hudFor(at(33.1, "TRAP SET"), "Bo", setAt.get("Bo")).message, null);
    for (const clue of [1, -1]) assert.equal(hudFor(at(33.1, "TRAP SET", { phase: "armed", clue }), "Bo", setAt.get("Bo")).message, leg ? null : "ONE ROAD IS TRAPPED");
    noteTrapSet(setAt, set, { ...set, phase: "results" });
    assert.equal(setAt.size, 0);
  }
});

const SEWER = { name: "SEWER", home: "snaps" }, ROOFS = { name: "ROOFTOPS", home: "dart" };
/** Bo has the job for fork 2 (roads the other way round) while the karts are anywhere before it. */
const jobAt2 = (/** @type {any} */ bo, side = 0, o = {}) => state({
  forks: FORKS.map((f, i) => (i === 1 ? { left: "roofs", right: "sewer" } : f)),
  traps: [trap({ phase: "armed", trapper: "Bo", clue: side }), trap({ phase: "choosing", trapper: "Bo", side }), ...FORKS.slice(2).map(() => trap())],
  karts: [kart("Ana", { leg: 2, toFork: 250 }), kart("Bo", { pos: 2, ...bo })],
  players: [{ id: "Ana", trap: "" }, { id: "Bo", trap: "YOU'RE LAST! ◀ ROOFTOPS or SEWER ▶" }], ...o });

test("choosing a trap: the trapper sees the signs of the fork they are trapping, on whatever road they are", () => {
  // on the previous fork road, where there are no signs otherwise
  const onFork = jobAt2({ leg: 1, side: 1, toFork: null });
  assert.deepEqual(hudFor(onFork, "Bo").signs, { left: ROOFS, right: SEWER });
  assert.equal(hudFor(onFork, "Bo").message, JOB);
  // on the shared road before their own fork 1, which has the roads the other way round
  const behind = jobAt2({ leg: 0, toFork: 100 });
  assert.deepEqual(hudFor(behind, "Bo").signs, { left: ROOFS, right: SEWER });
  // once they have chosen (or it locked) their own fork's signs again, and TRAP SET
  const set = { ...behind, players: [{ id: "Ana", trap: "" }, { id: "Bo", trap: "TRAP SET" }] };
  assert.deepEqual(hudFor(set, "Bo", 12).signs, { left: SEWER, right: ROOFS });
  assert.equal(hudFor(set, "Bo", 12).message, "TRAP SET");
  assert.equal(hudFor({ ...onFork, players: set.players }, "Bo", 12).signs, null);
  // nobody else's view changes, and the side changes nothing
  for (const st of [onFork, behind]) assert.deepEqual(hudFor(st, "Ana"), hudFor({ ...st, players: set.players }, "Ana"));
  assert.deepEqual(hudFor(behind, "Ana").signs, { left: ROOFS, right: SEWER }, "Ana is at fork 2 herself");
  for (const side of [1, -1]) for (const id of ["Ana", "Bo"]) assert.deepEqual(hudFor(jobAt2({ leg: 1, side: 1, toFork: null }, side), id), hudFor(onFork, id));
});

/** Bo's trap caught `name` at race time 20. */
const got = (/** @type {any} */ o = {}, name = "Ana") => ({ phase: "sprung", trapper: "Bo", debris: 1, side: 1, got: { by: "Bo", id: name, name, at: 20 }, ...o });

test("a trap that works is told for 2 s: to the trapper and to the caught driver, one message at a time", () => {
  const karts = [kart("Ana", { leg: 1, side: 1, toFork: null }), kart("Bo", { leg: 0, pos: 2 }), kart("Cy", { pos: 3 })];
  const at = (/** @type {number} */ raceTime, /** @type {any} */ o = {}) => withTrap(got(), { karts, raceTime, ...o });
  for (const t of [20, 21.9]) {
    assert.equal(hudFor(at(t), "Bo").message, "YOUR TRAP GOT ANA!");
    assert.equal(hudFor(at(t), "Ana").message, "BO'S TRAP!");
    assert.ok(!hudFor(at(t), "Cy").message?.includes("TRAP!"));
  }
  assert.ok(!hudFor(at(22), "Bo").message?.includes("GOT"));
  assert.equal(hudFor(at(22), "Ana").message, null);
  // the job goes first
  const job = at(21, { players: [{ id: "Bo", trap: "YOU'RE LAST! ◀ SEWER or ROOFTOPS ▶" }] });
  job.traps[1] = trap({ phase: "choosing", trapper: "Bo" });
  assert.equal(hudFor(job, "Bo").message, JOB);
  // before TRAP SET for the next fork
  assert.equal(hudFor(at(21, { players: [{ id: "Bo", trap: "TRAP SET" }] }), "Bo", 20.5).message, "YOUR TRAP GOT ANA!");
  // a clip is nothing to tell: no `got`, no message
  assert.equal(hudFor(withTrap({ phase: "sprung", trapper: "Bo", debris: 1, side: 1, got: null }, { karts, raceTime: 20 }), "Bo").message, null);
  // two at once: each view reads one, the later of its own
  const two = at(21);
  two.traps[1] = trap(got({ trapper: "Ana", got: { by: "Ana", id: "Cy", name: "Cy", at: 20.5 } }));
  assert.equal(hudFor(two, "Ana").message, "YOUR TRAP GOT CY!");
  assert.equal(hudFor(two, "Cy").message, "ANA'S TRAP!");
  assert.equal(hudFor(two, "Bo").message, "YOUR TRAP GOT ANA!");
});

test("the trap messages: a trapper who has finished or left, a caught bot, long names", () => {
  const done = [kart("Ana", { leg: 1, side: 1, toFork: null, pos: 2 }), kart("Bo", { finished: true, time: 19 })];
  assert.equal(hudFor(withTrap(got(), { karts: done, raceTime: 21 }), "Bo").message, "YOUR TRAP GOT ANA!");
  assert.equal(hudFor(withTrap(got(), { karts: done.slice(0, 1), raceTime: 21 }), "Ana").message, "BO'S TRAP!");
  const bot = [kart("Max", { human: false }), kart("Bo", { pos: 2 })];
  assert.equal(hudFor(withTrap(got({}, "Max"), { karts: bot, raceTime: 21 }), "Bo").message, "YOUR TRAP GOT MAX!");
  const long = "abcdefghijklmnopqrstu";
  assert.equal(hudFor(withTrap(got({}, long), { karts: bot, raceTime: 21 }), "Bo").message, "YOUR TRAP GOT ABCDEFGHIJKLMNOP!");
});

test("one kart left: the closed traps put no signs up early", () => {
  const gone = FORKS.map(() => trap({ phase: "gone" }));
  assert.equal(hudFor(state({ traps: gone, karts: [kart("Ana", { toFork: 500 })] }), "Ana").signs, null);
  assert.ok(hudFor(state({ traps: gone, karts: [kart("Ana", { toFork: 250 })] }), "Ana").signs);
});

/** A 2D context that records every area it paints. */
function recorder() {
  /** @type {{ x0: number, y0: number, x1: number, y1: number }[]} */ const boxes = [];
  /** @type {string[]} */ const texts = [];
  /** @type {Record<string, number>} */ const size = {};
  const add = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w = 0, /** @type {number} */ h = 0) => boxes.push({ x0: x, y0: y, x1: x + w, y1: y + h });
  const own = /** @type {Record<string, any>} */ ({
    fillRect: add, strokeRect: add, moveTo: add, lineTo: add,
    drawImage: (/** @type {any} */ _i, /** @type {number[]} */ ...a) => add(a[a.length - 4], a[a.length - 3], a[a.length - 2], a[a.length - 1]),
    arc: (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r) => add(x - r, y - r, 2 * r, 2 * r),
    fillText: (/** @type {string} */ s, /** @type {number} */ x, /** @type {number} */ y) => { texts.push(String(s)); size[s] = Number(/(\d+)px/.exec(g.font)?.[1]); add(x, y); },
    measureText: (/** @type {string} */ s) => ({ width: String(s).length * 8 }),
  });
  const g = /** @type {any} */ (new Proxy({}, { get: (t, k) => (k in t ? /** @type {any} */ (t)[k] : k in own ? own[/** @type {string} */ (k)] : () => {}), set: (t, k, v) => { /** @type {any} */ (t)[k] = v; return true; } }));
  return { g, boxes, texts, size };
}
/** In the top fifth of the view, or in a badge in a bottom corner (at most 18 % × 14 % of the view).
 * @param {{ x0: number, y0: number, x1: number, y1: number }} b @param {{ x: number, y: number, w: number, h: number }} r */
function allowed(b, r) {
  const e = 0.5, inside = b.x0 >= r.x - e && b.x1 <= r.x + r.w + e && b.y0 >= r.y - e && b.y1 <= r.y + r.h + e;
  const top = b.y1 <= r.y + r.h * 0.2 + e, low = b.y0 >= r.y + r.h * 0.86 - e;
  const corner = b.x1 <= r.x + r.w * 0.18 + e || b.x0 >= r.x + r.w * 0.82 - e;
  return inside && (top || (low && corner));
}

test("nothing covers the road while anyone races", () => {
  const long = { name: "WWWWWWWWWWWWWWWW", place: "4th", color: "#fff", timer: "20 s to finish", message: JOB, signs: { left: { name: "ROOFTOPS", home: "dart" }, right: { name: "SEWER", home: "snaps" } } };
  for (const n of [1, 2, 3, 4]) for (const rect of viewportPlan(n, 1280, 720).rects) for (const hud of [long, { ...long, signs: null }, { ...long, signs: null, message: null }]) {
    const { g, boxes, texts } = recorder();
    const right = rect.y < 60 && rect.x + rect.w > 1020 ? 1020 : rect.x + rect.w;
    drawHud(g, rect, hud, right, 60);
    assert.ok(boxes.length > 0 && texts.includes("4th"));
    for (const b of boxes) assert.ok(allowed(b, rect), `${n} views: ${JSON.stringify(b)} covers the road of ${JSON.stringify(rect)}`);
    // the shell's SOUND and LOBBY buttons sit in the top right corner: nothing of ours under them
    for (const b of boxes) assert.ok(!(b.x1 > 1020.5 && b.y0 < 60), `${n} views: ${JSON.stringify(b)} is under the buttons`);
  }
});

test("the signs' road names are large in every view, the one beside the buttons too", () => {
  for (const n of [1, 2, 3, 4]) for (const rect of viewportPlan(n, 1280, 720).rects) {
    const { g, size } = recorder();
    drawHud(g, rect, hudFor(state(), "Ana"), rect.y < 60 && rect.x + rect.w > 1020 ? 1020 : rect.x + rect.w);
    for (const name of ["SEWER", "ROOFTOPS"]) assert.ok(size[name] >= 20, `${n} views: ${name} at ${size[name]} px in ${JSON.stringify(rect)}`);
  }
});

test("results say who won, who did not finish, the evening's wins, or NO WINNER", () => {
  const row = (/** @type {string} */ id, /** @type {number} */ pos, /** @type {number | null} */ time) => ({ id, name: id, color: "#fff", driver: "dart", pos, time });
  const won = recorder();
  drawResults(won.g, 1280, 720, state({ phase: "results", results: [row("Ana", 1, 145.2), row("Bo", 2, null)], tally: { Ana: 3 } }));
  for (const t of ["Ana WINS", "2:25.2", "did not finish", "3"]) assert.ok(won.texts.includes(t), `${t} in ${won.texts.join(" | ")}`);
  const none = recorder();
  drawResults(none.g, 1280, 720, state({ phase: "results", results: [row("Ana", 1, null), row("Bo", 2, null)] }));
  assert.ok(none.texts.includes("NO WINNER"));
  assert.ok(!won.texts.some((t) => t.startsWith("next race")), "nobody watched");
  const five = recorder();
  drawResults(five.g, 1280, 720, state({ phase: "results", results: [row("Ana", 1, 145.2)], next: ["Eve", "Fay"] }));
  assert.ok(five.texts.includes("next race: Eve, Fay"), five.texts.join(" | "));
  /** @param {string[]} next @param {string[]} out */
  const lines = (next, out) => {
    const r = recorder();
    drawResults(r.g, 1280, 720, state({ phase: "results", results: [row("Ana", 1, 145.2)], next, out }));
    return r.texts.filter((t) => /next race:|watch/.test(t));
  };
  assert.deepEqual(lines(["Eve"], ["Dee"]), ["next race: Eve drives, Dee watches"]);
  assert.deepEqual(lines(["Eve", "Fay"], ["Cy", "Dee"]), ["next race: Eve, Fay drive, Cy, Dee watch"]);
  const long = ["A", "B", "C", "D"].map((c) => c.repeat(16)), other = ["E", "F", "G", "H"].map((c) => c.repeat(16));
  assert.deepEqual(lines(long, other), [`next race: ${long.join(", ")} drive`, `${other.join(", ")} watch`]);
});

test("the ready screen names everyone's character and home road, and who is still to press", () => {
  const r = recorder();
  drawReady(r.g, 1280, 720, state({ phase: "ready", karts: [kart("Ana", { driver: "snaps" }), kart("Bo", { driver: "riot" })], ready: { Ana: true, Bo: false }, tally: { Bo: 2 } }), []);
  for (const t of ["PRESS DRIFT WHEN READY", "Ana", "Snaps", "home: SEWER", "Riot", "no home road yet", "READY", "waiting for Bo", "wins: 2"]) assert.ok(r.texts.some((s) => s.includes(t)), `${t} in ${r.texts.join(" | ")}`);
});

test("the screen has no sound code", () => {
  const dir = fileURLToPath(new URL("..", import.meta.url));
  const files = readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".js") && !f.startsWith("vendor") && !f.endsWith("screen.test.js"));
  assert.ok(files.length > 10);
  for (const f of files) assert.doesNotMatch(readFileSync(dir + f, "utf8"), /AudioContext|<audio|new Audio|speechSynthesis|SpeechSynthesis|__hearthAudio/, f);
});

// --- the screen on three.js ---------------------------------------------------------------------------------------------------
/** @type {WeakRef<any>[]} */ const canvases = [];
installDom(canvases);
const real = await import("../vendor/three.bundle.min.js");
const gl = { renderers: 0, disposed: 0, draws: 0, fail: false, /** @type {((scene: any) => void) | null} */ look: null };
class Renderer extends real.WebGLRenderer {
  constructor(/** @type {any} */ o) {
    if (gl.fail) throw new Error("no WebGL");
    super(o);
    gl.renderers++;
    const render = this.render.bind(this), dispose = this.dispose.bind(this);
    this.render = (/** @type {any} */ s, /** @type {any} */ c) => { gl.draws++; gl.look?.(s); render(s, c); };
    this.dispose = () => { gl.disposed++; dispose(); };
  }
}
const lost = { skin: "" };
class GLTFLoader {
  loadAsync(/** @type {string} */ url) {
    if (lost.skin && String(url).includes(lost.skin)) return Promise.reject(new Error("404"));
    const scene = new real.Group(); scene.add(new real.Mesh(new real.BoxGeometry(), new real.MeshStandardMaterial()));
    return Promise.resolve({ scene, animations: [] });
  }
}
/** @type {any} */ (globalThis).__WRONGTURN_THREE__ = { ...real, GLTFLoader, WebGLRenderer: Renderer };
/** @type {Map<number, Function>} */ const frames = new Map();
let nextId = 1;
Object.assign(globalThis, { requestAnimationFrame: (/** @type {Function} */ f) => { frames.set(nextId, f); return nextId++; }, cancelAnimationFrame: (/** @type {number} */ id) => frames.delete(id) });
const { mount } = await import("../screen/index.js");
const { createRenderer, hides } = await import("../screen/renderer.js");

const W = 1280, H = 720;
function rootStub() {
  /** @type {any[]} */ const children = [];
  const add = (/** @type {any} */ c) => { children.push(c); c.parentNode = root; };
  const root = /** @type {any} */ ({
    children, get firstChild() { return children[0] ?? null; }, appendChild: add, insertBefore: (/** @type {any} */ c) => { children.unshift(c); c.parentNode = root; },
    removeChild: (/** @type {any} */ c) => { children.splice(children.indexOf(c), 1); c.parentNode = null; },
    set innerHTML(/** @type {string} */ _v) { for (const c of children) c.parentNode = null; children.length = 0; },
    getBoundingClientRect: () => ({ width: W, height: H }),
  });
  return root;
}
const turn = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 2)); };
const runFrame = () => { const [[id, f]] = [...frames]; frames.delete(id); f(); };
const BASE = "file:///x/";

test("one view per person, standings in the fourth quarter, and the leader when nobody is seated", async () => {
  const r = await createRenderer(rootStub(), { base: BASE });
  r.resize(W, H, 1);
  for (const n of [1, 2, 3, 4]) {
    const karts = Array.from({ length: n }, (_, i) => kart(`k${i}`, { pos: i + 1 }));
    gl.draws = 0;
    const out = r.frame({ st: state({ karts }), karts, dt: 1 / 60, clock: 1 });
    assert.deepEqual(out.views.map((v) => v.kart.id), karts.map((k) => k.id));
    assert.equal(gl.draws, n);
    assert.equal(!!out.standings, n === 3);
  }
  const bots = [kart("b1", { human: false, pos: 2 }), kart("b2", { human: false, pos: 1 })];
  assert.deepEqual(r.frame({ st: state({ karts: bots }), karts: bots, dt: 1 / 60, clock: 1 }).views.map((v) => v.kart.id), ["b2"]);
  r.dispose();
});

/** Draw one frame and say, for each view, which karts were really drawn (body, driver and shadow).
 * @param {Awaited<ReturnType<typeof createRenderer>>} r @param {any[]} karts */
function drawn(r, karts) {
  /** @type {string[][]} */ const views = [];
  gl.look = (scene) => {
    const root = scene.children.find((/** @type {any} */ o) => o.isGroup && !o.name);
    const at = (/** @type {any} */ k) => root.children.filter((/** @type {any} */ o) => Math.abs(o.position.x - k.x) < 0.01 && Math.abs(o.position.z + k.y) < 0.01);
    views.push(karts.filter((k) => {
      const parts = at(k);
      assert.equal(parts.length, 2, `${k.id}: body and shadow`);
      assert.equal(parts[0].visible, parts[1].visible, `${k.id}: its shadow goes with it`);
      return parts[0].visible;
    }).map((k) => k.id));
  };
  r.frame({ st: state({ karts }), karts, dt: 1 / 60, clock: 1 });
  gl.look = null;
  return views;
}

test("a kart between a view's camera and its own kart is not drawn there, and only there", async () => {
  const r = await createRenderer(rootStub(), { base: BASE });
  r.resize(W, H, 1);
  const lead = kart("lead", { x: 100 }), behind = kart("behind", { x: 97, pos: 2 });
  assert.deepEqual(drawn(r, [lead, behind]), [["lead"], ["lead", "behind"]]);
  assert.deepEqual(drawn(r, [lead, behind]), [["lead"], ["lead", "behind"]], "and it is back for the next view");
  // beside and ahead stay
  assert.deepEqual(drawn(r, [lead, kart("beside", { x: 100, y: 3, pos: 2 })])[0], ["lead", "beside"]);
  assert.deepEqual(drawn(r, [lead, kart("ahead", { x: 103, pos: 2 })])[0], ["lead", "ahead"]);
  // touching the rear quarter is in sight: you must see who is pushing you
  assert.deepEqual(drawn(r, [lead, kart("quarter", { x: 98, y: 2, pos: 2 })])[0], ["lead", "quarter"]);
  assert.deepEqual(drawn(r, [lead, kart("quarter", { x: 98, y: -2, pos: 2 })])[0], ["lead", "quarter"]);
  // off to one side but right in front of the camera
  assert.deepEqual(drawn(r, [lead, kart("near", { x: 95, y: 2.8, pos: 2 })])[0], ["lead"]);
  r.dispose();
});

test("a kart at the edge does not flicker", () => {
  const eye = { x: 0, z: 0 }, own = { x: 6.5, z: 0 }, other = (/** @type {number} */ x, /** @type {number} */ z) => ({ x, z });
  for (const o of [other(5.4, 0), other(4.8, 1.8)]) {
    assert.equal(hides(eye, own, o, false), false, JSON.stringify(o));
    assert.equal(hides(eye, own, o, true), true, "once hidden it stays until well clear");
  }
  assert.equal(hides(eye, own, other(6, 0), true), false);
  assert.equal(hides(eye, own, other(5.3, 2), true), false, "little sideways hold: 2 m to the side comes back");
});

test("the clue lamp: only the trapped road's goes dark, and none without a clue", async () => {
  const r = await createRenderer(rootStub(), { base: BASE });
  r.resize(W, H, 1);
  const karts = [kart("k0", { x: 450 }), kart("k1", { x: 440, y: 3 })];
  /** The lamps of the first fork as drawn: [left (+y), right]. @param {number} clue @param {number} clock */
  const lamps = (clue, clock) => {
    /** @type {Record<string, string>} */ const seen = {};
    gl.look = (scene) => scene.traverseVisible((/** @type {any} */ o) => {
      const hex = o.isMesh && o.material.color?.getHexString();
      if ((hex === "fff1a8" || hex === "2a2614") && o.position.x < 700) seen[o.position.z < 0 ? "left" : "right"] = hex === "2a2614" ? "dark" : "lit";
    });
    r.frame({ st: state({ karts, traps: [trap({ phase: "armed", clue }), ...FORKS.slice(1).map(() => trap())] }), karts, dt: 1 / 60, clock });
    gl.look = null;
    return [seen.left, seen.right];
  };
  assert.deepEqual(lamps(0, 0.01), ["lit", "lit"]);
  assert.deepEqual(lamps(1, 0.01), ["dark", "lit"]);
  assert.deepEqual(lamps(-1, 0.01), ["lit", "dark"]);
  for (const clue of [1, -1]) assert.deepEqual(lamps(clue, 0.2), ["lit", "lit"], "dark only for a moment");
  r.dispose();
});

test("a skin that will not load is replaced by another, with one warning", async () => {
  const warn = console.warn; /** @type {string[]} */ const said = []; console.warn = (/** @type {any} */ m) => { said.push(String(m)); };
  try {
    lost.skin = "snaps_skin";
    const r = await createRenderer(rootStub(), { base: BASE });
    r.resize(W, H, 1);
    assert.equal(r.frame({ st: state(), karts: state().karts, dt: 1 / 60, clock: 1 }).views.length, 2);
    r.dispose();
    assert.equal(said.length, 1);
    assert.match(said[0], /snaps/);
    lost.skin = "_skin";
    await assert.rejects(createRenderer(rootStub(), { base: BASE }), /404/);
  } finally { console.warn = warn; lost.skin = ""; }
});

test("the results table has no badges or standings showing through", async () => {
  const root = rootStub(), made = /** @type {any} */ (globalThis).document.createElement, rec = recorder();
  /** @type {any} */ (globalThis).document.createElement = (/** @type {string} */ t) => { const c = made(t); if (!root.children.length) c.getContext = () => rec.g; return c; };
  const scr = mount(root);
  /** @type {any} */ (globalThis).document.createElement = made;
  const karts = [kart("Ana"), kart("Bo", { pos: 2 }), kart("Cy", { pos: 3 })];
  const results = karts.map((k, i) => ({ id: k.id, name: k.name, color: "#fff", driver: "dart", pos: i + 1, time: 100 + i }));
  scr.render(state({ phase: "results", karts, results })); runFrame(); await turn(); rec.texts.length = 0; runFrame();
  assert.ok(rec.texts.includes("Ana WINS"), rec.texts.join(" | "));
  assert.ok(!rec.texts.includes("STANDINGS"));
  assert.equal(rec.texts.filter((s) => s === "1st").length, 1, "only the table's own row");
  scr.unmount();
});

test("a new race's forks rebuild the course and leave nothing behind; debris and clue come and go", async () => {
  const r = await createRenderer(rootStub(), { base: BASE });
  r.resize(W, H, 1);
  const karts = [kart("k0", { leg: 1, side: 1, x: 600, y: 7 }), kart("k1")];
  const draw = (/** @type {any} */ st) => r.frame({ st, karts, dt: 1 / 60, clock: 1 });
  draw(state({ karts }));
  const first = r.stats.geometries, calls = r.stats.calls;
  draw(state({ karts, traps: [trap({ phase: "sprung", debris: 1, side: -1 }), trap({ phase: "armed", clue: 1 })] }));
  assert.ok(r.stats.calls >= calls + 10, "the debris is drawn");
  const swapped = FORKS.map((f) => ({ left: f.right, right: f.left }));
  for (let i = 0; i < 3; i++) draw(state({ karts, forks: i % 2 ? FORKS : swapped }));
  assert.ok(r.stats.geometries <= first, `${r.stats.geometries} geometries after three races, ${first} after one`);
  r.dispose();
});

test("nothing covers the road, through the whole screen", async () => {
  const root = rootStub(), made = /** @type {any} */ (globalThis).document.createElement;
  const rec = recorder();
  /** @type {any} */ (globalThis).document.createElement = (/** @type {string} */ t) => { const c = made(t); if (!root.children.length) { const get = c.getContext; c.getContext = (/** @type {string} */ k) => (k === "2d" ? rec.g : get(k)); } return c; };
  const scr = mount(root);
  /** @type {any} */ (globalThis).document.createElement = made;
  for (const n of [1, 2, 3, 4]) {
    const karts = Array.from({ length: n }, (_, i) => kart(`k${i}`, { pos: i + 1 }));
    const st = withTrap({ phase: "choosing", trapper: "k0" }, { karts });
    scr.render(st); runFrame(); await turn();
    rec.boxes.length = 0; rec.texts.length = 0;
    runFrame();
    const plan = viewportPlan(n, W, H);
    assert.ok(rec.texts.includes("SEWER"), rec.texts.join(" | "));
    const zones = plan.minimap ? plan.minimap : null;
    for (const b of rec.boxes) {
      const inStandings = zones && b.x0 >= zones.x - 1 && b.y0 >= zones.y - 1;
      assert.ok(inStandings || plan.rects.some((v) => allowed(b, v)), `${n} views: ${JSON.stringify(b)}`);
    }
  }
  scr.unmount();
});

test("unmount removes the canvas, stops the loop and disposes the renderer", async () => {
  const root = rootStub(), before = { made: gl.renderers, gone: gl.disposed };
  const scr = mount(root);
  scr.render(state()); runFrame(); await turn(); runFrame();
  assert.equal(root.children.length, 2);
  scr.unmount();
  assert.equal(root.children.length, 0);
  assert.equal(frames.size, 0);
  assert.equal(gl.renderers - before.made, 1);
  assert.equal(gl.disposed - before.gone, 1);
});

test("no WebGL, or a lost context: a plain message and one warning", async () => {
  const warn = console.warn, log = console.log; let warned = 0; console.warn = () => { warned++; }; console.log = () => {}; // three.js logs the lost context
  try {
    for (const lose of [false, true]) {
      const root = rootStub(), made = /** @type {any} */ (globalThis).document.createElement, rec = recorder();
      /** @type {any} */ (globalThis).document.createElement = (/** @type {string} */ t) => { const c = made(t); if (!root.children.length) c.getContext = () => rec.g; return c; };
      const scr = mount(root);
      /** @type {any} */ (globalThis).document.createElement = made;
      gl.fail = !lose;
      scr.render(state()); runFrame(); await turn(); runFrame();
      if (lose) { loseContext(root.children[0]); runFrame(); }
      assert.ok(rec.texts.includes("3D not available on this device"), rec.texts.join(" | "));
      gl.fail = false;
      scr.unmount();
    }
    assert.equal(warned, 2);
  } finally { console.warn = warn; console.log = log; }
});

test("a finished match is garbage: nothing on the page holds its renderer", async () => {
  await turn(); canvases.length = 0;
  await (async () => {
    const r = await createRenderer(rootStub(), { base: BASE });
    r.resize(W, H, 1);
    const karts = [kart("k0"), kart("k1")];
    for (const phase of ["ready", "countdown", "race", "results"]) r.frame({ st: state({ phase, karts, traps: [trap({ debris: 1, side: 1, phase: "sprung" }), ...FORKS.slice(1).map(() => trap())] }), karts, dt: 1 / 60, clock: 1 });
    await turn();
    r.dispose();
  })();
  await collect();
  assert.equal(canvases.length, 1);
  assert.equal(canvases.filter((c) => c.deref()).length, 0, "canvas still held after dispose");
});
