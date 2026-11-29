// @ts-check
// AI teammates for Couch Cup (docs/14 §2; street 3v3 cage: docs/24 §1 — one forward, one defender). Pure: given one body and what it can see, decide where
// to run and whether to pass / cross / shoot / tackle. The server calls decide() every AI.THINK
// seconds per AI body and executes acts through the same code paths as a human's buttons.

import { PITCH } from "./physics.js";
import { wallPlan } from "./wall.js";
import { REACH } from "./tackle.js";

/** @typedef {import('./teams.js').Team} Team */
/** @typedef {"fwd" | "def"} Slot */
/** @typedef {{ id: string, team: Team, slot: Slot, x: number, y: number, vx: number, vy: number }} Body */
/** @typedef {{ x: number, y: number, vx: number, vy: number, z?: number, owner: string | null }} Ball */
/** @typedef {{ ball: Ball, mates: Body[], opps: Body[], carrier: Body | null, presser: boolean, chaser: boolean, goalW?: number }} World  goalW: the mouth width right now (Street Events' big goals) */
/** @typedef {{ tx: number, ty: number, act?: "pass" | "loft" | "shoot" | "tackle", aim?: { x: number, y: number }, charge?: number }} Decision */

export const AI = {
  SPEED_MULT: 0.92,   // AI runs a little slower than humans, so humans are the difference-makers
  THINK: 0.25,        // seconds between decisions
  AIM_ERR: 0.3,       // rad: the AI's lunge direction is off by up to this (a wild one misses the ball's cone)
  REACH_FRAC: 0.9,    // the presser lunges when the ball is inside this share of the tackle reach
  PRESSED_AT: 80,
  SHOOT_RANGE: 340,
  LEVEL: 1,           // one knob: scales AI speed and reaction together
};
/** @type {Record<Slot, [number, number]>} home spots as pitch fractions, team attacking +x */
const HOME = { fwd: [0.6, 0.5], def: [0.22, 0.5] };
const SLIDE = 0.35, SQUEEZE = 0.25, X_MIN = 45, X_MAX = PITCH.w - 45;
const LANE = 40; // an opponent this close to a pass line blocks it
const PASS_GAIN = 40, MARK_RANGE = 170, CHASE_LEAD = 0.3, RUN_AHEAD = 150;
const WIDE = PITCH.h * 0.25, BOX = PITCH.h * 0.3, BEND = 100, BEND_AT = 140;

/** @param {Team} team */
const dirOf = (team) => (team === "red" ? 1 : -1);
/** @param {Team} team */
const goalOf = (team) => ({ x: team === "red" ? PITCH.w : 0, y: PITCH.h / 2 }); // the goal this team attacks
/** @param {{ x: number, y: number }} a @param {{ x: number, y: number }} b */
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** @param {{ x: number, y: number }} from @param {{ x: number, y: number }} to */
const unit = (from, to) => { const l = dist(from, to) || 1; return { x: (to.x - from.x) / l, y: (to.y - from.y) / l }; };
/** @param {number} x */
const clampX = (x) => Math.max(X_MIN, Math.min(X_MAX, x));

/** Distance from p to segment a→b. @param {{ x: number, y: number }} p @param {{ x: number, y: number }} a @param {{ x: number, y: number }} b */
function segDist(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y, l2 = abx * abx + aby * aby;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby));
}

/** The stick direction for a wall pass the server will accept (no teammate in the cone, wall near, first leg clear), the one
 * whose return spot is farthest from every opponent; null if there is none. @param {Body} me @param {World} w */
export function wallAim(me, w) {
  let best = null, bestOpen = -1;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4, u = { x: Math.cos(a), y: Math.sin(a) };
    const plan = wallPlan(me, u, w.mates, w.opps);
    if (!plan) continue;
    const open = Math.min(...w.opps.map((o) => dist(o, plan.target)), Infinity);
    if (open > bestOpen) { best = u; bestOpen = open; }
  }
  return best;
}

/** Where this slot stands right now: its base spot, slid with the ball and squeezed toward it.
 * @param {Slot} slot @param {Team} team @param {{ x: number, y: number }} ball */
export function homeSpot(slot, team, ball) {
  const [fx, fy] = HOME[slot];
  const baseX = team === "red" ? PITCH.w * fx : PITCH.w * (1 - fx);
  const baseY = PITCH.h * fy;
  return { x: clampX(baseX + SLIDE * (ball.x - PITCH.w / 2)), y: baseY + SQUEEZE * (ball.y - baseY) };
}

