// @ts-check
// Sofa Speedway sound, the pure half (docs/29 §7): event → voice recipes, the countdown beep trigger, the skid and
// per-type limiters, the engine model and which karts get an engine. No Web Audio in here (sfx.js renders it), so every
// number is unit-tested. Event sounds are synthesized; the ENGINE is two recorded CC0 loops (assets/sfx/, CREDITS.md)
// crossfaded and pitched by speed, with the old oscillator engine (engineNote) kept as the fallback.

import { VTOP } from "../kart.js";

export const MAX_VOL = 0.25, MAX_ENGINES = 4, FILLER_LEVEL = 0.3;
const SKID_SLIDE = 3, SKID_SPEED = 12, SKID_GAP = 0.25;
const GEARS = [0, 0.2, 0.42, 0.68, 1.0], IDLE_HZ = 70, REV_HZ = 120;

/** @typedef {{ kind: "tone" | "noise", dur: number, vol: number, at?: number, freq?: number, freqEnd?: number,
 *   wave?: OscillatorType, filter?: { type: BiquadFilterType, freq: number, freqEnd?: number, q?: number }, attack?: number }} Voice */

/** @param {number} v */
const vol = (v) => Math.min(MAX_VOL, Math.max(0.001, v));
/** @param {number} x @param {number} lo @param {number} hi */
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
/** @param {Partial<Voice> & { dur: number, vol: number }} v @returns {Voice} */
const tone = (v) => ({ kind: "tone", wave: "sine", ...v, vol: vol(v.vol) });
/** @param {Partial<Voice> & { dur: number, vol: number }} v @returns {Voice} */
const hiss = (v) => ({ kind: "noise", ...v, vol: vol(v.vol) });

/** Item use sounds, one recipe per street item (docs/29 §4). @type {Record<string, () => Voice[]>} */
const USE = {
  nitro: () => [
    hiss({ dur: 0.7, vol: 0.09, filter: { type: "bandpass", freq: 600, freqEnd: 3200, q: 1.2 }, attack: 0.1 }),
    tone({ dur: 0.5, vol: 0.07, freq: 180, freqEnd: 520, wave: "sawtooth", filter: { type: "lowpass", freq: 1800 } }),
  ],
  oil: () => [
    tone({ dur: 0.25, vol: 0.12, freq: 260, freqEnd: 90 }),
    hiss({ dur: 0.18, vol: 0.05, filter: { type: "lowpass", freq: 500 } }),
  ],
  boombox: () => [
    tone({ dur: 0.22, vol: 0.2, freq: 90, freqEnd: 48 }),
    tone({ dur: 0.22, vol: 0.2, freq: 90, freqEnd: 48, at: 0.2 }),
    tone({ dur: 0.3, vol: 0.05, freq: 520, wave: "square", at: 0.05, filter: { type: "lowpass", freq: 1400 } }),
  ],
  paint: () => [
    hiss({ dur: 0.2, vol: 0.07, filter: { type: "bandpass", freq: 1500, q: 0.8 } }),
    tone({ dur: 0.25, vol: 0.06, freq: 700, freqEnd: 320, wave: "triangle" }),
  ],
  drone: () => [
    tone({ dur: 0.5, vol: 0.06, freq: 320, freqEnd: 640, wave: "sawtooth", filter: { type: "bandpass", freq: 900, q: 3 } }),
    tone({ dur: 0.5, vol: 0.05, freq: 336, freqEnd: 668, wave: "sawtooth", filter: { type: "bandpass", freq: 900, q: 3 } }),
  ],
  shield: () => [
    tone({ dur: 0.3, vol: 0.08, freq: 880, wave: "triangle" }),
    tone({ dur: 0.45, vol: 0.08, freq: 1320, wave: "triangle", at: 0.1 }),
  ],
};

