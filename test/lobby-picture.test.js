// @ts-check
// The lobby's picture (docs/40 §4 "No 3D", §6): the plain lobby until the alley stands, the alley from then on, and back to plain when it cannot.
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { El, installDom } from "./fixtures/fake-dom.js";
import { createPicture } from "../platform/client/screen/lobby/picture.js";

installDom();
const doc = /** @type {any} */ (globalThis.document);
doc.hidden = false;
/** @type {(() => void)[]} */ let watching = [];
doc.addEventListener = (/** @type {string} */ _ev, /** @type {() => void} */ fn) => watching.push(fn);
doc.removeEventListener = (/** @type {string} */ _ev, /** @type {() => void} */ fn) => { watching = watching.filter((f) => f !== fn); };
const hide = (/** @type {boolean} */ on) => { doc.hidden = on; for (const f of watching) f(); };

beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"] }));
afterEach(() => { mock.timers.reset(); doc.hidden = false; watching = []; });
const settled = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

/** A Picture that only writes down what it is told. */
function fake() {
  /** @type {string[]} */ const calls = [];
  /** @type {Record<string, Function>} */ const on = {};
  const p = /** @type {any} */ ({ calls, say: on, left: Promise.resolve(), disposed: 0 });
  for (const n of ["update", "react", "setLights", "comeBack", "standDown", "pause", "resume"]) p[n] = (/** @type {any[]} */ ...a) => calls.push(n === "update" ? `update ${a[0].code}` : n === "setLights" ? `lights ${a[0]}${a[1]?.instant ? " instant" : ""}` : n);
  p.leaveForGame = () => { calls.push("leave"); return p.left; };
  p.dispose = () => { p.disposed++; calls.push("dispose"); };
  p.on = (/** @type {string} */ ev, /** @type {Function} */ fn) => { on[ev] = fn; };
  return p;
}

function setup({ prefer = /** @type {"alley" | "plain"} */ ("alley"), reducedMotion = false } = {}) {
  const root = new El("div"), plains = /** @type {any[]} */ ([]), loads = /** @type {any[]} */ ([]), shown = /** @type {string[]} */ ([]), fell = /** @type {string[]} */ ([]);
  const picture = createPicture({ root: /** @type {any} */ (root), prefer, reducedMotion,
    plain: () => { const p = fake(); plains.push(p); return p; },
    alley: (box, signal) => new Promise((ok, no) => loads.push({ box, signal, ok, no, scene: fake() })),
    onShow: (k) => shown.push(k), onFallback: (why) => fell.push(why) });
  const view = /** @type {any} */ ({ code: "ABCD" });
  /** The load of number `i` succeeds. */
  const ready = async (i = loads.length - 1) => { loads[i].ok(loads[i].scene); await settled(); return loads[i].scene; };
  return { root, picture, plains, loads, shown, fell, view, ready, plain: () => plains[plains.length - 1], last: () => shown[shown.length - 1] };
}

test("an update before the alley is ready reaches both", async () => {
  const s = setup();
  s.picture.update(s.view); s.picture.setLights(true);
  assert.deepEqual(s.plain().calls.slice(-2), ["update ABCD", "lights true"]);
  const alley = await s.ready();
  assert.deepEqual(alley.calls, ["update ABCD", "lights true"]);
  assert.equal(s.last(), "alley");
});

test("dark while it loads, the plain lobby after 1.5 s with a room, then the alley fades in and the plain one goes", async () => {
  const s = setup();
  mock.timers.tick(10000);
  assert.deepEqual(s.shown, ["dark"], "no room yet: nothing to be missing");
  s.picture.update(s.view);
  mock.timers.tick(1499);
  assert.equal(s.last(), "dark");
  mock.timers.tick(1);
  assert.equal(s.last(), "plain");
  await s.ready();
  assert.equal(s.last(), "alley");
  assert.equal(s.plain().disposed, 0);
  mock.timers.tick(300);
  assert.equal(s.plain().disposed, 1);
});

