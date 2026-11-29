// @ts-check
// Procedural track geometry for the 3D renderer's fallback path (docs/29 §7, used while assets/tracks/<id>.glb is
// missing): pure functions turn a baked v2 track into plain vertex arrays — ribbon with height + banking, kerbs,
// walls, viaduct skirts, tunnel roofs, glowing edges, boost pads, ramp wedges, start line, item-box anchors and
// prop placements. No three.js here, so it is unit-tested; track3d.js wraps the arrays in BufferGeometry.
// Sim (x, y, z-up) in, three.js (x, z, −y) out (positions are already converted).

import { KERB, PAD_HALF, WALL_GAP, widthAt, indexAt, locate, pointAt } from "../track.js";

export const WALL_H = 1.2, TUNNEL_H = 6.2, KERB_LIFT = 0.05, SKIRT_PAD = 0.4, RAMP_G = 22, RAMP_SPEED = 30;

/** Palettes as 0xRRGGBB. Night = Arcade Night (navy / aqua / pink / amber), day = sunny low-poly (docs/29 §1). */
export const PALETTES = {
  night: {
    sky: 0x070d22, fog: 0x0a1738, ground: 0x070b1a, road: 0x1a2348, verge: 0x0c2230, skirt: 0x0a1230,
    wallA: 0x1a2656, wallB: 0x141d44, wallTop: 0xff3d8b, kerbA: 0xff3d8b, kerbB: 0xf4efe6,
    edgeL: 0x46e3e8, edgeR: 0xff3d8b, centre: 0xffb43b, padA: 0x46e3e8, padB: 0x0e5a66, rampA: 0xffb43b, rampB: 0x6a4a10, rampSide: 0x2a2f58,
    roof: 0x0b1030, lamp: 0xffd28a, start: 0xf4efe6, startB: 0x10142e, box: 0xff3d8b, dirt: 0x3a3226,
  },
  day: {
    sky: 0x8fd3ff, fog: 0xbfe6ff, ground: 0x7bc950, road: 0x4a5163, verge: 0x7bc950, skirt: 0x9a9486,
    wallA: 0xf4efe6, wallB: 0xe8554a, wallTop: 0xffffff, kerbA: 0xe8554a, kerbB: 0xffffff,
    edgeL: 0xffffff, edgeR: 0xffffff, centre: 0xffd23f, padA: 0xffd23f, padB: 0xe08a1c, rampA: 0xffd23f, rampB: 0xff7a1a, rampSide: 0x8a6a3a,
    roof: 0x6a6a72, lamp: 0xfff2d6, start: 0xffffff, startB: 0x20242c, box: 0xffc23d, dirt: 0xc9a56a,
  },
};

/** @param {number} hex @returns {[number, number, number]} linear-ish sRGB floats 0..1 (three converts vertex colours as sRGB) */
export const rgb = (hex) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];

/** Accumulates triangles. */
export class Mesher {
  constructor() {
    /** @type {number[]} */ this.positions = [];
    /** @type {number[]} */ this.colors = [];
    /** @type {number[]} */ this.indices = [];
  }

  get vertexCount() { return this.positions.length / 3; }

  /** @param {[number, number, number]} p three.js point @param {[number, number, number]} c */
  vertex(p, c) { this.positions.push(p[0], p[1], p[2]); this.colors.push(c[0], c[1], c[2]); return this.vertexCount - 1; }

  /** A quad a→b→c→d, counter-clockwise seen from the side it faces. @param {[number, number, number][]} q @param {[number, number, number]} c */
  quad(q, c) {
    const i = q.map((p) => this.vertex(p, c));
    this.indices.push(i[0], i[1], i[2], i[0], i[2], i[3]);
  }