/** What it sounds like when an item lands on a kart. @type {Record<string, () => Voice[]>} */
const HIT = {
  oil: () => [tone({ dur: 0.55, vol: 0.12, freq: 900, freqEnd: 220 }), hiss({ dur: 0.3, vol: 0.05, filter: { type: "lowpass", freq: 600 } })],
  boombox: () => [tone({ dur: 0.4, vol: 0.14, freq: 240, freqEnd: 170, wave: "triangle" }), tone({ dur: 0.4, vol: 0.1, freq: 250, freqEnd: 150, wave: "sine", at: 0.15 })],
  paint: () => [hiss({ dur: 0.3, vol: 0.12, filter: { type: "bandpass", freq: 900, q: 0.7 } }), tone({ dur: 0.2, vol: 0.08, freq: 200, freqEnd: 80 })],
  drone: () => [tone({ dur: 0.45, vol: 0.14, freq: 140, freqEnd: 40 }), hiss({ dur: 0.25, vol: 0.09, filter: { type: "lowpass", freq: 900 } })],
};
const BLOCKED = () => [tone({ dur: 0.12, vol: 0.12, freq: 1500, wave: "triangle" }), tone({ dur: 0.3, vol: 0.1, freq: 2250, wave: "triangle", at: 0.06 })];

/** Boost sounds by source: pads and Nitro whoosh, mini-turbos pop, slipstream only whispers, tricks sparkle. @type {Record<string, () => Voice[]>} */
const BOOST = {
  pad: () => [hiss({ dur: 0.5, vol: 0.09, filter: { type: "bandpass", freq: 700, freqEnd: 2600, q: 1 }, attack: 0.08 })],
  nitro: () => [hiss({ dur: 0.6, vol: 0.1, filter: { type: "bandpass", freq: 600, freqEnd: 3000, q: 1 }, attack: 0.08 })],
  mini: () => [hiss({ dur: 0.35, vol: 0.09, filter: { type: "bandpass", freq: 900, freqEnd: 2400, q: 1.4 }, attack: 0.04 }), tone({ dur: 0.18, vol: 0.06, freq: 300, freqEnd: 600, wave: "square", filter: { type: "lowpass", freq: 1500 } })],
  rocket: () => [hiss({ dur: 0.7, vol: 0.11, filter: { type: "bandpass", freq: 500, freqEnd: 3400, q: 0.9 }, attack: 0.1 })],
  trick: () => [tone({ dur: 0.15, vol: 0.07, freq: 1200, wave: "triangle" }), tone({ dur: 0.25, vol: 0.07, freq: 1800, wave: "triangle", at: 0.1 })],
  slip: () => [hiss({ dur: 0.3, vol: 0.03, filter: { type: "bandpass", freq: 1200, q: 0.8 }, attack: 0.1 })],
};

/** The recipes for one event (a `broadcastEvent` payload, or the screen's own `beep` / `skid` / `cheer`).
 * @param {any} e @returns {Voice[]} */
