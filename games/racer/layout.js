// @ts-check
// Track layout tool (docs/31 §4.1): a track written as straights and arcs, turned into a TrackDef. Two straights of the
// design are "free": their lengths are solved so the loop closes exactly. Height, bank and width are keyframes by mark
// or metres (cosine eased); ramps, boosts, item rows and aprons sit at a mark plus an offset. Pure and deterministic.
// Ground plane (x, y), z up; the walk starts at the origin heading +x and turns clockwise (R) or counter-clockwise (L).
// Arc banking is signed by the turn (R +, L -), the sim's "+ = left side up" for a clockwise lap.

const D2R = Math.PI / 180;
/** Points are thinned to one per this many metres of walk (the game spline-interpolates), and a free straight must solve to at least MIN_FREE. */
const SPACING = 7.5, MIN_FREE = 20, BANK_EASE = 12, BANK_SLOPE = 1.4;

/** A straight, or an arc (turn `dir`, sweep `a` degrees, radius `r` m, banked `bank` degrees at most). `mark` names the s at its start.
 * @typedef {{ L: number, mark?: string } | { dir: "L" | "R", a: number, r: number, bank?: number, mark?: string }} Seg */
/** A keyframe: s as a mark name or metres, and the value there. @typedef {[string | number, number]} Key */
/** @typedef {{ s: string | number, ds?: number }} At */
/** @typedef {{ id: string, name: string, time?: "day" | "night", laps?: number, width: number, dressing?: string, look?: string,
 *   segs: Seg[], free: [number, number], z?: Key[], w?: Key[], bank?: Key[],
 *   ramps?: (Omit<import('./track.js').Ramp, "s"> & At)[], boosts?: (Omit<import('./track.js').Boost, "s"> & At)[],
 *   itemRows?: (Omit<import('./track.js').ItemRow, "s"> & At)[], aprons?: (Omit<import('./track.js').Apron, "s"> & At)[] }} LayoutDesign */

/** Walk the segments from the origin; `free` maps a segment index to a length override for a straight.
 * @param {Seg[]} segs @param {Record<number, number>} [free] */
export function walk(segs, free = {}) {
  let x = 0, y = 0, h = 0, s = 0;
  /** @type {{ x: number, y: number, s: number, h: number }[]} */
  const pts = [];
  /** @type {Record<string, number>} */
  const marks = {};
  const push = () => pts.push({ x, y, s, h });
  push();
  segs.forEach((g, i) => {
    if (g.mark) marks[g.mark] = s;
    if ("L" in g) {
      const L = free[i] ?? g.L, n = Math.max(1, Math.round(L / 8));
      for (let k = 0; k < n; k++) { x += Math.cos(h) * L / n; y += Math.sin(h) * L / n; s += L / n; push(); }
    } else {
      const a = Math.abs(g.a) * D2R, arc = a * g.r, n = Math.max(2, Math.round(arc / 5)), sg = g.dir === "R" ? -1 : 1;
      for (let k = 0; k < n; k++) {
        const dh = (sg * a) / n;
        h += dh; x += Math.cos(h - dh / 2) * (arc / n); y += Math.sin(h - dh / 2) * (arc / n); s += arc / n; push();
      }
    }
  });
  return { pts, x, y, h, s, marks };
}

/** The lengths of the two free straights that bring the walk's end back to the origin, as `{ [index]: length }`.
 * @param {Seg[]} segs @param {[number, number]} free */
export function solveFree(segs, free) {
  const [fa, fb] = free;
  for (const i of free) if (!segs[i] || !("L" in segs[i])) throw new Error(`layout: free segment #${i} is not a straight`);
  const turn = walk(segs).h, wrapped = Math.atan2(Math.sin(turn), Math.cos(turn));
  if (Math.abs(wrapped) > 1e-6) throw new Error(`layout: the turns sum to ${(turn / D2R).toFixed(2)}° (a closed loop turns a multiple of 360°)`);
  const base = walk(segs, { [fa]: 0, [fb]: 0 }), hA = walk(segs.slice(0, fa)).h, hB = walk(segs.slice(0, fb)).h;
  // end = base + La (cos hA, sin hA) + Lb (cos hB, sin hB) = 0
  const det = Math.cos(hA) * Math.sin(hB) - Math.sin(hA) * Math.cos(hB);
  if (Math.abs(det) < 1e-6) throw new Error(`layout: free straights #${fa} and #${fb} run parallel, so they cannot close the loop`);
  const La = (-base.x * Math.sin(hB) + base.y * Math.cos(hB)) / det, Lb = (base.x * Math.sin(hA) - base.y * Math.cos(hA)) / det;
  for (const [i, len] of [[fa, La], [fb, Lb]]) {
    if (!(len >= MIN_FREE)) throw new Error(`layout: free straight #${i} solved to ${len.toFixed(1)} m (needs at least ${MIN_FREE} m): adjust the design`);
  }
  return { [fa]: La, [fb]: Lb };
}