test("with reduced motion the plain lobby goes at once", async () => {
  const s = setup({ reducedMotion: true });
  await s.ready();
  assert.equal(s.plain().disposed, 1);
});

test("time in a hidden tab does not count", () => {
  const s = setup();
  s.picture.update(s.view);
  mock.timers.tick(1000);
  hide(true);
  mock.timers.tick(60000);
  assert.equal(s.last(), "dark");
  hide(false);
  mock.timers.tick(499);
  assert.equal(s.last(), "dark");
  mock.timers.tick(1);
  assert.equal(s.last(), "plain");
});

test("an alley that rejects leaves the plain lobby, and says so", async () => {
  const s = setup();
  s.picture.update(s.view);
  s.loads[0].no(new Error("no webgl"));
  await settled();
  assert.deepEqual([s.last(), s.fell, s.root.children.length], ["plain", ["failed"], 0]);
  assert.equal(s.plain().disposed, 0);
});

test("a context lost once is built again, twice goes plain", async () => {
  const s = setup();
  s.picture.update(s.view);
  const first = await s.ready();
  first.say.lost("");
  assert.equal(first.disposed, 1);
  assert.equal(s.loads.length, 2);
  assert.equal(s.last(), "dark");
  assert.ok(s.plain().calls.includes("update ABCD"), "the plain lobby behind it knows the room");
  const second = await s.ready();
  assert.equal(s.last(), "alley");
  second.say.lost("");
  assert.deepEqual([second.disposed, s.loads.length, s.last(), s.fell], [1, 2, "plain", ["failed"]]);
});

test("too slow goes plain; 'Show the alley' builds it again over the plain lobby", async () => {
  const s = setup();
  s.picture.update(s.view);
  const alley = await s.ready();
  alley.say.slow("");
  assert.deepEqual([alley.disposed, s.last(), s.fell], [1, "plain", ["slow"]]);
  s.picture.showAlley();
  assert.deepEqual([s.loads.length, s.last()], [2, "plain"]);
  await s.ready();
  assert.equal(s.last(), "alley");
});

test("prefer plain loads no alley", () => {
  const s = setup({ prefer: "plain" });
  s.picture.update(s.view);
  assert.deepEqual([s.shown, s.loads.length], [["plain"], 0]);
});

test("an alley ready after a game has started is not shown; it is loaded again on the way back", async () => {
  const s = setup();
  s.picture.update(s.view);
  await s.picture.leaveForGame();
  assert.equal(s.loads[0].signal.aborted, true);
  const late = await s.ready(0);
  assert.deepEqual([late.disposed, s.loads.length, s.shown.includes("alley")], [1, 1, false]);
  s.picture.comeBack();
  assert.equal(s.loads.length, 2);
  const alley = await s.ready();
  assert.deepEqual([alley.calls.includes("comeBack"), s.last()], [true, "alley"]);
});

test("a game disposes of the scene after the run; the way back builds it, and the crew comes out", async () => {
  const s = setup();
  s.picture.update(s.view);
  const first = await s.ready();
  await s.picture.leaveForGame();
  assert.equal(first.disposed, 0, "it stands until the game shows");
  s.picture.pause();
  assert.deepEqual([first.disposed, s.root.children.length, s.loads.length, s.last()], [1, 0, 1, "dark"]);
  s.picture.standDown();
  s.picture.resume(); s.picture.comeBack();
  assert.equal(s.loads.length, 2);
  assert.equal(s.last(), "dark");
  const again = await s.ready();
  assert.deepEqual(again.calls, ["update ABCD", "lights false", "comeBack"]);
});

/** The last thing a picture was told about its lights. @param {any} p */
const lit = (p) => p.calls.filter((/** @type {string} */ c) => c.startsWith("lights")).at(-1);

test("an alley that comes late finds the code already lit: no stutter", async () => {
  const s = setup();
  s.picture.update(s.view); s.picture.setLights(true);
  mock.timers.tick(1500);
  assert.equal(lit(await s.ready()), "lights true instant");
});

