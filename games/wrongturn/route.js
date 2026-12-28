// @ts-check
// The course (docs/41): a start road, five forks with a shared road between them, and a sprint to the line. Every road is
// its own short open road, laid one after another along +x; a kart is handed from one to the next at the ends, so the
// kart physics never knows about forks. Pure and deterministic: the screen builds the same course from the `forks` list.
// Side: +1 = the left road (+lateral, +y), −1 = the right one, 0 on a shared road.

import { bakeRoad, locate, pointAt } from "./road.js";
import { ROAD_W, HALF, FORK_D, FORK_LEN, FIRST_LEN, SHARED_LEN, SPRINT_LEN, RUNOFF, FORKS } from "./tuning.js";

/** @typedef {import('./road.js').Road} Road */
/** @typedef {import('./road.js').RoadDef} RoadDef */
/** @typedef {import('./kart.js').Kart} Kart */
/** @typedef {"sewer" | "roofs"} RoadId */
/** @typedef {{ left: RoadId, right: RoadId }} Fork */
/** @typedef {0 | 1 | -1} Side */
/** `base` = metres of race before this leg, `nominal` = metres it counts for. `fork` = the fork taken, or led to.
 * @typedef {{ kind: "shared" | "fork" | "sprint", fork: number, base: number, nominal: number, road?: Road, left?: Road, right?: Road }} Leg */
/** @typedef {{ legs: Leg[], length: number, finish: number }} Route */
/** @typedef {{ leg: number, side: Side }} Pos */

/** `shape`: how far the road swings out, 0 to 1, at eleven equal steps; scaled until the road is FORK_LEN long.
 * @type {Record<RoadId, { name: string, home: string, color: string, shape: number[] }>} */
export const ROADS = {
  sewer: { name: "SEWER", home: "snaps", color: "#3f8f8a", shape: [0, 0.14, 0.5, 0.86, 1, 0.94, 1, 0.86, 0.5, 0.14, 0] },
  roofs: { name: "ROOFTOPS", home: "dart", color: "#c4643a", shape: [0, 0.16, 0.6, 0.95, 0.86, 0.7, 0.8, 1, 0.6, 0.16, 0] },
};

const END = 12;                       // a fork road runs nearly straight this far at both ends (a bot can't see a bend on the next road)
const LEAD = 28;                      // where the swing begins, 1 m out: much nearer and the bend beside it gets tighter
const MOUTH = 28, BEND = 14;          // shared road: width where it meets a fork; how far it bends off its middle
const WEDGE_D = 15, WEDGE_HALF = 1.4; // the wedge between the two roads: how far before the fork, and how wide at its tip
const LANE_D = 90, LANE_EASE = 60;    // a bot starts easing to its side this far before the fork (sooner or faster hits walls)
const AT_END = 1e-6;

/** Both roads at every fork, sides shuffled. @param {() => number} rng @param {number} [n] @returns {Fork[]} */
export const pickForks = (rng, n = FORKS) => Array.from({ length: n }, () => (rng() < 0.5 ? { left: "sewer", right: "roofs" } : { left: "roofs", right: "sewer" }));

/** A fork road starting at x0, swinging `amp` m further out than HALF. @param {RoadId} id @param {1 | -1} side
 * @param {number} amp @param {number} x0 @returns {RoadDef} */
function sideDef(id, side, amp, x0) {
  const { name, shape } = ROADS[id], n = shape.length - 1;
  // flat at each end, then 1 m out at LEAD: without that point the spline bulges inwards, so the road leaves at an angle and
  // the two roads of a fork run through each other
  const swing = shape.slice(1, -1).map((v, i) => [END + ((FORK_D - 2 * END) * (i + 1)) / n, v * amp]);
  const pts = [[0, 0], [END, 0], [LEAD, 1], ...swing, [FORK_D - LEAD, 1], [FORK_D - END, 0], [FORK_D, 0]];
  return { id, name, points: pts.map(([x, y]) => /** @type {[number, number]} */ ([x0 + x, side * (HALF + y)])) };
}

/** @type {Map<RoadId, number>} */
const amps = new Map();
/** The swing that makes a road FORK_LEN long, by bisection (the same for both sides and anywhere along x). @param {RoadId} id */
function ampOf(id) {
  let amp = amps.get(id);
  if (amp === undefined) {
    let lo = 0, hi = 300;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (bakeRoad(sideDef(id, 1, m, 0)).length < FORK_LEN) lo = m; else hi = m; }
    amps.set(id, amp = lo);
  }
  return amp;
}

/** A road both sides share, from x0: wide where it meets a fork, bending to one side around its middle.
 * @param {number} x0 @param {number} len @param {number} start width at its start @param {number} bend m, + = left */
