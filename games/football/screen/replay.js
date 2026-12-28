// @ts-check
// Instant replay + goal celebration maths for the Couch Cup big screen (docs/23 §5). Pure, no DOM:
//  - a ring buffer of the last ~6 s of received states (slimmed, hard-capped),
//  - freezing it into a clip when a goal lands, and sampling the clip at any time (interpolated, so slow-mo is smooth),
//  - the replay timeline: two 3.5 s passes (broadcast angle, then the low camera), a normal-speed
//    run-up and 0.4x slow-mo over the last 1.2 s before the ball crosses the line; reduced motion gets one plain pass,
//  - the team celebration: the scorer runs to the nearest corner, teammates pile on, then everyone jumps.
// The renderer (screen/index.js) draws; the server only owns the phases (match.js: celebrate 3 s, replay 7 s).

import { lerpState } from "./fx.js";

export const BUFFER_SECS = 6;     // how much play the buffer holds
export const BUFFER_CAP = 240;    // hard cap on frames (30 Hz x 6 s = 180, with slack for a faster tick)
export const SLOW = 0.4;          // slow-mo speed
export const SLOW_SPAN = 1.2;     // clip seconds before the ball crosses the line that play in slow-mo
export const LEAD = 0.5;          // seconds of normal-speed run-up before the slow-mo
export const PASS_LEN = 3.5;      // wall seconds per pass: LEAD + SLOW_SPAN / SLOW = 3.5, two passes = the 7 s replay phase
export const PLAIN_SPAN = 3;      // reduced motion: one pass of this many clip seconds at normal speed

/** @typedef {"broadcast" | "low"} Angle  the first pass is the broadcast shot, the second the low camera behind the goal (cam3d.js) */
/** @type {Record<Angle, string>} */
export const ANGLE_LABEL = { broadcast: "BROADCAST", low: "LOW CAM" };

/** @typedef {{ t: number, s: any }} Frame */
/** @typedef {{ frames: Frame[], dur: number, goalT: number, team: string }} Clip  times relative to the first frame */

/** What a replay frame needs from a state: the pitch, look, ball, bodies and keepers. @param {any} st */
export function slim(st) {
  return {
    phase: st.phase, pitch: st.pitch, golden: !!st.golden,
    ball: { x: st.ball.x, y: st.ball.y, z: st.ball.z || 0, vx: st.ball.vx || 0, vy: st.ball.vy || 0, owner: st.ball.owner ?? null },
    players: (st.players || []).map((/** @type {any} */ p) => ({
      id: p.id, body: p.body, name: p.name, color: p.color, side: p.side, ai: p.ai, number: p.number, look: p.look,
      x: p.x, y: p.y, fx: p.fx, fy: p.fy, charge: 0, tackling: !!p.tackling, shielding: !!p.shielding, stumbling: !!p.stumbling,
    })),
    keepers: (st.keepers || []).map((/** @type {any} */ k) => ({ team: k.team, x: k.x, y: k.y, holding: !!k.holding })),
  };
}

/** Ring buffer of recent states. `t` is seconds on any monotonic clock. */
export function createBuffer(secs = BUFFER_SECS, cap = BUFFER_CAP) {
  /** @type {Frame[]} */
  let frames = [];
  return {
    get size() { return frames.length; },
    /** @param {any} st @param {number} t */
    push(st, t) {
      if (!st || !st.ball || !Number.isFinite(t)) return;
      const last = frames[frames.length - 1];
      if (last && t < last.t) frames = []; // the clock went backwards: start over
      frames.push({ t, s: slim(st) });
      while (frames.length > cap || (frames.length > 1 && t - frames[0].t > secs)) frames.shift();
    },
    clear() { frames = []; },
    /** Freeze the buffer into a clip for a goal by `team`, or null when there is nothing to replay. @param {string} team @returns {Clip | null} */
    freeze(team) {
      if (frames.length < 2) return null;
      const t0 = frames[0].t, out = frames.map((f) => ({ t: f.t - t0, s: f.s }));
      const dur = out[out.length - 1].t;
      return { frames: out, dur, goalT: goalTime(out, team, dur), team };
    },
  };
}

/** Clip time the ball first crossed the goal line the scoring team attacks (red scores right, blue left);
 * the end of the clip when it never did. @param {Frame[]} frames @param {string} team @param {number} dur */
export function goalTime(frames, team, dur) {
  for (const f of frames) {
    const w = f.s.pitch.w, x = f.s.ball.x;
    if (team === "red" ? x > w : x < 0) return f.t;
  }
  return dur;
}

/** The state at clip time `tc`, interpolated between the two frames around it (slow-mo stays smooth).
 * @param {Clip} clip @param {number} tc */
export function clipAt(clip, tc) {
  const fr = clip.frames, n = fr.length;
  if (!n) return null;
  if (!(tc > fr[0].t)) return fr[0].s;
  if (tc >= fr[n - 1].t) return fr[n - 1].s;
  let i = 1;
  while (i < n - 1 && fr[i].t < tc) i++;
  const a = fr[i - 1], b = fr[i], u = (tc - a.t) / (b.t - a.t || 1);
  return lerpState(a.s, b.s, u);
}

