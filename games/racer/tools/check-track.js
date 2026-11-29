// @ts-check
// Layout checker (research §1.3): measures a baked track — lap length, every corner's angle / radius / arc, the ramp
// runouts, item rows, width and height ranges — and asserts the design limits. Usage: node games/racer/tools/check-track.js [id]
import { fileURLToPath } from "node:url";
import { bakeTrack } from "../track.js";
import { trackById, TRACKS_V2 } from "../tracks/index.js";
import { VTOP } from "../kart.js";

export const LIMITS = {
  lapMin: 1000, lapMax: 1350,
  minRadius: 21,            // grip floor 22 m, minus 1 m of measurement slack on the hairpin (intended R22); 19 m is the hard floor
  runout: 45,               // m of road between the landing and the next corner
  rowAfterStart: 150,       // item row 1 at least this far from the line
  rowFromLanding: 40,       // no item row within this of a landing
  maxGrade: 0.085,          // ≤ 8 % (research §1.3) plus spline slack
};
const FLIGHT = VTOP * 0.955;   // lift 0.35 at 30 m/s: ≈ 0.95 s, ≈ 29 m of air
const KAPPA_CORNER = 1 / 200;  // |curvature| above this is a bend
const D2R = 180 / Math.PI;

/** @param {import('../track.js').Track} t */
export function analyze(t) {
  const S = t.samples, n = S.length;
  const head = S.map((p) => Math.atan2(p.ty, p.tx));
  const wrap = (/** @type {number} */ a) => Math.atan2(Math.sin(a), Math.cos(a));
  const ds = (/** @type {number} */ i) => Math.hypot(S[(i + 1) % n].x - S[i].x, S[(i + 1) % n].y - S[i].y);
  const dth = S.map((_, i) => wrap(head[(i + 1) % n] - head[i]));   // signed turn over segment i → i+1 (+ = left)
  /** signed curvature averaged over ±3 segments (≈ ±6 m) */
  const W = 2;
  const kappa = S.map((_, i) => {
    let a = 0, l = 0;
    for (let k = -W; k <= W; k++) { const j = (i + k + n) % n; a += dth[j]; l += ds(j); }
    return a / l;
  });
  /** @type {{ from: number, to: number, sign: number }[]} */
  const runs = [];
  let cur = null;
  for (let i = 0; i < n; i++) {
    const sg = Math.abs(kappa[i]) > KAPPA_CORNER ? Math.sign(kappa[i]) : 0;
    if (sg && cur && cur.sign === sg) cur.to = i;
    else if (sg) { cur = { from: i, to: i, sign: sg }; runs.push(cur); } else cur = null;
  }
  // wrap-around join
  if (runs.length > 1 && runs[0].from === 0 && runs[runs.length - 1].to === n - 1 && runs[0].sign === runs[runs.length - 1].sign) {
    const last = /** @type {any} */ (runs.pop()); runs[0].from = last.from - n;
  }
  const corners = runs.map((r) => {
    let angle = 0, arc = 0, minR = Infinity;
    for (let i = r.from; i <= r.to; i++) {
      const j = (i + n) % n;
      angle += Math.abs(dth[j]); arc += ds(j);
      if (Math.abs(kappa[j]) > 1e-6) minR = Math.min(minR, 1 / Math.abs(kappa[j]));
    }
    const s0 = S[(r.from + n) % n].s;
    return { s: s0, end: s0 + arc, dir: r.sign > 0 ? "L" : "R", angle: angle * D2R, arc, radius: arc / (angle || 1), minRadius: minR, width: S[(Math.round((r.from + r.to) / 2) + n) % n].w };
  }).filter((c) => c.angle >= 8);
  const L = t.length;
  const nextCorner = (/** @type {number} */ s) => {
    let best = Infinity;
    for (const c of corners) best = Math.min(best, (((c.s - s) % L) + L) % L);
    return best;
  };
  const ramps = t.ramps.map((r) => {
    const landing = r.s + FLIGHT, runout = nextCorner(landing);
    return { s: r.s, len: r.len, lift: r.lift, landing, runout };
  });
  const rows = t.itemRows.map((r) => {
    const fromLanding = Math.min(...t.ramps.map((q) => (((r.s - (q.s + FLIGHT)) % L) + L) % L), Infinity);
    return { s: r.s, count: r.count ?? 4, fromLanding };
  });
  const ws = S.map((p) => p.w), zs = S.map((p) => p.z);
  let grade = 0;
  for (let i = 0; i < n; i++) grade = Math.max(grade, Math.abs(S[(i + 1) % n].z - S[i].z) / (ds(i) || 1));
  const minRadius = Math.min(...corners.map((c) => c.minRadius));
  return {
    id: t.id, length: L, corners, minRadius, ramps, rows, widthMin: Math.min(...ws), widthMax: Math.max(...ws),
    zMin: Math.min(...zs), zMax: Math.max(...zs), maxGrade: grade, boosts: t.boosts.length, aprons: t.aprons,
  };
}

