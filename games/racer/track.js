// @ts-check
// Sofa Speedway tracks (docs/15 §1). Pure: a track definition is a closed Catmull-Rom spline through
// control points; baking re-samples it every ~2 u with the cumulative distance `s`, unit tangent and
// left normal. `locate` maps a world point to (s, lateral) for physics, laps and the wrong-way check.
// Cross-section from the centre: tarmac (width/2) → the barrier's road-facing face (WALL_GAP further out). The kerb is
// painted on the road inside the edge, so there is no verge any more: the sim wall IS the visible barrier.
//
// v2 (docs/29 §2.1): control points may be [x, y, z?, bank?] (z = height in m, bank = roll in degrees, + = the
// left side (−ty, tx) up; old 2-number points mean z = 0, bank = 0). Samples carry z and bank, `s` is the 3D
// arc length, and the lookups heightAt / bankAt / slopeAt / rampAt / boostAt / itemRowsNear are all by `s`.
// COORDINATES: the sim (x, y) is the ground plane and z is up, as in Blender (Z-up), so the track generator
// reads x, y, z directly. three.js is Y-up: map sim (x, y, z) → three (x, z, −y) (position and tangent alike).

export const KERB = 1;
/** Top-speed factor off the tarmac (grass; dirt unless its apron sets a `factor`). */
export const OFFROAD = 0.55;
/** Gap (m) between the road edge and the barrier's road-facing face. THE one wall constant: the sim wall (`wallOffset`), the
 * procedural mesh and the Blender generator (via `wallOffset` in the exported track JSON) all use it. */
export const WALL_GAP = 0.15;
const SPACING = 2, HINT_WINDOW = 24, DENSE = 64;
export const DEFAULT_WIDTH = 12, PAD_HALF = 1.8;

/** @typedef {{ s: number, len: number, lift: number }} Ramp */
/** @typedef {{ s: number, lateral: number, len: number }} Boost */
/** @typedef {{ s: number, count?: number }} ItemRow */
/** Dirt apron beside the road (a drivable cut, off-road factor): `width` m beyond the road edge on `side`, eased in/out over `ease` m.
 * `factor` (optional) is the top-speed factor on this apron instead of the off-road one: a dirt shortcut that pays for the skilled.
 * @typedef {{ s: number, len: number, side: "left" | "right", width: number, ease?: number, factor?: number }} Apron */
/** @typedef {{ s: number, len: number }} Tunnel */
/** @typedef {{ id: string, name: string, time?: "night" | "day", laps?: number, width?: number,
 *   points: [number, number, number?, number?, number?][], aprons?: Apron[], crossover?: [number, number][], ramps?: Ramp[], boosts?: Boost[],
 *   itemRows?: ItemRow[], tunnels?: Tunnel[], shortcuts?: unknown[], dressing?: string }} TrackDef */
/** w = full road width here (m), al / ar = dirt apron beyond the left / right road edge (m); the wall stands WALL_GAP past the apron.
 * af = top-speed factor on that apron (OFFROAD unless the apron sets its own `factor`).
 * @typedef {{ x: number, y: number, z: number, bank: number, tx: number, ty: number, nx: number, ny: number, s: number, w: number, al: number, ar: number, af: number }} Sample */
/** @typedef {{ id: string, name: string, time: "night" | "day", laps: number, width: number, length: number, samples: Sample[],
 *   checkpoints: number[], crossover: [number, number][], ramps: Ramp[], boosts: Boost[], itemRows: ItemRow[], tunnels: Tunnel[],
 *   dressing: string | null, aprons: Apron[], wallMax: number }} Track */

/** Distance from the centreline to the wall (the barrier's road-facing face). With a sample index `i` and a `side` (+1 left,
 * -1 right) it follows that sample's width and apron (per-point width); without, the nominal track width.
 * @param {{ width: number, samples?: Sample[] }} track @param {number} [i] @param {number} [side] */
