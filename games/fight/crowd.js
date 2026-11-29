// @ts-check
// Crowd phones (docs/33 §8): the stick picks a corner before the bell (a prediction), any button CHEERs (cosmetic, counted
// at most 4 per second per phone). Best Pundit = most right predictions, Loudest Fan = most cheers; ties go to the earlier joiner.
// Pure + plain JSON. Cheers never touch the fight: they feed only the screen's per-corner meters.

export const CHEER_MAX = 4;            // counted per second
export const CHEER_WINDOW = 30;        // ticks (1 s at 30 Hz)
export const METER_STEP = 12;
export const METER_DECAY = 25;         // per second

/** @typedef {"a" | "b"} Side */
/** @typedef {{ order: string[], pred: Record<string, Side>, right: Record<string, number>, cheers: Record<string, number>, recent: Record<string, number[]>, meters: { a: number, b: number }, open: boolean }} Crowd */

/** @returns {Crowd} */
export const createCrowd = () => ({ order: [], pred: {}, right: {}, cheers: {}, recent: {}, meters: { a: 0, b: 0 }, open: true });

/** Register a phone (join order = tie-break order). @param {Crowd} c @param {string} id */
export function join(c, id) {
  if (c.order.includes(id)) return;
  c.order.push(id); c.right[id] = 0; c.cheers[id] = 0; c.recent[id] = [];
}

/** A phone left: its corner pick goes, its tallies stay by id (a reconnect keeps its awards); awards() skips absent phones. @param {Crowd} c @param {string} id */
export function leave(c, id) { delete c.pred[id]; }

/** Forget a phone entirely. @param {Crowd} c @param {string} id */
export function drop(c, id) {
  c.order = c.order.filter((x) => x !== id);
  delete c.pred[id]; delete c.right[id]; delete c.cheers[id]; delete c.recent[id];
}

/** Pick a corner; only before the bell. @param {Crowd} c @param {string} id @param {string} side */
export function predict(c, id, side) {
  if (!c.open || !c.order.includes(id) || (side !== "a" && side !== "b")) return;
  c.pred[id] = side;
}

/** A cheer at sim tick `tick`; returns whether it was counted (<= 4 per second). @param {Crowd} c @param {string} id @param {number} tick */
export function cheer(c, id, tick) {
  if (!c.order.includes(id)) return false;
  const r = (c.recent[id] = c.recent[id].filter((t) => tick - t < CHEER_WINDOW));
  if (r.length >= CHEER_MAX) return false;
  r.push(tick); c.cheers[id]++;
  const side = c.pred[id];
  if (side) c.meters[side] = Math.min(100, c.meters[side] + METER_STEP);
  return true;
}

/** @param {Crowd} c @param {number} dt seconds */
export function decay(c, dt) { for (const k of /** @type {Side[]} */ (["a", "b"])) c.meters[k] = Math.max(0, c.meters[k] - METER_DECAY * dt); }

/** The bell: predictions are locked. @param {Crowd} c */
export function close(c) { c.open = false; }

/** The bout is decided: score the predictions. @param {Crowd} c @param {string} winnerSide */
export function settle(c, winnerSide) { for (const [id, s] of Object.entries(c.pred)) if (s === winnerSide && id in c.right) c.right[id]++; }

/** A fresh bout: clear the corners, open predictions. @param {Crowd} c */
export function reset(c) { c.pred = {}; c.open = true; c.meters = { a: 0, b: 0 }; }

/** @param {Crowd} c */
export function counts(c) {
  let a = 0, b = 0;
  for (const s of Object.values(c.pred)) if (s === "a") a++; else b++;
  return { a, b, total: a + b };
}

/** @param {Crowd} c @param {Record<string, number>} score @param {Set<string>} [present] */
function top(c, score, present) {
  let best = null, max = 0;
  for (const id of c.order) if (present && !present.has(id)) continue; else if ((score[id] ?? 0) > max) { max = score[id]; best = id; }
  return best;
}
/** @param {Crowd} c @param {Set<string>} [present] phones still here (default: everyone tallied) @returns {{ pundit: string | null, fan: string | null }} */
export const awards = (c, present) => ({ pundit: top(c, c.right, present), fan: top(c, c.cheers, present) });
