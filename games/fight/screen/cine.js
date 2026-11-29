// @ts-check
// The ult cinematic, keyed on STATE (docs/34 §5.4, §7; R23, R28): the server freezes the sim for 75 ticks on an ult hit and says so in `getState().freeze` ({ n, of, kind: "cine" }; n counts
// down to 0 on the last frozen tick, the first live state has no `freeze`). The screen's shot, the attacker's finisher, the held KO and the held HP drop all run off that, never off a timer,
// so they end exactly when the sim resumes. PURE.

const TICK = 1 / 30;
/** Events held back until the cinematic ends: the KO (callout, fall, slow-mo), PERFECT (it comes on the KO tick), the knockdown thud and the combo count all belong after the shot (R23 / R28). */
export const HELD_EVENTS = new Set(["ko", "perfect", "combo", "knockdown"]);
/** An `ultHit` event can arrive a hair before the state that carries its freeze: held events wait this long (s) for it. */
export const PENDING_S = 0.5;
/** Events that put a body on the receiving end of a hit-stop (it shakes). */
export const HIT_EVENTS = new Set(["hit", "block", "grab", "counter", "launch", "knockdown", "guardCrush", "wall", "tech", "trade", "shove"]);

/** The state's freeze, or null. @param {any} st @returns {{ n: number, of: number, kind: "hit" | "flash" | "cine" } | null} */
export function freezeOf(st) {
  const f = st && st.freeze;
  return f && Number.isFinite(f.n) && Number.isFinite(f.of) && (f.kind === "hit" || f.kind === "flash" || f.kind === "cine") ? f : null;
}

/** Is the ult cinematic running in this state? @param {any} st */
export function cineOn(st) { const f = freezeOf(st); return !!f && f.kind === "cine"; }

/** Seconds into the shot, 0..2.5: the ticks frozen so far, plus the real time since this state arrived (at most one tick: the sim ticks at 30 Hz, the screen draws at 60). @param {any} st @param {number} sinceState seconds */
export function cineSeconds(st, sinceState) {
  const f = freezeOf(st); if (!f || f.kind !== "cine") return 0;
  return Math.max(0, Math.min(f.of * TICK, (f.of - f.n) * TICK + Math.max(0, Math.min(TICK, Number.isFinite(sinceState) ? sinceState : 0))));
}

/** The shot for `ultCam`: who is the attacker (the fighter in the `ult` state), who the defender (the other side's active one). null when the state has no such pair. @param {any} st @param {number} sinceState
 * @returns {{ t: number, att: { x: number, y: number }, def: { x: number, y: number }, attId: string, defId: string } | null} */
export function ultShot(st, sinceState) {
  if (!cineOn(st)) return null;
  const fs = (st.fighters || []).filter((/** @type {any} */ f) => f.active !== false || f.state === "ko");
  const att = fs.find((/** @type {any} */ f) => f.state === "ult" && f.active !== false), def = att && fs.find((/** @type {any} */ f) => f.side !== att.side && (f.active !== false || f.state === "ko"));
  if (!att || !def) return null;
  return { t: cineSeconds(st, sinceState), att: { x: att.x, y: att.y || 0 }, def: { x: def.x, y: def.y || 0 }, attId: att.id, defId: def.id };
}

/** The ids on the receiving end of a hit event (for the hit-stop shake): the victim, both on a trade. @param {any} e @returns {string[]} */
export function victimsOf(e) {
  if (!e || !HIT_EVENTS.has(e.t)) return [];
  const out = [];
  if (typeof e.on === "string") out.push(e.on);
  if (e.t === "trade" && typeof e.by === "string") out.push(e.by);
  return out;
}

/** The hold queue. `event(e, now)` takes a holdable event into the current batch (true) or leaves it to play now (false); an `ultHit` marks the cinematic as imminent.
 * `frame(cineNow, now)` (once per frame, after the whole tick's batch has arrived: `combo` is emitted BEFORE `ultHit` in the same tick) decides the batch: held when the cinematic runs or is imminent,
 * played now otherwise; it returns what to play now, and releases the held events (in order) the frame the cinematic ends. */
export function createHold() {
  /** @type {any[]} */ let batch = [];
  /** @type {any[]} */ let held = [];
  let pendingAt = -9, was = false;
  return {
    /** @param {any} e @param {number} now seconds @returns {boolean} */
    event(e, now) { if (e && e.t === "ultHit") pendingAt = now; if (e && HELD_EVENTS.has(e.t)) { batch.push(e); return true; } return false; },
    /** @param {boolean} cineNow @param {number} now @returns {any[]} */
    frame(cineNow, now) {
      if (cineNow) pendingAt = -9;
      const imminent = now - pendingAt < PENDING_S, /** @type {any[]} */ out = [];
      if (batch.length) { if (cineNow || imminent) held.push(...batch); else out.push(...batch); batch = []; }
      if (!cineNow && held.length && (was || !imminent)) { out.push(...held); held = []; }
      was = cineNow;
      return out;
    },
    get size() { return held.length + batch.length; },
  };
}
