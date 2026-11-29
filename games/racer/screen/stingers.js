// @ts-check
// Race stingers: short transparent VP9 clips made with HyperFrames (source in ../hf/, renders in
// ../assets/fx/) played as a DOM <video> over the canvas (docs/29 §7). Cue mapping is pure; the player is
// the same shape as Couch Cup's (own copy, no cross-game import). Purely cosmetic: they never block the
// canvas, and under reduced motion / no alpha-WebM / a failed clip the screen draws a canvas banner instead.

export const STINGERS = ["countdown", "finallap", "finish", "podium"];

/** Once-per-race flags: reset when a new countdown starts. @typedef {{ finalLap: boolean, finish: boolean }} Seen */
/** @returns {Seen} */
export function newSeen() { return { finalLap: false, finish: false }; }

/** Which stinger a phase change cues: countdown start → `countdown`, `podium` → `podium`. Also resets the
 * once-per-race flags on a new countdown. The first state a screen sees counts (it may mount mid-phase).
 * @param {any} prev @param {any} s @param {Seen} seen @param {boolean} [reduced] @returns {string | null} */
export function phaseCue(prev, s, seen, reduced = false) {
  const from = prev && prev.phase, to = s && s.phase;
  if (!to || from === to) return null;
  if (to === "countdown") { seen.finalLap = false; seen.finish = false; }
  if (reduced) return null;
  if (to === "countdown" || to === "podium") return to;
  return null;
}

/** Which stinger a race event cues. `lap` events carry the laps completed so far (race.js), so the leader's
 * entry into the final lap is `lap >= laps - 1`; `lap === laps` (1-based current lap) also counts. Each
 * fires once per race (first car wins it), and the first `finish` cues `finish`.
 * @param {any} ev @param {number} laps @param {Seen} seen @param {boolean} [reduced] @param {string} [phase] latest state phase; `finish` only cues during `race` @returns {string | null} */
export function eventCue(ev, laps, seen, reduced = false, phase) {
  if (!ev) return null;
  /** @type {string | null} */
  let cue = null;
  if (ev.t === "lap" && !seen.finalLap && laps > 0 && ev.lap >= laps - 1) { seen.finalLap = true; cue = "finallap"; }
  else if (ev.t === "finish" && !seen.finish && (phase === undefined || phase === "race")) { seen.finish = true; cue = "finish"; }
  return reduced ? null : cue;
}

/** WebM alpha only decodes in Chromium/Firefox; Safari/WKWebView paints it on black, so skip it there.
 * @param {string} ua */
export function alphaWebmOk(ua) {
  return /Chrome|Chromium|Edg\/|Firefox/.test(ua) || !/AppleWebKit/.test(ua);
}

/** @param {HTMLElement} root */
export function createStingers(root) {
  const ok = typeof navigator !== "undefined" && alphaWebmOk(navigator.userAgent)
    && document.createElement("video").canPlayType('video/webm; codecs="vp9"') !== "";
  /** @type {Map<string, { v: HTMLVideoElement, bad: boolean }>} */
  const clips = new Map();
  if (ok) for (const name of STINGERS) {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto";
    v.setAttribute("muted", ""); v.setAttribute("playsinline", "");
    v.style.cssText = "position:absolute; inset:0; width:100%; height:100%; object-fit:cover; pointer-events:none; display:none; z-index:2;";
    const c = { v, bad: false };
    v.addEventListener("error", () => { c.bad = true; hide(v); });
    v.addEventListener("ended", () => hide(v));
    v.src = new URL(`../assets/fx/${name}.webm`, import.meta.url).href;
    root.appendChild(v);
    clips.set(name, c);
  }
  /** @param {HTMLVideoElement} v */
  function hide(v) { v.style.display = "none"; }

  return {
    /** Play a stinger from the top; false (canvas banner) if it isn't loaded or can't play.
     * @param {string} name */
    play(name) {
      const c = clips.get(name);
      for (const o of clips.values()) if (o !== c) { o.v.pause(); hide(o.v); } // never leave a stale clip up
      if (!c || c.bad || c.v.readyState < 2) return false; // HAVE_CURRENT_DATA
      c.v.currentTime = 0; c.v.style.display = "block";
      const p = c.v.play();
      if (p) p.catch(() => hide(c.v));
      return true;
    },
    /** Pause + hide every clip (phase changes with no cue). */
    stopAll() { for (const { v } of clips.values()) { v.pause(); hide(v); } },
    /** @param {string} name */
    playing(name) { const c = clips.get(name); return !!c && c.v.style.display !== "none" && !c.v.ended; },
    destroy() { for (const { v } of clips.values()) { v.pause(); v.removeAttribute("src"); v.load(); v.remove(); } clips.clear(); },
  };
}
