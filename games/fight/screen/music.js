// @ts-check
// Bonk Brawl's recorded sound, through the shell's AudioContext (window.__hearthAudio): the fight music and the crowd (two
// looping buffers) and the ring bell. The files are short enough to decode whole and are let go of with the game. The music
// ducks while somebody speaks and drops out under a finisher, and pauses in a hidden tab; the crowd swells on the big moments. A file that will not load
// is simply missing (sfx.js's synthesized crowd bed stands in for the recorded one). Nothing here makes or resumes a context.

import { MOVES } from "../moves.js";

const at = (/** @type {string} */ f) => new URL(`../assets/sound/${f}`, import.meta.url).href;
/** loopStart / loopEnd in seconds: each loop file carries 0.5 s of its loop before and after it (CREDITS.md), so a decoder's padding cannot open a hole. */
export const TRACKS = {
  music: { url: at("music.mp3"), loopStart: 0.5, loopEnd: 70.7477, from: 0.5 },
  crowd: { url: at("crowd.mp3"), loopStart: 0.5, loopEnd: 42.75, from: 0.5 },
  bell: { url: at("bell.mp3") },
};
/** Gains: the music, the bell, and the shares of the music left while somebody speaks and under a finisher. */
export const LEVEL = 0.3, BELL = 0.8, DUCKED = 0.35, FINISHER = 0.2;
/** Seconds: down, back after a line, and the finisher's end (a moment more of near silence for the blow, then back). */
export const DOWN = 0.12, UP = 0.4, BLOW = 0.2, BACK = 0.75;
/** Seconds after which the music is back up even if nobody says it is over. */
export const MAX_DUCK = 7.9;
/** A swell is at its top this soon and gone after this long again (s). */
export const SWELL_UP = 0.15, SWELL_DOWN = 2;
/** The calm crowd's gain for the corners' cheering (0..1). @param {number} level */
export const crowdGain = (level) => { const l = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0; return 0.07 + 0.07 * l * l; };

/** How many times louder the crowd gets for a server event; 1 = it does not care. @param {any} e */
export function swellFor(e) {
  switch (e?.t) {
    case "hit": { const k = /** @type {Record<string, any>} */ (MOVES)[e.move]?.kind; return k === "heavy" || k === "special" || k === "grab" ? 2.2 : 1; }
    case "grab": case "counter": return 2.2;
    case "combo": return e.n >= 3 ? 2.5 : 1;
    case "knockdown": return 2.8;
    case "ko": case "finish": return 3.5;
    case "ultHit": return e.impact ? 3.5 : 1; // the blow itself, not the start of the shot
    default: return 1;
  }
}

/** Files that would not load: not asked for again. @type {Set<string>} */
const broken = new Set();

