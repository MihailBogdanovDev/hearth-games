// @ts-check
// Sofa Speedway sound v2 (docs/29 §7): the effects are synthesized with Web Audio; the engine is two recorded CC0 loops
// (assets/sfx/engine-idle|load, decoded once, same-origin) with the old oscillator engine as the fallback. The pure half (event → voice recipes, beep trigger, limiters, engine curve, engine mix) lives in
// sfx-map.js and is unit-tested; createSfx() below renders it through the shell's audio context (window.__hearthAudio,
// unlocked by the SOUND button) and stays silent while window.__hearthMuted is true.

/** @typedef {import("./sfx-map.js").Voice} Voice */
import { soundsFor, mixEngines, engineNote, createGate, EVENT_GAPS, ENGINE, ENGINE_FILES, engineBackend, engineMix, detuneCents, createEngineTracker } from "./sfx-map.js";
export { MAX_VOL, MAX_ENGINES, soundsFor, countdownBeep, createSkid, createGate, engineNote, mixEngines, engineMix, engineBackend, detuneCents, createEngineTracker } from "./sfx-map.js";

const IDLE_HZ = 70;

/** @typedef {{ id: string, oscs: OscillatorNode[], filter: BiquadFilterNode, gain: GainNode, srcs?: AudioBufferSourceNode[], idleGain?: GainNode, loadGain?: GainNode }} Engine */
/** @typedef {{ idle: AudioBuffer, load: AudioBuffer }} EngineBuffers */

/** Fetch + decode the two engine loops once (same-origin; `.ogg` Opus, else `.m4a` AAC where Ogg can't play, e.g. older
 * WebKit). Resolves null on any failure so the caller keeps the synth engine. @param {AudioContext} ac @returns {Promise<EngineBuffers | null>} */
export async function loadEngineBuffers(ac) {
  try {
    const canOgg = typeof Audio === "function" && !!new Audio().canPlayType('audio/ogg; codecs="opus"');
    const ext = canOgg ? "ogg" : "m4a", base = new URL("../assets/sfx/", import.meta.url).href;
    const [idle, load] = await Promise.all([ENGINE_FILES.idle, ENGINE_FILES.load].map(async (n) => {
      const r = await fetch(`${base}${n}.${ext}`);
      if (!r.ok) throw new Error(String(r.status));
      return ac.decodeAudioData(await r.arrayBuffer());
    }));
    return idle && load ? { idle, load } : null;
  } catch { return null; }
}

/** Plays event sounds and up to 4 engines (one per driver viewport, quiet fillers) through the shell's AudioContext and one master gain.
 * Silent until the host unlocks audio; a suspended context (the Mac slept) is resumed, not used. */