function sharedRoad(x0, len, start, bend) {
  const xs = [0, 20, 60, len * 0.36, len / 2, len * 0.64, len - 60, len - 20, len];
  const w = [start, Math.max(ROAD_W, start - 2), ROAD_W, ROAD_W, ROAD_W, ROAD_W, ROAD_W, MOUTH - 2, MOUTH];
  const y = [0, 0, 0, 0.8, 1, 0.8, 0, 0, 0];
  return bakeRoad({ id: "shared", name: "shared", points: xs.map((x, i) => [x0 + x, y[i] * bend, 0, 0, w[i]]) });
}

/** The straight from the last fork to the line and past it. @param {number} x0 */
function sprintRoad(x0) {
  const len = SPRINT_LEN + RUNOFF;
  return bakeRoad({ id: "sprint", name: "sprint", points: [0, 20, 60, len / 2, len].map((x, i) => [x0 + x, 0, 0, 0, [MOUTH, MOUTH - 2, ROAD_W, ROAD_W, ROAD_W][i]]) });
}

/** @param {Fork[]} forks @returns {Route} */
export function buildRoute(forks) {
  /** @type {Leg[]} */
  const legs = [];
  let x = 0, base = 0;
  /** @param {Omit<Leg, "base">} leg @param {number} dx */
  const add = (leg, dx) => { legs.push({ ...leg, base }); base += leg.nominal; x += dx; };
  forks.forEach((f, i) => {
    const len = i === 0 ? FIRST_LEN : SHARED_LEN, road = sharedRoad(x, len, i === 0 ? ROAD_W : MOUTH, i % 2 ? -BEND : BEND);
    add({ kind: "shared", fork: i, nominal: road.length, road }, len);
    add({ kind: "fork", fork: i, nominal: FORK_LEN, left: bakeRoad(sideDef(f.left, 1, ampOf(f.left), x)), right: bakeRoad(sideDef(f.right, -1, ampOf(f.right), x)) }, FORK_D);
  });
  add({ kind: "sprint", fork: forks.length, nominal: SPRINT_LEN + RUNOFF, road: sprintRoad(x) }, SPRINT_LEN + RUNOFF);
  return { legs, length: base, finish: legs[legs.length - 1].base + SPRINT_LEN };
}

/** The road a kart at `pos` is on. @param {Route} route @param {Pos} pos @returns {Road} */
export function roadOf(route, pos) {
  const leg = route.legs[pos.leg];
  return /** @type {Road} */ (leg.kind !== "fork" ? leg.road : pos.side < 0 ? leg.right : leg.left);
}

/** Hand a kart that has reached the end of its road to the next one; entering a fork, the side of the middle it is on
 * picks the road. Returns "fork" or "join" (a shared road or the sprint was entered), null if it stays.
 * @param {Route} route @param {Pos} pos @param {Kart} kart @returns {"fork" | "join" | null} */
export function advance(route, pos, kart) {
  const next = route.legs[pos.leg + 1];
  if (!next || kart.s < roadOf(route, pos).length - AT_END) return null;
  pos.leg++;
  pos.side = next.kind !== "fork" ? 0 : kart.lateral < 0 ? -1 : 1;
  const loc = locate(roadOf(route, pos), kart.x, kart.y);
  kart.s = loc.s; kart.lateral = loc.lateral; kart.hint = loc.i;
  return next.kind === "fork" ? "fork" : "join";
}

/** Metres of race behind a kart. Both roads of a fork count FORK_LEN, by the share driven.
 * @param {Route} route @param {Pos} pos @param {Kart} kart */
export function progressOf(route, pos, kart) {
  const leg = route.legs[pos.leg];
  return leg.base + (leg.kind === "fork" ? (kart.s / roadOf(route, pos).length) * leg.nominal : kart.s);
}

/** Metres to the next fork; null on a fork road or the sprint. @param {Route} route @param {Pos} pos @param {Kart} kart */
export const toFork = (route, pos, kart) => (route.legs[pos.leg].kind === "shared" ? roadOf(route, pos).length - kart.s : null);

/** The soft wedge between the roads: just before a fork, move a kart in the middle to its nearer side. Speed is kept.
 * @param {Route} route @param {Pos} pos @param {Kart} kart */
export function wedge(route, pos, kart) {
  const d = toFork(route, pos, kart);
  if (d === null || d >= WEDGE_D) return;
  const need = WEDGE_HALF * (1 - d / WEDGE_D);
  if (Math.abs(kart.lateral) >= need) return;
  const lateral = kart.lateral < 0 ? -need : need, h = pointAt(roadOf(route, pos), kart.s, 0).h;
  kart.x -= Math.sin(h) * (lateral - kart.lateral);
  kart.y += Math.cos(h) * (lateral - kart.lateral);
  kart.lateral = lateral;
}

/** The lane a bot holds to take `side` at the coming fork (bot.js `sense.lane`), eased over from the middle.
 * @param {Route} route @param {Pos} pos @param {Kart} kart @param {1 | -1} side @returns {number | undefined} */
export function laneTo(route, pos, kart, side) {
  const d = toFork(route, pos, kart);
  return d === null || d >= LANE_D ? undefined : side * HALF * Math.min(1, (LANE_D - d) / LANE_EASE);
}