export const wallOffset = (track, i, side = 1) => {
  const p = i === undefined ? undefined : track.samples?.[i];
  return p ? p.w / 2 + (side < 0 ? p.ar : p.al) + WALL_GAP : track.width / 2 + WALL_GAP;
};

/** The wall at a located point: `wallOffset` of sample `loc.i` and of the next sample (the last one wraps to the first, over the lap seam), blended by how far
 * `loc.s` is along that 2 m segment. Equal to `wallOffset` at the samples; between them it eases, so a dirt apron that grows 7 m over 12 m moves the wall
 * smoothly (1.2 m per sample used to be a step the barrier could not follow). `side` +1 left, -1 right.
 * @param {{ width: number, length: number, samples: Sample[] }} track @param {{ i: number, s: number }} loc @param {number} [side] */
export const wallAt = (track, loc, side = 1) => {
  const S = track.samples, n = S.length, j = (loc.i + 1) % n, s0 = S[loc.i].s, s1 = j === 0 ? track.length : S[j].s;
  let ds = loc.s - s0;
  if (ds < -track.length / 2) ds += track.length;                   // a point at the very end of the last segment reads s = 0
  const f = Math.min(1, Math.max(0, ds / (s1 - s0 || 1))), a = wallOffset(track, loc.i, side), b = wallOffset(track, j, side);
  return a + (b - a) * f;
};

/** @param {number} a @param {number} b @param {number} c @param {number} d @param {number} t */
const cr = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/** @param {TrackDef} def @returns {Track} */
export function bakeTrack(def) {
  for (const r of def.crossover || []) {
    if (!(r.length === 2 && r[0] >= 0 && r[0] < r[1] && r[1] <= 1)) throw new Error(`${def.id}: crossover range ${JSON.stringify(r)} must be [a, b] with 0 ≤ a < b ≤ 1 (no wrap past s = 0)`);
  }
  if ((def.crossover || []).length % 2) throw new Error(`${def.id}: crossover ranges come in pairs (the two passes of one junction)`);
  const W0 = def.width ?? DEFAULT_WIDTH;
  /** @type {[number, number, number, number, number][]} */
  const P = def.points.map((p) => [p[0], p[1], p[2] ?? 0, p[3] ?? 0, p[4] ?? W0]), n = P.length;
  /** @type {[number, number, number, number, number][]} */
  const dense = [];
  for (let i = 0; i < n; i++) {
    const a = P[(i - 1 + n) % n], b = P[i], c = P[(i + 1) % n], d = P[(i + 2) % n];
    for (let k = 0; k < DENSE; k++) {
      const t = k / DENSE;
      dense.push([cr(a[0], b[0], c[0], d[0], t), cr(a[1], b[1], c[1], d[1], t), cr(a[2], b[2], c[2], d[2], t), cr(a[3], b[3], c[3], d[3], t), cr(a[4], b[4], c[4], d[4], t)]);
    }
  }
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1], b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  const total = cum[dense.length], count = Math.max(8, Math.round(total / SPACING));
  /** @type {[number, number, number, number, number][]} */
  const pts = [];
  for (let k = 0, j = 0; k < count; k++) {
    const target = (k * total) / count;
    while (cum[j + 1] < target) j++;
    const a = dense[j], b = dense[(j + 1) % dense.length], f = (target - cum[j]) / (cum[j + 1] - cum[j] || 1);
    pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f, a[4] + (b[4] - a[4]) * f]);
  }
  /** @type {Sample[]} */
  const samples = [];
  let s = 0;
  for (let i = 0; i < count; i++) {
    const prev = pts[(i - 1 + count) % count], next = pts[(i + 1) % count];
    const dx = next[0] - prev[0], dy = next[1] - prev[1], l = Math.hypot(dx, dy) || 1;
    const tx = dx / l, ty = dy / l;
    if (i > 0) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
    samples.push({ x: pts[i][0], y: pts[i][1], z: pts[i][2], bank: pts[i][3], tx, ty, nx: -ty, ny: tx, s, w: pts[i][4], al: 0, ar: 0, af: OFFROAD });
  }
  const last = pts[count - 1], first = pts[0];
  const length = s + Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]);
  const aprons = def.aprons || [];
  const gap = (/** @type {number} */ from, /** @type {number} */ to) => (((to - from) % length) + length) % length;
  aprons.forEach((a, i) => aprons.forEach((b, j) => { // af is per sample: an apron with a factor must not share any s with another apron
    if (j > i && (a.factor !== undefined || b.factor !== undefined) && (gap(a.s, b.s) <= a.len || gap(b.s, a.s) <= b.len)) {
      throw new Error(`${def.id}: aprons ${i} (s ${a.s.toFixed(1)}, len ${a.len}, ${a.side}) and ${j} (s ${b.s.toFixed(1)}, len ${b.len}, ${b.side}) overlap and one sets a factor`);
    }
  }));
  for (const a of aprons) { // trapezoid: full width inside [s + ease, s + len - ease]
    const ease = a.ease ?? 10;
    for (const p of samples) {
      const d = (((p.s - a.s) % length) + length) % length;
      if (d > a.len) continue;
      const v = a.width * Math.min(1, d / ease, (a.len - d) / ease);
      if (a.side === "left") p.al = Math.max(p.al, v); else p.ar = Math.max(p.ar, v);
      if (v > 0 && a.factor !== undefined) p.af = a.factor;
    }
  }
  const wallMax = Math.max(...samples.map((p) => p.w / 2 + Math.max(p.al, p.ar))) + WALL_GAP;
  return {
    id: def.id, name: def.name, time: def.time || "day", laps: def.laps || 3,
    width: W0, length, samples, aprons, wallMax,
    checkpoints: Array.from({ length: 8 }, (_, k) => (k * length) / 8),
    crossover: def.crossover || [], ramps: def.ramps || [], boosts: def.boosts || [], itemRows: def.itemRows || [],
    tunnels: def.tunnels || [], dressing: def.dressing || null,
  };
}

