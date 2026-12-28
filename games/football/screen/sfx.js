// @ts-check
// Couch Cup sound effects (#63): every one is synthesized with Web Audio. The recordings are elsewhere: the music and
// crowd in music.js, the commentary and SIUU in voice.js (licences in CREDITS.md). soundsFor(event) is a pure event → recipe mapping (unit-tested); play() renders
// recipes through the shell's audio context (window.__hearthAudio, unlocked by the 🔊 button).

export const MAX_VOL = 0.25;

/** @typedef {{ kind: "tone" | "noise", dur: number, vol: number, at?: number, freq?: number, freqEnd?: number,
 *   wave?: OscillatorType, filter?: { type: BiquadFilterType, freq: number, freqEnd?: number, q?: number },
 *   vibrato?: { rate: number, depth: number }, tremolo?: { rate: number, depth: number }, attack?: number }} Voice */

/** @param {number} v */
const vol = (v) => Math.min(MAX_VOL, Math.max(0.001, v));

/** @param {number} n blasts @returns {Voice[]} */
function whistle(n) {
  /** @type {Voice[]} */
  const out = [];
  for (let i = 0; i < n; i++) {
    const at = i * 0.32, dur = i === n - 1 ? 0.5 : 0.22;
    // pea whistle: a ~2.9 kHz tone, frequency-modulated fast and deep (the pea rattling in the jet) and
    // amplitude-chopped at the same trill, over a breathy band of noise
    out.push({ kind: "tone", at, dur, vol: vol(0.12), freq: 2900, wave: "sine", vibrato: { rate: 36, depth: 320 }, tremolo: { rate: 18, depth: 0.5 }, attack: 0.012 });
    out.push({ kind: "noise", at, dur, vol: vol(0.045), filter: { type: "bandpass", freq: 3200, q: 3 }, attack: 0.01 });
  }
  return out;
}

/** The crowd's "ohhh": a vowel-ish band of noise that rises then falls @returns {Voice[]} */
const ohhh = () => [
  { kind: "noise", dur: 1.1, vol: vol(0.09), filter: { type: "bandpass", freq: 500, q: 2.2 }, attack: 0.3, at: 0.1 },
  { kind: "noise", dur: 0.9, vol: vol(0.05), filter: { type: "bandpass", freq: 900, q: 2 }, attack: 0.3, at: 0.12 },
];

/** The SIUU: a crowd-roar swell that builds under it, then a long "SIUUU". The voice is speechSynthesis when the
 * browser has it (`spoken`, played by the screen), else a synthesized vowel: a buzzy glottal source (sawtooth at a
 * low pitch) through two formant filters that glide from "ee" (F2 high) to "oo" (F2 low), with a little vibrato.
 * All synthesized — no recording of anyone. @param {boolean} spoken @returns {Voice[]} */
export function siuu(spoken) {
  /** @type {Voice[]} */
  const roar = [
    { kind: "noise", dur: 2.8, vol: vol(0.15), filter: { type: "bandpass", freq: 700, q: 0.6 }, attack: 1.0 },
    { kind: "noise", dur: 2.6, vol: vol(0.08), filter: { type: "bandpass", freq: 1900, q: 0.8 }, attack: 0.9, at: 0.1 },
    { kind: "noise", dur: 1.6, vol: vol(0.05), filter: { type: "highpass", freq: 4200 }, attack: 0.8, at: 0.4 },
  ];
  if (spoken) return roar;
  const buzz = { wave: /** @type {OscillatorType} */ ("sawtooth"), vibrato: { rate: 5.5, depth: 3 } };
  return [
    ...roar,
    { kind: "noise", dur: 0.2, vol: vol(0.05), filter: { type: "highpass", freq: 5500 }, attack: 0.02, at: 0.15 }, // the "s"
    // "siii" then "uuu": F1 stays low (~300 Hz), F2 falls from ~2300 to ~850 Hz while the pitch rises then settles
    { kind: "tone", dur: 2.2, vol: vol(0.2), freq: 128, freqEnd: 150, ...buzz, at: 0.3, attack: 0.12, filter: { type: "bandpass", freq: 300, q: 7 } },
    { kind: "tone", dur: 2.2, vol: vol(0.22), freq: 128, freqEnd: 150, ...buzz, at: 0.3, attack: 0.12, filter: { type: "bandpass", freq: 2300, freqEnd: 850, q: 9 } },
    { kind: "tone", dur: 2.2, vol: vol(0.08), freq: 128, freqEnd: 150, ...buzz, at: 0.3, attack: 0.12, filter: { type: "bandpass", freq: 3300, freqEnd: 2400, q: 10 } },
  ];
}

