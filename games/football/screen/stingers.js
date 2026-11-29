// @ts-check
// Broadcast stingers: short transparent VP9 clips made with HyperFrames (source in ../hf/, renders in
// ../assets/fx/) played as a DOM <video> over the canvas — kick-off intro, GOAL!, full time, GAMEBREAKER (cued by a {t:"gamebreaker", on:true} event). Purely
// cosmetic: they never block the canvas, and if a clip can't load or play the canvas banners stay.

export const STINGERS = ["kickoff", "goal", "fulltime", "gamebreaker"];

/** Which stinger a new state cues (goals are cued by the goal event instead). The first state a
 * screen sees can already be the opening kick-off (teams were set before it mounted): 0–0, not golden.
 * @param {any} prev @param {any} s @returns {string | null} */
export function phaseCue(prev, s) {
  const from = prev && prev.phase, to = s && s.phase;
  if (!to || from === to) return null;
  if (!from) return to === "kickoff" && !s.golden && s.score && s.score.red + s.score.blue === 0 ? "kickoff" : null;
  if (from === "pick" && to === "kickoff") return "kickoff";
  if (to === "fulltime") return "fulltime";
  return null;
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
    /** Play a stinger from the top; false (canvas fallback) if it isn't loaded or can't play.
     * @param {string} name */
    play(name) {
      const c = clips.get(name);
      if (!c || c.bad || c.v.readyState < 2) return false; // HAVE_CURRENT_DATA
      for (const o of clips.values()) if (o !== c) { o.v.pause(); hide(o.v); }
      c.v.currentTime = 0; c.v.style.display = "block";
      const p = c.v.play();
      if (p) p.catch(() => hide(c.v));
      return true;
    },
    /** @param {string} name */
    playing(name) { const c = clips.get(name); return !!c && c.v.style.display !== "none" && !c.v.ended; },
    destroy() { for (const { v } of clips.values()) { v.pause(); v.removeAttribute("src"); v.load(); v.remove(); } clips.clear(); },
  };
}
