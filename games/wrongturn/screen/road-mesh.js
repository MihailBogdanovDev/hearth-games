// @ts-check
// The grey course (docs/41 §8): per leg one group with flat ribbons made from the road samples. Grey surface, white dashes
// down the middle, a 1 m strip along both edges in the road's colour, a low wall, a post every 20 m so speed can be felt, a
// wedge where the road splits and a checked line at the finish. Unlit, one mesh per colour and leg.

import { THREE } from "./three.js";
import { toThree } from "./cam3d.js";
import { pointAt, wallOffset } from "../road.js";
import { ROADS } from "../route.js";
import { SPRINT_LEN } from "../tuning.js";

/** @typedef {import('../road.js').Road} Road */
/** @typedef {import('../route.js').Route} Route */

const SHARED = "#d5d8dd";
const PAINT = { road: "#666b73", white: "#f4f4f0", black: "#16181c", wall: "#444a54", post: "#f4f4f0", wedge: "#ffd23a" };
const EDGE_W = 1, WALL_H = 0.8, DASH = 3, DASH_EVERY = 8, DASH_W = 0.3, POST_EVERY = 20, POST_H = 2, POST_W = 0.3;
const NEAR_FORK = 70;              // m at both ends of a fork road where the inner side has no posts: they would stand in the other road
const WEDGE_LEN = 15, WEDGE_HALF = 1.4;

/** Triangles of one colour. */
function bucket() {
  /** @type {number[]} */ const pos = [];
  /** @type {number[]} */ const idx = [];
  return {
    pos, idx,
    /** Four corners in the sim frame (x, y, height), in order round the quad. @param {number[][]} c */
    quad(...c) {
      const n = pos.length / 3;
      for (const [x, y, z] of c) { const p = toThree(x, y, z); pos.push(p.x, p.y, p.z); }
      idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
    },
    /** An upright box standing on the ground. @param {number} x @param {number} y @param {number} w @param {number} h */
    box(x, y, w, h) {
      const a = [x - w / 2, y - w / 2], b = [x + w / 2, y - w / 2], c = [x + w / 2, y + w / 2], d = [x - w / 2, y + w / 2];
      for (const [p, q] of [[a, b], [b, c], [c, d], [d, a]]) this.quad([...p, 0], [...q, 0], [...q, h], [...p, h]);
      this.quad([...a, h], [...b, h], [...c, h], [...d, h]);
    },
  };
}

/** @param {Route} route */
export function buildCourse(route) {
  /** @type {Map<string, any>} */ const materials = new Map();
  /** @type {any[]} */ const geometries = [];
  const material = (/** @type {string} */ color) => {
    let m = materials.get(color);
    if (!m) { m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false }); materials.set(color, m); }
    return m;
  };
  const legs = route.legs.map((leg, n) => {
    /** @type {Map<string, ReturnType<typeof bucket>>} */ const buckets = new Map();
    const of = (/** @type {string} */ color) => { let b = buckets.get(color); if (!b) buckets.set(color, b = bucket()); return b; };
    if (leg.kind === "fork") {
      for (const [road, side] of /** @type {const} */ ([[/** @type {Road} */ (leg.left), 1], [/** @type {Road} */ (leg.right), -1]])) {
        ribbons(of, road, ROADS[/** @type {import('../route.js').RoadId} */ (road.id)].color, side);
      }
    } else {
      const road = /** @type {Road} */ (leg.road);
      ribbons(of, road, SHARED, 0);
      if (leg.kind === "sprint") finishLine(of, road);
      else wedgeAt(of, road);
    }
    const group = new THREE.Group();
    group.name = `leg${n}`;
    for (const [color, b] of buckets) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setIndex(b.idx);
      geometries.push(geo);
      group.add(new THREE.Mesh(geo, material(color)));
    }
    return group;
  });
  return {
    legs,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials.values()) m.dispose();
    },
  };
}

/** @param {(color: string) => ReturnType<typeof bucket>} of @param {Road} road @param {string} edge
 * @param {1 | -1 | 0} side which road of a fork this is */
function ribbons(of, road, edge, side) {
  const S = road.samples;
  const at = (/** @type {import('../road.js').Sample} */ p, /** @type {number} */ lat, /** @type {number} */ z) => [p.x + p.nx * lat, p.y + p.ny * lat, z];
  for (let i = 0; i + 1 < S.length; i++) {
    const a = S[i], b = S[i + 1];
    of(PAINT.road).quad(at(a, -a.w / 2, 0), at(b, -b.w / 2, 0), at(b, b.w / 2, 0), at(a, a.w / 2, 0));
    for (const k of [1, -1]) {
      of(edge).quad(at(a, k * (a.w / 2 - EDGE_W), 0.03), at(b, k * (b.w / 2 - EDGE_W), 0.03), at(b, k * b.w / 2, 0.03), at(a, k * a.w / 2, 0.03));
      const wa = k * wallOffset(road, i, k), wb = k * wallOffset(road, i + 1, k);
      of(PAINT.wall).quad(at(a, wa, 0), at(b, wb, 0), at(b, wb, WALL_H), at(a, wa, WALL_H));
    }
  }
  const corner = (/** @type {number} */ s, /** @type {number} */ lat) => { const p = pointAt(road, s, lat); return [p.x, p.y, 0.05]; };
  for (let s = 4; s + DASH < road.length; s += DASH_EVERY) {
    of(PAINT.white).quad(corner(s, -DASH_W / 2), corner(s + DASH, -DASH_W / 2), corner(s + DASH, DASH_W / 2), corner(s, DASH_W / 2));
  }
  for (let s = POST_EVERY / 2; s < road.length; s += POST_EVERY) {
    const i = S.findIndex((p) => p.s >= s);
    for (const k of [1, -1]) {
      if (k === -side && (s < NEAR_FORK || s > road.length - NEAR_FORK)) continue;
      const p = pointAt(road, s, k * (wallOffset(road, i, k) + POST_W));
      of(PAINT.post).box(p.x, p.y, POST_W, POST_H);
    }
  }
}

/** A low yellow wedge on the last metres before a fork. @param {(color: string) => ReturnType<typeof bucket>} of @param {Road} road */
function wedgeAt(of, road) {
  const tip = pointAt(road, road.length - WEDGE_LEN, 0), l = pointAt(road, road.length, WEDGE_HALF), r = pointAt(road, road.length, -WEDGE_HALF);
  of(PAINT.wedge).quad([tip.x, tip.y, 0.08], [r.x, r.y, 0.08], [l.x, l.y, 0.08], [tip.x, tip.y, 0.08]);
  for (const [a, b] of [[tip, l], [l, r], [r, tip]]) of(PAINT.wedge).quad([a.x, a.y, 0], [b.x, b.y, 0], [b.x, b.y, 0.5], [a.x, a.y, 0.5]);
}

/** Two rows of black and white squares across the road at the line. @param {(color: string) => ReturnType<typeof bucket>} of @param {Road} road */
function finishLine(of, road) {
  const size = 1.4, half = 7;
  const corner = (/** @type {number} */ s, /** @type {number} */ lat) => { const p = pointAt(road, s, lat); return [p.x, p.y, 0.09]; };
  for (let row = 0; row < 2; row++) for (let i = 0; i < 10; i++) {
    const s = SPRINT_LEN + row * size, lat = -half + i * size;
    of((row + i) % 2 ? PAINT.black : PAINT.white).quad(corner(s, lat), corner(s + size, lat), corner(s + size, lat + size), corner(s, lat + size));
  }
}
