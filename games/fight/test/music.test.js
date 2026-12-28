// Bonk Brawl's recorded music, crowd and bell (screen/music.js) on a stand-in audio graph, and how sfx.js rings the bell.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createBrawlMusic, TRACKS, LEVEL, BELL, DUCKED, FINISHER, MAX_DUCK, BLOW, BACK, SWELL_UP, SWELL_DOWN, crowdGain, swellFor } from "../screen/music.js";
import { createSfx } from "../screen/sfx.js";
import { fakeAudio } from "./fake-audio.js";

let n = 0;
/** @param {{ missing?: string[] }} [o] */
function setup({ missing = [] } = {}) {
  const a = fakeAudio(), asked = /** @type {string[]} */ ([]);
  /** @type {any} */ (globalThis).__hearthAudio = a.ac;
  const id = n++; // a file that failed is remembered by its address
  const tracks = { music: { ...TRACKS.music, url: `music-${id}` }, crowd: { ...TRACKS.crowd, url: `crowd-${id}` }, bell: { url: `bell-${id}` } };
  const get = async (/** @type {string} */ url) => { asked.push(url); return { ok: !missing.some((m) => url.startsWith(m)), arrayBuffer: async () => url }; };
  const make = () => createBrawlMusic({ fetch: get, tracks, doc: a.doc });
  const live = () => a.sources.filter((s) => !s.stopped);
  const src = (/** @type {string} */ name) => live().find((s) => s.buffer.data.startsWith(name));
  const gain = (/** @type {string} */ name) => src(name).to.gain;
  const swell = () => src("crowd").to.to.gain;
  return { ...a, make, asked, live, src, gain, swell, music: make() };
}
const loaded = () => new Promise((r) => setTimeout(r, 0));
/** Sound on, files in, playing. */
async function on(t) { t.music.update(true, 0); await loaded(); t.music.update(true, 0); }
test.afterEach(() => { delete (/** @type {any} */ (globalThis)).__hearthAudio; delete (/** @type {any} */ (globalThis)).__hearthMuted; });

test("the three files are in the repo", () => {
  for (const { url } of Object.values(TRACKS)) assert.ok(existsSync(fileURLToPath(url)), url);
});

test("sound off or no context: nothing is fetched", async () => {
  const t = setup();
  t.music.update(false, 0);
  delete (/** @type {any} */ (globalThis)).__hearthAudio;
  t.music.update(true, 0); t.music.strike();
  await loaded();
  assert.deepEqual([t.asked.length, t.sources.length], [0, 0]);
});

test("music and crowd: one looping source each between their loop points, the three files fetched once", async () => {
  const t = setup();
  t.music.update(true, 0);
  assert.equal(t.music.crowd, false, "the synthesized bed stands in while it loads");
  await on(t); t.music.update(true, 0);
  assert.equal(t.music.crowd, true);
  assert.deepEqual(t.live().map((s) => [s.loop, s.loopStart, s.loopEnd, s.offset]), [[true, 0.5, 70.7477, 0.5], [true, 0.5, 42.75, 0.5]]);
  assert.deepEqual(t.gain("music").log.at(-1).slice(0, 2), ["ramp", LEVEL], "fades in");
  assert.equal(t.asked.length, 3);
  t.music.dispose();
});

test("off stops both, on goes on from the same place without fetching again", async () => {
  const t = setup();
  await on(t);
  t.ac.currentTime = 80; // once round the music's loop and 9.75 s on
  t.music.update(false, 0);
  assert.deepEqual([t.live().length, t.music.crowd], [0, false]);
  t.music.update(true, 0);
  assert.ok(Math.abs(t.src("music").offset - (0.5 + 80 - 70.2477)) < 1e-6, `${t.src("music").offset}`);
  assert.equal(t.asked.length, 3);
  t.music.dispose();
});

