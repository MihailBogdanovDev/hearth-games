// @ts-check
// Street Events (prototype mode): every so often an EVENT hits the arena — a BLACKOUT, a METEOR SHOWER or BIG GOALS. Pure:
// the scheduler + each event's state, advanced by step(dt) only in live play (so a goal / replay / kickoff pauses it for free) and
// driven by the injected rng, so every screen sees the same spotlights and meteors from `view()`. server.js wires it in
// (knock-downs, the ball kick, goal geometry); screen/ draws it. Classic mode never creates one.

import { PITCH } from "./physics.js";

/** @typedef {"blackout" | "meteor" | "biggoal"} Kind */
/** @type {Kind[]} */
export const KINDS = ["blackout", "meteor", "biggoal"];
export const LABEL = { blackout: "BLACKOUT", meteor: "METEOR SHOWER", biggoal: "BIG GOALS" };

export const FIRST_AT = 30;      // first event starts ~30 s of live play in
export const GAP = 45;           // then every ~45 s start to start …
export const JITTER = 8;         // … ± this
export const WARN = 3;           // announced on the TV this long ahead
export const LATE = 30;          // none starts in the last 30 s of a close match
export const MIN_REST = 8;       // at least this between one end and the next announcement
export const REST = 10;          // after a cancel (a kickoff) the next one waits at least this
export const LEN = { blackout: 20, meteor: 12, biggoal: 20 };

export const SPOT_FIRST = 1;     // blackout: first spotlight this long after the lights go
export const SPOT_GAP = [2, 3.5]; // …then one every so often
export const SPOT_LIFE = [1, 2];
export const SPOT_FOLLOW = 0.3;  // chance a spot rides the ball for its life
export const SPOT_MAX = 2;
const SPOT_X = 100, SPOT_Y = 80;

export const METEOR_WARN = 1.2;  // target circle + fireball
export const IMPACT_R = 58.8;    // 1.5 m (1 m = 39.2 u)
export const METEOR_GAP = [0.7, 1.3];
export const KO_LEN = 1;         // a hit body is down this long
export const KEEP_OUT = 110;     // no meteor centre this close to a goal mouth (keepers and the goal stay safe)
const EDGE = 45, NEAR_BALL = 0.4, NEAR_BODY = 0.3, DODGE_MARGIN = 18;
const BLAST_SPEED = [450, 800], BLAST_VZ = 260, BLAST_Z = 80;

export const BIG_W = 1.6, BIG_H = 1.3; // goal width and height multipliers
export const GROW = 1;           // eased over this long at each end

/** @typedef {{ x: number, y: number }} Pt */
/** @typedef {{ clock: number, diff: number, ball: Pt, bodies: Pt[] }} World */
const GY = PITCH.h / 2;
const lerp = (/** @type {number[]} */ r, /** @type {number} */ u) => r[0] + (r[1] - r[0]) * u;
const r2 = (/** @type {number} */ v) => Math.round(v * 100) / 100;
const smooth = (/** @type {number} */ u) => { const c = Math.max(0, Math.min(1, u)); return c * c * (3 - 2 * c); };

/** Distance from a point to a goal mouth line (at x = 0 or w). @param {number} x @param {number} y @param {number} goalW */
function mouthDist(x, y, goalW) {
  const dy = Math.max(0, Math.abs(y - GY) - goalW / 2);
  return Math.min(Math.hypot(x, dy), Math.hypot(PITCH.w - x, dy));
}
/** A meteor may not be centred here: too close to a goal mouth. @param {number} x @param {number} y @param {number} [goalW] */
export const inKeepOut = (x, y, goalW = PITCH.goal) => mouthDist(x, y, goalW) < KEEP_OUT;

/** Ids of the bodies caught by an impact at `at`. @param {Pt} at @param {{ id: string, x: number, y: number }[]} bodies */
export function hitBodies(at, bodies) {
  return bodies.filter((b) => Math.hypot(b.x - at.x, b.y - at.y) <= IMPACT_R).map((b) => b.id);
}

/** The ball's new velocity if the impact at `at` catches it (away from the centre, harder near it), else null.
 * @param {Pt} at @param {Pt & { z?: number }} ball @param {() => number} rng */