/** Project (x, y) onto segment i → i+1. @param {Track} track @param {number} i @param {number} x @param {number} y */
function onSegment(track, i, x, y) {
  const S = track.samples, a = S[i], b = S[(i + 1) % S.length];
  const sb = i + 1 === S.length ? track.length : b.s;
  const ex = b.x - a.x, ey = b.y - a.y, len = Math.hypot(ex, ey) || 1, ux = ex / len, uy = ey / len;
  const t = Math.max(0, Math.min(len, (x - a.x) * ux + (y - a.y) * uy));
  const px = a.x + ux * t, py = a.y + uy * t;
  return { i, d: Math.hypot(x - px, y - py), s: (a.s + (t / len) * (sb - a.s)) % track.length, lateral: ux * (y - a.y) - uy * (x - a.x) };
}

/** Nearest point on the centreline: segment index, distance along (`s`) and signed offset (+ along the
 * left normal (−ty, tx): the LEFT of travel, counter-clockwise from above, the chase camera's left; the phone's
 * stick-right is − here — kart.js flips the phone's dx on the way in).
 * A hint (the last index) keeps the search local, so a car keeps its branch at a crossover.
 * @param {Track} track @param {number} x @param {number} y @param {number} [hint] */
export function locate(track, x, y, hint = -1) {
  const n = track.samples.length;
  let best = null;
  if (hint >= 0) {
    for (let k = -HINT_WINDOW; k <= HINT_WINDOW; k++) {
      const r = onSegment(track, (((hint + k) % n) + n) % n, x, y);
      if (!best || r.d < best.d) best = r;
    }
  }
  if (!best || best.d > track.wallMax + 4) {
    for (let i = 0; i < n; i++) { const r = onSegment(track, i, x, y); if (!best || r.d < best.d) best = r; }
  }
  const b = /** @type {{ i: number, s: number, lateral: number }} */ (best);
  return { i: b.i, s: b.s, lateral: b.lateral };
}

