// @ts-check
// Bonk Brawl round + match flow (docs/34 §2). Pure: stepMatch(m, dt, inputs) returns events; the server resets fighters between rounds.

export const INTRO_TICKS = 60;
export const BETWEEN_TICKS = 90;
export const KO_TICKS = 90;

/** @typedef {"a"|"b"} Side
 * @typedef {{ round: number, clock: number, wins: {a:number,b:number}, toWin: number, roundLen: number,
 *   phase: "intro"|"fight"|"ko"|"timeup"|"between"|"done", t: number, result: null|{winner: Side, by: "ko"|"time"|"sudden"}, sudden: boolean }} Match
 * @typedef {{ type: string, [k: string]: any }} RoundEvent */

/** @param {{ toWin?: number, roundLen?: number }} [o] @returns {Match} */
export function createMatch({ toWin = 2, roundLen = 45 } = {}) {
  return { round: 1, clock: roundLen, wins: { a: 0, b: 0 }, toWin, roundLen, phase: "intro", t: 0, result: null, sudden: false };
}

const other = (/** @type {Side} */ s) => (s === "a" ? "b" : "a");

/** @param {Match} m @param {Side} winner @param {"ko"|"time"|"sudden"} by @param {{a:number,b:number}} hpPct @param {RoundEvent[]} ev */
function endRound(m, winner, by, hpPct, ev) {
  m.wins[winner]++;
  m.result = { winner, by };
  m.sudden = false;
  m.phase = by === "ko" ? "ko" : "timeup";
  m.t = 0;
  if (hpPct[winner] >= 100) ev.push({ type: "perfect", side: winner });
}

/** Sudden death: the first clean hit wins the round. No-op outside sudden death. Returns events.
 * @param {Match} m @param {Side} side @param {{a:number,b:number}} hpPct @returns {RoundEvent[]} */
export function suddenHit(m, side, hpPct) {
  /** @type {RoundEvent[]} */ const ev = [];
  if (m.phase === "fight" && m.sudden) endRound(m, side, "sudden", hpPct, ev);
  return ev;
}

/** Advance one tick. `frozen` (hitstop, ult cinematic) stops everything. `ko` = side KO'd this tick, `clean` = side that landed a non-trade hit this tick.
 * @param {Match} m @param {number} dt
 * @param {{ hpPct: {a:number,b:number}, ko?: Side|"both"|null, frozen?: boolean, clean?: Side|null }} inp @returns {RoundEvent[]} */
export function stepMatch(m, dt, { hpPct, ko = null, frozen = false, clean = null }) {
  /** @type {RoundEvent[]} */ const ev = [];
  if (!(dt > 0) || !Number.isFinite(dt)) dt = 0; // NaN / negative / Infinity never move the clock
  if (frozen || m.phase === "done") return ev;
  switch (m.phase) {
    case "intro":
      if (m.t === 0) ev.push({ type: "round", round: m.round });
      if (++m.t >= INTRO_TICKS) { m.phase = "fight"; m.t = 0; m.clock = m.roundLen; m.sudden = false; m.result = null; ev.push({ type: "fight" }); }
      break;
    case "fight":
      m.t++;
      if (ko === "both") { // R21: double KO is a draw round, no win awarded
        ev.push({ type: "ko", loser: "both" });
        m.result = null; m.sudden = false; m.phase = "ko"; m.t = 0; break;
      }
      if (ko) { ev.push({ type: "ko", loser: ko }); endRound(m, other(ko), "ko", hpPct, ev); break; }
      if (m.sudden) { if (clean) endRound(m, clean, "sudden", hpPct, ev); break; }
      m.clock = Math.max(0, m.clock - dt);
      if (m.clock <= 1e-6) { // epsilon absorbs float drift of n*(1/30)
        m.clock = 0;
        ev.push({ type: "timeup" });
        if (Math.abs(hpPct.a - hpPct.b) < 1e-6) { m.sudden = true; m.clock = 0; ev.push({ type: "sudden" }); }
        else endRound(m, hpPct.a > hpPct.b ? "a" : "b", "time", hpPct, ev);
      }
      break;
    case "ko": case "timeup":
      if (++m.t >= KO_TICKS) { m.phase = "between"; m.t = 0; }
      break;
    case "between":
      if (++m.t >= BETWEEN_TICKS) {
        m.t = 0;
        const w = /** @type {Side|null} */ (m.wins.a >= m.toWin ? "a" : m.wins.b >= m.toWin ? "b" : null);
        if (w) { m.phase = "done"; ev.push({ type: "finish", winner: w }); }
        else { m.round++; m.phase = "intro"; }
      }
      break;
  }
  return ev;
}