export function soundsFor(e) {
  if (!e || typeof e !== "object") return [];
  switch (e.t) {
    case "beep":
      return [tone({ dur: 0.15, vol: 0.1, freq: 440, wave: "square", filter: { type: "lowpass", freq: 2000 } })];
    case "go":
      return [
        tone({ dur: 0.45, vol: 0.12, freq: 880, wave: "square", filter: { type: "lowpass", freq: 3000 } }),
        tone({ dur: 0.45, vol: 0.06, freq: 1760 }),
      ];
    case "wall":
      return [
        tone({ dur: 0.18, vol: 0.16, freq: 110, freqEnd: 50 }),
        hiss({ dur: 0.12, vol: 0.08, filter: { type: "lowpass", freq: 700 } }),
        tone({ dur: 0.08, vol: 0.05, freq: 420, freqEnd: 300, wave: "square", filter: { type: "bandpass", freq: 600, q: 3 } }), // the clunk
      ];
    case "bump":
      return [hiss({ dur: 0.08, vol: 0.09, filter: { type: "bandpass", freq: 500, q: 1.5 } })];
    case "land": {
      const k = clamp((Number(e.v) || 0) / VTOP, 0.2, 1.2); // a heavier landing at speed
      return [tone({ dur: 0.22, vol: 0.08 + 0.09 * k, freq: 95, freqEnd: 45 }), hiss({ dur: 0.1, vol: 0.03 + 0.04 * k, filter: { type: "lowpass", freq: 500 } })];
    }
    case "trick":
      return [tone({ dur: 0.1, vol: 0.06, freq: 900, wave: "triangle" }), tone({ dur: 0.14, vol: 0.06, freq: 1350, wave: "triangle", at: 0.08 })];
    case "drift": { // a charge tier reached: a rising ping per tier
      const tier = clamp(Math.round(Number(e.tier) || 1), 1, 3);
      return [tone({ dur: 0.12, vol: 0.05, freq: 500 + 250 * tier, wave: "triangle" })];
    }
    case "skid": { // tire screech, shriller and louder by drift tier (0 = plain slide)
      const tier = clamp(Math.round(Number(e.tier) || 0), 0, 3);
      return [hiss({ dur: 0.22, vol: 0.04 + 0.01 * tier, filter: { type: "bandpass", freq: 1400 + 350 * tier, q: 2.5 }, attack: 0.03 })];
    }
    case "boost": return (BOOST[e.src] || BOOST.pad)();
    case "item":
      return [tone({ dur: 0.1, vol: 0.07, freq: 1047, wave: "triangle" }), tone({ dur: 0.14, vol: 0.07, freq: 1568, wave: "triangle", at: 0.07 })];
    case "use": return USE[e.kind]?.() ?? [];
    case "hit": return e.blocked ? BLOCKED() : HIT[e.kind]?.() ?? [];
    case "lap":
      return [tone({ dur: 0.18, vol: 0.09, freq: 660, wave: "triangle" }), tone({ dur: 0.3, vol: 0.09, freq: 990, wave: "triangle", at: 0.14 })];
    case "finallap":
      return [660, 880, 1320].map((freq, i) => tone({ dur: 0.16, vol: 0.09, freq, wave: "square", at: i * 0.12, filter: { type: "lowpass", freq: 2600 } }));
    case "finish": // a fanfare and a short crowd swell
      return [
        ...[523, 659, 784, 1047].map((freq, i) => tone({ dur: i === 3 ? 0.7 : 0.18, vol: 0.1, freq, wave: "triangle", at: i * 0.15 })),
        hiss({ dur: 1.2, vol: 0.06, filter: { type: "bandpass", freq: 1300, q: 0.5 }, attack: 0.5, at: 0.3 }),
      ];
    case "cheer": // the podium crowd: two swells of band-passed noise with a clap-like tail
      return [
        hiss({ dur: 1.6, vol: 0.11, filter: { type: "bandpass", freq: 1100, freqEnd: 1700, q: 0.4 }, attack: 0.5 }),
        hiss({ dur: 1.4, vol: 0.09, filter: { type: "bandpass", freq: 2200, q: 0.5 }, attack: 0.6, at: 0.5 }),
        ...[0, 1, 2, 3, 4, 5].map((i) => hiss({ dur: 0.05, vol: 0.05, filter: { type: "highpass", freq: 2500 }, at: 1.4 + i * 0.09 })),
      ];
    case "respawn":
      return [hiss({ dur: 0.5, vol: 0.06, filter: { type: "bandpass", freq: 1800, q: 0.8 }, attack: 0.3 })];
    default:
      return [];
  }
}

/** Beep on the first countdown frame and whenever the shown number drops (3 → 2 → 1). GO is the
 * server's `go` event. @param {number | null} prevLeft @param {number} left */
export function countdownBeep(prevLeft, left) {
  if (!(left > 0)) return false;
  if (prevLeft === null || !(prevLeft > 0)) return true;
  return Math.ceil(left) < Math.ceil(prevLeft);
}

