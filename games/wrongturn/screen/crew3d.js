// @ts-check
// The crew driver's animation (docs/29 §7): one AnimationMixer per driver, playing upper-body-only copies of the Night Crew
// clips on top of the seated pose (the legs stay on the seat). A one-shot (throw, spin-out, trick) plays once and fades back to
// the seated pose; a hold (celebrate: the driver's own CEL_<name>, else MX_Cheer; defeated) loops until the state says otherwise, and silences one-shots meanwhile.

import { THREE } from "./three.js";
import { CLIPS, isUpperTrack } from "./crew-clips.js";

const FADE = 0.18, SHOT_COOLDOWN = 0.5, FALLBACK_LEN = 1.2;

/** The seated driver's clips: key (a CLIPS key, plus `celebrate`) → AnimationClip with only upper-body rotation tracks, from anims.glb and celebrate.glb.
 * `celebrate` is the driver's own `CEL_<name>`, else the `cheer` clip (MX_Cheer); the legs of every clip stay on the seat.
 * @param {{ name: string, duration: number, tracks: { name: string }[] }[]} animations @param {string} [name] the driver (a character id) @returns {Map<string, any>} */
export function buildCrewClips(animations, name) {
  /** @type {Map<string, any>} */ const out = new Map();
  const by = new Map((Array.isArray(animations) ? animations : []).map((a) => [a.name, a]));
  for (const [key, name] of Object.entries(CLIPS)) {
    const src = by.get(name);
    if (!src || !Array.isArray(src.tracks)) continue;
    const tracks = src.tracks.filter((t) => isUpperTrack(t.name));
    if (tracks.length) out.set(key, new THREE.AnimationClip(name, src.duration, tracks));
  }
  const cel = name ? by.get("CEL_" + name) : null;
  const celTracks = cel && Array.isArray(cel.tracks) ? cel.tracks.filter((t) => isUpperTrack(t.name)) : [];
  if (cel && celTracks.length) out.set("celebrate", new THREE.AnimationClip(cel.name, cel.duration, celTracks));
  else if (out.has("cheer")) out.set("celebrate", out.get("cheer"));
  return out;
}

/** @param {any} mixer @param {Map<string, any>} clips */
export function createCrew(mixer, clips) {
  /** @type {any} */ let holdAct = null;
  /** @type {any} */ let shotAct = null;
  /** @type {string | null} */ let holdKey = null;
  /** @type {string | null} */ let lastShot = null;
  let shotLeft = 0, cool = 0;
  /** @param {string} key @param {boolean} loop */
  function play(key, loop) {
    const clip = clips.get(key);
    if (!clip) return null;
    const a = mixer.clipAction(clip);
    a.reset(); a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1); a.clampWhenFinished = true;
    a.fadeIn(FADE).play();
    return a;
  }
  return {
    /** True while a clip is blended in (or fading out). */
    get active() { return !!(holdAct || shotAct); },
    get holding() { return holdKey; },
    /** Play a one-shot; ignored while holding, or when the same one just played. @param {string} key */
    shot(key) {
      if (holdAct || !clips.has(key) || (cool > 0 && lastShot === key)) return false;
      if (shotAct) shotAct.fadeOut(FADE);
      shotAct = play(key, false);
      const len = clips.get(key).duration;
      shotLeft = typeof len === "number" && len > 0 ? len : FALLBACK_LEN;
      lastShot = key; cool = SHOT_COOLDOWN;
      return !!shotAct;
    },
    /** Loop a clip until told otherwise (null = back to the seated pose). @param {string | null} key */
    hold(key) {
      if (key === holdKey) return;
      if (holdAct) holdAct.fadeOut(FADE);
      holdKey = key; holdAct = null;
      if (key && clips.has(key)) {
        holdAct = play(key, true);
        if (shotAct) { shotAct.fadeOut(FADE); shotAct = null; }
      }
    },
    /** @param {number} dt */
    update(dt) {
      cool -= dt;
      if (shotAct && (shotLeft -= dt) <= 0) { shotAct.fadeOut(FADE); shotAct = null; }
      mixer.update(dt);
    },
  };
}
