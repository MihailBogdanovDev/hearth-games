// Sound v2: event recipes, countdown beeps, limiters, the engine curve and mix, and the Web Audio runtime (docs/29 §7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_VOL, MAX_ENGINES, soundsFor, countdownBeep, createSkid, createGate, engineNote, mixEngines } from "../screen/sfx.js";
import { EVENT_GAPS } from "../screen/sfx-map.js";
import { ITEM_KINDS } from "../items.js";
import { VTOP as VMAX } from "../kart.js";

const EVENTS = ["go", "wall", "bump", "lap", "finallap", "finish", "respawn", "beep", "skid", "drift", "boost", "land", "trick", "item", "cheer"];

test("every recipe stays ≤ MAX_VOL with finite fields", () => {
  assert.equal(MAX_VOL, 0.25);
  for (const t of EVENTS) {
    const vs = soundsFor({ t });
    assert.ok(vs.length > 0, t);
    for (const v of vs) {
      assert.ok(v.vol > 0 && v.vol <= MAX_VOL, `${t} vol ${v.vol}`);
      for (const k of ["dur", "vol", "at", "freq", "freqEnd"]) if (k in v) assert.ok(Number.isFinite(/** @type {any} */ (v)[k]), `${t}.${k}`);
      assert.ok(v.dur > 0 && v.dur < 3);
    }
  }
});

test("finish is 4 notes rising", () => {
  const notes = soundsFor({ t: "finish" }).filter((v) => v.kind === "tone").sort((a, b) => (a.at || 0) - (b.at || 0));
  assert.equal(notes.length, 4);
  for (let i = 1; i < 4; i++) { assert.ok((notes[i].freq || 0) > (notes[i - 1].freq || 0)); assert.ok((notes[i].at || 0) > (notes[i - 1].at || 0)); }
});

test("unknown or invalid → []", () => {
  for (const e of [null, undefined, 3, "go", {}, { t: "nope" }]) assert.deepEqual(soundsFor(e), []);
});

test("countdownBeep fires on 3→2→1 transitions only", () => {
  let prev = null, beeps = 0;
  for (let left = 3; left > -0.5; left -= 1 / 30) {
    if (countdownBeep(prev, left)) beeps++;
    if (countdownBeep(left, left)) assert.fail("a repeated frame must not beep");
    prev = left;
  }
  assert.equal(beeps, 3);
});

test("skid rate limit: one burst per 0.25 s per car, none when slow or gripping", () => {
  const sk = createSkid();
  let n = 0;
  for (let t = 0; t < 1; t += 1 / 60) if (sk.should("a", 5, 30, t)) n++;
  assert.equal(n, 4);
  assert.equal(sk.should("b", 5, 10, 0), false, "too slow");
  assert.equal(sk.should("c", 2, 40, 0), false, "gripping");
  assert.equal(sk.should("b", 5, 20, 0), true, "per-car limiter");
});

test("engineNote: idle at 0, 4 gears (3 drops), cutoff and gain rise, gain ≤ 0.07", () => {
  const idle = engineNote(0);
  assert.ok(idle.freq >= 60 && idle.freq <= 80);
  let drops = 0, prev = engineNote(0);
  for (let v = 0.05; v <= VMAX; v += 0.05) {
    const n = engineNote(v);
    assert.ok(n.freq >= 60 && n.freq <= 200, `freq ${n.freq}`);
    if (n.freq < prev.freq - 1) drops++;
    assert.ok(n.cutoff >= prev.cutoff && n.gain >= prev.gain - 1e-12);
    assert.ok(n.gain <= 0.07 + 1e-12);
    prev = n;
  }
  assert.equal(drops, 3);
  assert.deepEqual(engineNote(-10), engineNote(10), "reverse sounds like forward");
});

// ---- createSfx runtime with a stub AudioContext ----
import { createSfx } from "../screen/sfx.js";

