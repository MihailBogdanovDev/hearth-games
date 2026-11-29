// @ts-check
// Baked commentary clips (tools/bake-voice.js → assets/voice/*.mp3 + manifest.json) played on the big screen.
// The manifest is optional: with none, commentary.js falls back to speechSynthesis.

export const CLIP_GAIN = 0.95; // above the crowd bed; goes straight to the output

/** Validate a fetched manifest: keeps only well-formed entries. Null when nothing usable.
 * @param {any} m @returns {{ voice?: { id: string, name: string }, model?: string, lines: Record<string, { id: string, file: string, dur: number }[]> } | null} */
export function normalizeManifest(m) {
  if (!m || typeof m !== "object" || !m.lines || typeof m.lines !== "object") return null;
  /** @type {Record<string, { id: string, file: string, dur: number }[]>} */ const lines = {};
  let n = 0;
  for (const [cat, arr] of Object.entries(m.lines)) {
    if (!Array.isArray(arr)) continue;
    const ok = arr.filter((c) => c && typeof c.id === "string" && typeof c.file === "string" && /^[\w.-]+\.mp3$/.test(c.file) && Number.isFinite(c.dur) && c.dur > 0);
    if (ok.length) { lines[cat] = ok.map((c) => ({ id: c.id, file: c.file, dur: c.dur })); n += ok.length; }
  }
  return n ? { voice: m.voice, model: m.model, lines } : null;
}

/** Fetch `manifest.json` next to the clips. Resolves null on any failure (missing file, bad JSON, offline).
 * @param {string} base directory URL ending in "/" @returns {Promise<ReturnType<typeof normalizeManifest>>} */
export async function loadManifest(base) {
  try {
    const f = /** @type {any} */ (globalThis).fetch;
    if (typeof f !== "function") return null;
    const r = await f(base + "manifest.json");
    if (!r.ok) return null;
    return normalizeManifest(await r.json());
  } catch { return null; }
}

/** Plays clips by id through the shell's AudioContext (decoded once, cached). `onEnd` fires exactly once: at the
 * end of the clip, on any error, or `dur + 1` s after the start.
 * @param {NonNullable<ReturnType<typeof normalizeManifest>>} manifest @param {string} base directory URL ending in "/" */
export function createClipSpeaker(manifest, base) {
  /** @type {Map<string, { file: string, dur: number }>} */ const byId = new Map();
  for (const arr of Object.values(manifest.lines)) for (const c of arr) byId.set(c.id, c);
  /** @type {Map<string, Promise<AudioBuffer | null>>} */ const cache = new Map();
  /** @type {{ src: AudioBufferSourceNode, gain: GainNode } | null} */ let cur = null;
  /** @type {ReturnType<typeof setTimeout> | null} */ let timer = null;
  let token = 0;
  const ctx = () => /** @type {AudioContext | null} */ (/** @type {any} */ (globalThis).__hearthAudio || null);

  /** @param {string} id @param {AudioContext} ac */
  function buffer(id, ac) {
    let p = cache.get(id);
    if (!p) {
      const c = byId.get(id);
      p = c ? fetch(base + c.file).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error("http")))).then((a) => ac.decodeAudioData(a)).catch(() => null) : Promise.resolve(null);
      cache.set(id, p);
    }
    return p;
  }
  function halt() {
    token++;
    if (timer) { clearTimeout(timer); timer = null; }
    if (cur) { try { cur.src.onended = null; cur.src.stop(); cur.src.disconnect(); cur.gain.disconnect(); } catch { /* already stopped */ } cur = null; }
  }
  return {
    get available() { return !!ctx(); },
    has: (/** @type {string} */ id) => byId.has(id),
    /** @param {string} id @param {() => void} onEnd */
    play(id, onEnd) {
      halt();
      const mine = token, ac = ctx(), c = byId.get(id);
      let done = false;
      const end = () => { if (done) return; done = true; if (mine === token) { if (timer) { clearTimeout(timer); timer = null; } cur = null; } onEnd(); };
      if (!ac || !c) { end(); return; }
      timer = setTimeout(() => { if (mine === token) halt(); end(); }, (c.dur + 1) * 1000);
      buffer(id, ac).then((buf) => {
        if (mine !== token || done) return;
        if (!buf) { halt(); end(); return; }
        try {
          const src = ac.createBufferSource(), gain = ac.createGain();
          gain.gain.value = CLIP_GAIN; src.buffer = buf; src.connect(gain); gain.connect(ac.destination);
          src.onended = () => { if (mine === token) end(); };
          cur = { src, gain }; src.start();
        } catch { halt(); end(); }
      });
    },
    /** Silence any playing clip; its onEnd is not called. */
    stop() { halt(); },
  };
}

// ---------- the SIUU shout (assets/fx/siuu.mp3, optional) ----------

export const SIUU_GAIN = 1;

/** Fetch the optional SIUU recording. Null on 404, any failure, or an empty body: the synthesized vowel in sfx.js stays.
 * @param {string} url @returns {Promise<ArrayBuffer | null>} */
export async function loadSiuu(url) {
  try {
    const f = /** @type {any} */ (globalThis).fetch;
    if (typeof f !== "function") return null;
    const r = await f(url);
    if (!r.ok) return null;
    const a = await r.arrayBuffer();
    return a && a.byteLength > 0 ? a : null;
  } catch { return null; }
}

/** Plays the SIUU recording through the shell's AudioContext (decoded on first play). `onEnd` fires exactly once: at
 * the end, on any error (bad audio, no context), or after a 12 s backstop. @param {ArrayBuffer} data */
export function createSiuuPlayer(data) {
  /** @type {Promise<AudioBuffer | null> | null} */ let decoded = null;
  /** @type {{ src: AudioBufferSourceNode, gain: GainNode } | null} */ let cur = null;
  /** @type {ReturnType<typeof setTimeout> | null} */ let timer = null;
  let token = 0;
  const ctx = () => /** @type {AudioContext | null} */ (/** @type {any} */ (globalThis).__hearthAudio || null);
  function halt() {
    token++;
    if (timer) { clearTimeout(timer); timer = null; }
    if (cur) { try { cur.src.onended = null; cur.src.stop(); cur.src.disconnect(); cur.gain.disconnect(); } catch { /* already stopped */ } cur = null; }
  }
  return {
    get available() { return !!ctx(); },
    /** @param {() => void} onEnd */
    play(onEnd) {
      halt();
      const mine = token, ac = ctx();
      let done = false;
      const end = () => { if (done) return; done = true; if (mine === token) { if (timer) { clearTimeout(timer); timer = null; } cur = null; } onEnd(); };
      if (!ac) { end(); return; }
      timer = setTimeout(() => { if (mine === token) halt(); end(); }, 12000);
      decoded = decoded || ac.decodeAudioData(data.slice(0)).catch(() => null);
      decoded.then((buf) => {
        if (mine !== token || done) return;
        if (!buf) { halt(); end(); return; }
        try {
          const src = ac.createBufferSource(), gain = ac.createGain();
          gain.gain.value = SIUU_GAIN; src.buffer = buf; src.connect(gain); gain.connect(ac.destination);
          src.onended = () => { if (mine === token) end(); };
          cur = { src, gain }; src.start();
        } catch { halt(); end(); }
      });
    },
    /** Silence it; its onEnd is not called. */
    stop() { halt(); },
  };
}
