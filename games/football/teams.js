// @ts-check
// Pure team rules for Couch Cup (docs/13 §Team pick). No state, no ctx — server.js owns the
// members and applies the moves these return.

/** @typedef {"red" | "blue"} Team */
/** @typedef {{ id: string, team: Team, ready: boolean, switchedAt: number, joinedAt: number }} Member */
/** @typedef {{ id: string, team: Team }} Move */

export const SIDE_MAX = 2;               // street 3v3: 2 outfield per side (the keeper is always AI)
export const HUMANS_MAX = 2 * SIDE_MAX;  // so 4 phones play; the rest wait

/** How a side of `humans` phones is made up: humans fill outfield first, AI the rest, one AI keeper.
 * @param {number} humans @returns {{ humans: number, ai: number, keeper: 1 }} */
export function fill(humans) {
  const h = Math.max(0, Math.min(SIDE_MAX, Math.floor(humans) || 0));
  return { humans: h, ai: SIDE_MAX - h, keeper: 1 };
}

/** @param {Member[]} members */
export function countTeams(members) {
  const c = { red: 0, blue: 0 };
  for (const m of members) c[m.team]++;
  return c;
}

/** Smaller team; red on a tie. @param {Member[]} members @returns {Team} */
export function provisionalTeam(members) {
  const c = countTeams(members);
  return c.red <= c.blue ? "red" : "blue";
}

/** @param {number} dx @returns {Team | null} */
export function teamFromStick(dx) {
  if (dx < -0.5) return "red";
  if (dx > 0.5) return "blue";
  return null;
}

/** @param {Member[]} members */
export function canStart(members) {
  const c = countTeams(members);
  return members.length >= 2 && c.red >= 1 && c.blue >= 1 && members.every((m) => m.ready);
}

/** While |red − blue| > 1, move the bigger team's most recent switcher. Does not mutate.
 * @param {Member[]} members @returns {Move[]} */
export function balance(members) {
  const pool = members.map((m) => ({ ...m }));
  /** @type {Move[]} */
  const moves = [];
  for (;;) {
    const c = countTeams(pool);
    if (Math.abs(c.red - c.blue) <= 1) return moves;
    const from = c.red > c.blue ? "red" : "blue";
    const to = from === "red" ? "blue" : "red";
    const pick = latest(pool.filter((m) => m.team === from), "switchedAt");
    pick.team = to;
    moves.push({ id: pick.id, team: to });
  }
}

/** If a team emptied while the other has ≥2, move that team's latest joiner across.
 * @param {Member[]} members @returns {Move | null} */
export function rebalanceAfterLeave(members) {
  const c = countTeams(members);
  const from = c.blue === 0 && c.red >= 2 ? "red" : c.red === 0 && c.blue >= 2 ? "blue" : null;
  if (!from) return null;
  const pick = latest(members.filter((m) => m.team === from), "joinedAt");
  return { id: pick.id, team: from === "red" ? "blue" : "red" };
}

/** @param {Member[]} list @param {"switchedAt" | "joinedAt"} key */
function latest(list, key) {
  return list.reduce((a, b) => (b[key] > a[key] ? b : a));
}