export function blast(at, ball, rng) {
  const dx = ball.x - at.x, dy = ball.y - at.y, d = Math.hypot(dx, dy);
  if (d > IMPACT_R + 10 || (ball.z || 0) > BLAST_Z) return null;
  const a = d < 1 ? rng() * Math.PI * 2 : Math.atan2(dy, dx), sp = lerp(BLAST_SPEED, 1 - Math.min(1, d / IMPACT_R));
  return { vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: BLAST_VZ };
}

/** Steer a bot clear of the warning circles: leave one it stands in, hold its target on the near rim of one.
 * @param {Pt} p @param {{ tx: number, ty: number }} to @param {{ x: number, y: number, t: number }[]} meteors */
export function dodge(p, to, meteors) {
  const rim = IMPACT_R + DODGE_MARGIN;
  for (const m of meteors) {
    if (!(m.t > 0)) continue;
    const dx = p.x - m.x, dy = p.y - m.y, d = Math.hypot(dx, dy) || 1;
    const clamp = (/** @type {number} */ x, /** @type {number} */ y) => ({ tx: Math.max(30, Math.min(PITCH.w - 30, x)), ty: Math.max(30, Math.min(PITCH.h - 30, y)) });
    if (d < rim) return clamp(m.x + (dx / d) * (rim + 30), m.y + (dy / d) * (rim + 30)); // flee
    if (Math.hypot(to.tx - m.x, to.ty - m.y) < rim) return clamp(m.x + (dx / d) * rim, m.y + (dy / d) * rim); // don't run in
  }
  return to;
}

