// @ts-check
// Bonk Brawl Tag (docs/34 §5.5): 2v2 teams. One ACTIVE fighter per team is in the sim; the other is on the bench, parked off stage,
// regenerating red health. Pure: the server feeds ticks and wires seats / phones. Times are 30 Hz ticks.

import { startMove, STAGE_HALF, MAX_GAP } from "./fighter.js";

export const TAG_CD = 120;        // 4 s between tags
export const RED_SHARE = 0.5;     // half of the damage taken is recoverable "red"
export const RED_REGEN = 10;      // HP/s on the bench (R43: 20 -> 10)
export const AUTO_IN_TICKS = 30;  // KO'd active -> the partner walks in
export const HOP_OUT_TICKS = 10;  // the outgoing fighter's back-hop
export const MAX_TEAMS = 4;
const NO_TAG = new Set(["hitstun", "blockstun", "knockdown", "ult", "ko", "crushed"]);

/** @typedef {import("./fighter.js").Fighter} Fighter
 * @typedef {{ side: "a"|"b", members: [Fighter, Fighter], active: 0|1, out: [boolean, boolean], lastTag: number, autoIn: number,
 *   leaving: null | { f: Fighter, t: number, x0: number }, seen: [number, number], rescued: boolean }} Team
 * @typedef {{ type: "tag", team: "a"|"b", in: string, out: string, auto?: boolean }} TagEvent */

/** @param {"a"|"b"} side the stage edge (a left, b right) */
const edgeOf = (side) => (side === "a" ? -STAGE_HALF : STAGE_HALF);
/** Where a benched fighter waits: just past its team's edge. @param {"a"|"b"} side */
const parkOf = (side) => edgeOf(side) + (side === "a" ? -1 : 1);

/** @param {Fighter[]} members the first one starts active @returns {Team} */
export function createTeam(members) {
  const side = members[0].side;
  const t = /** @type {Team} */ ({ side, members: [members[0], members[1]], active: 0, out: [false, false], lastTag: -Infinity, autoIn: 0, leaving: null, seen: [0, 0], rescued: false });
  resetTeam(t);
  return t;
}

/** A new round: the server has reset the fighters; the first member is active, the other parked, nobody out, cooldown clear, the bot rescue tag unused (R43). @param {Team} t */
export function resetTeam(t) {
  t.active = 0; t.out = [false, false]; t.lastTag = -Infinity; t.autoIn = 0; t.leaving = null; t.rescued = false;
  t.members[1].x = parkOf(t.side); t.members[1].y = 0; t.members[1].push = null;
  t.seen = [Math.max(0, t.members[0].hpNow), Math.max(0, t.members[1].hpNow)];
}

/** @param {Team} t */
export const activeOf = (t) => t.members[t.active];
/** @param {Team} t */
export const benchOf = (t) => t.members[t.active ? 0 : 1];
/** @param {Team} t @param {Fighter} f */
export const isOut = (t, f) => t.out[t.members[0] === f ? 0 : 1];
/** Both fighters KO'd: the round is lost. @param {Team} t */
export const teamOut = (t) => t.out[0] && t.out[1];
/** Team health 0-100 (the time-out comparison). @param {Team} t */
export const teamPct = (t) => (Math.max(0, t.members[0].hpNow) + Math.max(0, t.members[1].hpNow)) / (t.members[0].hpMax + t.members[1].hpMax) * 100;

/** Ticks of cooldown left before the next tag (0 = ready). @param {Team} t @param {number} tick */
export const cooldownLeft = (t, tick) => Math.max(0, TAG_CD - (tick - t.lastTag));

/** @param {Team} t @param {number} tick */
export function canTag(t, tick) {
  const a = activeOf(t);
  return !t.out[t.active] && !t.out[t.active ? 0 : 1] && !t.autoIn && !t.leaving && !NO_TAG.has(a.state) && tick - t.lastTag >= TAG_CD;
}

/** The incoming fighter takes the stage at its edge (kept inside MAX_GAP of the opponent). @param {Team} t @param {Fighter} f @param {Fighter|null} opp */
function enter(t, f, opp) {
  let x = edgeOf(t.side);
  if (opp) x = Math.max(opp.x - MAX_GAP, Math.min(opp.x + MAX_GAP, x));
  f.x = Math.max(-STAGE_HALF, Math.min(STAGE_HALF, x)); f.y = 0; f.vy = 0; f.vx = 0; f.airT = -1; f.drop = 0;
  f.state = "idle"; f.move = null; f.mt = 0; f.stun = 0; f.invuln = 0; f.facing = t.side === "a" ? 1 : -1;
  f.buf = null; f.dashReq = null; f.jumpReq = null; f.ultReq = false; f.shoveReq = false; f.block = false; f.string = 0; f.combo = 0; f.push = null; f.grabSafe = 0;
  f.aside = 0; f.landed = false; // a way out of the last stay on stage is over, for him and for the one he slid off
  if (opp) opp.aside = 0;
}