/** Is distance `s` inside a declared figure-8 crossover (ranges are fractions of the length)?
 * @param {Track} track @param {number} s */
export function inCrossover(track, s) {
  if (!track.crossover.length) return false;
  const f = (((s % track.length) + track.length) % track.length) / track.length;
  return track.crossover.some(([a, b]) => f >= a && f <= b);
}

/** Index of the sample at or just before distance `s` (wrapped). @param {Track} track @param {number} s */
export function indexAt(track, s) {
  const S = track.samples, L = track.length, w = ((s % L) + L) % L;
  let lo = 0, hi = S.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S[m].s <= w) lo = m; else hi = m - 1; }
  return lo;
}

/** Inside a crossover, where is this point relative to the *other* branch (the partner range of the
 * same junction; ranges come in pairs 0–1, 2–3…)? Null outside a crossover.
 * @param {Track} track @param {number} x @param {number} y @param {{ i: number }} loc @returns {{ i: number, s: number, lateral: number } | null} */
export function otherLocate(track, x, y, loc) {
  const L = track.length, f = track.samples[loc.i].s / L;
  const z = track.crossover.findIndex(([a, b]) => f >= a && f <= b);
  if (z < 0) return null;
  const [a, b] = track.crossover[z ^ 1];
  let best = null;
  for (let i = indexAt(track, a * L); i <= indexAt(track, b * L); i++) {
    const r = onSegment(track, i, x, y);
    if (!best || r.d < best.d) best = r;
  }
  return best && { i: best.i, s: best.s, lateral: best.lateral };
}

/** @param {Track} track @param {number} x @param {number} y @param {{ i: number }} loc */
export const otherLateral = (track, x, y, loc) => otherLocate(track, x, y, loc)?.lateral ?? null;

/** The surface at this lateral offset. In a figure-8 junction pass the offset from the other branch
 * too (`otherLateral`): the crossing is the union of the two roads, not a paved field. With sample index `i` the road edge
 * follows that sample's width, and a dirt apron beyond it reads "dirt" (off-road factor like grass).
 * @param {Track} track @param {number} lateral @param {number | null} [other] @param {number} [i] @returns {"tarmac" | "grass" | "dirt"} */
export const surfaceAt = (track, lateral, other, i) => {
  const p = i === undefined ? undefined : track.samples[i], hw = p ? p.w / 2 : track.width / 2, edge = hw + KERB;
  if (Math.abs(lateral) <= edge || (other !== null && other !== undefined && Math.abs(other) <= edge)) return "tarmac";
  return p && Math.abs(lateral) <= hw + (lateral > 0 ? p.al : p.ar) ? "dirt" : "grass";
};

/** World point `lateral` left of the centreline at distance `s` (wrapped), heading along the track.
 * @param {Track} track @param {number} s @param {number} lateral */
export function pointAt(track, s, lateral) {
  const S = track.samples, n = S.length, L = track.length;
  const w = ((s % L) + L) % L, lo = indexAt(track, w);
  const a = S[lo], b = S[(lo + 1) % n], sb = lo + 1 === n ? L : b.s;
  const f = (w - a.s) / (sb - a.s || 1);
  const ex = b.x - a.x, ey = b.y - a.y, len = Math.hypot(ex, ey) || 1, ux = ex / len, uy = ey / len;
  return { x: a.x + ex * f - uy * lateral, y: a.y + ey * f + ux * lateral, h: Math.atan2(uy, ux) };
}

/** Do the walls of two far-apart stretches overlap? Declared crossover ranges (fractions of the
 * length) are exempt. @param {Track} track */