test("back from a game the alley is lit already", async () => {
  const s = setup();
  s.picture.update(s.view); s.picture.setLights(true);
  await s.ready();
  await s.picture.leaveForGame(); s.picture.pause(); s.picture.resume(); s.picture.comeBack();
  assert.equal(lit(await s.ready()), "lights true instant");
});

test("a real START stutters, also over an alley still on its way, and so does a new room after a closed one", async () => {
  const s = setup();
  const alley = await s.ready();
  s.picture.update(s.view); s.picture.setLights(true);
  assert.equal(lit(alley), "lights true");
  const t = setup();
  t.picture.update(t.view); t.picture.setLights(true);
  assert.equal(lit(await t.ready()), "lights true", "the code was not to be seen yet");
  const u = setup();
  u.picture.update(u.view); u.picture.setLights(true);
  mock.timers.tick(1500);
  u.picture.setLights(false); u.picture.setLights(true);
  u.picture.setLights(false);
  const late = await u.ready();
  u.picture.setLights(true);
  assert.equal(lit(late), "lights true");
});

test("a game that starts while the page is dark shows the plain lobby at once", async () => {
  const s = setup();
  s.picture.update(s.view);
  await s.picture.leaveForGame();
  assert.equal(s.last(), "plain");
  s.picture.resume(); s.picture.comeBack(); // it would not load: what was readable stays
  assert.equal(s.last(), "plain");
});

test("resume() mounts no plain lobby under a scene that stands", async () => {
  const s = setup({ reducedMotion: true });
  await s.ready();
  await s.picture.leaveForGame();
  s.picture.resume(); s.picture.comeBack();
  assert.equal(s.plains.length, 1);
});

test("the way back without a game shown keeps the scene that stands", async () => {
  const s = setup();
  const alley = await s.ready();
  await s.picture.leaveForGame();
  s.picture.resume(); s.picture.comeBack();
  assert.deepEqual([alley.disposed, s.loads.length, alley.calls.at(-1)], [0, 1, "comeBack"]);
});

test("leaveForGame() resolves in 1.2 s at most, even if the scene hangs or fails", async () => {
  const s = setup();
  const alley = await s.ready();
  alley.left = new Promise(() => {});
  let done = false;
  void s.picture.leaveForGame().then(() => { done = true; });
  mock.timers.tick(1199);
  await settled();
  assert.equal(done, false);
  mock.timers.tick(1);
  await settled();
  assert.equal(done, true);
  s.picture.comeBack();
  alley.left = Promise.reject(new Error("x"));
  await s.picture.leaveForGame();
});

test("dispose() during loading leaves nothing running", async () => {
  const s = setup();
  s.picture.update(s.view);
  s.picture.dispose(); s.picture.dispose();
  assert.equal(s.loads[0].signal.aborted, true);
  const late = await s.ready(0);
  mock.timers.tick(60000);
  assert.deepEqual([late.disposed, s.plain().disposed, s.root.children.length, watching.length, s.shown], [1, 1, 0, 0, ["dark"]]);
  s.picture.update(s.view); s.picture.standDown(); s.picture.comeBack(); s.picture.resume();
  assert.equal(s.loads.length, 1);
});

test("clicks come from whichever picture is there; react and standDown reach it", async () => {
  const s = setup();
  const got = /** @type {string[]} */ ([]);
  s.picture.on("game", (id) => got.push(`game ${id}`));
  s.picture.on("kick", (id) => got.push(`kick ${id}`));
  s.plain().say.game("a");
  const alley = await s.ready();
  alley.say.game("b"); alley.say.kick("p");
  s.picture.react("p", "wave"); s.picture.standDown();
  assert.deepEqual(got, ["game a", "game b", "kick p"]);
  assert.deepEqual(alley.calls.slice(-2), ["react", "standDown"]);
});
