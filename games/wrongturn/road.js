// @ts-check
// One open road (from the racer's track.js; docs/41). Pure: a road definition is an OPEN Catmull-Rom spline through
// control points; baking re-samples it every ~2 m with the cumulative distance `s`, unit tangent and left normal.
// `locate` maps a world point to (s, lateral). Nothing wraps: `s` runs 0..length, lookups hold their end values and
// `pointAt` carries straight on past either end. The course (route.js) hands a kart from one road to the next.
// Cross-section from the centre: tarmac (width/2) → the barrier's road-facing face (WALL_GAP further out).
//
// Control points are [x, y, z?, bank?, width?] (z = height in m, bank = roll in degrees, + = the left side (−ty, tx) up).
// COORDINATES: the sim (x, y) is the ground plane and z is up. three.js is Y-up: sim (x, y, z) → three (x, z, −y).

import { ROAD_W } from "./tuning.js";

export const KERB = 1;
/** Top-speed factor off the tarmac (grass; dirt unless its apron sets a `factor`). */
export const OFFROAD = 0.55;
/** Gap (m) between the road edge and the barrier's road-facing face: the one wall constant (sim and mesh). */
export const WALL_GAP = 0.15;
const SPACING = 2, HINT_WINDOW = 24, DENSE = 64;
export const PAD_HALF = 1.8;

/** @typedef {{ s: number, len: number, lift: number }} Ramp */
/** @typedef {{ s: number, lateral: number, len: number }} Boost */
/** Dirt apron beside the road (off-road factor): `width` m beyond the road edge on `side`, eased in/out over `ease` m.
 * `factor` (optional) is the top-speed factor on this apron instead of the off-road one.
 * @typedef {{ s: number, len: number, side: "left" | "right", width: number, ease?: number, factor?: number }} Apron */
/** @typedef {{ s: number, len: number }} Tunnel */
/** @typedef {{ id: string, name: string, time?: "night" | "day", laps?: number, width?: number,
 *   points: [number, number, number?, number?, number?][], aprons?: Apron[], ramps?: Ramp[], boosts?: Boost[],
 *   tunnels?: Tunnel[], dressing?: string }} RoadDef */
/** w = full road width here (m), al / ar = dirt apron beyond the left / right road edge (m); the wall stands WALL_GAP past the apron.
 * af = top-speed factor on that apron (OFFROAD unless the apron sets its own `factor`).
 * @typedef {{ x: number, y: number, z: number, bank: number, tx: number, ty: number, nx: number, ny: number, s: number, w: number, al: number, ar: number, af: number }} Sample */
/** The first sample is at s = 0, the last at s = length.
 * @typedef {{ id: string, name: string, time: "night" | "day", laps: number, width: number, length: number, samples: Sample[],
 *   ramps: Ramp[], boosts: Boost[], tunnels: Tunnel[], dressing: string | null, aprons: Apron[], wallMax: number }} Road */

/** Distance from the centreline to the wall. With a sample index `i` and a `side` (+1 left, -1 right) it follows that
 * sample's width and apron; without, the nominal road width.
 * @param {{ width: number, samples?: Sample[] }} road @param {number} [i] @param {number} [side] */
export const wallOffset = (road, i, side = 1) => {
  const p = i === undefined ? undefined : road.samples?.[i];
  return p ? p.w / 2 + (side < 0 ? p.ar : p.al) + WALL_GAP : road.width / 2 + WALL_GAP;
};

/** The wall at a located point: `wallOffset` of sample `loc.i` and of the next one, blended by how far `loc.s` is along
 * that segment, so a changing width moves the wall smoothly. `side` +1 left, -1 right.
 * @param {{ width: number, samples: Sample[] }} road @param {{ i: number, s: number }} loc @param {number} [side] */
export const wallAt = (road, loc, side = 1) => {
  const S = road.samples, j = Math.min(S.length - 1, loc.i + 1), s0 = S[loc.i].s;
  const f = Math.min(1, Math.max(0, (loc.s - s0) / (S[j].s - s0 || 1))), a = wallOffset(road, loc.i, side), b = wallOffset(road, j, side);
  return a + (b - a) * f;
};

