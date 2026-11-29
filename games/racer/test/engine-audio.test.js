// The recorded engine (idle + load loops): the pure mix/pitch model, the throttle tracker, the synth fallback, and the shipped files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync, existsSync } from "node:fs";
import { engineMix, engineBackend, detuneCents, createEngineTracker, ENGINE, ENGINE_FILES } from "../screen/sfx-map.js";
import { createSfx } from "../screen/sfx.js";
import { VTOP } from "../kart.js";

const speeds = Array.from({ length: 82 }, (_, i) => (i / 81) * VTOP * 1.35);
const nondecreasing = (xs, what) => xs.forEach((x, i) => i && assert.ok(x >= xs[i - 1] - 1e-9, `${what} fell at ${i}: ${xs[i - 1]} → ${x}`));

test("engineMix: pitch and filter rise monotonically with speed (on and off the gas)", () => {
  for (const th of [0, 0.5, 1]) {
    nondecreasing(speeds.map((v) => engineMix(v, th).idleRate), `idleRate th=${th}`);
    nondecreasing(speeds.map((v) => engineMix(v, th).loadRate), `loadRate th=${th}`);
    nondecreasing(speeds.map((v) => engineMix(v, th).cutoff), `cutoff th=${th}`);
  }
  nondecreasing([0, 0.25, 0.5, 0.75, 1].map((th) => engineMix(20, th).cutoff), "cutoff by throttle");
  const idle = engineMix(0, 0), top = engineMix(VTOP, 1);
  assert.ok(idle.idleRate >= 0.8 && idle.idleRate <= 1.0, "idle pitch " + idle.idleRate);
  assert.ok(top.loadRate >= 1.4 && top.loadRate <= 2.2, "top pitch " + top.loadRate);
  assert.deepEqual(engineMix(-12, 1), engineMix(12, 1), "reverse sounds like forward");
});

test("engineMix: idle→load crossfade is equal-power, idle at rest, load at speed", () => {
  for (const v of speeds) {
    const m = engineMix(v, 1);
    assert.ok(Math.abs(m.idleGain ** 2 + m.loadGain ** 2 - ENGINE.gain ** 2) < 1e-9, `power at ${v}`);
  }
  assert.equal(engineMix(0, 0).loadGain, 0);
  assert.ok(engineMix(0, 0).idleGain > 0);
  assert.ok(engineMix(VTOP, 1).idleGain < 1e-6 && engineMix(VTOP, 1).loadGain > 0);
  nondecreasing(speeds.map((v) => engineMix(v, 1).loadGain), "loadGain");
  nondecreasing(speeds.map((v) => -engineMix(v, 1).idleGain), "idleGain falls");
});

test("engineMix: lifting off the gas drops gain and pitch; a boost blip kicks both up; junk is safe", () => {
  const on = engineMix(22, 1), off = engineMix(22, 0), blip = engineMix(22, 1, 1);
  assert.ok(off.loadGain < on.loadGain && off.loadRate < on.loadRate && off.cutoff < on.cutoff);
  assert.ok(blip.loadRate > on.loadRate && blip.loadGain > on.loadGain && blip.idleRate > on.idleRate);
  for (const bad of [NaN, undefined, "x", Infinity]) for (const f of Object.values(engineMix(/** @type {any} */ (bad), /** @type {any} */ (bad), /** @type {any} */ (bad)))) assert.ok(Number.isFinite(f));
});

test("detuneCents: stable per id, within range, spreads four karts", () => {
  assert.equal(detuneCents("p1"), detuneCents("p1"));
  const ids = ["p1", "p2", "p3", "p4", "bot-7"], cs = ids.map(detuneCents);
  for (const c of cs) assert.ok(Math.abs(c) <= ENGINE.detuneCents);
  assert.ok(new Set(cs.map((c) => c.toFixed(2))).size >= 4, "distinct detunes " + cs);
});

/** Drive the tracker like the screen does: a 60 fps frame loop reading a 30 Hz kart state. */
function drive(tr, id, vAt, from, to, boostAt = () => 0) {
  let out = { th: 0, blip: 0 };
  for (let t = from; t < to; t += 1 / 60) out = tr.update(id, vAt(Math.floor(t * 30) / 30), boostAt(t), t);
  return out;
}

test("tracker: accelerating and holding top speed = on the gas; coasting and braking = off; standing = off", () => {
  const tr = createEngineTracker();
  assert.ok(drive(tr, "a", () => 0, 0, 1).th < 0.05, "standing still");
  assert.ok(drive(tr, "a", (t) => Math.min(VTOP, 12 * (t - 1)), 1, 2.5).th > 0.9, "launching");
  assert.ok(drive(tr, "a", () => VTOP, 2.5, 4).th > 0.9, "flat out at top speed");
  const coast = (t) => VTOP * Math.exp(-0.35 * (t - 4));
  assert.ok(drive(tr, "a", coast, 4, 5.5).th < 0.2, "coasting");
  const t2 = createEngineTracker();
  assert.ok(drive(t2, "b", (t) => Math.max(0, 25 - 30 * t), 0, 0.8).th < 0.2, "braking");
});