/** @typedef {keyof typeof TRACKS} Name */
/** @typedef {"music" | "crowd"} Loop */
/** @param {{ fetch?: (url: string, init?: any) => Promise<any>, tracks?: typeof TRACKS, doc?: any }} [o] */
export function createBrawlMusic({ fetch: get = globalThis.fetch, tracks = TRACKS, doc = globalThis.document } = {}) {
  /** @type {Partial<Record<Name, AudioBuffer>>} */ let buffers = {};
  /** @type {Partial<Record<Loop, { ac: any, src: any, gain: any, out: any, began: number, from: number }>>} */ const playing = {};
  /** @type {Partial<Record<Loop, number>>} where each was stopped, to go on from there */ const place = {};
  /** bell strikes not yet rung out @type {Set<{ src: any, gain: any }>} */ const strikes = new Set();
  /** @type {Set<Name>} */ const asked = new Set();
  const talking = new Set(), abort = new AbortController();
  let gone = false, finishing = false;

  function load(/** @type {Name} */ name, /** @type {any} */ ac) {
    const { url } = tracks[name];
    if (asked.has(name) || broken.has(url) || typeof get !== "function") return;
    asked.add(name);
    Promise.resolve()
      .then(() => get(url, { signal: abort.signal }))
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error("http"))))
      .then((data) => ac.decodeAudioData(data))
      .then((buf) => { if (!gone) buffers[name] = buf; })
      .catch(() => { if (!gone) broken.add(url); }); // leaving the game is not the file's fault
  }

  /** Move the music to where it belongs, `secs` to come back up after `hold`. The way back is also scheduled on the audio clock, so an end that never comes cannot keep it down. */
  function mix(/** @type {number} */ secs, hold = 0) {
    const n = playing.music;
    if (!n) return;
    const p = n.gain.gain, now = n.ac.currentTime, from = p.value;
    const low = LEVEL * Math.min(talking.size ? DUCKED : 1, finishing ? FINISHER : 1);
    p.cancelScheduledValues(now);
    p.setValueAtTime(from, now);
    if (low === LEVEL) {
      if (hold) p.setValueAtTime(from, now + hold);
      return void p.linearRampToValueAtTime(LEVEL, now + hold + secs);
    }
    p.linearRampToValueAtTime(low, now + DOWN);
    p.setValueAtTime(low, now + MAX_DUCK - UP);
    p.linearRampToValueAtTime(LEVEL, now + MAX_DUCK);
  }

  function start(/** @type {Loop} */ name, /** @type {any} */ ac) {
    const buf = buffers[name], t = tracks[name];
    if (!buf) return;
    const src = ac.createBufferSource(), gain = ac.createGain(), out = ac.createGain(); // `out`: the crowd's swell
    src.buffer = buf; src.loop = true; src.loopStart = t.loopStart; src.loopEnd = t.loopEnd;
    gain.gain.value = 0;
    src.connect(gain); gain.connect(out); out.connect(ac.destination);
    const from = place[name] ?? t.from;
    src.start(0, from);
    playing[name] = { ac, src, gain, out, began: ac.currentTime, from };
    if (name === "music") mix(UP);
  }

  /** @param {{ src: any, gain: any, out?: any }} n */
  function drop(n) {
    try { n.src.stop(); } catch { /* already stopped */ }
    n.src.disconnect(); n.gain.disconnect(); n.out?.disconnect();
  }
  function stop(/** @type {Loop} */ name) {
    const n = playing[name];
    if (!n) return;
    delete playing[name];
    const t = tracks[name], reached = n.from + (n.ac.currentTime - n.began);
    place[name] = reached < t.loopEnd ? reached : t.loopStart + ((reached - t.loopStart) % (t.loopEnd - t.loopStart));
    drop(n);
  }
  function silence() {
    stop("music"); stop("crowd");
    strikes.forEach(drop);
    strikes.clear();
  }
  // a hidden tab pauses the music; the crowd goes on, as the synthesized bed does (the next frame brings the music back)
  const hide = () => { if (doc.hidden) stop("music"); };
  doc?.addEventListener?.("visibilitychange", hide);

  return {
    /** The recorded crowd is playing, so the synthesized bed gives way. */
    get crowd() { return !!playing.crowd; },
    /** Call every frame the game is on screen. @param {boolean} on sound is on @param {number} cheer 0..1 @param {boolean} [finisher] a finisher is running and its blow has not landed */
    update(on, cheer, finisher = false) {
      const ac = /** @type {any} */ (globalThis).__hearthAudio;
      if (gone) return;
      const was = finishing;
      finishing = finisher;
      if (!on || !ac) return silence();
      for (const name of /** @type {Name[]} */ (Object.keys(tracks))) load(name, ac);
      for (const name of /** @type {Loop[]} */ (["music", "crowd"])) {
        if (name === "music" && doc?.hidden) continue;
        if (!playing[name]) { try { start(name, ac); } catch { broken.add(tracks[name].url); delete buffers[name]; } }
      }
      if (was !== finishing) mix(finishing ? UP : BACK, finishing ? 0 : BLOW);
      playing.crowd?.gain.gain.setTargetAtTime(crowdGain(cheer), ac.currentTime, 0.4);
    },
    /** A line starts or ends. @param {string} who @param {boolean} speaking */
    duck(who, speaking) {
      if (speaking) talking.add(who);
      else if (!talking.delete(who)) return;
      mix(UP);
    },
    /** The crowd rises `by` times and falls back. @param {number} by */
    swell(by) {
      const n = playing.crowd;
      if (!n || !(by > 1)) return;
      const p = n.out.gain, now = n.ac.currentTime, from = p.value;
      p.cancelScheduledValues(now);
      p.setValueAtTime(from, now);
      p.linearRampToValueAtTime(Math.max(by, from), now + SWELL_UP);
      p.linearRampToValueAtTime(1, now + SWELL_UP + SWELL_DOWN);
    },
    /** One strike of the bell, `later` seconds from now; nothing while the recording is not there (sfx.js decides when sound is on). @param {number} [later] */
    strike(later = 0) {
      const ac = /** @type {any} */ (globalThis).__hearthAudio, buf = buffers.bell;
      if (gone || !ac || !buf) return;
      const src = ac.createBufferSource(), gain = ac.createGain();
      src.buffer = buf; gain.gain.value = BELL;
      src.connect(gain); gain.connect(ac.destination);
      const n = { src, gain };
      strikes.add(n);
      src.onended = () => { strikes.delete(n); src.disconnect(); gain.disconnect(); };
      src.start(ac.currentTime + later);
    },
    dispose() {
      gone = true;
      abort.abort();
      doc?.removeEventListener?.("visibilitychange", hide);
      silence();
      buffers = {};
    },
  };
}
