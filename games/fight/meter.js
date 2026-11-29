// @ts-check
// Bonk Brawl ult meter, Last Stand and Shove cost (docs/34 §3, §5.4). Meters are plain {v} records in an opaque-keyed object (side or team).

export const METER_MAX = 1000;
export const DEAL = 0.6;
export const TAKE = 0.4;
export const BLOCKED_DEF = 0.2;
export const LAST_STAND_PCT = 0.25;
export const SHOVE_COST = 500;
export const SHOVE_DIST = 1.5;

/** @typedef {import("./fighter.js").Fighter} Fighter
 * @typedef {{ v: number }} Meter */

/** @returns {Meter} */
export function createMeter() { return { v: 0 }; }

/** @param {Meter|undefined} m @param {number} n */
function add(m, n) { if (m && n > 0) m.v = Math.min(METER_MAX, m.v + n); }

/** Feed one hit event into the meters. `keyOf` maps a fighter id to its meter key (side now, team in Tag).
 * @param {Record<string, Meter>} meters
 * Counts ACTUAL damage (`scaled`, falling back to `dmg`); secondary events (launch, knockdown, wall...) carry 0.
 * @param {{ type: string, by: string, on: string, dmg: number, scaled?: number, raw?: number }} ev
 * @param {(id: string) => string} keyOf */
export function onEvent(meters, ev, keyOf) {
  if (ev.type === "block") { add(meters[keyOf(ev.on)], BLOCKED_DEF * (ev.raw ?? 0)); return; }
  const d = ev.scaled ?? ev.dmg;
  if (!(d > 0)) return;
  add(meters[keyOf(ev.by)], DEAL * d);
  add(meters[keyOf(ev.on)], TAKE * d);
}

/** Last Stand is free, so it is preferred over the meter. @param {Meter} meter @param {Fighter} f @returns {"meter"|"last"|null} */
export function canUlt(meter, f) {
  if (f.lastStand === "ready") return "last";
  return meter.v >= METER_MAX ? "meter" : null;
}

/** @param {Meter} meter @param {Fighter} f @param {"meter"|"last"} how */
export function spendUlt(meter, f, how) {
  if (how === "meter") meter.v = 0;
  else if (how === "last") f.lastStand = "used";
}

/** Fires once per match, the first time the fighter is at or under 25 % HP. @param {Fighter} f */
export function checkLastStand(f) {
  if (f.lastStand !== null || f.hpNow / f.hpMax > LAST_STAND_PCT) return false;
  f.lastStand = "ready";
  return true;
}

/** @param {Meter} meter @param {Fighter} f */
export function canShove(meter, f) { return f.state === "blockstun" && meter.v >= SHOVE_COST; }

/** @param {Meter} meter */
export function spendShove(meter) { meter.v = Math.max(0, meter.v - SHOVE_COST); }