function fakeAudio(state = "running") {
  const log = { osc: [], nodes: 0, resumed: 0 };
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const node = (extra = {}) => { log.nodes++; return { connect() {}, disconnect() {}, gain: param(), frequency: param(), Q: param(), detune: param(), ...extra }; };
  const ac = {
    state, currentTime: 0, sampleRate: 8000, destination: node(),
    resume() { log.resumed++; return Promise.resolve(); },
    createGain: () => node(), createBiquadFilter: () => node({ type: "lowpass" }),
    createBuffer: (_c, len) => ({ sampleRate: 8000, getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => node({ start() {}, stop() {}, loop: false, buffer: null }),
    createOscillator: () => {
      const o = node({ type: "sine", started: 0, stopped: 0, start() { o.started++; }, stop() { o.stopped++; } });
      log.osc.push(o); return o;
    },
  };
  return { ac, log };
}
const withAudio = (ac, fn) => { const g = /** @type {any} */ (globalThis); const old = g.__hearthAudio; g.__hearthAudio = ac; try { fn(); } finally { g.__hearthAudio = old; } };
const live = (log) => log.osc.filter((o) => o.started > o.stopped).length;

test("play renders voices through the shell's context", () => {
  const { ac, log } = fakeAudio();
  withAudio(ac, () => { const s = createSfx(); s.play({ t: "finish" }); });
  assert.equal(log.osc.length, 4);
  assert.ok(log.osc.every((o) => o.started === 1 && o.stopped === 1), "one-shots schedule their own stop");
});

test("nothing without audio; suspended → resume, no nodes", () => {
  withAudio(undefined, () => { const s = createSfx(); s.play({ t: "go" }); s.engines([{ id: "a", seat: 0, v: 10 }]); s.stop(); });
  const { ac, log } = fakeAudio("suspended");
  withAudio(ac, () => { const s = createSfx(); s.play({ t: "go" }); s.engines([{ id: "a", seat: 0, v: 10 }]); });
  assert.ok(log.resumed >= 1);
  assert.equal(log.osc.length, 0);
});

test("engines: humans first by seat, then the fastest AIs, never more than 4, fillers quiet", () => {
  const humans = [{ id: "h1", seat: 1, v: 5 }, { id: "h0", seat: 0, v: 9 }];
  const ais = [{ id: "a", seat: 2, v: 10, human: false }, { id: "b", seat: 3, v: 28, human: false }, { id: "c", seat: 4, v: 20, human: false }];
  const mix = mixEngines([...ais, ...humans]);
  assert.equal(MAX_ENGINES, 4);
  assert.deepEqual(mix.map((m) => m.id), ["h0", "h1", "b", "c"]);
  assert.deepEqual(mix.map((m) => m.level > 0.5), [true, true, false, false]);
  assert.equal(mixEngines([1, 2, 3, 4, 5].map((n) => ({ id: "x" + n, seat: n, v: n }))).length, 4, "5 humans: 4 engines");
  assert.deepEqual(mixEngines([]), []);
  assert.deepEqual(mixEngines(/** @type {any} */ (null)), []);
  assert.deepEqual(mixEngines([{ id: "n", v: NaN }]), [], "junk speeds ignored");
});

test("engines follow the mix: built once, rebuilt on a new id, stopped when dropped, silenced by stop()", () => {
  const { ac, log } = fakeAudio();
  withAudio(ac, () => {
    const s = createSfx();
    const a = { id: "a", seat: 0, v: 20 }, b = { id: "b", seat: 1, v: 30 };
    for (let i = 0; i < 5; i++) s.engines([a, b]);
    const perEngine = log.osc.length / 2;
    assert.ok(perEngine >= 1 && Number.isInteger(perEngine), log.osc.length + " oscillators");
    assert.equal(live(log), 2 * perEngine);
    s.engines([a]);
    assert.equal(live(log), perEngine, "b dropped");
    s.engines([{ id: "c", seat: 0, v: 5 }]);
    assert.equal(live(log), perEngine, "new id: old stopped, new started");
    assert.equal(log.osc.length, 3 * perEngine, "engines a, b and c built so far");
    s.engines([1, 2, 3, 4, 5, 6].map((n) => ({ id: "k" + n, seat: n, v: 10, human: n < 3 })));
    assert.equal(live(log), 4 * perEngine, "never more than four engines");
    s.stop();
    assert.equal(live(log), 0, "stop() silences everything");
  });
});

test("mute: __hearthMuted silences sounds and stops engines, unmuting resumes", () => {
  const { ac, log } = fakeAudio();
  const g = /** @type {any} */ (globalThis);
  withAudio(ac, () => {
    const s = createSfx();
    s.engines([{ id: "a", seat: 0, v: 20 }]);
    const per = log.osc.length;
    assert.equal(live(log), per);
    g.__hearthMuted = true;
    try {
      s.play({ t: "finish" }, 1);
      s.engines([{ id: "a", seat: 0, v: 20 }]);
      assert.equal(live(log), 0, "engines stopped");
      assert.equal(log.osc.length, per, "no new voices while muted");
    } finally { g.__hearthMuted = false; }
    s.play({ t: "finish" }, 2);
    assert.equal(log.osc.length, per + 4);
  });
});

test("per-type limiter drops a repeat inside the gap, other types pass", () => {
  const { ac, log } = fakeAudio();
  withAudio(ac, () => {
    const s = createSfx();
    s.play({ t: "wall" }, 1);
    const n = log.osc.length;
    s.play({ t: "wall" }, 1.05);
    assert.equal(log.osc.length, n, "second thud within 0.12 s dropped");
    s.play({ t: "wall" }, 1.2);
    assert.ok(log.osc.length > n);
  });
  const gate = createGate(EVENT_GAPS);
  assert.equal(gate.ok("lap", 0), true);
  assert.equal(gate.ok("lap", 0), true, "unlisted types always pass");
});

// ---- v2 recipes ----
const sig = (/** @type {any} */ e) => JSON.stringify(soundsFor(e));

test("every item has distinct use and hit sounds; a shield block clinks; unknown kinds are silent", () => {
  assert.equal(ITEM_KINDS.length, 6);
  const uses = ITEM_KINDS.map((kind) => sig({ t: "use", kind }));
  assert.ok(uses.every((u) => u !== "[]"));
  assert.equal(new Set(uses).size, 6);
  const hits = ["oil", "boombox", "paint", "drone"].map((kind) => sig({ t: "hit", kind }));
  assert.equal(new Set(hits).size, 4);
  assert.notEqual(sig({ t: "hit", kind: "drone", blocked: true }), sig({ t: "hit", kind: "drone" }));
  assert.equal(sig({ t: "hit", kind: "drone", blocked: true }), sig({ t: "hit", kind: "oil", blocked: true }), "a block sounds the same for any item");
  assert.deepEqual(soundsFor({ t: "use", kind: "bazooka" }), []);
  assert.deepEqual(soundsFor({ t: "hit", kind: "bazooka" }), []);
  for (const kind of ITEM_KINDS) for (const e of [{ t: "use", kind }, { t: "hit", kind }, { t: "hit", kind, blocked: true }])
    for (const v of soundsFor(e)) assert.ok(v.vol <= MAX_VOL && v.dur < 3 && Number.isFinite(v.vol), sig(e));
});

test("boost sources: whooshes sweep up, slipstream is the quietest, unknown source still whooshes", () => {
  for (const src of ["pad", "nitro", "mini", "rocket", "trick", "slip"]) assert.ok(soundsFor({ t: "boost", src }).length > 0, src);
  const peak = (/** @type {string} */ src) => Math.max(...soundsFor({ t: "boost", src }).map((v) => v.vol));
  for (const src of ["pad", "nitro", "mini", "rocket", "trick"]) assert.ok(peak("slip") < peak(src), src);
  const sweep = soundsFor({ t: "boost", src: "pad" })[0].filter;
  assert.ok(sweep && (sweep.freqEnd || 0) > sweep.freq, "the whoosh sweeps up");
  assert.ok(soundsFor({ t: "boost" }).length > 0);
});

test("drift screech: higher tier is shriller and louder; tier-up ping rises per tier", () => {
  const sk = (/** @type {number} */ tier) => soundsFor({ t: "skid", tier })[0];
  for (const t of [1, 2, 3]) {
    assert.ok((sk(t).filter?.freq || 0) > (sk(t - 1).filter?.freq || 0));
    assert.ok(sk(t).vol > sk(t - 1).vol);
  }
  assert.deepEqual(soundsFor({ t: "skid" }), soundsFor({ t: "skid", tier: 0 }), "no tier = plain slide");
  const ping = (/** @type {number} */ tier) => soundsFor({ t: "drift", tier })[0].freq || 0;
  assert.ok(ping(1) < ping(2) && ping(2) < ping(3));
  assert.equal(ping(9), ping(3), "tier clamps to 3");
});

test("landing thud scales with speed and stays bounded", () => {
  const thud = (/** @type {number} */ v) => soundsFor({ t: "land", v })[0].vol;
  assert.ok(thud(5) < thud(30));
  assert.ok(thud(300) <= MAX_VOL);
  assert.ok(soundsFor({ t: "land" }).length > 0, "missing speed still thuds");
});

test("podium cheer and finish crowd are long noise swells; GO is higher than the beeps; finallap rises", () => {
  const cheer = soundsFor({ t: "cheer" });
  assert.ok(cheer.some((v) => v.kind === "noise" && v.dur >= 1));
  assert.ok(soundsFor({ t: "finish" }).some((v) => v.kind === "noise"), "crowd under the fanfare");
  const fl = soundsFor({ t: "finallap" }).sort((a, b) => (a.at || 0) - (b.at || 0));
  assert.ok(fl.length === 3 && (fl[2].freq || 0) > (fl[0].freq || 0));
  assert.ok((soundsFor({ t: "go" })[0].freq || 0) > (soundsFor({ t: "beep" })[0].freq || 0));
});
