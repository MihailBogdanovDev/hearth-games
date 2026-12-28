// Couch Cup's recorded music and crowd (screen/music.js) on a stand-in audio graph.
import test from "node:test";
import assert from "node:assert/strict";
import { createMatchMusic, TRACKS, LEVEL, DUCKED, MAX_DUCK, crowdGain } from "../screen/music.js";
import { fakeAudio } from "../../../test/fixtures/fake-audio.js";

let n = 0;
/** @param {{ missing?: string[] }} [o] */
function setup({ missing = [] } = {}) {
  const a = fakeAudio(), asked = /** @type {string[]} */ ([]);
  /** @type {any} */ (globalThis).__hearthAudio = a.ac;
  const id = n++; // a file that failed is remembered by its address
  const tracks = { music: { ...TRACKS.music, url: `ring-${id}` }, crowd: { ...TRACKS.crowd, url: `crowd-${id}` } };
  const get = async (/** @type {string} */ url) => { asked.push(url); return { ok: !missing.some((m) => url.startsWith(m)), arrayBuffer: async () => url }; };
  const make = () => createMatchMusic({ fetch: get, tracks, doc: a.doc });
  const live = () => a.sources.filter((s) => !s.stopped);
  const gain = (/** @type {string} */ name) => live().find((s) => s.buffer.data.startsWith(name)).to.gain;
  return { ...a, make, asked, live, gain, music: make() };
}
const loaded = () => new Promise((r) => setTimeout(r, 0));
/** Sound on, files in, playing. */
async function on(t) { t.music.update(true, 0); await loaded(); t.music.update(true, 0); }
test.afterEach(() => { delete (/** @type {any} */ (globalThis)).__hearthAudio; });

test("sound off or no context: nothing is fetched", async () => {
  const t = setup();
  t.music.update(false, 0);
  delete (/** @type {any} */ (globalThis)).__hearthAudio;
  t.music.update(true, 0);
  await loaded();
  assert.deepEqual([t.asked.length, t.sources.length], [0, 0]);
});

test("music and crowd: one looping source each between their loop points, fetched once", async () => {
  const t = setup();
  t.music.update(true, 0);
  assert.equal(t.music.crowd, false, "the synthesized bed stands in while it loads");
  await on(t); t.music.update(true, 0);
  assert.equal(t.music.crowd, true);
  assert.deepEqual(t.live().map((s) => [s.loop, s.loopStart, s.loopEnd, s.started]), [[true, 0.5, 48.5, 0], [true, 0.5, 42.75, 0.5]]);
  assert.equal(t.asked.length, 2);
  t.music.dispose();
});

test("off stops both, on plays them again without fetching again", async () => {
  const t = setup();
  await on(t);
  t.music.update(false, 0);
  assert.deepEqual([t.live().length, t.music.crowd], [0, false]);
  t.music.update(true, 0);
  assert.deepEqual([t.live().length, t.asked.length], [2, 2]);
  t.music.dispose();
});

test("the crowd rises with the excitement and stays under the music's level", async () => {
  const t = setup();
  await on(t);
  assert.equal(t.gain("crowd").value, crowdGain(0));
  t.music.update(true, 1);
  assert.equal(t.gain("crowd").value, crowdGain(1));
  assert.ok(crowdGain(1) > 2 * crowdGain(0) && crowdGain(1) < LEVEL);
  t.music.dispose();
});

test("the music ducks to 35 % within 0.15 s and is back within 0.5 s; the crowd does not move", async () => {
  const t = setup();
  await on(t);
  t.music.duck("line", true);
  const [, down] = t.gain("ring").log;
  assert.equal(down[1], LEVEL * DUCKED);
  assert.ok(down[2] <= 0.15);
  assert.equal(t.gain("crowd").value, crowdGain(0));
  t.ac.currentTime = 2;
  t.music.duck("line", false);
  const back = t.gain("ring").log.at(-1);
  assert.equal(back[1], LEVEL);
  assert.ok(back[2] - 2 <= 0.5);
  t.music.dispose();
});

test("a voice that never ends: the music is back within 8 s, scheduled on the audio clock", async () => {
  const t = setup();
  await on(t);
  t.music.duck("siuu", true);
  assert.deepEqual(t.gain("ring").log.at(-1), ["ramp", LEVEL, MAX_DUCK]);
  assert.ok(MAX_DUCK <= 8);
  t.music.dispose();
});

test("two voices: down until both are done, and a second 'done' changes nothing", async () => {
  const t = setup();
  await on(t);
  t.music.duck("line", true); t.music.duck("siuu", true);
  t.music.duck("line", false);
  assert.equal(t.gain("ring").log[1][1], LEVEL * DUCKED);
  t.music.duck("siuu", false);
  const calls = t.gain("ring").log.length;
  t.music.duck("siuu", false);
  assert.equal(t.gain("ring").log.length, calls);
  t.music.dispose();
});

test("ten matches, some left while loading: nothing stays playing or connected", async () => {
  const t = setup();
  for (let i = 0; i < 10; i++) {
    const m = t.make(); m.update(true, 0);
    if (i % 2) { await loaded(); m.update(true, 0); }
    m.dispose(); await loaded(); m.update(true, 0);
  }
  assert.ok(t.sources.length > 0);
  assert.equal(t.live().length, 0);
  assert.ok(t.nodes.every((x) => !x.connected));
});

test("a missing file is asked for once: the other still plays, and no music comes back for it", async () => {
  const t = setup({ missing: ["crowd"] });
  await on(t); t.music.update(true, 0);
  assert.deepEqual([t.live().length, t.music.crowd], [1, false]);
  const next = t.make();
  next.update(true, 0); await loaded();
  assert.equal(t.asked.filter((u) => u.startsWith("crowd")).length, 1);
  t.music.dispose(); next.dispose();
});

test("a hidden tab pauses the music where it was; the crowd goes on", async () => {
  const t = setup();
  await on(t);
  t.ac.currentTime = 10;
  t.doc.hidden = true; t.doc.fire("visibilitychange");
  t.music.update(true, 0);
  assert.deepEqual(t.live().map((s) => s.buffer.data.split("-")[0]), ["crowd"]);
  t.ac.currentTime = 100;
  t.doc.hidden = false; t.doc.fire("visibilitychange");
  t.music.update(true, 0);
  assert.deepEqual([t.live().length, t.live().at(-1).started], [2, 10]);
  t.ac.currentTime = 150; // 10 + 50 s: once round the loop (0.5 to 48.5)
  t.music.update(false, 0); t.music.update(true, 0);
  assert.equal(t.live().find((s) => s.buffer.data.startsWith("ring")).started, 12);
  t.music.dispose();
  assert.equal(t.doc.count(), 0);
});
