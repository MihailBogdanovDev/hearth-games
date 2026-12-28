// @ts-check
// Bonk Brawl sound effects (docs/34 §7): synthesized with Web Audio (no voice, no announcer); the only recording they call for is the ring bell (music.js holds the files). soundsFor(event) is a pure event -> recipe map (tested: every event of
// docs/34 §8 is mapped to a sound or listed in SILENT); createSfx() renders the recipes through the shell's context (window.__hearthAudio, unlocked by its button).
// Sounds: gloves (light / heavy), thuds, blocks, whooshes for specials and launches, the ult's riser and impact, the bell's strikes, a crowd bed (while the recorded crowd is not there) and a roar on a KO or a finish.

import { MOVES } from "../moves.js";

export const MAX_VOL = 0.25;

/** @typedef {{ kind: "tone" | "noise" | "bell", dur: number, vol: number, at?: number, freq?: number, freqEnd?: number,
 *   wave?: OscillatorType, filter?: { type: BiquadFilterType, freq: number, freqEnd?: number, q?: number }, attack?: number }} Voice */

/** @param {number} v */
const vol = (v) => Math.min(MAX_VOL, Math.max(0.001, v));

/** Events that make no sound of their own: a launch always comes with the hit that caused it (and its sound), and the bell for a round strikes with FIGHT!, not with ROUND n. */
export const SILENT = new Set(["launch", "round"]);

/** A glove on a head: a leathery slap over a short thump. Heavier = longer, deeper, louder. @param {number} p 0..1 @returns {Voice[]} */
const glove = (p) => [
  { kind: "noise", dur: 0.05 + 0.04 * p, vol: vol(0.07 + 0.09 * p), filter: { type: "bandpass", freq: 1500 - 500 * p, q: 0.9 }, attack: 0.003 },
  { kind: "tone", dur: 0.09 + 0.1 * p, vol: vol(0.1 + 0.11 * p), freq: 190 - 70 * p, freqEnd: 55, wave: "sine" },
  { kind: "noise", dur: 0.02, vol: vol(0.02 + 0.04 * p), filter: { type: "highpass", freq: 3200 } },
];
/** A body shot / a kick to the ribs or leg: a lower, duller thud. @param {number} p 0..1 @returns {Voice[]} */
const thud = (p) => [
  { kind: "tone", dur: 0.14 + 0.1 * p, vol: vol(0.14 + 0.1 * p), freq: 105 - 25 * p, freqEnd: 42, wave: "sine" },
  { kind: "noise", dur: 0.08, vol: vol(0.05 + 0.04 * p), filter: { type: "lowpass", freq: 700 } },
];
/** The crowd's roar: a swell of band-passed noise, long, rising then falling. @param {number} p 0..1 @returns {Voice[]} */
const roar = (p) => [
  { kind: "noise", dur: 2.4 + 0.8 * p, vol: vol(0.12 + 0.08 * p), filter: { type: "bandpass", freq: 650, q: 0.6 }, attack: 0.5 },
  { kind: "noise", dur: 2.2 + 0.8 * p, vol: vol(0.06 + 0.04 * p), filter: { type: "bandpass", freq: 1800, q: 0.8 }, attack: 0.45, at: 0.08 },
  { kind: "noise", dur: 1.5, vol: vol(0.035), filter: { type: "highpass", freq: 4200 }, attack: 0.4, at: 0.3 },
];
/** The ring bell: `n` quick strikes of the recording. @param {number} n @returns {Voice[]} */
const bell = (n) => Array.from({ length: n }, (_, i) => ({ kind: /** @type {const} */ ("bell"), dur: 0.55, vol: MAX_VOL, at: i * 0.28 }));