export function selfOverlaps(track) {
  const S = track.samples, L = track.length, W = track.wallMax;
  const inX = (/** @type {number} */ s) => track.crossover.some(([a, b]) => s >= a * L && s <= b * L);
  for (let i = 0; i < S.length; i++) {
    for (let j = i + 1; j < S.length; j++) {
      const ds = Math.abs(S[i].s - S[j].s);
      if (Math.min(ds, L - ds) <= 4 * W) continue;
      if (Math.hypot(S[i].x - S[j].x, S[i].y - S[j].y) < 2 * W && !(inX(S[i].s) && inX(S[j].s))) return true;
    }
  }
  return false;
}

/** Linear value of a per-sample field at distance `s` (wrapped; the last sample blends back to the first).
 * @param {Track} track @param {number} s @param {"z" | "bank" | "w"} key */
function fieldAt(track, s, key) {
  const S = track.samples, n = S.length, L = track.length;
  const w = ((s % L) + L) % L, lo = indexAt(track, w), a = S[lo], b = S[(lo + 1) % n];
  const sb = lo + 1 === n ? L : b.s;
  return a[key] + (b[key] - a[key]) * ((w - a.s) / (sb - a.s || 1));
}

/** Road height (m) at distance `s`. @param {Track} track @param {number} s */
export const heightAt = (track, s) => fieldAt(track, s, "z");

/** Full road width (m) at distance `s`. @param {Track} track @param {number} s */
export const widthAt = (track, s) => fieldAt(track, s, "w");

/** Road roll (degrees, + = left side up) at distance `s`. @param {Track} track @param {number} s */
export const bankAt = (track, s) => fieldAt(track, s, "bank");

/** Height of the drawn road surface at `loc` (from `locate`): the centreline height plus the bank roll, which runs out at the
 * kerb edge (half width + KERB) and is flat beyond it. The same surface as screen/track-mesh.js `surf`; karts and things placed on the road use it.
 * @param {Track} track @param {{ s: number, lateral: number }} loc */
export function surfaceZ(track, loc) {
  const edge = widthAt(track, loc.s) / 2 + KERB;
  return heightAt(track, loc.s) + Math.sin((bankAt(track, loc.s) * Math.PI) / 180) * Math.sign(loc.lateral) * Math.min(Math.abs(loc.lateral), edge);
}

/** Gradient dz/ds along the road at `s` (+ = climbing). @param {Track} track @param {number} s */
export function slopeAt(track, s) {
  const S = track.samples, n = S.length, L = track.length, lo = indexAt(track, s), a = S[lo], b = S[(lo + 1) % n];
  const sb = lo + 1 === n ? L : b.s;
  return (b.z - a.z) / (sb - a.s || 1);
}

/** Is `s` in the wrapped span [s0, s0 + len]? @param {Track} track @param {number} s @param {number} s0 @param {number} len */
function within(track, s, s0, len) {
  const L = track.length, d = (((s - s0) % L) + L) % L;
  return d <= len;
}

/** The launch ramp whose span contains `s`, else null. @param {Track} track @param {number} s
 * @returns {{ lift: number, len: number, s0: number } | null} */
export function rampAt(track, s) {
  const r = track.ramps.find((q) => within(track, s, q.s, q.len));
  return r ? { lift: r.lift, len: r.len, s0: r.s } : null;
}

/** Is (s, lateral) on a boost pad (span [s, s + len], ±PAD_HALF around the pad's lateral)? @param {Track} track @param {number} s @param {number} lateral */
export const boostAt = (track, s, lateral) => track.boosts.some((b) => within(track, s, b.s, b.len) && Math.abs(lateral - b.lateral) <= PAD_HALF);

/** Item rows from `s` up to `ahead` m further on (wrapped), nearest first.
 * @param {Track} track @param {number} s @param {number} ahead */
export function itemRowsNear(track, s, ahead) {
  const L = track.length, d = (/** @type {{ s: number }} */ r) => (((r.s - s) % L) + L) % L;
  return track.itemRows.filter((r) => d(r) <= ahead).sort((a, b) => d(a) - d(b));
}