/** Trick sounds by kind: scuff (stepover, dragback), flick (panna), whoosh (rainbow), taps (juggle).
 * Pannas and rainbows also draw the crowd's "ohhh". @param {any} kind @returns {Voice[]} */
export function trickSounds(kind) {
  switch (kind) {
    case "stepover":
    case "dragback":
      return [
        { kind: "noise", dur: 0.09, vol: vol(0.07), filter: { type: "bandpass", freq: 1800, q: 1 }, attack: 0.01 },
        { kind: "noise", dur: 0.08, vol: vol(0.06), filter: { type: "bandpass", freq: 1500, q: 1 }, at: 0.1, attack: 0.01 },
      ];
    case "panna":
      return [
        { kind: "noise", dur: 0.05, vol: vol(0.09), filter: { type: "highpass", freq: 3500 } },
        { kind: "tone", dur: 0.08, vol: vol(0.07), freq: 700, freqEnd: 300, wave: "triangle" },
        ...ohhh(),
      ];
    case "rainbow":
      return [
        { kind: "noise", dur: 0.5, vol: vol(0.07), filter: { type: "bandpass", freq: 1400, q: 0.9 }, attack: 0.2 },
        { kind: "tone", dur: 0.4, vol: vol(0.05), freq: 300, freqEnd: 900, wave: "sine", attack: 0.1 },
        ...ohhh(),
      ];
    case "juggle":
      return [0, 0.16, 0.32].map((at) => ({ kind: /** @type {const} */ ("tone"), at, dur: 0.07, vol: vol(0.08), freq: 220, freqEnd: 120, wave: /** @type {OscillatorType} */ ("sine") }));
    default:
      return [{ kind: "noise", dur: 0.08, vol: vol(0.05), filter: { type: "bandpass", freq: 1600, q: 1 } }];
  }
}

/** Crowd bed level (0 = quiet stand, 1 = an attack on goal or a Gamebreaker) → noise gain and filter
 * centre. Monotonic and capped. @param {number} level @returns {{ gain: number, freq: number }} */
export function crowdBed(level) {
  const l = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
  return { gain: Math.min(MAX_VOL, 0.012 + 0.07 * l * l), freq: 450 + 650 * l };
}

/** Shared bus on one AudioContext: one master gain for the crowd bed and sfx. @param {AudioContext} ac */
export function getBus(ac) {
  const a = /** @type {any} */ (ac);
  if (a.__ccBus) return /** @type {{ master: GainNode }} */ (a.__ccBus);
  const master = ac.createGain(); master.gain.value = 1; master.connect(ac.destination);
  a.__ccBus = { master };
  return a.__ccBus;
}

/** True when the shell's SOUND is on: a running AudioContext (its Off suspends it and
 * sets globalThis.__hearthMuted, which wins). */
export function audioOn() {
  const g = /** @type {any} */ (globalThis);
  return !!g.__hearthAudio && g.__hearthAudio.state === "running" && g.__hearthMuted !== true;
}

/** Street Events stingers (events.js): the announcement siren (3 s ahead), each event's start, a soft end. @param {any} e @returns {Voice[]} */
function eventSounds(e) {
  const blare = (/** @type {number} */ f, /** @type {number} */ at, /** @type {number} */ dur) => ({ kind: /** @type {const} */ ("tone"), dur, vol: vol(0.1), freq: f, wave: /** @type {OscillatorType} */ ("sawtooth"), at, attack: 0.02, filter: { type: /** @type {BiquadFilterType} */ ("lowpass"), freq: 1800 } });
  if (e.stage === "warn") return [blare(330, 0, 0.28), blare(440, 0.34, 0.28), blare(660, 0.68, 0.8), { kind: "tone", dur: 0.9, vol: vol(0.14), freq: 62, freqEnd: 38, wave: "sine", at: 0.68 }];
  if (e.stage === "end") return [{ kind: "tone", dur: 0.25, vol: vol(0.07), freq: 520, wave: "triangle" }, { kind: "tone", dur: 0.3, vol: vol(0.07), freq: 390, wave: "triangle", at: 0.15 }];
  if (e.stage !== "start") return [];
  if (e.kind === "blackout") return [ // power down: a falling hum and a thunk
    { kind: "tone", dur: 0.8, vol: vol(0.12), freq: 720, freqEnd: 55, wave: "sawtooth", filter: { type: "lowpass", freq: 900, freqEnd: 120 } },
    { kind: "tone", dur: 0.3, vol: vol(0.16), freq: 70, freqEnd: 40, wave: "sine", at: 0.1 },
    { kind: "noise", dur: 0.12, vol: vol(0.06), filter: { type: "lowpass", freq: 700 }, at: 0.1 }];
  if (e.kind === "meteor") return [{ kind: "noise", dur: 1.4, vol: vol(0.12), filter: { type: "lowpass", freq: 300 }, attack: 0.5 }, { kind: "tone", dur: 1.2, vol: vol(0.12), freq: 48, freqEnd: 70, wave: "sine", attack: 0.4 }];
  return [{ kind: "tone", dur: 0.7, vol: vol(0.09), freq: 180, freqEnd: 880, wave: "triangle", attack: 0.3 }, { kind: "noise", dur: 0.7, vol: vol(0.06), filter: { type: "highpass", freq: 2500 }, attack: 0.35 }]; // goals swelling
}