/** @param {ReturnType<typeof analyze>} r @returns {string[]} the violated limits (empty = pass) */
export function violations(r) {
  const v = [];
  if (r.length < LIMITS.lapMin || r.length > LIMITS.lapMax) v.push(`lap ${r.length.toFixed(0)} m outside ${LIMITS.lapMin}–${LIMITS.lapMax}`);
  if (r.minRadius < LIMITS.minRadius) v.push(`min corner radius ${r.minRadius.toFixed(1)} m < ${LIMITS.minRadius}`);
  for (const q of r.ramps) if (q.runout < LIMITS.runout) v.push(`ramp at s ${q.s.toFixed(0)}: runout ${q.runout.toFixed(0)} m < ${LIMITS.runout}`);
  for (const q of r.rows) if (q.fromLanding < LIMITS.rowFromLanding) v.push(`item row at s ${q.s.toFixed(0)} only ${q.fromLanding.toFixed(0)} m past a landing`);
  if (r.rows.length && r.rows[0].s < LIMITS.rowAfterStart) v.push(`first item row at s ${r.rows[0].s.toFixed(0)} < ${LIMITS.rowAfterStart}`);
  if (r.maxGrade > LIMITS.maxGrade) v.push(`grade ${(100 * r.maxGrade).toFixed(1)} % > ${100 * LIMITS.maxGrade} %`);
  return v;
}

/** @param {ReturnType<typeof analyze>} r */
export function table(r) {
  const f = (/** @type {number} */ x, /** @type {number} */ d = 0) => x.toFixed(d);
  const lines = [`${r.id}: lap ${f(r.length, 1)} m, width ${f(r.widthMin, 1)}–${f(r.widthMax, 1)} m, height ${f(r.zMin, 1)}..${f(r.zMax, 1)} m, max grade ${f(100 * r.maxGrade, 1)} %, min radius ${f(r.minRadius, 1)} m`,
    "  corner  s0     arc   angle  R(mean) R(min)  width"];
  r.corners.forEach((c, i) => lines.push(`  ${String(i + 1).padStart(2)} ${c.dir}  ${f(c.s).padStart(5)} ${f(c.arc).padStart(6)} ${f(c.angle).padStart(5)}° ${f(c.radius, 1).padStart(7)} ${f(c.minRadius, 1).padStart(6)} ${f(c.width, 1).padStart(6)}`));
  for (const q of r.ramps) lines.push(`  ramp s ${f(q.s)} len ${f(q.len)} lift ${q.lift}: landing ~s ${f(q.landing)}, runout to next corner ${f(q.runout)} m`);
  for (const q of r.rows) lines.push(`  item row s ${f(q.s)} x${q.count}, ${f(q.fromLanding)} m past a landing`);
  for (const a of r.aprons) lines.push(`  apron ${a.side} s ${f(a.s)} len ${f(a.len)} width ${a.width} m`);
  return lines.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ids = process.argv[2] ? [process.argv[2]] : TRACKS_V2.map((t) => t.id);
  let bad = 0;
  for (const id of ids) {
    const def = trackById(id);
    if (!def) { console.error(`unknown track ${id}`); process.exit(1); }
    const r = analyze(bakeTrack(def)), v = violations(r);
    console.log(table(r));
    for (const m of v) console.log(`  FAIL ${m}`);
    bad += v.length;
  }
  process.exit(bad ? 1 : 0);
}