/** At most one skid burst per car per 0.25 s, only when sliding at speed. */
export function createSkid() {
  /** @type {Map<string, number>} */
  const last = new Map();
  return {
    /** @param {string} id @param {number} slide @param {number} speed @param {number} now seconds */
    should(id, slide, speed, now) {
      if (!(slide > SKID_SLIDE) || !(Math.abs(speed) >= SKID_SPEED)) return false;
      if (now - (last.get(id) ?? -Infinity) < SKID_GAP - 1e-9) return false;
      last.set(id, now);
      return true;
    },
  };
}

/** Minimum gap between two sounds of the same type, so a 4-way pile-up can't stack 8 thuds in one frame.
 * @param {Record<string, number>} gaps seconds by event type; unlisted types always pass */
export function createGate(gaps) {
  /** @type {Map<string, number>} */
  const last = new Map();
  return {
    /** @param {string} type @param {number} now seconds */
    ok(type, now) {
      const gap = gaps[type];
      if (!(gap > 0)) return true;
      if (now - (last.get(type) ?? -Infinity) < gap - 1e-9) return false;
      last.set(type, now);
      return true;
    },
  };
}
export const EVENT_GAPS = { wall: 0.12, bump: 0.1, land: 0.1, item: 0.05, trick: 0.1, boost: 0.08, hit: 0.1, use: 0.05, drift: 0.05 };

/** The engine's note at speed v: pitch climbs through each of 4 gears and drops at every shift;
 * the filter opens and the level rises with speed. Reverse sounds like forward. @param {number} v */
export function engineNote(v) {
  const r = Math.min(1, Math.abs(v) / VTOP);
  let g = 1;
  while (g < GEARS.length - 1 && r > GEARS[g]) g++;
  const f = (r - GEARS[g - 1]) / (GEARS[g] - GEARS[g - 1]);
  return { freq: IDLE_HZ + REV_HZ * f, cutoff: 400 + 2600 * r, gain: 0.03 + 0.04 * r };
}

/** Which karts get an engine: human drivers first (by seat, the viewports' karts), then the fastest AIs at
 * FILLER_LEVEL, never more than MAX_ENGINES in all. `human: false` marks a bot / filler / AI takeover.
 * @param {{ id: string, seat?: number, v: number, human?: boolean }[]} cars @returns {{ id: string, v: number, level: number }[]} */
export function mixEngines(cars, max = MAX_ENGINES) {
  const list = Array.isArray(cars) ? cars.filter((c) => c && typeof c.id === "string" && Number.isFinite(c.v)) : [];
  const humans = list.filter((c) => c.human !== false).sort((a, b) => (a.seat ?? 99) - (b.seat ?? 99));
  const rest = list.filter((c) => c.human === false).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  return [...humans.map((c) => ({ c, level: 1 })), ...rest.map((c) => ({ c, level: FILLER_LEVEL }))]
    .slice(0, max).map(({ c, level }) => ({ id: c.id, v: c.v, level }));
}

// ---- recorded engine model (idle + load loops, pitched and crossfaded by speed) ----------------------------------------
// ENGINE-MODEL-BEGIN (the listening page inlines everything down to ENGINE-MODEL-END)

/** Loop files in assets/sfx/ (`.ogg` Opus, `.m4a` AAC for engines whose webview can't decode Ogg). */
export const ENGINE_FILES = { idle: "engine-idle", load: "engine-load" };
/** playbackRate ends per loop at standstill / top speed, throttle-off pitch drop, boost blip, filter range (Hz), level. */
export const ENGINE = {
  idleRate: [0.9, 1.5], loadRate: [0.75, 1.6], liftPitch: 0.08, blipPitch: 0.1, blipGain: 0.2, blipTau: 0.25,
  cutoff: [1200, 7000], gain: 0.5, liftGain: 0.55, crossAt: [0.03, 0.4], detuneCents: 14,
  attackTau: 0.07, releaseTau: 0.22, rateTau: 0.08, // throttle follow, and the audio-param smoothing in sfx.js
};

/** @param {number} a @param {number} b @param {number} x */
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** @param {number} a @param {number} b @param {number} t */
const lerp = (a, b, t) => a + (b - a) * t;

