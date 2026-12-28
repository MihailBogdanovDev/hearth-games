// @ts-check
// Bonk Brawl positions between states (docs/42 §6): the game ticks 30 times a second, the screen draws 60. Only a fighter's x, y and a projectile's x are drawn in between;
// state, move, clocks and health are always the newest state's, so no attack shows later. PURE: the caller says what time it is (seconds).

const TICK = 1 / 30;
/** A body that moved further than this between two states jumped: no in-between. */
export const SNAP_M = 0.6;
/** How far behind the newest state the bodies are drawn (s): a little over one tick, so the next state is usually there. */
export const DELAY = 1.2 * TICK;
const PULL = 0.1, LATE_S = 0.05, PAUSE_S = 0.25, KEEP = 4;

/** The time given to a state that arrived at `now`: one tick after the last one, pulled 10 % toward the arrival; the arrival itself when that is more than 50 ms off.
 * @param {number} prev the last state's time @param {number} now */
export function stateTime(prev, now) { const t = prev + TICK; return Math.abs(now - t) > LATE_S ? now : t + (now - t) * PULL; }

/** A new scene (phase, round, a tag or a KO'd member leaving): nothing is drawn between the two. @param {any} a @param {any} b */
export const cut = (a, b) => a.phase !== b.phase || a.match?.round !== b.match?.round
  || (b.fighters || []).some((/** @type {any} */ f) => (a.fighters || []).some((/** @type {any} */ p) => p.id === f.id && p.active !== f.active));

const byId = (/** @type {any[] | undefined} */ list, /** @type {string} */ id) => list?.find((q) => q.id === id);
/** The same shot in another state: projectiles have no id, so the nearest one of this owner and direction, within `max` metres. @param {any[] | undefined} list @param {any} p @param {number} max */
function shot(list, p, max) {
  let best, d = max;
  for (const q of list || []) if (q.owner === p.owner && q.dir === p.dir && Math.abs(q.x - p.x) <= d) { best = q; d = Math.abs(q.x - p.x); }
  return best;
}

/** `b` with its bodies `u` (0..1) of the way from where `a` has them; a body that is new, or jumped, is where `b` has it (`hold`: a jumped one stays where `a` has it).
 * @param {any} a @param {any} b @param {number} u @param {boolean} [hold] */
export function lerpBodies(a, b, u, hold = false) {
  if (!a || !b || cut(a, b)) return b;
  const mix = (/** @type {number} */ p, /** @type {number} */ q) => p + (q - p) * u;
  return {
    ...b,
    fighters: b.fighters?.map((/** @type {any} */ f) => {
      const p = byId(a.fighters, f.id);
      if (!p) return f;
      if (Math.hypot(f.x - p.x, (f.y || 0) - (p.y || 0)) > SNAP_M) return hold ? { ...f, x: p.x, y: p.y } : f;
      return { ...f, x: mix(p.x, f.x), y: mix(p.y || 0, f.y || 0) };
    }),
    projectiles: b.projectiles?.map((/** @type {any} */ q) => { const p = shot(a.projectiles, q, SNAP_M); return p ? { ...q, x: mix(p.x, q.x) } : q; }),
  };
}

/** `st` with the positions `from` has: everything else stays `st`'s. @param {any} st @param {any} from */
export function placed(st, from) {
  if (st === from) return st;
  return {
    ...st,
    fighters: st.fighters?.map((/** @type {any} */ f) => { const p = byId(from.fighters, f.id); return p ? { ...f, x: p.x, y: p.y } : f; }),
    projectiles: st.projectiles?.map((/** @type {any} */ q) => { const p = shot(from.projectiles, q, 2 * SNAP_M); return p ? { ...q, x: p.x } : q; }),
  };
}

/** The bodies at `time` in a list of timed states (oldest first). @param {{ t: number, state: any }[]} list @param {number} time @param {boolean} [hold] see lerpBodies
 * @returns {any} a state whose positions are those */
export function sample(list, time, hold) {
  let i = 0;
  while (i < list.length - 1 && list[i + 1].t <= time) i++;
  const a = list[i], b = list[i + 1];
  if (!b || time <= a.t || cut(a.state, b.state)) return a.state;
  return lerpBodies(a.state, b.state, (time - a.t) / (b.t - a.t), hold);
}

/** The live screen's buffer: `push` each state as it arrives, `at` is the newest state with its bodies a little in the past. */
export function createSmooth() {
  /** @type {{ t: number, state: any }[]} */ let buf = [];
  let arrived = 0;
  return {
    /** @param {any} state @param {number} now */
    push(state, now) {
      if (!state) return;
      const last = buf[buf.length - 1];
      if (last && (now - arrived > PAUSE_S || cut(last.state, state))) buf = [];
      const t = buf.length ? stateTime(buf[buf.length - 1].t, now) : now;
      arrived = now;
      buf = buf.filter((s) => s.t < t); // a time set back to the arrival (bunched states) drops what was ahead of it
      buf.push({ t, state }); if (buf.length > KEEP) buf.shift();
    },
    /** @param {number} now @returns {any} null before the first state */
    at(now) { return buf.length ? placed(buf[buf.length - 1].state, sample(buf, now - DELAY)) : null; },
    reset() { buf = []; },
  };
}
