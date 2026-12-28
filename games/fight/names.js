// @ts-check
// Bonk Brawl move names (docs/42 §4): what the TV and the phone call each special and finisher. Snaps' and Silk's are their own;
// the other four keep these until their own specials come. At most 14 letters.

/** @typedef {{ S_OWN: string, S_FWD: string, S_UP: string, ULT: string }} Names */

const names = (/** @type {string} */ S_OWN, S_FWD = "FLYING KICK", S_UP = "BACKFLIP KICK", ULT = "BIG FINISH") => Object.freeze({ S_OWN, S_FWD, S_UP, ULT });

/** @type {Readonly<Record<import("./cast.js").CharId, Names>>} */
export const NAMES = Object.freeze({
  snaps: names("TAIL WHIP", "DEATH ROLL", "GATOR CHOMP", "SWAMP SPIN"),
  dart: names("ACORN THROW"),
  riot: names("BIG GRAB"),
  ringo: names("FISH THROW"),
  silk: names("CANE COUNTER", "CANE LUNGE", "BACKFLIP KICK", "CURTAIN CALL"),
  christy: names("SPIN KICK"),
});

/** The name of an animal's special or finisher, or null (a move without a name, an unknown animal). @param {string} char @param {string} id @returns {string|null} */
export const moveName = (char, id) => {
  const n = /** @type {any} */ (NAMES)[char];
  return n && Object.hasOwn(n, id) ? n[id] : null;
};
