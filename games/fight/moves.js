// @ts-check
// Bonk Brawl move table and stick mapping (docs/34 §3 controls, §5.1 frame data).
// Pure data + two pure functions. All timings are 30 Hz ticks, reach in metres, dmg in HP units (hp ~1000).

export const TICK = 1 / 30;
export const DEAD_ZONE = 0.35;
export const UP_DOWN = 0.6;
export const BUFFER_TICKS = 8;
export const DASH_WINDOW = 8;
export const PROJ_SPEED = 6; // m/s, SIG_PROJ

/** @typedef {"L1"|"L2"|"L3"|"H"|"UP"|"SWEEP"|"AIR_P"|"AIR_K"|"GRAB"|"RUSH"|"RISING"|"SIG_PROJ"|"SIG_SPIN"|"SIG_COUNTER"|"SIG_CMDGRAB"|"ULT"} MoveId */
/** @typedef {"SIG_PROJ"|"SIG_SPIN"|"SIG_COUNTER"|"SIG_CMDGRAB"} SigId */
/** @typedef {"light"|"heavy"|"special"|"ult"|"grab"} MoveKind */
/** @typedef {{ startup: number, active: number, recovery: number|"land", reach: number, dmg: number,
 *   hitstun: number|"launch"|"knockdown", blockstun: number, hitstop: number, kind: MoveKind, guard: number,
 *   travel?: number, invuln?: [number, number], launch?: boolean, knockdown?: boolean, knockback?: number,
 *   unblockable?: boolean, air?: boolean, hits?: number, every?: number }} Move */

/** @type {Record<MoveId, Move>} */
export const MOVES = {
  L1: { startup: 3, active: 2, recovery: 4, reach: 0.75, dmg: 30, hitstun: 9, blockstun: 6, hitstop: 3, kind: "light", guard: 8 },
  L2: { startup: 4, active: 2, recovery: 5, reach: 0.75, dmg: 35, hitstun: 10, blockstun: 7, hitstop: 3, kind: "light", guard: 8 },
  L3: { startup: 6, active: 3, recovery: 16, reach: 0.9, dmg: 60, hitstun: 14, blockstun: 8, hitstop: 5, kind: "light", guard: 8, knockback: 0.9 },
  H: { startup: 8, active: 3, recovery: 12, reach: 1.0, dmg: 100, hitstun: 16, blockstun: 9, hitstop: 6, kind: "heavy", guard: 20 },
  UP: { startup: 6, active: 3, recovery: 14, reach: 0.7, dmg: 90, hitstun: "launch", blockstun: 8, hitstop: 6, kind: "heavy", guard: 20, launch: true, invuln: [1, 6] },
  SWEEP: { startup: 7, active: 3, recovery: 14, reach: 1.1, dmg: 80, hitstun: "knockdown", blockstun: 8, hitstop: 5, kind: "heavy", guard: 20, knockdown: true },
  AIR_P: { startup: 4, active: 4, recovery: "land", reach: 0.7, dmg: 40, hitstun: 10, blockstun: 7, hitstop: 3, kind: "light", guard: 8, air: true },
  AIR_K: { startup: 6, active: 5, recovery: "land", reach: 0.9, dmg: 70, hitstun: 14, blockstun: 8, hitstop: 5, kind: "heavy", guard: 20, air: true },
  GRAB: { startup: 4, active: 2, recovery: 12, reach: 0.7, dmg: 110, hitstun: "knockdown", blockstun: 0, hitstop: 4, kind: "grab", guard: 0, unblockable: true, knockdown: true },
  RUSH: { startup: 9, active: 4, recovery: 16, reach: 0.8, dmg: 110, hitstun: 14, blockstun: 9, hitstop: 6, kind: "special", guard: 20, travel: 1.8, knockback: 1.0 },
  RISING: { startup: 4, active: 6, recovery: 18, reach: 0.8, dmg: 100, hitstun: "launch", blockstun: 8, hitstop: 6, kind: "special", guard: 20, launch: true, invuln: [1, 5] },
  // Signatures (docs/34 §5.3; unlisted values are rulings: see task-1-report)
  SIG_PROJ: { startup: 12, active: 2, recovery: 16, reach: 0.6, dmg: 70, hitstun: 16, blockstun: 9, hitstop: 6, kind: "special", guard: 20 },
  SIG_SPIN: { startup: 10, active: 9, recovery: 14, reach: 0.8, dmg: 35, hitstun: 16, blockstun: 9, hitstop: 6, kind: "special", guard: 20, travel: 1.0, hits: 3, every: 3 },
  SIG_COUNTER: { startup: 4, active: 10, recovery: 14, reach: 0.9, dmg: 120, hitstun: "knockdown", blockstun: 9, hitstop: 6, kind: "special", guard: 20, knockdown: true },
  SIG_CMDGRAB: { startup: 10, active: 2, recovery: 18, reach: 1.0, dmg: 140, hitstun: "knockdown", blockstun: 0, hitstop: 6, kind: "special", guard: 0, unblockable: true, knockdown: true },
  ULT: { startup: 6, active: 4, recovery: 20, reach: 1.4, dmg: 280, hitstun: "knockdown", blockstun: 20, hitstop: 12, kind: "ult", guard: 100, knockdown: true },
};

for (const m of Object.values(MOVES)) { if (m.invuln) Object.freeze(m.invuln); Object.freeze(m); }
Object.freeze(MOVES);

/** @typedef {"n"|"f"|"b"|"u"|"d"} Dir */

/**
 * Stick direction relative to the opponent. Up/down need |dy| > 0.6 (screen-up is dy < 0);
 * otherwise sign(dx) * facing gives forward / back past the dead zone.
 * @param {number} dx @param {number} dy @param {1|-1} facing @returns {Dir}
 */
export function dirOf(dx, dy, facing) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return "n";
  if (Math.abs(dy) > UP_DOWN) return dy < 0 ? "u" : "d";
  if (Math.abs(dx) <= DEAD_ZONE) return "n";
  return dx * facing > 0 ? "f" : "b";
}

/**
 * docs/34 §3 table. `string` = punches already thrown in the auto-string. ULT is fired by the server, never picked.
 * @param {"punch"|"heavy"|"special"} button @param {Dir} dir
 * @param {{ air: boolean, string: number, signature: SigId }} ctx @returns {MoveId|null}
 */
export function pickMove(button, dir, ctx) {
  if (button === "punch") return ctx.air ? "AIR_P" : ctx.string >= 2 ? "L3" : ctx.string === 1 ? "L2" : "L1";
  if (button === "heavy") return ctx.air ? "AIR_K" : dir === "u" ? "UP" : dir === "d" ? "SWEEP" : "H";
  if (button === "special") {
    if (ctx.air) return null;
    return dir === "f" || dir === "d" ? "RUSH" : dir === "u" ? "RISING" : ctx.signature;
  }
  return null;
}