test("tracker: a boost pickup fires a blip that decays; per-kart state is independent", () => {
  const tr = createEngineTracker();
  drive(tr, "a", () => 20, 0, 1);
  const at = (t) => (t >= 1 ? 1.0 : 0);
  const peak = tr.update("a", 20, at(1.02), 1.02).blip;
  assert.ok(peak > 0.8, "blip " + peak);
  assert.ok(drive(tr, "a", () => 20, 1.02, 2.5, at).blip < 0.05, "decayed");
  assert.equal(tr.update("z", 20, 0, 3).blip, 0, "another kart is unaffected");
});

test("engineBackend: synth until BOTH loops are decoded", () => {
  assert.equal(engineBackend(null), "synth");
  assert.equal(engineBackend(undefined), "synth");
  assert.equal(engineBackend({ idle: {} }), "synth");
  assert.equal(engineBackend({ idle: {}, load: {} }), "sample");
});

// ---- the runtime graph with a stub AudioContext ----
function fakeAudio() {
  const log = { osc: [], src: [] };
  const param = () => ({ value: 0, calls: [], setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime(v) { this.calls.push(v); }, cancelScheduledValues() {} });
  const node = (extra = {}) => ({ connect() {}, disconnect() {}, gain: param(), frequency: param(), Q: param(), detune: param(), playbackRate: param(), ...extra });
  const ac = {
    state: "running", currentTime: 0, sampleRate: 8000, destination: node(), resume: () => Promise.resolve(),
    createGain: () => node(), createBiquadFilter: () => node({ type: "lowpass" }),
    createBuffer: (_c, len) => ({ sampleRate: 8000, duration: len / 8000, getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => { const s = node({ started: 0, stopped: 0, start() { s.started++; }, stop() { s.stopped++; }, loop: false, buffer: null }); log.src.push(s); return s; },
    createOscillator: () => { const o = node({ type: "sine", started: 0, stopped: 0, start() { o.started++; }, stop() { o.stopped++; } }); log.osc.push(o); return o; },
  };
  return { ac, log };
}
const withAudio = async (ac, fn) => { const g = /** @type {any} */ (globalThis); const old = g.__hearthAudio; g.__hearthAudio = ac; try { await fn(); } finally { g.__hearthAudio = old; } };
const bufs = () => ({ idle: /** @type {any} */ ({ duration: 2 }), load: /** @type {any} */ ({ duration: 1.9 }) });
const liveSrc = (log) => log.src.filter((s) => s.started > s.stopped && s.buffer && s.buffer.duration).length;
const liveOsc = (log) => log.osc.filter((o) => o.started > o.stopped).length;

test("sample engine: two looping detuned sources per kart, pitched by speed, stopped when dropped", async () => {
  const { ac, log } = fakeAudio();
  await withAudio(ac, () => {
    const s = createSfx({ buffers: bufs() });
    const a = { id: "a", seat: 0, v: 5 }, b = { id: "b", seat: 1, v: 25 };
    s.engines([a, b]); s.engines([a, b]);
    const eng = log.src.filter((x) => x.buffer);
    assert.equal(eng.length, 4, "idle + load for each of two karts, built once");
    assert.equal(liveOsc(log), 0, "no oscillators on the sample path");
    assert.ok(eng.every((x) => x.loop === true));
    assert.notEqual(eng[0].detune.value, eng[2].detune.value, "karts detuned apart");
    s.engines([a]);
    assert.equal(liveSrc(log), 2, "b dropped");
    s.stop();
    assert.equal(liveSrc(log), 0);
  });
});

test("fallback: no loops (or a failed load) keeps the oscillator engine; loops arriving later swap it out", async () => {
  const { ac, log } = fakeAudio();
  await withAudio(ac, async () => {
    const bad = createSfx({ load: () => Promise.resolve(null) });
    bad.engines([{ id: "a", seat: 0, v: 10 }]); await Promise.resolve(); await Promise.resolve();
    bad.engines([{ id: "a", seat: 0, v: 12 }]);
    assert.equal(liveOsc(log), 2, "synth engine still running after a failed load");
    assert.equal(log.src.filter((x) => x.buffer).length, 0);
    bad.stop();
    const throws = createSfx({ load: () => Promise.reject(new Error("decode")) });
    throws.engines([{ id: "a", seat: 0, v: 10 }]); await Promise.resolve(); await Promise.resolve();
    throws.engines([{ id: "a", seat: 0, v: 10 }]);
    assert.equal(liveOsc(log), 2, "a rejected load is swallowed");
    throws.stop();
    const late = createSfx({ load: () => Promise.resolve(bufs()) });
    late.engines([{ id: "a", seat: 0, v: 10 }]);
    assert.equal(liveOsc(log), 2, "synth while loading");
    await Promise.resolve(); await Promise.resolve();
    late.engines([{ id: "a", seat: 0, v: 10 }]);
    assert.equal(liveOsc(log), 0, "synth stopped");
    assert.equal(liveSrc(log), 2, "sample engine took over");
    late.stop();
  });
});

test("shipped loops exist in both formats and stay inside the size budget", () => {
  let total = 0;
  for (const n of Object.values(ENGINE_FILES)) for (const ext of ["ogg", "m4a"]) {
    const f = new URL(`../assets/sfx/${n}.${ext}`, import.meta.url);
    assert.ok(existsSync(f), `${n}.${ext} missing`);
    const size = statSync(f).size;
    assert.ok(size > 2000 && size <= 150_000, `${n}.${ext} ${size} B`);
    total += size;
  }
  assert.ok(total <= 300_000, `loops total ${total} B > 300 KB`);
});