/** A whoosh: swept noise, `p` 0..1 = how big. @param {number} p @returns {Voice[]} */
const whoosh = (p) => [{ kind: "noise", dur: 0.16 + 0.14 * p, vol: vol(0.05 + 0.04 * p), filter: { type: "bandpass", freq: 500, freqEnd: 2600, q: 1.1 }, attack: 0.06 }];
/** A clack of two things meeting (a tech, a trade). @returns {Voice[]} */
const clack = () => [{ kind: "tone", dur: 0.06, vol: vol(0.08), freq: 1200, freqEnd: 700, wave: "square", filter: { type: "lowpass", freq: 2400 } }, { kind: "noise", dur: 0.04, vol: vol(0.06), filter: { type: "highpass", freq: 2500 } }];
/** A cane through the air: short, high, swept up. @param {number} p 0..1 @param {number} at s @returns {Voice[]} */
const swish = (p, at) => [{ kind: "noise", dur: 0.1 + 0.05 * p, vol: vol(0.04 + 0.03 * p), filter: { type: "bandpass", freq: 900 - 200 * p, freqEnd: 3600 - 900 * p, q: 1.6 }, attack: 0.05, at }];
/** Wood on something: a dry crack with a short hollow ring. @param {number} p 0..1 @returns {Voice[]} */
const crack = (p) => [
  { kind: "noise", dur: 0.03, vol: vol(0.09 + 0.07 * p), filter: { type: "highpass", freq: 1800 }, attack: 0.002 },
  { kind: "tone", dur: 0.07 + 0.03 * p, vol: vol(0.1 + 0.06 * p), freq: 820 - 260 * p, freqEnd: 420 - 140 * p, wave: "triangle", attack: 0.002 },
  { kind: "tone", dur: 0.1 + 0.08 * p, vol: vol(0.07 + 0.08 * p), freq: 170 - 50 * p, freqEnd: 60, wave: "sine" },
];
/** A rising chime: `n` notes up a scale. @param {number} n @param {number} base Hz @returns {Voice[]} */
const chime = (n, base) => Array.from({ length: n }, (_, i) => ({ kind: /** @type {const} */ ("tone"), dur: 0.22, vol: vol(0.06), freq: base * 2 ** (i / 4), wave: /** @type {const} */ ("triangle"), at: i * 0.07, attack: 0.004 }));
const kindOf = (/** @type {string} */ id) => { const m = /** @type {Record<string, any>} */ (MOVES)[id]; return m ? String(m.kind) : "light"; };