/** "sample" once both loops are decoded, else "synth" (still loading, or decoding failed). @param {{ idle?: any, load?: any } | null | undefined} bufs */
export const engineBackend = (bufs) => (bufs && bufs.idle && bufs.load ? "sample" : "synth");

/** A stable per-kart detune in cents (±ENGINE.detuneCents) so four karts at the same speed don't phase. @param {string} id */
export function detuneCents(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((((h >>> 0) % 2001) / 1000) - 1) * ENGINE.detuneCents;
}

/** The mix for one kart: speed `v` m/s, throttle 0..1 (1 = on the gas), blip 0..1 (a boost just fired). Equal-power
 * idle→load crossfade by speed; pitch rises with speed and drops a touch off-throttle; the filter opens with both.
 * @param {number} v @param {number} th @param {number} [blip] */
export function engineMix(v, th, blip = 0) {
  const x = Math.min(1.35, Math.abs(Number(v) || 0) / VTOP), t = clamp(Number(th) || 0, 0, 1), b = clamp(Number(blip) || 0, 0, 1);
  const c = smoothstep(ENGINE.crossAt[0], ENGINE.crossAt[1], x);
  const drop = 1 - ENGINE.liftPitch * (1 - t) * c, kick = 1 + ENGINE.blipPitch * b, xr = Math.min(1, x);
  const lift = lerp(ENGINE.liftGain, 1, t);
  return {
    idleRate: lerp(ENGINE.idleRate[0], ENGINE.idleRate[1], xr) * drop * kick,
    loadRate: lerp(ENGINE.loadRate[0], ENGINE.loadRate[1], xr) * drop * kick,
    idleGain: ENGINE.gain * Math.cos((Math.PI / 2) * c) * (1 + ENGINE.blipGain * b),
    loadGain: ENGINE.gain * Math.sin((Math.PI / 2) * c) * lift * (1 + ENGINE.blipGain * b),
    cutoff: lerp(ENGINE.cutoff[0], ENGINE.cutoff[1], 0.35 * t + 0.65 * xr),
  };
}

/** The screen only sees speed (and boost seconds), not the gas, so infer it: speed rising, or falling slower than the
 * coast drag (kart.js COAST 0.35/s) → on the throttle; falling fast or stopped → off. Smoothed (fast attack, slower
 * release) and a rising `boost` fires the rev blip. `now` in seconds; calling it every frame is fine (the speed only
 * changes at the 30 Hz state rate, so the slope is read when it does). */
export function createEngineTracker() {
  /** @type {Map<string, { v: number, t: number, a: number, last: number, th: number, boost: number, blip: number }>} */
  const m = new Map();
  return {
    /** @param {string} id @param {number} v @param {number} boost @param {number} now @returns {{ th: number, blip: number }} */
    update(id, v, boost, now) {
      let s = m.get(id);
      if (!s) { s = { v, t: now, a: 0, last: now, th: 0, boost: boost || 0, blip: 0 }; m.set(id, s); return { th: 0, blip: 0 }; }
      const frame = Math.max(0, now - s.last); s.last = now;
      if (Math.abs(v - s.v) > 1e-4) { s.a = (v - s.v) / Math.max(1 / 120, now - s.t); s.v = v; s.t = now; }
      else if (now - s.t > 0.25) s.a = 0;
      if ((boost || 0) > s.boost + 0.2) s.blip = 1;
      s.boost = boost || 0;
      const moving = Math.abs(v) > 0.5 || s.a > 0.5;
      const on = s.boost > 0 || (moving && s.a > -(0.2 * Math.abs(v) + 0.3));
      s.th += ((on ? 1 : 0) - s.th) * (1 - Math.exp(-frame / (on ? ENGINE.attackTau : ENGINE.releaseTau)));
      s.blip *= Math.exp(-frame / ENGINE.blipTau);
      return { th: s.th, blip: s.blip };
    },
    /** @param {string} id */ drop(id) { m.delete(id); },
    clear() { m.clear(); },
  };
}
// ENGINE-MODEL-END