/** The replay timeline for a clip. @param {Clip} clip @param {boolean} [reduced] one plain pass, no slow-mo, no second angle @param {Angle} [second] */
export function replayPlan(clip, reduced = false, second = /** @type {Angle} */ ("low")) {
  const g = clip.goalT;
  if (reduced) {
    const start = Math.max(0, g - PLAIN_SPAN);
    return { passes: [{ angle: /** @type {Angle} */ ("broadcast"), dur: Math.max(0.5, g - start + 0.3) }], start, lead: g - start, slowStart: g, goalT: g, slow: false, total: Math.max(0.5, g - start + 0.3) };
  }
  const slowStart = Math.max(0, g - SLOW_SPAN), lead = Math.min(LEAD, slowStart), start = slowStart - lead;
  return {
    passes: [{ angle: /** @type {Angle} */ ("broadcast"), dur: PASS_LEN }, { angle: second, dur: PASS_LEN }],
    start, lead, slowStart, goalT: g, slow: true, total: 2 * PASS_LEN,
  };
}

/** Where `w` wall seconds into the replay phase lands: which pass and angle, the clip time, whether it is in
 * slow-mo, and whether the timeline is over (it then holds its last frame).
 * @param {ReturnType<typeof replayPlan>} plan @param {number} w */
export function replayAt(plan, w) {
  const wall = Number.isFinite(w) ? Math.max(0, w) : 0;
  let pass = 0, base = 0;
  while (pass < plan.passes.length - 1 && wall >= base + plan.passes[pass].dur) { base += plan.passes[pass].dur; pass++; }
  const local = Math.min(wall - base, plan.passes[pass].dur);
  const done = wall >= plan.total;
  let tc, slow = false;
  if (!plan.slow) tc = Math.min(plan.goalT, plan.start + local);
  else if (local < plan.lead) tc = plan.start + local;
  else { tc = Math.min(plan.goalT, plan.slowStart + (local - plan.lead) * SLOW); slow = tc < plan.goalT; }
  return { pass, angle: plan.passes[pass].angle, tc, local, slow, done };
}

// ---------- celebration ----------

const INSET = 70, RUN_TIME = 1.5, DELAY = 0.25, PILE_R = 46, PILE_BY = 2.4;
const ease = (/** @type {number} */ t) => { const u = Math.max(0, Math.min(1, t)); return 1 - (1 - u) * (1 - u); };

/** The corner of the court nearest (x, y), pulled in off the walls. @param {number} x @param {number} y @param {number} pw @param {number} ph */
export function nearestCorner(x, y, pw, ph) {
  return { x: x < pw / 2 ? INSET : pw - INSET, y: y < ph / 2 ? INSET : ph - INSET };
}

/** The celebration `t` seconds after the goal: the scorer runs to the nearest corner, scoring-team mates run to
 * pile on, and whoever has arrived jumps. The server keeps everyone frozen; this is picture only. `by` is the
 * scorer's player id (a keeper or nobody: the scoring team's player nearest the ball). Returns the players moved,
 * who is jumping, where the pile is, and the corner; null when nobody can celebrate.
 * @param {any} st @param {string | null | undefined} by @param {string} team @param {number} t */
export function celebration(st, by, team, t) {
  const players = st.players || [];
  const pw = st.pitch.w, ph = st.pitch.h;
  let scorer = by ? players.find((/** @type {any} */ p) => p.id === by && p.side === team) : null;
  if (!scorer) {
    let best = Infinity;
    for (const p of players) {
      if (p.side !== team) continue;
      const d = Math.hypot(p.x - st.ball.x, p.y - st.ball.y);
      if (d < best) { best = d; scorer = p; }
    }
  }
  if (!scorer) return null;
  const corner = nearestCorner(scorer.x, scorer.y, pw, ph);
  /** @type {Record<string, boolean>} */ const jump = {};
  const tt = Math.max(0, t);
  const moveTo = (/** @type {any} */ p, /** @type {{x:number,y:number}} */ to, /** @type {number} */ delay, /** @type {number} */ dur) => {
    const k = ease((tt - delay) / dur), x = p.x + (to.x - p.x) * k, y = p.y + (to.y - p.y) * k;
    const dx = to.x - p.x, dy = to.y - p.y, l = Math.hypot(dx, dy) || 1;
    return { ...p, x, y, fx: k < 1 ? dx / l : p.fx, fy: k < 1 ? dy / l : p.fy, arrived: k >= 1 };
  };
  const sc = moveTo(scorer, corner, DELAY, RUN_TIME);
  if (sc.arrived) jump[scorer.id] = true;
  const mates = players.filter((/** @type {any} */ p) => p.side === team && p.id !== scorer.id);
  const out = players.map((/** @type {any} */ p) => {
    if (p.id === scorer.id) return sc;
    const i = mates.findIndex((/** @type {any} */ m) => m.id === p.id);
    if (i < 0) return p; // the other team stands where it was
    const a = Math.atan2(ph / 2 - corner.y, pw / 2 - corner.x) + (i - (mates.length - 1) / 2) * 0.9; // fan out into the court
    const to = { x: corner.x + Math.cos(a) * PILE_R, y: corner.y + Math.sin(a) * PILE_R };
    const dist = Math.hypot(to.x - p.x, to.y - p.y);
    const m = moveTo(p, to, DELAY + 0.15 * (i + 1), Math.max(0.6, Math.min(PILE_BY - DELAY - 0.15 * (i + 1), dist / 330)));
    if (m.arrived) jump[p.id] = true;
    return m;
  });
  return { players: out, jump, corner, focus: { x: sc.x, y: sc.y }, scorerId: scorer.id };
}