test("a hidden tab pauses the music; the crowd goes on", async () => {
  const t = setup();
  await on(t);
  t.ac.currentTime = 10;
  t.doc.hide(true); t.music.update(true, 0);
  assert.deepEqual(t.live().map((s) => s.buffer.data.split("-")[0]), ["crowd"]);
  t.ac.currentTime = 30;
  t.doc.hide(false); t.music.update(true, 0);
  assert.equal(t.src("music").offset, 10.5);
  t.music.dispose();
  assert.equal(t.doc.count(), 0);
});

test("ducked to 35 % within 0.15 s, back within 0.5 s; the crowd does not move", async () => {
  const t = setup();
  await on(t);
  t.music.duck("line", true);
  const [, down] = t.gain("music").log;
  assert.equal(down[1], LEVEL * DUCKED);
  assert.ok(down[2] <= 0.15);
  assert.equal(t.gain("crowd").value, crowdGain(0));
  t.ac.currentTime = 2;
  t.music.duck("line", false);
  const back = t.gain("music").log.at(-1);
  assert.equal(back[1], LEVEL);
  assert.ok(back[2] - 2 <= 0.5);
  t.music.dispose();
});

test("a line that never ends: the music is back within 8 s, on the audio clock; two lines hold it down until both end", async () => {
  const t = setup();
  await on(t);
  t.music.duck("a", true); t.music.duck("b", true);
  assert.deepEqual(t.gain("music").log.at(-1), ["ramp", LEVEL, MAX_DUCK]);
  assert.ok(MAX_DUCK <= 8);
  t.music.duck("a", false);
  assert.equal(t.gain("music").log[1][1], LEVEL * DUCKED);
  t.music.duck("b", false);
  const calls = t.gain("music").log.length;
  t.music.duck("b", false);
  assert.equal(t.gain("music").log.length, calls, "a second 'done' changes nothing");
  t.music.dispose();
});

test("a finisher drops the music to 20 %; after the blow it stays there a moment and is back within 1 s", async () => {
  const t = setup();
  await on(t);
  t.music.update(true, 0, true);
  const down = t.gain("music").log[1];
  assert.equal(down[1], LEVEL * FINISHER);
  assert.ok(down[2] <= 0.15);
  const calls = t.gain("music").log.length;
  t.music.update(true, 0, true);
  assert.equal(t.gain("music").log.length, calls, "not scheduled again every frame");
  t.gain("music").value = LEVEL * FINISHER; t.ac.currentTime = 2;
  t.music.update(true, 0, false);
  const [, , held, back] = [null, ...t.gain("music").log];
  assert.deepEqual(held, ["set", LEVEL * FINISHER, 2 + BLOW]);
  assert.deepEqual(back, ["ramp", LEVEL, 2 + BLOW + BACK]);
  assert.ok(BLOW + BACK <= 1);
  t.music.dispose();
});

test("sound that comes on during a finisher starts low", async () => {
  const t = setup();
  t.music.update(true, 0, true); await loaded(); t.music.update(true, 0, true);
  assert.equal(t.gain("music").log[1][1], LEVEL * FINISHER);
  t.music.dispose();
});

test("the crowd follows the cheering, stays under the music, swells within 0.2 s and falls back over about 2 s", async () => {
  const t = setup();
  await on(t);
  assert.equal(t.gain("crowd").value, crowdGain(0));
  t.music.update(true, 1);
  assert.equal(t.gain("crowd").value, crowdGain(1));
  assert.ok(crowdGain(1) > crowdGain(0) && crowdGain(1) < LEVEL);
  t.music.swell(1);
  assert.equal(t.swell().log.length, 0, "nothing to do");
  t.ac.currentTime = 5;
  t.music.swell(3);
  assert.deepEqual(t.swell().log, [["set", 1, 5], ["ramp", 3, 5 + SWELL_UP], ["ramp", 1, 5 + SWELL_UP + SWELL_DOWN]]);
  assert.ok(SWELL_UP <= 0.2 && Math.abs(SWELL_DOWN - 2) < 0.5);
  t.swell().value = 3;
  t.music.swell(2);
  assert.equal(t.swell().log[1][1], 3, "a smaller moment does not pull it down");
  t.music.dispose();
});