/** @param {any} e @returns {Voice[]} */
export function soundsFor(e) {
  if (!e || typeof e !== "object" || typeof e.t !== "string" || SILENT.has(e.t)) return [];
  switch (e.t) {
    case "hit": {
      if (e.move === "ULT") return []; // the ult has its own sounds (ultHit)
      const k = kindOf(e.move), p = k === "light" ? 0.25 : k === "special" ? 1 : 0.7;
      if (e.wood) return k === "light" ? crack(p) : [...crack(p), ...thud(p * 0.6)];
      return k === "light" ? glove(p) : [...glove(p), ...thud(p * 0.6)];
    }
    case "swish": return swish(e.heavy ? 1 : 0.3, Number(e.at) || 0);
    case "counter": if (e.wood) return [...clack(), ...crack(1), ...thud(0.6)]; return [...glove(1), { kind: "tone", dur: 0.14, vol: vol(0.07), freq: 1300, freqEnd: 900, wave: "triangle", at: 0.02 }];
    case "block": if (e.wood) return crack(0.1).slice(0, 2); return [
      { kind: "noise", dur: 0.05, vol: vol(0.06), filter: { type: "bandpass", freq: 900, q: 1.4 }, attack: 0.003 },
      { kind: "tone", dur: 0.07, vol: vol(0.06), freq: 140, freqEnd: 80, wave: "triangle" },
    ];
    case "grab": return [...thud(0.8), ...whoosh(0.4)];
    case "tech": return clack();
    case "trade": return [...clack(), ...glove(0.6)];
    case "wall": return [...thud(1), { kind: "noise", dur: 0.2, vol: vol(0.07), filter: { type: "bandpass", freq: 300, q: 0.8 } }];
    case "knockdown": return [...thud(1), { kind: "noise", dur: 1.0, vol: vol(0.07), filter: { type: "bandpass", freq: 560, q: 1.6 }, attack: 0.25, at: 0.1 }];
    case "guardCrush": return [...thud(1), { kind: "noise", dur: 0.14, vol: vol(0.07), filter: { type: "bandpass", freq: 2200, q: 1.5 }, at: 0.02 }, { kind: "tone", dur: 0.3, vol: vol(0.05), freq: 400, freqEnd: 120, wave: "sawtooth", filter: { type: "lowpass", freq: 900 } }];
    case "shove": return [...whoosh(0.6), ...thud(0.3)];
    case "special": return whoosh(0.8);
    case "projectile": return [{ kind: "tone", dur: 0.2, vol: vol(0.05), freq: 900, freqEnd: 400, wave: "triangle" }, ...whoosh(0.2)];
    case "ultStart": return [{ kind: "tone", dur: 0.14, vol: vol(0.1), freq: 220, freqEnd: 1760, wave: "sawtooth", filter: { type: "lowpass", freq: 3000 }, attack: 0.01 }, { kind: "noise", dur: 0.14, vol: vol(0.08), filter: { type: "highpass", freq: 3000 } }];
    case "ultHit": return e.impact
      ? [...glove(1), ...thud(1), ...roar(1), { kind: "tone", dur: 0.9, vol: vol(0.12), freq: 90, freqEnd: 35, wave: "sine" }]
      : [{ kind: "tone", dur: 1.9, vol: vol(0.07), freq: 110, freqEnd: 880, wave: "sawtooth", filter: { type: "lowpass", freq: 1800 }, attack: 0.9 }, { kind: "noise", dur: 1.9, vol: vol(0.05), filter: { type: "bandpass", freq: 600, freqEnd: 3200, q: 0.9 }, attack: 0.9 }];
    case "ultBlock": return [...thud(1), { kind: "tone", dur: 0.5, vol: vol(0.09), freq: 330, freqEnd: 180, wave: "triangle" }];
    case "lastStand": return e.on ? [{ kind: "tone", dur: 0.18, vol: vol(0.08), freq: 520, wave: "square", filter: { type: "lowpass", freq: 1500 } }, { kind: "tone", dur: 0.18, vol: vol(0.08), freq: 390, wave: "square", at: 0.2, filter: { type: "lowpass", freq: 1500 } }] : [{ kind: "tone", dur: 0.3, vol: vol(0.06), freq: 700, freqEnd: 300, wave: "triangle" }];
    case "tag": return [...whoosh(0.7), { kind: "tone", dur: 0.12, vol: vol(0.05), freq: 600, freqEnd: 900, wave: "triangle", at: 0.1 }];
    case "ko": return [...glove(1), ...roar(1)];
    case "fight": return [...bell(1), ...roar(0.3)];
    case "timeup": return bell(1);
    case "perfect": return chime(5, 660);
    case "sudden": return [{ kind: "tone", dur: 0.5, vol: vol(0.05), freq: 220, freqEnd: 440, wave: "sawtooth", filter: { type: "lowpass", freq: 900 }, attack: 0.2 }]; // time has just run out: the bell has struck
    case "combo": return Number.isFinite(e.n) && e.n >= 3 ? chime(Math.min(5, e.n - 1), 520) : [];
    case "finish": return [...roar(0.8), ...bell(3)];
    default: return [];
  }
}

/** The crowd bed for a level 0..1: louder and brighter as the crowd gets going. @param {number} level */
export function crowdBed(level) {
  const l = Math.max(0, Math.min(1, level || 0));
  return { gain: 0.012 + 0.05 * l, freq: 380 + 520 * l };
}

/** How loud the house is, from the two corners' cheer meters (0..100 each): 0..1. @param {{ a: number, b: number } | null | undefined} m */
export function cheerLevel(m) {
  if (!m) return 0;
  return Math.max(0, Math.min(1, ((Number(m.a) || 0) + (Number(m.b) || 0)) / 200));
}