export function createSfx(/** @type {{ buffers?: EngineBuffers | null, load?: (ac: AudioContext) => Promise<EngineBuffers | null> }} */ opts = {}) {
  /** Decoded engine loops, or null while loading / if that failed (then the synth engine runs). @type {EngineBuffers | null} */ let bufs = opts.buffers ?? null;
  let loading = !!opts.buffers; // one attempt per page; a failure stays on the synth
  const tracker = createEngineTracker();
  /** @type {AudioBuffer | null} */ let noiseBuf = null;
  /** @type {{ ac: AudioContext, gain: GainNode } | null} */ let master = null;
  /** Running engines by kart id. @type {Map<string, Engine>} */ const engines = new Map();
  const gate = createGate(EVENT_GAPS);

  /** The running context, or null (and a resume attempt) when it isn't usable yet. */
  function audio() {
    const ac = /** @type {AudioContext | null | undefined} */ (/** @type {any} */ (globalThis).__hearthAudio);
    if (!ac) return null;
    if (/** @type {any} */ (globalThis).__hearthMuted === true) { stopAll(); return null; } // the shell's mute toggle
    if (ac.state !== "running") { ac.resume?.().catch?.(() => {}); return null; }
    if (master?.ac !== ac) {
      if (master) { stopAll(); master.gain.disconnect(); } // a new context: drop the old graph
      const gain = ac.createGain();
      gain.gain.value = 0.8;
      gain.connect(ac.destination);
      master = { ac, gain };
    }
    return master;
  }

  /** @param {AudioContext} ac */
  function noise(ac) {
    if (noiseBuf && noiseBuf.sampleRate === ac.sampleRate) return noiseBuf;
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }

  /** @param {AudioContext} ac @param {AudioNode} out @param {Voice} v */
  function voice(ac, out, v) {
    const t0 = ac.currentTime + (v.at || 0), t1 = t0 + v.dur, attack = Math.min(v.attack || 0.005, v.dur / 2);
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(v.vol, t0 + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t1);
    /** @type {AudioNode} */
    let tail = gain;
    if (v.filter) {
      const f = ac.createBiquadFilter();
      f.type = v.filter.type; f.frequency.setValueAtTime(v.filter.freq, t0); if (v.filter.q) f.Q.value = v.filter.q;
      if (v.filter.freqEnd) f.frequency.exponentialRampToValueAtTime(v.filter.freqEnd, t1); // a sweep (whooshes)
      f.connect(gain); tail = f;
    }
    gain.connect(out);
    if (v.kind === "noise") {
      const src = ac.createBufferSource();
      src.buffer = noise(ac); src.loop = true;
      src.connect(tail); src.start(t0, Math.random()); src.stop(t1 + 0.02);
      return;
    }
    const osc = ac.createOscillator();
    osc.type = v.wave || "sine";
    osc.frequency.setValueAtTime(v.freq || 440, t0);
    if (v.freqEnd) osc.frequency.exponentialRampToValueAtTime(v.freqEnd, t1);
    osc.connect(tail); osc.start(t0); osc.stop(t1 + 0.02);
  }

  /** @param {string} id */
  function stopEngine(id) {
    const e = engines.get(id);
    if (!e) return;
    for (const o of [...e.oscs, ...(e.srcs ?? [])]) { try { o.stop(); } catch { /* already stopped */ } o.disconnect(); }
    e.idleGain?.disconnect(); e.loadGain?.disconnect();
    e.filter.disconnect(); e.gain.disconnect();
    engines.delete(id); tracker.drop(id);
  }
  function stopAll() { for (const id of [...engines.keys()]) stopEngine(id); }

  /** Two detuned sawtooths → lowpass → gain. @param {AudioContext} ac @param {AudioNode} out @param {string} id @returns {Engine} */
  function buildEngine(ac, out, id) {
    const gain = ac.createGain(), filter = ac.createBiquadFilter();
    gain.gain.value = 0.0001; filter.type = "lowpass"; filter.frequency.value = 400;
    filter.connect(gain); gain.connect(out);
    const oscs = [-7, 7].map((cents) => {
      const o = ac.createOscillator();
      o.type = "sawtooth"; o.frequency.value = IDLE_HZ; o.detune.value = cents;
      o.connect(filter); o.start();
      return o;
    });
    return { id, oscs, filter, gain };
  }

  /** Two looping recordings (idle, on-load) → their own gains (equal-power crossfade) → lowpass → gain. Each kart starts
   * at a random offset and is detuned a little so four of them don't phase. @param {AudioContext} ac @param {AudioNode} out @param {string} id @param {EngineBuffers} b @returns {Engine} */
  function buildSampleEngine(ac, out, id, b) {
    const gain = ac.createGain(), filter = ac.createBiquadFilter(), idleGain = ac.createGain(), loadGain = ac.createGain();
    gain.gain.value = 0.0001; filter.type = "lowpass"; filter.frequency.value = ENGINE.cutoff[0]; idleGain.gain.value = 0; loadGain.gain.value = 0;
    idleGain.connect(filter); loadGain.connect(filter); filter.connect(gain); gain.connect(out);
    const cents = detuneCents(id);
    const srcs = [[b.idle, idleGain], [b.load, loadGain]].map(([buf, g]) => {
      const s = ac.createBufferSource();
      s.buffer = /** @type {AudioBuffer} */ (buf); s.loop = true; s.detune.value = cents;
      s.connect(/** @type {AudioNode} */ (g)); s.start(0, Math.random() * /** @type {AudioBuffer} */ (buf).duration);
      return s;
    });
    return { id, oscs: [], srcs, filter, gain, idleGain, loadGain };
  }

  /** Kick off the one-time decode the first time audio is usable. @param {AudioContext} ac */
  function ensureBuffers(ac) {
    if (loading || bufs) return;
    loading = true;
    (opts.load ?? loadEngineBuffers)(ac).then((b) => { bufs = b; }, () => {});
  }

  return {
    /** @param {any} e @param {number} [now] seconds, for the per-type limiter (defaults to the audio clock) */
    play(e, now) {
      const m = audio();
      if (!m) return;
      if (e && typeof e.t === "string" && !gate.ok(e.t, now ?? m.ac.currentTime)) return;
      for (const v of soundsFor(e)) voice(m.ac, m.gain, v);
    },
    /** Engines for the human drivers (their viewports) first, then the fastest AI karts at a low level, 4 at most in
     * all, pitched by speed; every other kart's engine is stopped.
     * @param {{ id: string, seat?: number, v: number, human?: boolean }[]} cars */
    engines(cars) {
      const m = audio();
      if (!m) return;
      ensureBuffers(m.ac);
      const t = m.ac.currentTime, want = mixEngines(cars), sample = engineBackend(bufs) === "sample";
      for (const id of [...engines.keys()]) if (!want.some((w) => w.id === id) || (sample && !engines.get(id)?.srcs)) stopEngine(id); // dropped, or the loops just arrived: swap the synth out
      for (const w of want) {
        let e = engines.get(w.id);
        if (!e) { e = sample ? buildSampleEngine(m.ac, m.gain, w.id, /** @type {EngineBuffers} */ (bufs)) : buildEngine(m.ac, m.gain, w.id); engines.set(w.id, e); }
        if (e.srcs && e.idleGain && e.loadGain) {
          const car = cars.find((c) => c?.id === w.id), tr = tracker.update(w.id, w.v, Number(/** @type {any} */ (car)?.boost) || 0, t);
          const n = engineMix(w.v, tr.th, tr.blip), tau = ENGINE.rateTau;
          e.srcs[0].playbackRate.setTargetAtTime(n.idleRate, t, tau); e.srcs[1].playbackRate.setTargetAtTime(n.loadRate, t, tau);
          e.idleGain.gain.setTargetAtTime(n.idleGain, t, tau); e.loadGain.gain.setTargetAtTime(n.loadGain, t, tau);
          e.filter.frequency.setTargetAtTime(n.cutoff, t, tau);
          e.gain.gain.setTargetAtTime(w.level, t, tau);
          continue;
        }
        const n = engineNote(w.v);
        for (const o of e.oscs) o.frequency.setTargetAtTime(n.freq, t, 0.05);
        e.filter.frequency.setTargetAtTime(n.cutoff, t, 0.05);
        e.gain.gain.setTargetAtTime(n.gain * w.level, t, 0.05);
      }
    },
    stop() {
      stopAll(); tracker.clear();
      if (master) { master.gain.disconnect(); master = null; }
    },
  };
}