/** @param {number} a @param {number} b @param {number} c @param {number} d @param {number} t */
const cr = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/** @param {RoadDef} def @returns {Road} */
export function bakeRoad(def) {
  const W0 = def.width ?? ROAD_W;
  /** @typedef {[number, number, number, number, number]} Point x, y, z, bank, width */
  const P = def.points.map((p) => /** @type {Point} */ ([p[0], p[1], p[2] ?? 0, p[3] ?? 0, p[4] ?? W0])), n = P.length;
  /** The missing neighbour beyond an end: `next` mirrored through `end`. @param {Point} end @param {Point} next */
  const mirror = (end, next) => /** @type {Point} */ (end.map((v, k) => 2 * v - next[k]));
  /** @type {Point[]} */
  const dense = [];
  for (let i = 0; i < n - 1; i++) {
    const a = P[i - 1] ?? mirror(P[0], P[1]), b = P[i], c = P[i + 1], d = P[i + 2] ?? mirror(P[n - 1], P[n - 2]);
    for (let k = 0; k < DENSE; k++) {
      const t = k / DENSE;
      dense.push([cr(a[0], b[0], c[0], d[0], t), cr(a[1], b[1], c[1], d[1], t), cr(a[2], b[2], c[2], d[2], t), cr(a[3], b[3], c[3], d[3], t), cr(a[4], b[4], c[4], d[4], t)]);
    }
  }
  dense.push(P[n - 1]);
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    const a = dense[i - 1], b = dense[i];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  const total = cum[dense.length - 1], count = Math.max(8, Math.round(total / SPACING)) + 1; // both ends get a sample
  /** @type {Point[]} */
  const pts = [];
  for (let k = 0, j = 0; k < count; k++) {
    const target = (k * total) / (count - 1);
    while (j < dense.length - 2 && cum[j + 1] < target) j++;
    const a = dense[j], b = dense[j + 1], f = (target - cum[j]) / (cum[j + 1] - cum[j] || 1);
    pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f, a[4] + (b[4] - a[4]) * f]);
  }
  /** @type {Sample[]} */
  const samples = [];
  let s = 0;
  for (let i = 0; i < count; i++) {
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(count - 1, i + 1)];
    const dx = next[0] - prev[0], dy = next[1] - prev[1], l = Math.hypot(dx, dy) || 1;
    const tx = dx / l, ty = dy / l;
    if (i > 0) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
    samples.push({ x: pts[i][0], y: pts[i][1], z: pts[i][2], bank: pts[i][3], tx, ty, nx: -ty, ny: tx, s, w: pts[i][4], al: 0, ar: 0, af: OFFROAD });
  }
  const length = s;
  const aprons = def.aprons || [];
  aprons.forEach((a, i) => aprons.forEach((b, j) => { // af is per sample: an apron with a factor must not share any s with another apron
    if (j > i && (a.factor !== undefined || b.factor !== undefined) && a.s <= b.s + b.len && b.s <= a.s + a.len) {
      throw new Error(`${def.id}: aprons ${i} (s ${a.s.toFixed(1)}, len ${a.len}, ${a.side}) and ${j} (s ${b.s.toFixed(1)}, len ${b.len}, ${b.side}) overlap and one sets a factor`);
    }
  }));
  for (const a of aprons) { // trapezoid: full width inside [s + ease, s + len - ease]
    const ease = a.ease ?? 10;
    for (const p of samples) {
      const d = p.s - a.s;
      if (d < 0 || d > a.len) continue;
      const v = a.width * Math.min(1, d / ease, (a.len - d) / ease);
      if (a.side === "left") p.al = Math.max(p.al, v); else p.ar = Math.max(p.ar, v);
      if (v > 0 && a.factor !== undefined) p.af = a.factor;
    }
  }
  const wallMax = Math.max(...samples.map((p) => p.w / 2 + Math.max(p.al, p.ar))) + WALL_GAP;
  return {
    id: def.id, name: def.name, time: def.time || "day", laps: def.laps || 1,
    width: W0, length, samples, aprons, wallMax,
    ramps: def.ramps || [], boosts: def.boosts || [], tunnels: def.tunnels || [], dressing: def.dressing || null,
  };
}

/** Project (x, y) onto segment i → i+1, staying within it. @param {Road} road @param {number} i @param {number} x @param {number} y */
function onSegment(road, i, x, y) {
  const a = road.samples[i], b = road.samples[i + 1];
  const ex = b.x - a.x, ey = b.y - a.y, len = Math.hypot(ex, ey) || 1, ux = ex / len, uy = ey / len;
  const t = Math.max(0, Math.min(len, (x - a.x) * ux + (y - a.y) * uy));
  const px = a.x + ux * t, py = a.y + uy * t;
  return { i, d: Math.hypot(x - px, y - py), s: a.s + (t / len) * (b.s - a.s), lateral: ux * (y - a.y) - uy * (x - a.x) };
}

/** Nearest point on the centreline: segment index, distance along (`s`, 0..length) and signed offset (+ along the
 * left normal (−ty, tx): the LEFT of travel, counter-clockwise from above, the chase camera's left; the phone's
 * stick-right is − here — kart.js flips the phone's dx on the way in).
 * A hint (the last index, possibly from another road) keeps the search local when it fits.
 * @param {Road} road @param {number} x @param {number} y @param {number} [hint] */
