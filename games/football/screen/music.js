// @ts-check
// Couch Cup's recorded sound: the boxing ring music and the audience, two looping buffers through the shell's
// AudioContext (window.__hearthAudio). Both are short enough to decode whole, loop without a hole, and are let go of
// with the match. The music ducks while somebody speaks; the crowd follows the excitement that drives the synthesized
// bed, which only stands in while the recording is not there.

const at = (/** @type {string} */ f) => new URL(`../assets/music/${f}`, import.meta.url).href;
/** loopStart/loopEnd in seconds: each file carries 0.5 s of its loop before and after it (encode notes in CREDITS.md). */
export const TRACKS = {
  music: { url: at("ring.mp3"), loopStart: 0.5, loopEnd: 48.5, from: 0 },
  crowd: { url: at("crowd.mp3"), loopStart: 0.5, loopEnd: 42.75, from: 0.5 },
};
export const LEVEL = 0.35, DUCKED = 0.35, DOWN = 0.12, UP = 0.4;
/** Seconds after which the music is back up even if the voice never says it has finished. */
export const MAX_DUCK = 7.9;
/** Excitement (0..1) to the recording's gain. @param {number} level */
export const crowdGain = (level) => { const l = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0; return 0.08 + 0.12 * l * l; };

/** Files that would not load: not asked for again. @type {Set<string>} */
const broken = new Set();

/** @typedef {keyof typeof TRACKS} Name */
/** @param {{ fetch?: (url: string, init?: any) => Promise<any>, tracks?: typeof TRACKS, doc?: any }} [o] */
export function createMatchMusic({ fetch: get = globalThis.fetch, tracks = TRACKS, doc = globalThis.document } = {}) {
  /** @type {Partial<Record<Name, AudioBuffer>>} */ let buffers = {};
  /** @type {Partial<Record<Name, { ac: any, src: any, gain: any, began: number, from: number }>>} */ const playing = {};
  /** @type {Partial<Record<Name, number>>} where each was stopped, to go on from there */ const place = {};
  /** @type {Set<Name>} */ const asked = new Set();
  const talking = new Set(), abort = new AbortController();
  let gone = false;

  function load(/** @type {Name} */ name, /** @type {any} */ ac) {
    const { url } = tracks[name];
    if (asked.has(name) || broken.has(url) || typeof get !== "function") return;
    asked.add(name);
    Promise.resolve()
      .then(() => get(url, { signal: abort.signal }))
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error("http"))))
      .then((data) => ac.decodeAudioData(data))
      .then((buf) => { if (!gone) buffers[name] = buf; })
      .catch(() => { if (!gone) broken.add(url); }); // leaving the match is not the file's fault
  }

  /** Set the music's gain on the audio clock, so a voice that never ends cannot keep it down. */
  function mix(/** @type {number} */ secs) {
    const n = playing.music;
    if (!n) return;
    const p = n.gain.gain, now = n.ac.currentTime, from = p.value;
    p.cancelScheduledValues(now);
    p.setValueAtTime(from, now);
    if (!talking.size) return void p.linearRampToValueAtTime(LEVEL, now + secs);
    p.linearRampToValueAtTime(LEVEL * DUCKED, now + DOWN);
    p.setValueAtTime(LEVEL * DUCKED, now + MAX_DUCK - UP);
    p.linearRampToValueAtTime(LEVEL, now + MAX_DUCK);
  }

  function start(/** @type {Name} */ name, /** @type {any} */ ac) {
    const buf = buffers[name], t = tracks[name];
    if (!buf) return;
    const src = ac.createBufferSource(), gain = ac.createGain();
    src.buffer = buf; src.loop = true; src.loopStart = t.loopStart; src.loopEnd = t.loopEnd;
    gain.gain.value = 0;
    src.connect(gain); gain.connect(ac.destination);
    const from = place[name] ?? t.from;
    src.start(0, from);
    playing[name] = { ac, src, gain, began: ac.currentTime, from };
    if (name === "music") mix(UP);
  }

  function stop(/** @type {Name} */ name) {
    const n = playing[name];
    if (!n) return;
    delete playing[name];
    const t = tracks[name], at = n.from + (n.ac.currentTime - n.began);
    place[name] = at < t.loopEnd ? at : t.loopStart + ((at - t.loopStart) % (t.loopEnd - t.loopStart));
    try { n.src.stop(); } catch { /* already stopped */ }
    n.src.disconnect(); n.gain.disconnect();
  }
  const names = /** @type {Name[]} */ (Object.keys(tracks));
  // a hidden tab pauses the music; the crowd goes on, as the synthesized bed does (the next frame brings the music back)
  const hide = () => { if (doc.hidden) stop("music"); };
  doc?.addEventListener?.("visibilitychange", hide);

  return {
    /** The recorded crowd is playing, so the synthesized bed gives way. */
    get crowd() { return !!playing.crowd; },
    /** Call every frame. @param {boolean} on sound is on @param {number} excitement 0..1 */
    update(on, excitement) {
      const ac = /** @type {any} */ (globalThis).__hearthAudio;
      if (gone) return;
      if (!on || !ac) return names.forEach(stop);
      for (const name of names) {
        load(name, ac);
        if (name === "music" && doc?.hidden) continue;
        if (!playing[name]) { try { start(name, ac); } catch { broken.add(tracks[name].url); delete buffers[name]; } }
      }
      playing.crowd?.gain.gain.setTargetAtTime(crowdGain(excitement), ac.currentTime, 0.4);
    },
    /** @param {"line" | "siuu"} who @param {boolean} speaking */
    duck(who, speaking) {
      if (speaking) talking.add(who);
      else if (!talking.delete(who)) return;
      mix(UP);
    },
    dispose() {
      gone = true;
      abort.abort();
      doc?.removeEventListener?.("visibilitychange", hide);
      names.forEach(stop);
      buffers = {};
    },
  };
}
