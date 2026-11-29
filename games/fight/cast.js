// @ts-check
// Bonk Brawl cast (docs/34 §5.3). Pure data; walk / reach are multipliers, hp is the HP pool.
// ultClip names are the finisher animation clips (built in a later task).

/** @typedef {"snaps"|"dart"|"riot"|"ringo"|"silk"|"christy"} CharId */
/** @typedef {{ hp: number, walk: number, reach: number, signature: "SIG_PROJ"|"SIG_SPIN"|"SIG_COUNTER"|"SIG_CMDGRAB",
 *   ultClip: string, persona: "rushdown"|"zoner"|"grappler"|"allrounder"|"counter"|"brawler" }} Animal */

/** @type {CharId[]} */
export const CHARS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];

/** @type {Record<CharId, Animal>} */
export const CAST = {
  snaps: { hp: 950, walk: 1.1, reach: 1, signature: "SIG_SPIN", ultClip: "FT_Butterfly_Kick", persona: "rushdown" },
  dart: { hp: 900, walk: 1.1, reach: 1.1, signature: "SIG_PROJ", ultClip: "FT_Flying_Kick", persona: "zoner" },
  riot: { hp: 1100, walk: 0.9, reach: 1, signature: "SIG_CMDGRAB", ultClip: "FT_Upper_Rear", persona: "grappler" },
  ringo: { hp: 1000, walk: 1, reach: 1, signature: "SIG_PROJ", ultClip: "FT_Kick_Spin", persona: "allrounder" },
  silk: { hp: 950, walk: 1, reach: 1.05, signature: "SIG_COUNTER", ultClip: "FT_Flying_Knee", persona: "counter" },
  christy: { hp: 1050, walk: 0.95, reach: 1, signature: "SIG_SPIN", ultClip: "FT_Hook_Rear", persona: "brawler" },
};
for (const a of Object.values(CAST)) Object.freeze(a);
Object.freeze(CAST);
Object.freeze(CHARS);