/** @template {{ x: number, y: number }} T @param {{ x: number, y: number }} p @param {T[]} list @returns {T | null} */
function nearest(p, list) {
  let best = null, bestD = Infinity;
  for (const o of list) { const d = dist(p, o); if (d < bestD) { best = o; bestD = d; } }
  return best;
}

/** @param {Body} me @param {World} w @returns {Decision} */
export function decide(me, w) {
  const dir = dirOf(me.team), goal = goalOf(me.team), ownGoal = goalOf(me.team === "red" ? "blue" : "red");
  const { ball } = w;

  if (ball.owner === me.id) { // carrying
    const opp = nearest(me, w.opps);
    const oppD = opp ? dist(me, opp) : Infinity;
    const big = (w.goalW ?? PITCH.goal) / PITCH.goal; // a bigger goal: shoot from further out, aim for the far post of the wider mouth
    if (dist(me, goal) < AI.SHOOT_RANGE * Math.sqrt(big)) {
      const farPost = { x: goal.x, y: PITCH.h / 2 + (me.y < PITCH.h / 2 ? 1 : -1) * (PITCH.goal * big) / 2 * 0.65 };
      return { tx: me.x, ty: me.y, act: "shoot", aim: unit(me, farPost), charge: 0.9 };
    }
    if (oppD < AI.PRESSED_AT && w.mates.length) {
      const open = (/** @type {Body} */ m) => Math.min(...w.opps.map((o) => dist(m, o)), Infinity);
      const ahead = w.mates.filter((m) => (m.x - me.x) * dir > -20);
      const pool = ahead.length ? ahead : w.mates;
      const to = pool.reduce((a, b) => (open(b) > open(a) ? b : a));
      const blocked = w.opps.some((o) => segDist(o, me, to) < LANE);
      if (blocked) { // a defender stands in the passing lane: play it off the wall instead (docs/24 §2)
        const aim = wallAim(me, w);
        if (aim) return { tx: me.x, ty: me.y, act: "pass", aim };
      }
      if (open(to) > oppD + PASS_GAIN) return { tx: me.x, ty: me.y, act: "pass", aim: unit(me, to) }; // a pass must find more room, else keep the ball (only one mate in 3v3)
    }
    const wide = me.y < WIDE || me.y > PITCH.h - WIDE;
    const finalThird = dir > 0 ? me.x > (PITCH.w * 2) / 3 : me.x < PITCH.w / 3;
    const inBox = w.mates.filter((m) => Math.abs(m.x - goal.x) < 200 && m.y > BOX && m.y < PITCH.h - BOX);
    if (wide && finalThird && inBox.length) {
      const to = nearest(goal, inBox) ?? inBox[0];
      return { tx: me.x, ty: me.y, act: "loft", aim: unit(me, to) };
    }
    const bend = opp && oppD < BEND_AT ? (me.y >= opp.y ? BEND : -BEND) : 0; // drift away from the nearest opponent
    return { tx: goal.x, ty: goal.y + bend };
  }

  const carrier = w.carrier;
  if (carrier && carrier.team === me.team) { // a teammate has it: support
    if (me.slot === "fwd") return { tx: clampX(carrier.x + dir * RUN_AHEAD), ty: PITCH.h * (carrier.y > PITCH.h / 2 ? 0.38 : 0.62) };
    const h = homeSpot(me.slot, me.team, ball);
    return { tx: h.x, ty: h.y };
  }

  if (carrier) { // an opponent has it
    if (w.presser) {
      // lunge only with the BALL inside the tackle reach (tackle.js: 1.4 m, aimed at it); otherwise keep closing on it
      if (dist(me, w.ball) <= REACH * AI.REACH_FRAC) return { tx: w.ball.x, ty: w.ball.y, act: "tackle", aim: unit(me, w.ball) };
      return { tx: carrier.x, ty: carrier.y };
    }
    const h = homeSpot(me.slot, me.team, ball);
    const mark = nearest(h, w.opps.filter((o) => o !== carrier));
    if (mark && dist(h, mark) < MARK_RANGE) { // goal-side of the nearest opponent
      return { tx: mark.x + (ownGoal.x - mark.x) * 0.2, ty: mark.y + (ownGoal.y - mark.y) * 0.2 };
    }
    return { tx: h.x, ty: h.y };
  }

  if (ball.owner === null && w.chaser) return { tx: ball.x + ball.vx * CHASE_LEAD, ty: ball.y + ball.vy * CHASE_LEAD };
  const h = homeSpot(me.slot, me.team, ball);
  return { tx: h.x, ty: h.y };
}