  /** A strip over `rows` (each a pair [R, L]: right edge then left edge, seen travelling forward); faces up.
   * @param {[[number, number, number], [number, number, number]][]} rows @param {(j: number) => [number, number, number]} colour
   * @param {(j: number) => boolean} [skip] leave the quad between row j and j+1 out */
  strip(rows, colour, skip) {
    const base = this.vertexCount;
    rows.forEach((r, j) => { const c = colour(j); this.vertex(r[0], c); this.vertex(r[1], c); });
    for (let j = 0; j + 1 < rows.length; j++) {
      if (skip && skip(j)) continue;
      const a = base + 2 * j;
      this.indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
}

/** Sample interpolated at distance `s` (wrapped): position, bank (deg), left normal. @param {import('../track.js').Track} track @param {number} s */
export function sampleAt(track, s) {
  const S = track.samples, n = S.length, L = track.length, w = ((s % L) + L) % L, lo = indexAt(track, w);
  const a = S[lo], b = S[(lo + 1) % n], sb = lo + 1 === n ? L : b.s, f = (w - a.s) / (sb - a.s || 1);
  const nx = a.nx + (b.nx - a.nx) * f, ny = a.ny + (b.ny - a.ny) * f, l = Math.hypot(nx, ny) || 1;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, bank: a.bank + (b.bank - a.bank) * f, nx: nx / l, ny: ny / l, s: w, w: a.w + (b.w - a.w) * f };
}

/** A point `lateral` m left of the sample, `lift` above the surface, as a three.js point. The surface rolls with the
 * bank inside the road + kerb and stays flat beyond it.
 * @param {{ x: number, y: number, z: number, bank: number, nx: number, ny: number }} p @param {number} lateral @param {number} edge @param {number} [lift] @returns {[number, number, number]} */
export function surf(p, lateral, edge, lift = 0) {
  const b = (p.bank * Math.PI) / 180, side = Math.sign(lateral), a = Math.abs(lateral), inside = Math.min(a, edge);
  const d = side * (inside * Math.cos(b) + (a - inside)), z = p.z + side * inside * Math.sin(b) + lift;
  return [p.x + p.nx * d, z, -(p.y + p.ny * d)];
}

/** The same point in sim axes (x, y, z-up) for placing things. @param {import('../track.js').Track} track @param {number} s @param {number} lateral @param {number} [lift] */
export function placeAt(track, s, lateral, lift = 0) {
  const p = sampleAt(track, s), q = surf(p, lateral, p.w / 2 + KERB, lift), h = pointAt(track, s, 0).h;
  return { x: q[0], y: -q[2], z: q[1], h };
}

/** Is row distance `s` inside a tunnel? @param {import('../track.js').Track} track @param {number} s */
const inTunnel = (track, s) => track.tunnels.some((t) => s >= t.s && s <= t.s + t.len);

/** Lowest road/deck surface, which the ground sits just beneath. @param {import('../track.js').Track} track */
export function groundLevel(track) {
  let lo = Infinity;
  for (const p of track.samples) lo = Math.min(lo, p.z - Math.abs(Math.sin((p.bank * Math.PI) / 180)) * (p.w / 2 + KERB));
  return (Number.isFinite(lo) ? lo : 0) - SKIRT_PAD;
}

/** Height a ramp wedge rises to: just below the arc a kart launched by it flies. @param {{ len: number, lift: number }} r */
export const rampHeight = (r) => Math.max(0.3, 0.8 * (r.lift * r.len - (RAMP_G * r.len * r.len) / (2 * RAMP_SPEED * RAMP_SPEED)));

/** Boost pads as textured strips (docs/29 §3): inset a little from the pad's width, one 3 m chevron per v unit pointing
 * along the road, so a scrolling texture reads as "go". One mesh per pad: { positions, uvs, indices } (three.js axes).
 * @param {import('../track.js').Track} track @returns {{ positions: number[], uvs: number[], indices: number[] }[]} */
export function padMeshes(track) {
  const half = PAD_HALF - 0.15;
  return track.boosts.map((b) => {
    const n = Math.max(2, Math.round(b.len)), out = { positions: /** @type {number[]} */ ([]), uvs: /** @type {number[]} */ ([]), indices: /** @type {number[]} */ ([]) };
    for (let k = 0; k <= n; k++) {
      const p = sampleAt(track, b.s + (b.len * k) / n), v = (b.len * k) / n / PAD_CHEVRON, edge = p.w / 2 + KERB;
      out.positions.push(...surf(p, b.lateral - half, edge, 0.06), ...surf(p, b.lateral + half, edge, 0.06));
      out.uvs.push(0, v, 1, v);
    }
    for (let j = 0; j < n; j++) { const a = 2 * j; out.indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    return out;
  });
}
export const PAD_CHEVRON = 3; // m of road per chevron

/** Build every piece of the fallback track.
 * @param {import('../track.js').Track} track
 * @returns {{ road: Mesher, deco: Mesher, glow: Mesher, roof: Mesher, groundY: number, night: boolean }} */
export function buildTrackMeshes(track) {
  const night = track.time === "night", C = night ? PALETTES.night : PALETTES.day;
  const road = new Mesher(), deco = new Mesher(), glow = new Mesher(), roof = new Mesher();
  const S = track.samples, N = S.length, gy = groundLevel(track);
  /** Per-sample geometry: half road width, the bank-following edge (road + kerb) and the wall line on a side (+1 left, -1 right). */
  const hwOf = (/** @type {{ w: number }} */ p) => p.w / 2, edgeOf = (/** @type {{ w: number }} */ p) => p.w / 2 + KERB;
  const wallOf = (/** @type {any} */ p, /** @type {number} */ side) => p.w / 2 + (side < 0 ? p.ar : p.al) + WALL_GAP;
  /** A lateral expression a * halfWidth + b of a sample. */
  const L = (/** @type {number} */ a, /** @type {number} */ b) => (/** @type {{ w: number }} */ p) => a * hwOf(p) + b;
  // rows wrap: one extra row repeating sample 0
  const P = Array.from({ length: N + 1 }, (_, i) => S[i % N]);
  const cols = { road: rgb(C.road), skirt: rgb(C.skirt) };
  /** Rows of a lateral band. @param {(p: any) => number} lo @param {(p: any) => number} hi @param {number} lift */
  const band = (lo, hi, lift) => P.map((p) => /** @type {[[number, number, number], [number, number, number]]} */ ([surf(p, lo(p), edgeOf(p), lift), surf(p, hi(p), edgeOf(p), lift)]));

  road.strip(band(L(-1, 0), L(1, 0), 0), () => cols.road);
  // kerbs lie on the road just inside each edge (as in the Blender track): the barrier stands WALL_GAP outside it, no verge
  for (const [lo, hi] of [[L(-1, 0), L(-1, 0.9)], [L(1, -0.9), L(1, 0)]]) deco.strip(band(lo, hi, KERB_LIFT), (j) => rgb(Math.floor(j / 2) % 2 ? C.kerbA : C.kerbB));
  // glowing edge lines + dashed centre line
  glow.strip(band(L(-1, 0.25), L(-1, 0.55), 0.08), () => rgb(C.edgeR));
  glow.strip(band(L(1, -0.55), L(1, -0.25), 0.08), () => rgb(C.edgeL));
  glow.strip(band(() => -0.09, () => 0.09, 0.03), () => rgb(C.centre), (j) => j % 6 >= 3);
  // walls: an inner face and a top, both sides; taller (a tunnel) where the track runs under a roof. deco is double-sided,
  // so only the strip's winding on the flat road matters.
  /** @typedef {[[number, number, number], [number, number, number]]} Row */
  for (const side of [-1, 1]) {
    const hAt = (/** @type {number} */ j) => (inTunnel(track, P[j].s) ? TUNNEL_H : WALL_H);
    const wc = (/** @type {number} */ j) => rgb(Math.floor(j / 4) % 2 ? C.wallA : C.wallB);
    deco.strip(P.map((p, j) => /** @type {Row} */ ([surf(p, side * wallOf(p, side), edgeOf(p), 0), surf(p, side * wallOf(p, side), edgeOf(p), hAt(j))])), wc);
    deco.strip(P.map((p, j) => /** @type {Row} */ ([surf(p, side * (wallOf(p, side) + 0.45), edgeOf(p), hAt(j)), surf(p, side * (wallOf(p, side) - 0.05), edgeOf(p), hAt(j))])), wc);
    glow.strip(P.map((p, j) => /** @type {Row} */ ([surf(p, side * (wallOf(p, side) - 0.05), edgeOf(p), hAt(j) + 0.02), surf(p, side * (wallOf(p, side) - 0.3), edgeOf(p), hAt(j) + 0.02)])), () => rgb(C.wallTop));
    // the deck's outer edge drops to the ground: a viaduct skirt
    deco.strip(P.map((p) => { const e = surf(p, side * (wallOf(p, side) + 0.45), edgeOf(p), -0.02); return /** @type {Row} */ ([[e[0], gy, e[2]], e]); }), () => cols.skirt);
    // a dirt apron (the hairpin cut): dirt between the kerb and the wall, drawn only where this side has one
    if (P.some((p) => (side < 0 ? p.ar : p.al) > 0.5)) {
      for (let j = 0; j < N; j++) {
        const p = P[j], q = P[j + 1];
        if ((side < 0 ? p.ar : p.al) < 0.5 && (side < 0 ? q.ar : q.al) < 0.5) continue;
        const e0 = hwOf(p) + KERB * 0.5, e1 = hwOf(q) + KERB * 0.5;
        const w0 = Math.max(e0 + 0.1, side * 0 + wallOf(p, side) - 0.05), w1 = Math.max(e1 + 0.1, wallOf(q, side) - 0.05);
        deco.quad([surf(p, side * e0, edgeOf(p), 0.03), surf(q, side * e1, edgeOf(q), 0.03), surf(q, side * w1, edgeOf(q), 0.03), surf(p, side * w0, edgeOf(p), 0.03)], rgb(C.dirt));
      }
    }
  }
  // tunnel roofs + lamp strips (their own mesh, so the minimap can hide them)
  for (const t of track.tunnels) {
    const rows = P.filter((p) => p.s >= t.s && p.s <= t.s + t.len);
    if (rows.length < 2) continue;
    roof.strip(rows.map((p) => /** @type {Row} */ ([surf(p, -wallOf(p, -1), edgeOf(p), TUNNEL_H), surf(p, wallOf(p, 1), edgeOf(p), TUNNEL_H)])), () => rgb(C.roof));
    glow.strip(rows.map((p) => /** @type {Row} */ ([surf(p, -0.3, edgeOf(p), TUNNEL_H - 0.08), surf(p, 0.3, edgeOf(p), TUNNEL_H - 0.08)])), (j) => rgb(j % 6 < 3 ? C.lamp : C.centre));
  }
  // boost pads are textured strips of their own (padMeshes), drawn by track3d with a scrolling chevron texture
  // ramp wedges: a sloped top, two sides and a lip, sitting on the road
  for (const r of track.ramps) {
    const n = Math.max(2, Math.round(r.len / 1.5)), top = rampHeight(r), rowsAt = [];
    for (let k = 0; k <= n; k++) rowsAt.push({ p: sampleAt(track, r.s + (r.len * k) / n), h: (top * k) / n });
    glow.strip(rowsAt.map(({ p, h }) => /** @type {[[number, number, number], [number, number, number]]} */ ([surf(p, -hwOf(p), edgeOf(p), h + 0.05), surf(p, hwOf(p), edgeOf(p), h + 0.05)])), (j) => rgb(Math.floor(j / 2) % 2 ? C.rampA : C.rampB));
    for (const side of [-1, 1]) {
      const rows = rowsAt.map(({ p, h }) => /** @type {[[number, number, number], [number, number, number]]} */ ([surf(p, side * hwOf(p), edgeOf(p), 0), surf(p, side * hwOf(p), edgeOf(p), h + 0.05)]));
      deco.strip(side > 0 ? rows.map((q) => /** @type {[any, any]} */ ([q[1], q[0]])) : rows, () => rgb(C.rampSide));
    }
    const last = rowsAt[n];
    const lh = hwOf(last.p), le = edgeOf(last.p);
    deco.quad([surf(last.p, -lh, le, 0), surf(last.p, lh, le, 0), surf(last.p, lh, le, last.h + 0.05), surf(last.p, -lh, le, last.h + 0.05)], rgb(C.rampSide));
  }
  // the start/finish line: a checker across the road at s = 0
  const cells = 12, a = sampleAt(track, 0), b = sampleAt(track, 2.4);
  for (let cx = 0; cx < cells; cx++) for (let cz = 0; cz < 2; cz++) {
    const h0 = hwOf(a), l0 = -h0 + (2 * h0 * cx) / cells, l1 = -h0 + (2 * h0 * (cx + 1)) / cells, pa = cz ? b : a, pb = cz ? sampleAt(track, 4.8) : b, ed = edgeOf(a);
    glow.quad([surf(pa, l0, ed, 0.045), surf(pb, l0, ed, 0.045), surf(pb, l1, ed, 0.045), surf(pa, l1, ed, 0.045)], rgb((cx + cz) % 2 ? C.start : C.startB));
  }
  return { road, deco, glow, roof, groundY: gy, night };
}

/** mulberry32. @param {number} seed */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** @param {string} s */
const hash = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

/** Scenery outside the walls: night = lit city blocks, day = trees. Deterministic per track; never on another stretch of the track.
 * @param {import('../track.js').Track} track @returns {{ x: number, y: number, z: number, w: number, h: number, d: number, rot: number, tone: number }[]} sim ground positions (z = ground level) */
export function propPlacements(track) {
  const R = rng(hash(track.id)), W = track.wallMax, gy = groundLevel(track), out = [], night = track.time === "night";
  const step = night ? 5 : 4;
  for (let i = 0; i < track.samples.length; i += step) {
    const p = track.samples[i];
    for (const side of [-1, 1]) {
      if (R() < 0.18) continue;
      const off = W + 7 + R() * (night ? 26 : 30), x = p.x + p.nx * side * off, y = p.y + p.ny * side * off;
      if (Math.abs(locate(track, x, y).lateral) < W + 5) continue; // too near some stretch of the track
      const w = night ? 7 + R() * 8 : 1.4 + R() * 1.2, h = night ? 10 + R() * 32 : 3 + R() * 3;
      out.push({ x, y, z: gy, w, h, d: night ? 7 + R() * 7 : w, rot: Math.atan2(p.ty, p.tx) + (R() - 0.5) * 0.3, tone: Math.floor(R() * 3) });
    }
  }
  return out;
}

/** Static item-box anchors (a row of five across the road at each itemRow) for when the state carries no box list yet.
 * @param {import('../track.js').Track} track */
export function itemAnchors(track) {
  const out = [];
  for (const r of track.itemRows) for (const l of [-4, -2, 0, 2, 4]) out.push(placeAt(track, r.s, l * (widthAt(track, r.s) / 12), 0));
  return out;
}

