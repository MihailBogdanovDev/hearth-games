// @ts-check
// FIFA-style control switching for Couch Cup v2 (docs/14 §3). Pure helpers; server.js applies them:
// defending → each human may hop to the free teammate nearest the ball; attacking → a human who
// passes takes the receiver, and an AI teammate's won ball goes to the nearest human.

export const SWITCH_MARGIN = 80;    // the candidate must be this much closer to the ball
export const SWITCH_COOLDOWN = 0.4; // seconds between a human's switches

/** @typedef {{ id: string, x: number, y: number, controlledBy: string | null }} Body */

/** Closest body to the ball that isn't in `taken`. @param {Body[]} bodies @param {{ x: number, y: number }} ball @param {Set<string>} taken */
export function nearestFree(bodies, ball, taken) {
  let best = null, bestD = Infinity;
  for (const o of bodies) {
    if (taken.has(o.id)) continue;
    const d = Math.hypot(o.x - ball.x, o.y - ball.y);
    if (d < bestD) { best = o; bestD = d; }
  }
  return best;
}

/** @param {number} curDist @param {number} candDist @param {number} sinceSwitch seconds @param {boolean} busy */
export function shouldSwitch(curDist, candDist, sinceSwitch, busy) {
  return !busy && sinceSwitch >= SWITCH_COOLDOWN && candDist + SWITCH_MARGIN <= curDist;
}

/** After a human's pass, they take the receiver (unless another human controls it).
 * @param {string | null} passerSid @param {Body} receiver @param {Set<string>} humanIds @returns {string | null} */
export function receiverTakeover(passerSid, receiver, humanIds) {
  return passerSid && humanIds.has(passerSid) && !receiver.controlledBy ? passerSid : null;
}

/** @param {{ x: number, y: number }} at @param {{ id: string, x: number, y: number }[]} humans @returns {string | null} */
export function nearestHuman(at, humans) {
  let best = null, bestD = Infinity;
  for (const h of humans) { const d = Math.hypot(h.x - at.x, h.y - at.y); if (d < bestD) { best = h.id; bestD = d; } }
  return best;
}
