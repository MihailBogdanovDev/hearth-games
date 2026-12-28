// The lobby's music (platform/client/screen/music.js) on a stand-in audio graph.
import test from "node:test";
import assert from "node:assert/strict";
import { createMenuMusic, LOOP_AT, LEVEL, FADE_IN } from "../platform/client/screen/music.js";
import { fakeAudio } from "./fixtures/fake-audio.js";

const setup = (o) => {
  const a = fakeAudio(o), s = { ac: /** @type {any} */ (null), muted: false };
  const asked = /** @type {string[]} */ ([]), revoked = /** @type {string[]} */ ([]);
  const get = async (/** @type {string} */ u) => { asked.push(u); return { ok: !o?.missing, blob: async () => "data" }; };
  const urls = { createObjectURL: () => "blob:menu", revokeObjectURL: (/** @type {string} */ u) => { revoked.push(u); } };
  const music = createMenuMusic({ context: () => s.ac, muted: () => s.muted, doc: a.doc, makeAudio: a.makeAudio, url: "menu.mp3", fetch: get, urls });
  const level = () => a.nodes.find((n) => n.gain && n.to?.name === "out").gain;
  const last = (p) => p.log.at(-1);
  return { ...a, s, music, level, last, asked, revoked, start: async () => { s.ac = a.ac; music.set("lobby"); await settle(); } };
};
const settle = () => new Promise((r) => process.nextTick(() => setImmediate(r))); // mocked setTimeout leaves these alone

test("before the first click nothing is made or fetched", () => {
  const t = setup();
  t.music.set("lobby"); t.music.set("off"); t.music.sync();
  assert.equal(t.elements.length, 0);
});

test("in the lobby it fades in; the game's screen fades it out within 0.8 s", async (c) => {
  c.mock.timers.enable({ apis: ["setTimeout"] });
  const t = setup();
  await t.start();
  assert.equal(t.playing().length, 1);
  assert.deepEqual(t.last(t.level()), ["ramp", LEVEL, FADE_IN]);
  t.music.set("off");
  assert.deepEqual(t.last(t.level()).slice(0, 2), ["ramp", 0]);
  assert.ok(t.last(t.level())[2] <= 0.8);
  c.mock.timers.tick(900);
  assert.equal(t.playing().length, 0);
});

test("back in the lobby during the fade: one music, and it is not stopped afterwards", async (c) => {
  c.mock.timers.enable({ apis: ["setTimeout"] });
  const t = setup();
  await t.start();
  t.music.set("off");
  c.mock.timers.tick(300);
  t.music.set("lobby");
  c.mock.timers.tick(5000);
  assert.equal(t.playing().length, 1);
  assert.equal(t.elements.length, 2);
});

test("ten games later: the same two elements, no more nodes or listeners", async (c) => {
  c.mock.timers.enable({ apis: ["setTimeout"] });
  const t = setup();
  await t.start();
  const nodes = t.nodes.length, listeners = t.doc.count();
  for (let i = 0; i < 10; i++) { t.music.set("off"); c.mock.timers.tick(1000); t.music.set("lobby"); }
  assert.deepEqual([t.elements.length, t.nodes.length, t.doc.count(), t.playing().length], [2, nodes, listeners, 1]);
  t.music.dispose();
  assert.equal(t.doc.count(), 0);
  assert.equal(t.playing().length, 0);
  assert.ok(t.elements.every((e) => e.src === ""));
  assert.deepEqual([t.asked.length, t.revoked], [1, ["blob:menu"]]);
});

test("muted and hidden pause it; both let it go on again", async () => {
  const t = setup();
  await t.start();
  t.s.muted = true; t.music.sync();
  assert.equal(t.playing().length, 0);
  t.s.muted = false; t.music.sync();
  assert.equal(t.playing().length, 1);
  t.doc.hidden = true; t.doc.fire("visibilitychange");
  assert.equal(t.playing().length, 0);
  t.doc.hidden = false; t.doc.fire("visibilitychange");
  assert.equal(t.playing().length, 1);
});

test("a mute flag set while it plays (tests do this) stops it at the next time update", async () => {
  const t = setup();
  await t.start();
  t.s.muted = true;
  t.playing()[0].ontimeupdate();
  assert.equal(t.playing().length, 0);
});

test("the loop: the other element takes over at the module's length with a short crossfade, then the first is rewound", async (c) => {
  c.mock.timers.enable({ apis: ["setTimeout"] });
  const t = setup();
  await t.start();
  const [a, b] = t.elements;
  assert.deepEqual([a.src, b.src, t.asked], ["blob:menu", "blob:menu", ["menu.mp3"]], "fetched once, played from the blob");
  a.currentTime = LOOP_AT - 0.5; a.ontimeupdate(); a.ontimeupdate();
  c.mock.timers.tick(499);
  assert.equal(b.paused, true);
  c.mock.timers.tick(2);
  assert.equal(b.paused, false);
  c.mock.timers.tick(300);
  assert.deepEqual([a.paused, a.currentTime, t.playing().length], [true, 0, 1]);
  b.currentTime = LOOP_AT - 0.2; b.ontimeupdate();
  c.mock.timers.tick(201);
  assert.equal(a.paused, false, "and back again");
});

test("the file ended before the timer: the other starts at once", async () => {
  const t = setup();
  await t.start();
  const [a, b] = t.elements;
  a.paused = true; a.onended();
  assert.equal(b.paused, false);
});

test("a file that cannot be fetched or played: silence, and no second request", async () => {
  for (const o of [{ missing: true }, { reject: "NotSupportedError" }]) {
    const t = setup(o);
    await t.start();
    await settle();
    const plays = () => t.elements.reduce((n, e) => n + e.plays, 0), before = plays();
    t.music.set("off"); t.music.set("lobby"); t.music.sync();
    await settle();
    assert.deepEqual([t.asked.length, t.elements.length, plays(), t.playing().length], [1, 2, before, 0]);
    assert.ok(t.elements.every((e) => e.src === ""));
  }
});

test("disposed while the file is on its way: nothing plays and no blob address is made", async () => {
  const t = setup();
  t.s.ac = t.ac; t.music.set("lobby");
  t.music.dispose();
  await settle();
  assert.deepEqual([t.playing().length, t.revoked.length, t.elements.every((e) => e.src === "")], [0, 0, true]);
});

test("the browser wants a click first: it tries again on the next one", async () => {
  const t = setup({ reject: "NotAllowedError" });
  await t.start();
  await settle();
  t.state.reject = null;
  t.doc.fire("click");
  assert.equal(t.playing().length, 1);
});

test("no Web Audio graph to be had: quiet, no error", () => {
  const t = setup();
  t.s.ac = {}; t.music.set("lobby");
  assert.equal(t.elements.length, 0);
});