/** Cosine ease from 0 to 1 over t in [0, 1]. @param {number} t */
const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, t)));
/** @param {number} v */
const r2 = (v) => Math.round(v * 100) / 100 + 0;

/** @param {LayoutDesign} D @returns {import('./track.js').TrackDef} */
export function turtle(D) {
  const lens = solveFree(D.segs, D.free), W = walk(D.segs, lens);
  /** @param {string | number} k */
  const at = (k) => {
    if (typeof k === "number") return k;
    if (!(k in W.marks)) throw new Error(`${D.id}: no mark "${k}" in the layout`);
    return W.marks[k];
  };
  /** Piecewise keyframes by s, cosine eased, held beyond the ends. @param {Key[] | undefined} keys @param {number} s @param {number} def */
  const prof = (keys, s, def) => {
    if (!keys || !keys.length) return def;
    const K = keys.map(([k, v]) => /** @type {[number, number]} */ ([at(k), v])).sort((a, b) => a[0] - b[0]);
    if (s <= K[0][0]) return K[0][1];
    for (let i = 0; i < K.length - 1; i++) {
      if (s <= K[i + 1][0]) return K[i][1] + (K[i + 1][1] - K[i][1]) * ease((s - K[i][0]) / (K[i + 1][0] - K[i][0] || 1));
    }
    return K[K.length - 1][1];
  };
  // arc banking: one signed target per arc (0 on straights), eased only where the target changes, round the lap seam too
  const lap = W.s;
  /** @type {[number, number, number][]} */
  const arcs = [];
  let acc = 0;
  D.segs.forEach((g, i) => {
    const len = "L" in g ? (lens[i] ?? g.L) : Math.abs(g.a) * D2R * g.r;
    if ("dir" in g && g.bank) arcs.push([acc, acc + len, (g.dir === "R" ? 1 : -1) * g.bank]);
    acc += len;
  });
  /** Ease length (m) for a bank change of `dv` degrees: BANK_EASE, longer for big banks. @param {number} dv */
  const easeLen = (dv) => Math.max(BANK_EASE, (Math.abs(dv) * Math.PI) / (2 * BANK_SLOPE));
  /** @type {Key[]} */
  const bankKeys = [];
  // each arc holds its bank between the end of the change before it and the start of the change after it; a change is either
  // arc -> flat -> arc, or (arcs too close to relax) one eased change whose window reaches into both arcs, never past their middles
  for (const k of [-1, 0, 1]) {
    arcs.forEach(([a0, z0, v1], i) => {
      const [a1, z1, v2] = arcs[(i + 1) % arcs.length], wrap = i + 1 < arcs.length ? 0 : lap, o = k * lap;
      const next = a1 + wrap, gap = next - z0;
      if (gap >= easeLen(v1) + easeLen(v2)) {
        bankKeys.push([z0 + o, v1], [z0 + easeLen(v1) + o, 0], [next - easeLen(v2) + o, 0], [next + o, v2]);
      } else {
        const L = easeLen(v2 - v1), mid1 = (a0 + z0) / 2, mid2 = (next + z1 + wrap) / 2;
        const ws = Math.max(mid1, Math.min((z0 + next) / 2 - L / 2, mid2 - L));
        bankKeys.push([ws + o, v1], [Math.min(mid2, ws + L) + o, v2]);
      }
    });
  }
  /** @param {number} s */
  const arcBank = (s) => (arcs.length ? prof(bankKeys, s, 0) : 0);

  /** @type {typeof W.pts} */
  const pts = [];
  let last = -Infinity;
  for (const p of W.pts.slice(0, -1)) if (p.s - last >= SPACING) { last = p.s; pts.push(p); }
  /** Into [0, lap). @param {number} v */
  const wrap = (v) => { const w = ((v % lap) + lap) % lap; return w >= lap ? 0 : w; };
  /** @template {At} T @param {T[] | undefined} list */
  const place = (list) => (list || []).map(({ ds, ...f }) => ({ ...f, s: wrap(at(f.s) + (ds || 0)) }));

  return {
    id: D.id, name: D.name, time: D.time ?? "day", laps: D.laps ?? 3, width: D.width, dressing: D.dressing ?? "sprint",
    ...(D.look ? { look: D.look } : {}),
    points: pts.map((p) => [r2(p.x), r2(p.y), r2(prof(D.z, p.s, 0)), r2(prof(D.bank, p.s, 0) + arcBank(p.s)), r2(prof(D.w, p.s, D.width))]),
    aprons: place(D.aprons), ramps: place(D.ramps), boosts: place(D.boosts), itemRows: place(D.itemRows), tunnels: [],
  };
}