/** @param {any} e @returns {Voice[]} */
export function soundsFor(e) {
  if (!e || typeof e !== "object") return [];
  switch (e.t) {
    case "kick": {
      const p = Number.isFinite(e.power) ? Math.max(0, Math.min(1, (e.power - 500) / 800)) : 0;
      return [ // thump: a harder kick is louder, deeper and longer, with a leathery slap on top
        { kind: "tone", dur: 0.1 + 0.08 * p, vol: vol(0.12 + 0.1 * p), freq: 170 - 40 * p, freqEnd: 50, wave: "sine" },
        { kind: "noise", dur: 0.05, vol: vol(0.06 + 0.06 * p), filter: { type: "lowpass", freq: 1200 + 800 * p } },
        { kind: "noise", dur: 0.02, vol: vol(0.02 + 0.04 * p), filter: { type: "highpass", freq: 2500 } },
      ];
    }
    case "pass":
      return [
        { kind: "tone", dur: 0.08, vol: vol(0.08), freq: 190, freqEnd: 90, wave: "sine" },
        { kind: "noise", dur: 0.03, vol: vol(0.04), filter: { type: "lowpass", freq: 1500 } },
      ];
    case "tackle":
      return [ // tackle thud
        { kind: "noise", dur: 0.14, vol: vol(0.05), filter: { type: "bandpass", freq: 700, q: 1.2 }, attack: 0.02 },
        { kind: "tone", dur: 0.12, vol: vol(0.1), freq: 95, freqEnd: 50, wave: "sine" },
      ];
    case "steal":
      return [
        { kind: "noise", dur: 0.1, vol: vol(0.07), filter: { type: "bandpass", freq: 900, q: 1 } },
        { kind: "tone", dur: 0.09, vol: vol(0.06), freq: 260, freqEnd: 120, wave: "triangle" },
      ];
    case "header":
      return [
        { kind: "tone", dur: 0.16, vol: vol(0.13), freq: 120, freqEnd: 70, wave: "sine" },
        { kind: "noise", dur: 0.07, vol: vol(0.05), filter: { type: "lowpass", freq: 600 } },
      ];
    case "loft":
      return [
        { kind: "tone", dur: 0.1, vol: vol(0.08), freq: 170, freqEnd: 80, wave: "sine" },
        { kind: "noise", dur: 0.32, vol: vol(0.06), filter: { type: "bandpass", freq: 1200, q: 0.9 }, attack: 0.08 },
      ];
    case "swell":
      return [{ kind: "noise", dur: 1.6, vol: vol(0.1), filter: { type: "bandpass", freq: 800, q: 0.6 }, attack: 0.6 }];
    case "bar":
    case "post":
      return [
        { kind: "tone", dur: 0.6, vol: vol(0.1), freq: 1250, wave: "sine" },
        { kind: "tone", dur: 0.45, vol: vol(0.06), freq: 1870, wave: "sine" },
        { kind: "noise", dur: 0.03, vol: vol(0.06), filter: { type: "highpass", freq: 2500 } },
      ];
    case "save":
      return e.caught
        ? [{ kind: "tone", dur: 0.14, vol: vol(0.12), freq: 110, freqEnd: 70, wave: "sine" }, // catch: glove slap
          { kind: "noise", dur: 0.06, vol: vol(0.06), filter: { type: "lowpass", freq: 800 } },
          { kind: "noise", dur: 0.025, vol: vol(0.08), filter: { type: "highpass", freq: 3000 } }]
        : [{ kind: "noise", dur: 0.08, vol: vol(0.09), filter: { type: "bandpass", freq: 1400, q: 1.5 } },
          { kind: "tone", dur: 0.1, vol: vol(0.07), freq: 330, freqEnd: 160, wave: "triangle" }];
    case "goal":
      return [
        { kind: "noise", dur: 2.4, vol: vol(0.16), filter: { type: "bandpass", freq: 900, q: 0.6 }, attack: 0.35 },
        { kind: "noise", dur: 1.8, vol: vol(0.08), filter: { type: "bandpass", freq: 2200, q: 0.8 }, attack: 0.25, at: 0.1 },
        { kind: "tone", dur: 0.5, vol: vol(0.06), freq: 392, freqEnd: 587, wave: "triangle", at: 0.05 },
        // net ripple: three fading shimmers of high noise
        { kind: "noise", dur: 0.35, vol: vol(0.07), filter: { type: "highpass", freq: 4500 }, attack: 0.01 },
        { kind: "noise", dur: 0.3, vol: vol(0.05), filter: { type: "highpass", freq: 5200 }, at: 0.12, attack: 0.01 },
        { kind: "noise", dur: 0.25, vol: vol(0.035), filter: { type: "highpass", freq: 5800 }, at: 0.26, attack: 0.01 },
      ];
    case "siuu":
      return siuu(e.spoken === true);
    case "throw":
      return [
        { kind: "noise", dur: 0.2, vol: vol(0.06), filter: { type: "bandpass", freq: 1000, q: 0.8 }, attack: 0.06 },
        { kind: "tone", dur: 0.1, vol: vol(0.08), freq: 160, freqEnd: 80, wave: "sine", at: 0.18 },
      ];
    case "wallpass": // off the wall: a hard slap and a bright ring
      return [
        { kind: "tone", dur: 0.09, vol: vol(0.12), freq: 210, freqEnd: 90, wave: "sine" },
        { kind: "noise", dur: 0.04, vol: vol(0.08), filter: { type: "bandpass", freq: 2200, q: 1.5 } },
        { kind: "tone", dur: 0.12, vol: vol(0.04), freq: 880, wave: "triangle", at: 0.02 },
      ];
    case "gamebreaker":
      return e.on === false ? [] : [
        { kind: "tone", dur: 0.9, vol: vol(0.08), freq: 200, freqEnd: 1200, wave: "sawtooth", attack: 0.4, filter: { type: "lowpass", freq: 2500 } },
        { kind: "noise", dur: 0.9, vol: vol(0.07), filter: { type: "highpass", freq: 3000 }, attack: 0.5 },
      ];
    case "event": return eventSounds(e);
    case "meteor": // impact: sub boom, rumble, a crack on top
      return [
        { kind: "tone", dur: 0.55, vol: vol(0.22), freq: 78, freqEnd: 32, wave: "sine" },
        { kind: "noise", dur: 0.7, vol: vol(0.2), filter: { type: "lowpass", freq: 520, freqEnd: 120 }, attack: 0.01 },
        { kind: "noise", dur: 0.09, vol: vol(0.1), filter: { type: "highpass", freq: 2200 } },
      ];
    case "meteorfall": // the fireball coming in: a falling whistle
      return [{ kind: "tone", dur: 1.1, vol: vol(0.04), freq: 2000, freqEnd: 420, wave: "sine", attack: 0.3 }, { kind: "noise", dur: 1.1, vol: vol(0.025), filter: { type: "bandpass", freq: 1800, freqEnd: 500, q: 2 }, attack: 0.4 }];
    case "mode":
      return [{ kind: "tone", dur: 0.09, vol: vol(0.08), freq: 660, wave: "triangle" }, { kind: "tone", dur: 0.12, vol: vol(0.08), freq: 990, wave: "triangle", at: 0.07 }];
    case "trick":
      return trickSounds(e.kind);
    case "whistle":
      return whistle(e.kind === "fulltime" ? 3 : e.kind === "golden" ? 2 : 1);
    default:
      return [];
  }
}

