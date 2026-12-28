// @ts-check
// The crew: who a player can be, and what they can do while waiting (docs/40 §5). One list for server, phone and screen.

export const CREW = ["snaps", "dart", "riot", "ringo", "silk", "christy"].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) }));
export const CREW_IDS = CREW.map((c) => c.id);

/** @param {unknown} v */
export const isCrew = (v) => CREW_IDS.includes(/** @type {string} */ (v));

/** The first one nobody has; when all are taken, the least used. @param {(string | null)[]} taken */
export function freeCrew(taken) {
  const used = CREW_IDS.map((id) => taken.filter((t) => t === id).length);
  return CREW_IDS[used.indexOf(Math.min(...used))];
}

export const REACTIONS = ["wave", "cheer", "dance", "taunt"];
export const REACT_GAP_MS = 1000; // one a second per player