export function locate(road, x, y, hint = -1) {
  const last = road.samples.length - 2; // the last segment
  let best = null;
  if (hint >= 0) {
    for (let i = Math.max(0, hint - HINT_WINDOW); i <= Math.min(last, hint + HINT_WINDOW); i++) {
      const r = onSegment(road, i, x, y);
      if (!best || r.d < best.d) best = r;
    }
  }
  if (!best || best.d > road.wallMax + 4) {
    for (let i = 0; i <= last; i++) { const r = onSegment(road, i, x, y); if (!best || r.d < best.d) best = r; }
  }
  const b = /** @type {{ i: number, s: number, lateral: number }} */ (best);
  return { i: b.i, s: b.s, lateral: b.lateral };
}

/** Index of the segment holding distance `s`: the first below 0, the last past the end. @param {Road} road @param {number} s */
export function indexAt(road, s) {
  const S = road.samples;
  let lo = 0, hi = S.length - 2;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S[m].s <= s) lo = m; else hi = m - 1; }
  return lo;
}

/** The surface at this lateral offset. With sample index `i` the road edge follows that sample's width, and a dirt apron
 * beyond it reads "dirt" (off-road factor like grass). @param {Road} road @param {number} lateral @param {number} [i]
 * @returns {"tarmac" | "grass" | "dirt"} */
export const surfaceAt = (road, lateral, i) => {
  const p = i === undefined ? undefined : road.samples[i], hw = p ? p.w / 2 : road.width / 2;
  if (Math.abs(lateral) <= hw + KERB) return "tarmac";
  return p && Math.abs(lateral) <= hw + (lateral > 0 ? p.al : p.ar) ? "dirt" : "grass";
};

/** World point `lateral` left of the centreline at distance `s`, heading along the road. Before the start and past the
 * end the first and last segments carry straight on. @param {Road} road @param {number} s @param {number} lateral */
export function pointAt(road, s, lateral) {
  const lo = indexAt(road, s), a = road.samples[lo], b = road.samples[lo + 1];
  const f = (s - a.s) / (b.s - a.s || 1);
  const ex = b.x - a.x, ey = b.y - a.y, len = Math.hypot(ex, ey) || 1, ux = ex / len, uy = ey / len;
  return { x: a.x + ex * f - uy * lateral, y: a.y + ey * f + ux * lateral, h: Math.atan2(uy, ux) };
}

/** Linear value of a per-sample field at distance `s` (held at the ends).
 * @param {Road} road @param {number} s @param {"z" | "bank" | "w"} key */
function fieldAt(road, s, key) {
  const c = Math.max(0, Math.min(road.length, s)), lo = indexAt(road, c), a = road.samples[lo], b = road.samples[lo + 1];
  return a[key] + (b[key] - a[key]) * ((c - a.s) / (b.s - a.s || 1));
}

/** Road height (m) at distance `s`. @param {Road} road @param {number} s */
export const heightAt = (road, s) => fieldAt(road, s, "z");

/** Full road width (m) at distance `s`. @param {Road} road @param {number} s */
export const widthAt = (road, s) => fieldAt(road, s, "w");

/** Road roll (degrees, + = left side up) at distance `s`. @param {Road} road @param {number} s */
export const bankAt = (road, s) => fieldAt(road, s, "bank");

/** Height of the drawn road surface at `loc` (from `locate`): the centreline height plus the bank roll, which runs out at
 * the kerb edge (half width + KERB) and is flat beyond it. @param {Road} road @param {{ s: number, lateral: number }} loc */
export function surfaceZ(road, loc) {
  const edge = widthAt(road, loc.s) / 2 + KERB;
  return heightAt(road, loc.s) + Math.sin((bankAt(road, loc.s) * Math.PI) / 180) * Math.sign(loc.lateral) * Math.min(Math.abs(loc.lateral), edge);
}

/** Gradient dz/ds along the road at `s` (+ = climbing). @param {Road} road @param {number} s */
export function slopeAt(road, s) {
  const lo = indexAt(road, s), a = road.samples[lo], b = road.samples[lo + 1];
  return (b.z - a.z) / (b.s - a.s || 1);
}

/** Is `s` in the span [s0, s0 + len]? @param {number} s @param {number} s0 @param {number} len */
const within = (s, s0, len) => s >= s0 && s <= s0 + len;

/** The launch ramp whose span contains `s`, else null. @param {Road} road @param {number} s
 * @returns {{ lift: number, len: number, s0: number } | null} */
export function rampAt(road, s) {
  const r = road.ramps.find((q) => within(s, q.s, q.len));
  return r ? { lift: r.lift, len: r.len, s0: r.s } : null;
}

/** Is (s, lateral) on a boost pad (span [s, s + len], ±PAD_HALF around the pad's lateral)? @param {Road} road @param {number} s @param {number} lateral */
export const boostAt = (road, s, lateral) => road.boosts.some((b) => within(s, b.s, b.len) && Math.abs(lateral - b.lateral) <= PAD_HALF);