/** True on the frame the ball enters the zone near either goal line (for the crowd swell).
 * @param {number | null} prevX null on the first frame @param {number} x @param {number} w pitch length @param {number} [zone] */
export function nearGoal(prevX, x, w, zone = 260) {
  if (prevX === null || !Number.isFinite(prevX)) return false;
  const inside = (/** @type {number} */ v) => v < zone || v > w - zone;
  return inside(x) && !inside(prevX);
}

/** Plays events through the shell's AudioContext; silent until the host taps 🔊 (or with no audio). */
export function createSfx() {
  /** @type {AudioBuffer | null} */
  let noiseBuf = null;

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
    const t0 = ac.currentTime + (v.at || 0), t1 = t0 + v.dur, attack = Math.min(v.attack || 0.005, v.dur / 2);
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(v.vol, t0 + attack);
    if (v.dur > 1) { // long voices (the crowd) hold, then fade over the last third, instead of dying at once
      gain.gain.setValueAtTime(v.vol, t0 + v.dur * 0.6);
      gain.gain.linearRampToValueAtTime(0.0001, t1);
    } else gain.gain.exponentialRampToValueAtTime(0.0001, t1);
    /** @type {AudioNode} */
    let tail = gain;
    if (v.filter) {
      const f = ac.createBiquadFilter();
      f.type = v.filter.type; f.frequency.setValueAtTime(v.filter.freq, t0); if (v.filter.q) f.Q.value = v.filter.q;
      if (v.filter.freqEnd) f.frequency.exponentialRampToValueAtTime(v.filter.freqEnd, t1); // a formant sweep
      f.connect(gain); tail = f;
    }
    gain.connect(ac.destination);
    if (v.kind === "noise") {
      const src = ac.createBufferSource();
      src.buffer = noise(ac); src.loop = true; // long voices outlast the 2 s buffer
      src.connect(tail); src.start(t0, Math.random()); src.stop(t1 + 0.02);
      return;
    }
    const osc = ac.createOscillator();
    osc.type = v.wave || "sine";
    osc.frequency.setValueAtTime(v.freq || 440, t0);
    if (v.freqEnd) osc.frequency.exponentialRampToValueAtTime(v.freqEnd, t1);
    if (v.vibrato) {
      const lfo = ac.createOscillator(), depth = ac.createGain();
      lfo.frequency.value = v.vibrato.rate; depth.gain.value = v.vibrato.depth;
      lfo.connect(depth); depth.connect(osc.frequency); lfo.start(t0); lfo.stop(t1 + 0.02);
    }
    if (v.tremolo) { // amplitude chop on a gain after the envelope's own
      const am = ac.createGain(), lfo = ac.createOscillator(), depth = ac.createGain();
      am.gain.value = 1 - v.tremolo.depth / 2; lfo.frequency.value = v.tremolo.rate; depth.gain.value = v.tremolo.depth / 2;
      lfo.connect(depth); depth.connect(am.gain); lfo.start(t0); lfo.stop(t1 + 0.02);
      osc.connect(am); am.connect(tail);
    } else osc.connect(tail);
    osc.start(t0); osc.stop(t1 + 0.02);
  }

  /** @type {{ src: AudioBufferSourceNode, filter: BiquadFilterNode, gain: GainNode, ac: AudioContext } | null} */
  let bed = null;

  return {
    /** @param {any} e */
    play(e) {
      const ac = /** @type {AudioContext | null} */ (/** @type {any} */ (globalThis).__hearthAudio);
      if (!ac || /** @type {any} */ (globalThis).__hearthMuted === true) return; // Off: the shell's suspended context stays suspended
      if (ac.state !== "running") { ac.resume().catch(() => {}); return; } // e.g. suspended after the Mac slept
      for (const v of soundsFor(e)) voice(ac, v);
    },
    /** Continuous crowd bed: filtered noise following the attack level (0..1). Call every frame. @param {number} level */
    setCrowd(level) {
      const ac = /** @type {AudioContext | null} */ (/** @type {any} */ (globalThis).__hearthAudio);
      if (!ac || ac.state !== "running") { if (bed) this.stop(); return; }
      if (!bed || bed.ac !== ac) {
        this.stop();
        const src = ac.createBufferSource(); src.buffer = noise(ac); src.loop = true;
        const filter = ac.createBiquadFilter(); filter.type = "bandpass"; filter.Q.value = 0.5;
        const gain = ac.createGain(); gain.gain.value = 0.0001;
        src.connect(filter); filter.connect(gain); gain.connect(getBus(ac).master); src.start();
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