/** True when the shell's audio is unlocked and not muted. */
export function audioOn() {
  const g = /** @type {any} */ (globalThis);
  return !!g.__hearthAudio && g.__hearthAudio.state === "running" && g.__hearthMuted !== true;
}

/** Plays events through the shell's AudioContext; silent until the host unlocks sound, and while it is off: nothing here resumes a context, and nothing is kept for later.
 * @param {{ ring?: (later: number) => void }} [o] `ring` strikes the recorded bell */
export function createSfx({ ring } = {}) {
  /** @type {AudioBuffer | null} */ let noiseBuf = null;
  /** @type {{ src: AudioBufferSourceNode, filter: BiquadFilterNode, gain: GainNode, ac: AudioContext } | null} */ let bed = null;
  /** @param {AudioContext} ac */
  function noise(ac) {
    if (noiseBuf && noiseBuf.sampleRate === ac.sampleRate) return noiseBuf;
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }
  /** @param {AudioContext} ac @param {Voice} v */
  function voice(ac, v) {
    if (v.kind === "bell") return ring?.(v.at || 0);
    const t0 = ac.currentTime + (v.at || 0), t1 = t0 + v.dur, attack = Math.min(v.attack || 0.005, v.dur / 2);
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(v.vol, t0 + attack);
    if (v.dur > 1) { gain.gain.setValueAtTime(v.vol, t0 + v.dur * 0.6); gain.gain.linearRampToValueAtTime(0.0001, t1); } else gain.gain.exponentialRampToValueAtTime(0.0001, t1);
    /** @type {AudioNode} */ let tail = gain;
    if (v.filter) {
      const f = ac.createBiquadFilter();
      f.type = v.filter.type; f.frequency.setValueAtTime(v.filter.freq, t0); if (v.filter.q) f.Q.value = v.filter.q;
      if (v.filter.freqEnd) f.frequency.exponentialRampToValueAtTime(v.filter.freqEnd, t1);
      f.connect(gain); tail = f;
    }
    gain.connect(ac.destination);
    if (v.kind === "noise") {
      const src = ac.createBufferSource(); src.buffer = noise(ac); src.loop = true;
      src.connect(tail); src.start(t0, Math.random()); src.stop(t1 + 0.02);
      return;
    }
    const osc = ac.createOscillator();
    osc.type = v.wave || "sine"; osc.frequency.setValueAtTime(v.freq || 440, t0);
    if (v.freqEnd) osc.frequency.exponentialRampToValueAtTime(v.freqEnd, t1);
    osc.connect(tail); osc.start(t0); osc.stop(t1 + 0.02);
  }
  const ctx = () => /** @type {AudioContext | null} */ (/** @type {any} */ (globalThis).__hearthAudio ?? null);
  return {
    /** @param {any} e */
    play(e) {
      const ac = ctx();
      if (!ac || !audioOn()) return;
      for (const v of soundsFor(e)) voice(ac, v);
    },
    /** The continuous crowd bed (filtered noise following the level 0..1). Call every frame. @param {number} level */
    setCrowd(level) {
      const ac = ctx();
      if (!ac || ac.state !== "running" || /** @type {any} */ (globalThis).__hearthMuted === true) { if (bed) this.stop(); return; }
      if (!bed || bed.ac !== ac) {
        this.stop();
        const src = ac.createBufferSource(); src.buffer = noise(ac); src.loop = true;
        const filter = ac.createBiquadFilter(); filter.type = "bandpass"; filter.Q.value = 0.5;
        const gain = ac.createGain(); gain.gain.value = 0.0001;
        src.connect(filter); filter.connect(gain); gain.connect(ac.destination); src.start();
        bed = { src, filter, gain, ac };
      }
      const b = crowdBed(level);
      bed.gain.gain.setTargetAtTime(b.gain, ac.currentTime, 0.4);
      bed.filter.frequency.setTargetAtTime(b.freq, ac.currentTime, 0.4);
    },
    stop() {
      if (!bed) return;
      try { bed.src.stop(); bed.src.disconnect(); bed.gain.disconnect(); } catch { /* already stopped */ }
      bed = null;
    },
  };
}
