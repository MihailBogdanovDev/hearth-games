// Unit tests for the event → sound-recipe mapping (screen/sfx.js). Synthesis itself runs in the browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { soundsFor, MAX_VOL, createSfx } from "../screen/sfx.js";

const vols = (list) => list.map((v) => v.vol);

test("unknown or malformed events make no sound", () => {
  assert.deepEqual(soundsFor({ t: "nope" }), []);
  assert.deepEqual(soundsFor(null), []);
  assert.deepEqual(soundsFor({}), []);
});

test("every voice is a tone or noise with sane, capped parameters", () => {
  const events = [
    { t: "kick", power: 1300 }, { t: "kick", power: 500 }, { t: "pass" }, { t: "tackle" }, { t: "steal" },
    { t: "post" }, { t: "save", caught: true }, { t: "save", caught: false }, { t: "goal", team: "red" },
    { t: "whistle", kind: "kickoff" }, { t: "whistle", kind: "golden" }, { t: "whistle", kind: "fulltime" },
  ];
  for (const e of events) {
    const list = soundsFor(e);
    assert.ok(list.length > 0, `${e.t} makes a sound`);
    for (const v of list) {
      assert.ok(v.kind === "tone" || v.kind === "noise", `${e.t} kind`);
      assert.ok(v.dur > 0 && v.dur <= 3, `${e.t} dur ${v.dur}`);
      assert.ok(v.vol > 0 && v.vol <= MAX_VOL, `${e.t} vol ${v.vol}`);
      assert.ok((v.at ?? 0) >= 0, `${e.t} start offset`);
      assert.ok(v.kind === "noise" || (v.freq > 20 && v.freq < 8000), `${e.t} freq`);
    }
  }
});

test("a harder kick is louder", () => {
  assert.ok(Math.max(...vols(soundsFor({ t: "kick", power: 1300 }))) > Math.max(...vols(soundsFor({ t: "kick", power: 500 }))));
  assert.deepEqual(soundsFor({ t: "kick", power: NaN }), soundsFor({ t: "kick", power: 500 }), "bad power → softest kick");
});

test("whistles: kickoff 1 blast, golden 2, full time 3", () => {
  const blasts = (kind) => soundsFor({ t: "whistle", kind }).filter((v) => v.kind === "tone").length;
  assert.equal(blasts("kickoff"), 1);
  assert.equal(blasts("golden"), 2);
  assert.equal(blasts("fulltime"), 3);
});

test("a goal brings the crowd: a long noise swell", () => {
  const roar = soundsFor({ t: "goal", team: "blue" }).find((v) => v.kind === "noise" && v.dur >= 1.5);
  assert.ok(roar, "crowd roar");
});

test("v2 sounds: header thud, loft whoosh, bar ring and crowd swell are sane", async () => {
  for (const e of [{ t: "header" }, { t: "loft" }, { t: "bar" }, { t: "swell" }]) {
    const list = soundsFor(e);
    assert.ok(list.length > 0, `${e.t} makes a sound`);
    for (const v of list) assert.ok(v.dur > 0 && v.dur <= 3 && v.vol > 0 && v.vol <= MAX_VOL, `${e.t}`);
  }
  const { nearGoal } = await import("../screen/sfx.js");
  assert.equal(nearGoal(800, 1400, 1600), true, "entering the right zone");
  assert.equal(nearGoal(800, 150, 1600), true, "entering the left zone");
  assert.equal(nearGoal(1400, 1450, 1600), false, "already inside");
  assert.equal(nearGoal(1450, 900, 1600), false, "leaving");
  assert.equal(nearGoal(700, 900, 1600), false, "midfield");
  assert.equal(nearGoal(null, 1500, 1600), false, "no previous frame: no swell on mount");
});

test("SIUU: a crowd-roar swell plus a synthesized formant vowel, or just the roar when the voice is spoken", () => {
  const all = soundsFor({ t: "siuu", by: "p1" }), roarOnly = soundsFor({ t: "siuu", by: "p1", spoken: true });
  for (const v of all) assert.ok(v.dur > 0 && v.dur <= 3 && v.vol > 0 && v.vol <= MAX_VOL && (v.at ?? 0) >= 0, JSON.stringify(v));
  assert.ok(roarOnly.length > 0 && roarOnly.every((v) => v.kind === "noise"), "the roar is all noise");
  assert.ok(roarOnly.some((v) => v.attack >= 0.8), "it swells");
  const vowel = all.filter((v) => v.kind === "tone");
  assert.ok(vowel.length >= 2, "two formants");
  assert.ok(vowel.every((v) => v.wave === "sawtooth" && v.dur >= 2 && v.freq < 200), "a long buzzy low voice");
  const f2 = vowel.find((v) => v.filter.freq > 2000);
  assert.ok(f2 && f2.filter.freqEnd < 1000, "F2 glides from ee to oo");
  assert.ok(all.length > roarOnly.length);
});

// ---------- optional SIUU recording (voice.js) ----------
import { loadSiuu, createSiuuPlayer } from "../screen/voice.js";

test("loadSiuu: 404, network failure, empty body and no fetch all give null (the synthesized vowel stays)", async () => {
  const f = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    assert.equal(await loadSiuu("/x/siuu.mp3"), null);
    globalThis.fetch = async () => { throw new Error("offline"); };
    assert.equal(await loadSiuu("/x/siuu.mp3"), null);
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) });
    assert.equal(await loadSiuu("/x/siuu.mp3"), null);
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
    assert.equal((await loadSiuu("/x/siuu.mp3")).byteLength, 8);
    globalThis.fetch = undefined;
    assert.equal(await loadSiuu("/x/siuu.mp3"), null);
  } finally { globalThis.fetch = f; }
});

test("siuu player: no AudioContext = onEnd once, immediately; with one it plays through the shell context and ends once", async () => {
  const p = createSiuuPlayer(new ArrayBuffer(8));
  let n = 0; p.play(() => n++); p.stop();
  assert.equal(n, 1); assert.equal(p.available, false);
  const started = []; let onended = null;
  const ac = {
    destination: {}, decodeAudioData: async () => ({ duration: 2 }),
    createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }),
    createBufferSource: () => ({ connect() {}, disconnect() {}, stop() {}, start() { started.push(1); }, set onended(f) { onended = f; }, get onended() { return onended; } }),
  };
  globalThis.__hearthAudio = ac;
  try {
    const q = createSiuuPlayer(new ArrayBuffer(8)); let m = 0;
    q.play(() => m++);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(started.length, 1); assert.equal(m, 0, "still playing");
    onended(); onended?.();
    assert.equal(m, 1, "ended once");
    let bad = 0; ac.decodeAudioData = async () => { throw new Error("bad audio"); };
    createSiuuPlayer(new ArrayBuffer(8)).play(() => bad++);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(bad, 1, "undecodable audio frees the caller");
  } finally { delete globalThis.__hearthAudio; }
});

test("play() does not wake a suspended context while muted (the shell's Off), and does otherwise", () => {
  const g = /** @type {any} */ (globalThis);
  let resumed = 0;
  g.__hearthAudio = { state: "suspended", resume: () => { resumed++; return Promise.resolve(); } };
  try {
    g.__hearthMuted = true;
    createSfx().play({ t: "kick", power: 900 });
    assert.equal(resumed, 0);
    delete g.__hearthMuted;
    createSfx().play({ t: "kick", power: 900 });
    assert.equal(resumed, 1);
  } finally { delete g.__hearthAudio; delete g.__hearthMuted; }
});
