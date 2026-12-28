// @ts-check
// Bonk Brawl juice (docs/34 §7): the callouts, the called move names, the comic POW burst, the screen shake and the white flashes. State + maths only (no DOM, no three.js): index.js feeds it the server's events,
// hud.js draws what it holds. Rules: a light hit is a small star, heavier ones a POW, beside the head of the one hit, away from the attacker (docs/42 §7); only heavies and above shake the screen (2 to 6 px); a heavy flashes white for 1 tick; the
// ult's start flashes the whole screen for its 4 ticks. `reduced` (prefers-reduced-motion) turns the motion juice off (no shake or flash, the star does not pop or tilt): the words and the POW stay (they are information).

import { MOVES } from "../moves.js";
import { moveName } from "../names.js";
import { callout } from "./hud.js";

/** The screen shake's size in px (docs/34 §7: 2 to 6): a heavy, a special, an ult. */
export const SHAKE = { heavy: 2, special: 4, ult: 6, min: 2, max: 6 };
/** Burst scale by the kind of move that landed (docs/42 §7: kept off the bodies). The ult's star is hud.js's own. */
export const POW_SCALE = { light: 0.25, heavy: 0.5, special: 0.5, grab: 0.5 };
const TICK = 1 / 30, SHAKE_LIFE = 0.18, BURST_LIFE = 0.3, NAME_LIFE = 0.9, MAX_BURSTS = 3, MAX_POPUPS = 5;
const move = (/** @type {string} */ id) => /** @type {Record<string, any>} */ (MOVES)[id];

/** The name to call for a `special` event (docs/42 §7), or null. @param {any} e @param {Record<string, string>} chars fighter id -> animal @returns {{ id: string, text: string } | null} */
export function callName(e, chars) {
  if (!e || e.t !== "special") return null;
  const text = moveName(chars[e.by], e.move);
  return text ? { id: e.by, text } : null;
}

/** The comic burst for a landed hit (not a block, not an ult: the ult's POW comes with its shot, hud.js), or null. `at` is the spot hit (the flash); `by`, `on` and `victim` (his x and the
 * height of his feet; `vx` / `vy` are his when `x` / `y` were moved to the weapon's end) are what hud.js places the star by. @param {any} e
 * @returns {{ word: string, scale: number, kind: string, at: { x: number, y: number } | null, victim: { x: number, y: number } | null, by: string, on: string } | null} */
export function burstFor(e) {
  if (!e || (e.t !== "hit" && e.t !== "counter" && e.t !== "grab")) return null;
  const mv = move(e.move);
  if (!mv || mv.kind === "ult") return null;
  const kind = String(mv.kind);
  const at = Number.isFinite(e.x) && Number.isFinite(e.y) ? { x: e.x, y: e.y } : null;
  const victim = at && { x: e.vx ?? at.x, y: Math.max(0, (e.vy ?? at.y) - 0.9) }; // an event's y is the body height (feet + 0.9)
  return { word: kind === "light" ? "" : "POW", scale: POW_SCALE[/** @type {"light"} */ (kind)] ?? POW_SCALE.heavy, kind, at, victim, by: e.by, on: e.on };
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
  /** @type {{ text: string, ms: number, big: boolean, row: number, color: string, id?: string, at?: { x: number, y: number }, age: number, combo?: boolean, lane?: number }[]} */ const popups = [];
  /** @type {(NonNullable<ReturnType<typeof burstFor>> & { age: number, tilt: number, life: number })[]} */ const bursts = [];
  /** the move names being called, one a fighter @type {{ id: string, text: string, age: number }[]} */ const names = [];
  /** the white flash: `at` a spot (a heavy) or null (the whole screen: the ult's start), seconds left @type {{ at: { x: number, y: number } | null, left: number, len: number } | null} */ let flash = null;
  let shakeAmp = 0, shakeT = 0, clock = 0, n = 0;
  return {
    popups, bursts, names,
    /** A live server event. @param {any} e @param {Record<string, string>} [chars] fighter id -> animal */
    onEvent(e, chars = {}) {
      const called = callName(e, chars);
      if (called) { const i = names.findIndex((q) => q.id === called.id); if (i >= 0) names.splice(i, 1); names.push({ ...called, age: 0 }); }
      const c = callout(e);
      if (c) {
        // a newer COMBO takes the older one's place and its row (hud.js `lane`): the other rows do not move
        const old = e.t === "combo" ? popups.findIndex((q) => q.combo && q.id === c.id) : -1;
        if (c.big) for (let i = popups.length - 1; i >= 0; i--) if (popups[i].big && popups[i].row === c.row) popups.splice(i, 1); // one big callout per row
        if (old >= 0) popups[old] = { ...c, age: 0, combo: true, lane: popups[old].lane };
        else popups.push({ ...c, age: 0, ...(e.t === "combo" ? { combo: true } : {}) });
        while (popups.length > MAX_POPUPS) popups.shift();
      }
      const b = burstFor(e);
      if (b) { bursts.push({ ...b, age: 0, tilt: reduced() ? 0 : ((n++ * 7) % 11 - 5) / 50, life: BURST_LIFE }); while (bursts.length > MAX_BURSTS) bursts.shift(); }
      if (!e || reduced()) return;
      if (e.t === "ultStart") { flash = { at: null, left: 4 * TICK, len: 4 * TICK }; return; }
      if (b) {
        if (b.kind === "heavy") flash = { at: b.at, left: TICK, len: TICK }; // a heavy flashes white for one tick
        const px = shakePx(b.kind); if (px > 0) { shakeAmp = Math.max(shakeAmp, px); shakeT = SHAKE_LIFE; }
      } else if (e.t === "ultImpact") { shakeAmp = SHAKE.ult; shakeT = SHAKE_LIFE * 2; flash = { at: null, left: 2 * TICK, len: 2 * TICK }; } // the screen's own: the cinematic reached the blow (index.js)
    },
    /** @param {number} dt */
    step(dt) {
      clock += dt;
      for (const p of popups) p.age += dt;
      for (const b of bursts) b.age += dt;
      for (const q of names) q.age += dt;
      for (let i = names.length - 1; i >= 0; i--) if (names[i].age > NAME_LIFE) names.splice(i, 1);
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
    clear() { popups.length = 0; bursts.length = 0; names.length = 0; flash = null; shakeAmp = 0; shakeT = 0; },
    life: { burst: BURST_LIFE },
  };
}