/** Bench -> stage with a free RUSH; the active hops out (invulnerable for HOP_OUT_TICKS). Null when not allowed.
 * @param {Team} t @param {number} tick @param {Fighter|null} [opp] @returns {TagEvent|null} */
export function requestTag(t, tick, opp = null) {
  if (!canTag(t, tick)) return null;
  const out = activeOf(t), inn = benchOf(t);
  out.state = "hop"; out.move = null; out.mt = 0; out.stun = 0; out.invuln = HOP_OUT_TICKS; out.buf = null; out.block = false; out.dashReq = null; out.jumpReq = null; out.ultReq = false; out.shoveReq = false; out.push = null;
  t.leaving = { f: out, t: 0, x0: out.x };
  t.active = t.active ? 0 : 1;
  t.lastTag = tick;
  enter(t, inn, opp);
  startMove(inn, "RUSH");
  return { type: "tag", team: t.side, in: inn.id, out: out.id };
}

/** The active fighter was KO'd: mark it out; the partner follows after AUTO_IN_TICKS, or the team is out.
 * @param {Team} t @param {number} _tick @returns {{ teamOut: boolean }} */
export function onKo(t, _tick) {
  const i = t.active;
  if (!t.out[i]) {
    t.out[i] = true; t.members[i].red = 0;
    if (!t.out[i ? 0 : 1]) t.autoIn = AUTO_IN_TICKS;
  }
  return { teamOut: teamOut(t) };
}

/** One tick: damage taken becomes red, the bench regenerates it, the hop-out and the auto-in advance. Returns the events (auto-in tags).
 * @param {Team} t @param {number} dt @param {Fighter|null} [opp] @param {number} [tick] @returns {TagEvent[]} */
export function stepTeam(t, dt, opp = null, tick = 0) {
  /** @type {TagEvent[]} */ const ev = [];
  t.members.forEach((f, i) => {
    const hp = Math.max(0, f.hpNow), d = t.seen[i] - hp;
    if (d > 0 && !t.out[i]) f.red = Math.min(f.red + RED_SHARE * d, f.hpMax - hp);
    if (i !== t.active && !t.out[i] && f.red > 0) { const r = Math.min(f.red, RED_REGEN * dt); f.hpNow += r; f.red = f.red - r < 1e-9 ? 0 : f.red - r; }
    t.seen[i] = Math.max(0, f.hpNow);
  });
  const lv = t.leaving;
  if (lv) {
    lv.t++;
    const u = Math.min(1, lv.t / HOP_OUT_TICKS);
    lv.f.x = lv.x0 + (parkOf(t.side) - lv.x0) * u;
    if (u >= 1) { lv.f.state = "idle"; lv.f.invuln = 0; t.leaving = null; }
  }
  if (t.autoIn > 0 && --t.autoIn === 0) {
    const out = activeOf(t), inn = benchOf(t);
    out.x = parkOf(t.side); out.push = null;
    t.active = t.active ? 0 : 1;
    t.lastTag = tick;
    enter(t, inn, opp);
    ev.push({ type: "tag", team: t.side, in: inn.id, out: out.id, auto: true });
  }
  return ev;
}

/**
 * Pair the night's entrants into teams: humans first in READY order, bots (lobby bots, then generated) fill the gaps; an odd human gets a bot partner.
 * At most MAX_TEAMS teams (8 players). Padding to a 2-team bracket is the bracket's job.
 * @param {{ id: string, human: boolean }[]} readyOrder @param {() => number} [_rng] reserved
 * @returns {{ id: string, members: { id: string, human: boolean }[] }[]}
 */
export function formTeams(readyOrder, _rng) {
  const hum = readyOrder.filter((e) => e.human), bots = readyOrder.filter((e) => !e.human);
  let n = 0;
  const bot = () => bots.shift() ?? { id: `tbot${++n}`, human: false };
  /** @type {{ id: string, members: { id: string, human: boolean }[] }[]} */ const teams = [];
  for (let i = 0; i < hum.length && teams.length < MAX_TEAMS; i += 2) teams.push({ id: `t${teams.length + 1}`, members: [hum[i], hum[i + 1] ?? bot()] });
  while (bots.length && teams.length < MAX_TEAMS) teams.push({ id: `t${teams.length + 1}`, members: [bots.shift(), bots.shift() ?? bot()].map((e) => /** @type {any} */ (e)) });
  return teams;
}
