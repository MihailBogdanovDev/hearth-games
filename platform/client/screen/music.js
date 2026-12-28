// @ts-check
// The menu music (both lobbies): two <audio> elements through the shell's AudioContext, never decoded whole. The file is
// fetched once, when first needed, and both play it from a blob: address, so no server has to answer Range requests.
// "lobby" plays it, "off" fades it out under a game.
// The loop: at LOOP_AT (the track's exact length as a tracker module, its closing rest included) the other element
// takes over with a very short crossfade.

export const MENU_URL = "/screen/alley/assets/menu.mp3";
/** Seconds: the module's pattern data (174.911 s) times the render's clock (0.997722, measured on its repeats). */
export const LOOP_AT = 174.512;
export const CROSSFADE = 0.03;
export const LEVEL = 0.7, FADE_IN = 1, FADE_OUT = 0.8;

/** @param {any} param @param {number} to @param {number} now @param {number} secs */
function ramp(param, to, now, secs) {
  const from = param.value;
  param.cancelScheduledValues(now);
  param.setValueAtTime(from, now);
  param.linearRampToValueAtTime(to, now + secs);
}

/**
 * @param {{ context: () => any, muted?: () => boolean, doc?: any, makeAudio?: () => any, url?: string, loopAt?: number,
 *   fetch?: (url: string) => Promise<any>, urls?: { createObjectURL: (b: any) => string, revokeObjectURL: (u: string) => void } }} o
 * context: the shell's AudioContext, or nothing before the first click
 */
export function createMenuMusic({ context, muted = () => /** @type {any} */ (globalThis).__hearthMuted === true,
  doc = globalThis.document, makeAudio = () => new Audio(), url = MENU_URL, loopAt = LOOP_AT,
  fetch: get = (u) => globalThis.fetch(u), urls = globalThis.URL }) {
  /** @type {"lobby" | "off"} */ let mode = "off";
  /** @type {{ ac: any, els: any[], gains: any[], level: any } | null} */ let g = null;
  let cur = 0, failed = false, heard = false, retrying = false; // heard: faded in, or on its way
  /** @type {string} the blob: address, once the file is here */ let blob = "";
  /** @type {any} */ let loopTimer = null;
  /** @type {any} */ let oldTimer = null;
  /** @type {any} */ let offTimer = null;

  function build(/** @type {any} */ ac) {
    try {
      const level = ac.createGain();
      level.gain.value = 0;
      level.connect(ac.destination);
      const els = [makeAudio(), makeAudio()];
      const gains = els.map((el, i) => {
        const gain = ac.createGain();
        gain.gain.value = i ? 0 : 1;
        ac.createMediaElementSource(el).connect(gain); gain.connect(level);
        el.preload = "auto";
        el.onerror = fail;
        el.ontimeupdate = () => tick(i);
        el.onended = () => { if (i === cur) handOver(); };
        return gain;
      });
      g = { ac, els, gains, level };
      for (const el of els) el.load(); // inside the click: Safari then lets them play later, when the file is here
      download();
    } catch { failed = true; }
  }

  function download() {
    Promise.resolve()
      .then(() => get(url))
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("http"))))
      .then((data) => {
        if (!g) return; // failed or disposed while it was on its way
        blob = urls.createObjectURL(data);
        for (const el of g.els) el.src = blob;
        sync();
      })
      .catch(fail);
  }

  function fail() {
    failed = true;
    halt();
    for (const el of g?.els ?? []) { el.onerror = el.ontimeupdate = el.onended = null; el.removeAttribute("src"); el.load(); }
    g?.level.disconnect();
    g = null;
    if (blob) urls.revokeObjectURL(blob);
    blob = "";
  }

  const retry = () => { retrying = false; sync(); };
  function play(/** @type {any} */ el) {
    el.play()?.catch((/** @type {any} */ e) => {
      if (e?.name === "AbortError") return; // paused before it could start
      if (e?.name !== "NotAllowedError") return fail();
      if (!retrying) { retrying = true; doc.addEventListener("click", retry, { once: true }); } // the browser wants another click
    });
  }

  function tick(/** @type {number} */ i) {
    if (!g || i !== cur || g.els[i].paused) return;
    if (muted()) return sync();
    const left = loopAt - g.els[i].currentTime;
    if (left < 1 && loopTimer === null) loopTimer = setTimeout(handOver, Math.max(0, left) * 1000);
  }

  function handOver() {
    clearTimeout(loopTimer); loopTimer = null;
    if (!g) return;
    const from = cur, to = 1 - cur, now = g.ac.currentTime, { els, gains } = g;
    cur = to;
    els[to].currentTime = 0;
    play(els[to]);
    ramp(gains[to].gain, 1, now, CROSSFADE);
    ramp(gains[from].gain, 0, now, CROSSFADE);
    oldTimer = setTimeout(() => { els[from].pause(); els[from].currentTime = 0; }, 200);
  }

  /** Stop now, keeping the place. */
  function halt() {
    clearTimeout(loopTimer); clearTimeout(oldTimer); clearTimeout(offTimer);
    loopTimer = oldTimer = offTimer = null;
    heard = false;
    for (const el of g?.els ?? []) el.pause();
  }

  function sync() {
    const ac = context();
    if (failed || !ac || muted() || doc.hidden) return halt();
    if (mode === "off") {
      if (!g || !heard) return;
      heard = false;
      ramp(g.level.gain, 0, ac.currentTime, FADE_OUT);
      offTimer = setTimeout(halt, FADE_OUT * 1000 + 50);
      return;
    }
    if (!g) build(ac);
    if (!g || !blob) return;
    clearTimeout(offTimer); offTimer = null;
    if (!heard) {
      if (g.els[cur].paused) { g.level.gain.cancelScheduledValues(ac.currentTime); g.level.gain.value = 0; }
      ramp(g.level.gain, LEVEL, ac.currentTime, FADE_IN);
      heard = true;
    }
    const el = g.els[cur];
    if (el.paused) { g.gains[cur].gain.value = 1; g.gains[1 - cur].gain.value = 0; play(el); }
  }

  doc.addEventListener("visibilitychange", sync);
  return {
    /** @param {"lobby" | "off"} next */
    set(next) { mode = next; sync(); },
    /** The sound switch moved. */
    sync,
    dispose() {
      doc.removeEventListener("visibilitychange", sync);
      doc.removeEventListener("click", retry);
      fail();
    },
  };
}