test("what swells the crowd: heavy hits, a combo of 3, a knockdown, a KO, the finisher's blow", () => {
  for (const e of [{ t: "hit", move: "H" }, { t: "hit", move: "S_OWN" }, { t: "grab" }, { t: "counter" }, { t: "combo", n: 3 }, { t: "knockdown" }, { t: "ko" }, { t: "ultHit", impact: true }, { t: "finish" }]) assert.ok(swellFor(e) > 1, e.t);
  for (const e of [{ t: "hit", move: "L1" }, { t: "hit", move: "ULT" }, { t: "combo", n: 2 }, { t: "block" }, { t: "ultHit" }, { t: "round" }, null]) assert.equal(swellFor(e), 1, JSON.stringify(e));
});

test("the bell: one strike with FIGHT! and at time up, three 0.28 s apart when the match is over; each lets go when it has rung", async () => {
  const t = setup(), sfx = createSfx({ ring: (later) => t.music.strike(later) });
  await on(t);
  t.ac.currentTime = 4;
  Object.assign(t.ac, { sampleRate: 100, createBuffer: (_c, len) => ({ data: "noise", getChannelData: () => new Float32Array(len) }), createBiquadFilter: () => ({ frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, Q: {}, connect() {} }), createOscillator: () => ({ frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} }) });
  const gain = t.ac.createGain;
  t.ac.createGain = () => { const g = gain(); g.gain.exponentialRampToValueAtTime = () => {}; return g; };
  const rung = (/** @type {any} */ e) => { const before = t.sources.length; sfx.play(e); return t.sources.slice(before).filter((s) => s.buffer?.data.startsWith("bell")); };
  assert.deepEqual(rung({ t: "round", round: 1 }), []);
  assert.deepEqual(rung({ t: "fight" }).map((s) => [s.at, s.to.gain.value]), [[4, BELL]]);
  assert.deepEqual(rung({ t: "timeup" }).map((s) => s.at), [4]);
  const three = rung({ t: "finish" });
  assert.deepEqual(three.map((s) => +(s.at - 4).toFixed(2)), [0, 0.28, 0.56]);
  for (const s of three) { s.onended(); assert.equal(s.connected || s.to.connected, false); }
  t.music.dispose();
});

test("sound suspended or muted: nothing resumes the context and no hit is kept for later", () => {
  const t = setup(), sfx = createSfx({ ring: () => assert.fail("rang") });
  t.ac.state = "suspended";
  for (let i = 0; i < 20; i++) sfx.play({ t: "fight" });
  t.ac.state = "running"; /** @type {any} */ (globalThis).__hearthMuted = true;
  sfx.play({ t: "fight" });
  assert.deepEqual([t.ac.resumed, t.sources.length, t.nodes.length], [0, 0, 0]);
  t.music.dispose();
});

test("ten times in and out, some left while loading: nothing stays playing, connected or listening", async () => {
  const t = setup();
  t.music.dispose();
  for (let i = 0; i < 10; i++) {
    const m = t.make(); m.update(true, 0);
    if (i % 2) { await loaded(); m.update(true, 0); m.strike(0.56); m.swell(3); }
    m.dispose(); await loaded(); m.update(true, 0); m.strike();
  }
  assert.ok(t.sources.length > 0);
  assert.equal(t.live().length, 0);
  assert.ok(t.nodes.every((x) => !x.connected));
  assert.equal(t.doc.count(), 0);
});

test("a missing file is asked for once: the game goes on without it", async () => {
  const t = setup({ missing: ["crowd", "bell"] });
  await on(t); t.music.update(true, 0);
  assert.deepEqual([t.live().length, t.music.crowd], [1, false]);
  t.music.strike(); t.music.swell(3);
  assert.equal(t.sources.length, 1);
  const next = t.make();
  next.update(true, 0); await loaded(); next.update(true, 0);
  assert.equal(t.asked.filter((u) => u.startsWith("crowd") || u.startsWith("bell")).length, 2);
  t.music.dispose(); next.dispose();
});
