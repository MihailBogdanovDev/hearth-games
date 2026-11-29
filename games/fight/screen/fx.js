// @ts-check
// Bonk Brawl juice (docs/34 §7): the callouts, the comic POW burst, the screen shake and the white flashes. State + maths only (no DOM, no three.js): index.js feeds it the server's events,
// hud.js draws what it holds. Rules: the POW scales 0.5x / 1x / 2x for a light / heavy / ult hit; only heavies and above shake the screen (2 to 6 px); a heavy flashes white for 1 tick; the
// ult's start flashes the whole screen for its 4 ticks. `reduced` (prefers-reduced-motion) turns the motion juice off (no shake, flash or burst): the callout words stay (they are information) but do not rise.

import { MOVES } from "../moves.js";
import { callout } from "./hud.js";

/** The screen shake's size in px (docs/34 §7: 2 to 6): a heavy, a special, an ult. */
export const SHAKE = { heavy: 2, special: 4, ult: 6, min: 2, max: 6 };
/** POW sprite scale by the kind of move that landed (0.5 / 1 / 2). */
export const POW_SCALE = { light: 0.5, heavy: 1, special: 1, grab: 1, ult: 2 };
const TICK = 1 / 30, SHAKE_LIFE = 0.18, BURST_LIFE = 0.5, MAX_BURSTS = 3, MAX_POPUPS = 5;
const move = (/** @type {string} */ id) => /** @type {Record<string, any>} */ (MOVES)[id];

/** The comic burst for a landed hit (not a block, not an ult: the ult's POW comes with its shot, hud.js), or null. @param {any} e
 * @returns {{ word: string, scale: number, kind: string, at: { x: number, y: number } | null } | null} */
export function burstFor(e) {
  if (!e || (e.t !== "hit" && e.t !== "counter" && e.t !== "grab")) return null;
  const mv = move(e.move);
  if (!mv || mv.kind === "ult") return null;
  const kind = String(mv.kind);
  return { word: kind === "light" ? "BAM" : "POW", scale: POW_SCALE[/** @type {"light"} */ (kind)] ?? 1, kind, at: Number.isFinite(e.x) && Number.isFinite(e.y) ? { x: e.x, y: e.y } : null };
}

/** The screen shake for a move kind, px: 0 for a light (only heavies and above shake), 2..6 above. @param {string} kind */
export function shakePx(kind) { return kind === "ult" ? SHAKE.ult : kind === "special" ? SHAKE.special : kind === "heavy" ? SHAKE.heavy : 0; }

/** The shake offset at `clock` for `amp` px, both axes, never past `amp`; nothing when reduced. @param {number} amp @param {number} clock @param {boolean} reduced */
export function shakeOffset(amp, clock, reduced) {
  if (reduced || !(amp > 0)) return { x: 0, y: 0 };
  return { x: Math.sin(clock * 90) * amp, y: Math.cos(clock * 71) * amp * 0.6 };
}

/** @param {{ reduced?: () => boolean }} [o] */
export function createFx(o = {}) {
  const reduced = () => !!(o.reduced && o.reduced());
  /** @type {{ text: string, ms: number, big: boolean, row: number, color: string, id?: string, at?: { x: number, y: number }, age: number, rise: number }[]} */ const popups = [];
  /** @type {{ word: string, scale: number, kind: string, at: { x: number, y: number } | null, age: number, tilt: number, life: number }[]} */ const bursts = [];
  /** the white flash: `at` a spot (a heavy) or null (the whole screen: the ult's start), seconds left @type {{ at: { x: number, y: number } | null, left: number, len: number } | null} */ let flash = null;
  let shakeAmp = 0, shakeT = 0, clock = 0, n = 0;
  return {
    popups, bursts,
    /** A live server event. @param {any} e */
    onEvent(e) {
      const c = callout(e);
      if (c) {
        if (c.big) for (let i = popups.length - 1; i >= 0; i--) if (popups[i].big && popups[i].row === c.row) popups.splice(i, 1); // one big callout per row
        popups.push({ ...c, age: 0, rise: 0 }); while (popups.length > MAX_POPUPS) popups.shift();
      }
      if (!e || reduced()) return;
      if (e.t === "ultStart") { flash = { at: null, left: 4 * TICK, len: 4 * TICK }; return; }
      const b = burstFor(e);
      if (b) {
        bursts.push({ ...b, age: 0, tilt: ((n++ * 7) % 11 - 5) / 50, life: BURST_LIFE }); while (bursts.length > MAX_BURSTS) bursts.shift();
        if (b.kind === "heavy") flash = { at: b.at, left: TICK, len: TICK }; // a heavy flashes white for one tick
        const px = shakePx(b.kind); if (px > 0) { shakeAmp = Math.max(shakeAmp, px); shakeT = SHAKE_LIFE; }
      } else if (e.t === "ultImpact") { shakeAmp = SHAKE.ult; shakeT = SHAKE_LIFE * 2; flash = { at: null, left: 2 * TICK, len: 2 * TICK }; } // the screen's own: the cinematic reached the blow (index.js)
    },
    /** @param {number} dt */
    step(dt) {
      clock += dt;
      const rd = reduced();
      for (const p of popups) { p.age += dt; if (!rd) p.rise += dt * 50; }
      for (const b of bursts) b.age += dt;
      for (let i = popups.length - 1; i >= 0; i--) if (popups[i].age > popups[i].ms / 1000) popups.splice(i, 1);
      for (let i = bursts.length - 1; i >= 0; i--) if (bursts[i].age > bursts[i].life) bursts.splice(i, 1);
      if (flash) { flash.left -= dt; if (flash.left <= 0) flash = null; }
      shakeT = Math.max(0, shakeT - dt); if (shakeT === 0) shakeAmp = 0;
    },
    /** The white flash to draw now: `a` 0..1 and where (`at` null = the whole screen). */
    flash() { return flash ? { at: flash.at, a: flash.at ? 1 : Math.min(0.7, 0.2 + 0.5 * (flash.left / flash.len)) } : null; },
    /** The current screen shake, px (both axes, at most SHAKE.max). */
    shake() { return shakeOffset(shakeAmp * Math.min(1, shakeT / SHAKE_LIFE), clock, reduced()); },
    /** Drop everything on screen (a new match). */
    clear() { popups.length = 0; bursts.length = 0; flash = null; shakeAmp = 0; shakeT = 0; },
    life: { burst: BURST_LIFE },
  };
}