/** @param {() => number} rng @param {{ first?: number, gap?: number, kinds?: Kind[] }} [o] */
export function createEvents(rng, { first = FIRST_AT, gap = GAP, kinds = KINDS } = {}) {
  /** @type {"idle" | "warn" | "live"} */ let stage = "idle";
  /** @type {Kind | null} */ let kind = null;
  /** @type {Kind | null} */ let last = null;
  let left = 0, dur = 0, wait = Math.max(0, first - WARN), spotIn = 0, meteorIn = 0;
  /** @type {Kind[]} */ let queue = [];
  /** @type {{ x: number, y: number, t: number, d: number, f: boolean }[]} */ let spots = [];
  /** @type {{ x: number, y: number, t: number }[]} */ let meteors = [];

  /** Round-robin: a shuffled cycle of every kind, never starting with the kind that just ran. @returns {Kind} */
  function nextKind() {
    if (!queue.length) {
      queue = [...kinds];
      for (let i = queue.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]]; }
      if (queue.length > 1 && queue[0] === last) [queue[0], queue[1]] = [queue[1], queue[0]];
    }
    return /** @type {Kind} */ (queue.shift());
  }

  /** @param {World} w */
  function meteorTarget(w) {
    for (let i = 0; i < 12; i++) {
      const u = rng();
      let x, y;
      if (u < NEAR_BALL) { const a = rng() * 6.283, d = 60 + rng() * 160; x = w.ball.x + Math.cos(a) * d; y = w.ball.y + Math.sin(a) * d; }
      else if (u < NEAR_BALL + NEAR_BODY && w.bodies.length) { const b = w.bodies[Math.floor(rng() * w.bodies.length)], a = rng() * 6.283, d = rng() * 90; x = b.x + Math.cos(a) * d; y = b.y + Math.sin(a) * d; }
      else { x = EDGE + rng() * (PITCH.w - 2 * EDGE); y = EDGE + rng() * (PITCH.h - 2 * EDGE); }
      x = Math.round(Math.max(EDGE, Math.min(PITCH.w - EDGE, x))); y = Math.round(Math.max(EDGE, Math.min(PITCH.h - EDGE, y)));
      if (!inKeepOut(x, y)) return { x, y };
    }
    return { x: Math.round(PITCH.w / 2 + (rng() - 0.5) * 200), y: Math.round(GY + (rng() - 0.5) * 200) };
  }

  const ev = {
    /** Advance live play by dt. `out` = stage changes to broadcast, `impacts` = meteors that landed this step.
     * @param {number} dt @param {World} w @returns {{ out: { t: "event", kind: Kind, stage: "warn" | "start" | "end" }[], impacts: Pt[] }} */
    step(dt, w) {
      /** @type {{ t: "event", kind: Kind, stage: "warn" | "start" | "end" }[]} */ const out = [];
      /** @type {Pt[]} */ const impacts = [];
      if (stage === "idle") {
        wait -= dt;
        if (wait <= 0 && !(w.clock <= LATE + WARN && Math.abs(w.diff) <= 1)) {
          kind = nextKind(); stage = "warn"; left = dur = WARN;
          out.push({ t: "event", kind, stage: "warn" });
        }
      } else if (stage === "warn") {
        if ((left -= dt) <= 0) {
          const k = /** @type {Kind} */ (kind);
          stage = "live"; left = dur = LEN[k]; spots = []; meteors = []; spotIn = SPOT_FIRST; meteorIn = 0.3;
          out.push({ t: "event", kind: k, stage: "start" });
        }
      } else {
        left -= dt;
        if (kind === "blackout") {
          for (const s of spots) { s.t -= dt; if (s.f) { s.x = Math.round(w.ball.x); s.y = Math.round(w.ball.y); } }
          spots = spots.filter((s) => s.t > 0);
          if ((spotIn -= dt) <= 0 && spots.length < SPOT_MAX && left > SPOT_LIFE[0]) {
            const f = rng() < SPOT_FOLLOW, d = r2(lerp(SPOT_LIFE, rng()));
            const x = f ? Math.round(w.ball.x) : Math.round(SPOT_X + rng() * (PITCH.w - 2 * SPOT_X)), y = f ? Math.round(w.ball.y) : Math.round(SPOT_Y + rng() * (PITCH.h - 2 * SPOT_Y));
            spots.push({ x, y, t: d, d, f });
            spotIn = lerp(SPOT_GAP, rng());
          }
        } else if (kind === "meteor") {
          for (const m of meteors) m.t -= dt;
          for (const m of meteors) if (m.t <= 0) impacts.push({ x: m.x, y: m.y });
          meteors = meteors.filter((m) => m.t > 0);
          if ((meteorIn -= dt) <= 0 && left >= METEOR_WARN) { // the last one lands as the event ends
            meteors.push({ ...meteorTarget(w), t: METEOR_WARN });
            meteorIn = lerp(METEOR_GAP, rng());
          }
        }
        if (left <= 0 && !meteors.length) {
          out.push({ t: "event", kind: /** @type {Kind} */ (kind), stage: "end" });
          last = kind; stage = "idle"; kind = null; spots = [];
          wait = Math.max(MIN_REST, gap + (rng() * 2 - 1) * JITTER - WARN - dur);
        }
      }
      return { out, impacts };
    },

    /** Drop everything in flight (a goal): the stage and its clock stay frozen. */
    freeze() { spots = []; meteors = []; },

    /** End any event at once (a kickoff): goals back to normal, a rest before the next. @param {number} [rest] */
    cancel(rest = REST) {
      if (stage !== "idle") last = kind;
      stage = "idle"; kind = null; spots = []; meteors = []; left = 0;
      wait = Math.max(wait, rest);
    },

    /** Goal size multipliers right now (width, bar height): eased in and out during BIG GOALS. */
    goal() {
      if (stage !== "live" || kind !== "biggoal") return { w: 1, h: 1 };
      const u = smooth((dur - left) / GROW) * smooth(left / GROW);
      return { w: 1 + (BIG_W - 1) * u, h: 1 + (BIG_H - 1) * u };
    },

    /** Meteors still in the sky (the bots read these). */
    meteors: () => meteors,

    /** The plain state (null while idle). */
    view() {
      if (stage === "idle" || !kind) return null;
      const v = /** @type {Record<string, any>} */ ({ kind, stage, left: r2(Math.max(0, left)), dur });
      if (stage !== "live") return v;
      if (kind === "blackout") v.sp = spots.map((s) => ({ x: s.x, y: s.y, t: Math.max(0.01, r2(s.t)), d: s.d, f: s.f ? 1 : 0 }));
      else if (kind === "meteor") v.m = meteors.map((m) => ({ x: m.x, y: m.y, t: r2(Math.max(0, m.t)) }));
      else { const g = ev.goal(); v.gw = Math.round(g.w * 1000) / 1000; v.gh = Math.round(g.h * 1000) / 1000; }
      return v;
    },
  };
  return ev;
}
