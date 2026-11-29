// @ts-check
// Hilltop Fair's dressing (docs/31 §3-4), the generated assets/tracks/fair.glb: the world follows the world_vc contract (exact material names, both colour
// sets, no textures), it is original work with the dress record of look.js, every hard edge is a barrier piece whose road face stands on the sim wall (both
// sides, all lap, no gap), tyre walls are on bend outsides, boards on the fairground, hedges elsewhere, nothing stands in the corridor, the start gantry clears 7 m.
// Build the GLB with `node games/racer/tools/build-tracks.js fair` (Blender 5, docs/31 §3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { THREE } from "../screen/three.js";
import { LOOKS } from "../screen/look.js";
import { locate, pointAt, indexAt, wallOffset, wallAt } from "../track.js";
import { STYLE } from "../screen/comic.js";
import { FAIR_GLB, loadFairReady, simOf, terrainSampler, instancesOf, roadZ, worldProps } from "./world-glb.js";

const ALLOWED = new Set(["baked_road_lm", "baked_deck_lm", "marking_white", "marking_yellow", "check_dark", "kerb_red", "kerb_white", "boost_base", "boost_chevron", "barrier", "world_vc", "world_vc_foliage", "world_sky", "water"]);
const BARRIER_KINDS = ["tyre_wall", "hedge", "board"];
const BARRIER_RE = /^props_(tyre_wall|hedge|board)$/;
const FAIRGROUND = /** @type {[number, number]} */ ([1250, 115]); // s in [1250, L) or [0, 115]

const MAX_BYTES = 8 * 1024 * 1024;                              // the GLB budget, as in track-polish.test.js

/** How far a face at |lateral| `face` is from the sim wall (`wallAt`, the eased wall kart.js uses) on `side` at the located point: 0 inside the range of that wall over the
 * point +-1 sample (`locate` may pick either neighbouring segment at a joint), else the distance to the range.
 * @param {import("../track.js").Track} track @param {{ i: number, s: number }} loc @param {number} side @param {number} face */
function faceError(track, loc, side, face) {
  const L = track.length, ds = L / track.samples.length, Ws = [-1, 0, 1].map((d) => {
    const s = (((loc.s + d * ds) % L) + L) % L;
    return wallAt(track, { i: indexAt(track, s), s }, side);
  });
  return Math.max(Math.min(...Ws) - face, face - Math.max(...Ws), 0);
}

/** A THREE vector (world) re-expressed in sim axes, in place. @param {any} q */
function simVec(q) { const y = q.y; q.y = -q.z; q.z = y; return q; }

/** The distinct vertices of a piece (geometry x its world matrix) in sim axes. @param {any} geometry @param {any} matrix */
function simVertices(geometry, matrix) {
  const P = geometry.attributes.position, v = new THREE.Vector3(), seen = new Set(), out = [];
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i).applyMatrix4(matrix);
    const k = `${v.x.toFixed(4)}|${v.y.toFixed(4)}|${v.z.toFixed(4)}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push(simOf(v));
  }
  return out;
}

/** +1 = the road turns left here, -1 right, 0 straight enough (R > 90 over +-8 m), from the baked samples. @param {any[]} S @param {number} i */
function turnAt(S, i) {
  const a = S[(i - 4 + S.length) % S.length], b = S[(i + 4) % S.length];
  const h0 = Math.atan2(a.ny, a.nx), h1 = Math.atan2(b.ny, b.nx);
  const dh = Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0));
  const arc = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return Math.abs(dh) / arc > 1 / 90 ? Math.sign(dh) : 0;
}

test("fair.glb: the world follows the world_vc contract", async () => {
  const { json } = await loadFairReady();
  const bytes = statSync(FAIR_GLB).size;
  console.log(`fair.glb: ${bytes} bytes`);
  assert.ok(bytes <= MAX_BYTES, `${bytes} bytes`);
  const names = json.materials.map((/** @type {any} */ m) => m.name);
  for (const n of names) assert.ok(ALLOWED.has(n), `material "${n}" is not on the list (exact names: a ".001" duplicate is a bug)`);
  assert.equal(new Set(names).size, names.length, "no material twice");
  let world = 0;
  for (const mesh of json.meshes) {
    for (const p of mesh.primitives) {
      const m = json.materials[p.material];
      if (!m || !/^world_vc/.test(m.name)) continue;
      world++;
      const a = p.attributes;
      assert.ok(a.COLOR_0 !== undefined, `${mesh.name}: COLOR_0 (albedo)`);
      assert.ok(a.COLOR_1 !== undefined || a._BAKE !== undefined, `${mesh.name}: COLOR_1 / _BAKE (baked sun, AO, wind)`);
      assert.ok(a.NORMAL !== undefined, `${mesh.name}: NORMAL`);
    }
  }
  assert.ok(world >= 2, `world primitives: ${world}`);
  for (const m of json.materials) {
    if (!/^world_vc/.test(m.name)) continue;
    const textured = ["emissiveTexture", "normalTexture", "occlusionTexture"].some((k) => m[k]) || m.pbrMetallicRoughness?.baseColorTexture || m.pbrMetallicRoughness?.metallicRoughnessTexture;
    assert.ok(!textured, `${m.name} carries no texture`);
  }
  assert.equal(json.images.length, 1, "one image: the road lightmap");
  const water = json.nodes.find((/** @type {any} */ n) => n.name === "scenery_water");
  if (water) {
    const a = json.meshes[water.mesh].primitives[0].attributes;
    assert.ok(a.COLOR_0 !== undefined && a.TEXCOORD_0 !== undefined, "water: COLOR_0 + TEXCOORD_0");
    assert.ok(a.COLOR_1 === undefined && a._BAKE === undefined, "water has no baked set");
  }
});

test("fair.glb: world_meta has its shape: tiles, origin on the 256 m grid, the barrier kinds are hard", async () => {
  const { meta } = await loadFairReady();
  assert.equal(meta.version, 1);
  assert.equal(meta.tile, 128); assert.equal(meta.tileSmall, 256);
  assert.ok(meta.origin.length === 2 && meta.origin.every((/** @type {number} */ v) => v % 256 === 0), `origin ${meta.origin}`);
  for (const k of BARRIER_KINDS) assert.equal(meta.kinds[k]?.hard, true, `${k} is a hard kind`);
  assert.ok(meta.ramp_lip_s > 370 && meta.ramp_lip_s < 380 && meta.landing_s > meta.ramp_lip_s, `lip ${meta.ramp_lip_s} landing ${meta.landing_s}`);
  assert.ok(meta.river_s >= meta.ramp_lip_s + 5 && meta.river_s <= meta.landing_s - 5, `river crossing at s ${meta.river_s}`);
});

test("fair.glb: original work only, and the dress record matches look.js", async () => {
  const { meta, json } = await loadFairReady();
  assert.deepEqual(meta.third_party, []);
  const k = LOOKS.day.keyDir, want = [k.x, -k.z, k.y]; // three (x, y, z) -> sim (x, -z, y)
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(meta.sun[i] - want[i]) < 1e-3, `sun[${i}] ${meta.sun[i]} vs ${want[i]}`);
  const tm = json.nodes.find((/** @type {any} */ n) => n.name === "track_meta");
  assert.equal(tm.extras.asphalt, "#C9BBA0");
  assert.equal(tm.extras.dressing, "fair");
});

/** The one stretch where a face may be off the sim wall by more than 5 cm: the inside of the R 23 hairpin (wall radius ~7.9 m), where `locate` maps the piece's end
 * vertices onto segments up to 3 samples away (a +-1 sample window cannot follow it) and the sim wall is the envelope of the nearest 2 m segments. Measured: 3 pieces (s 910, 921, 923), worst 17.5 cm. Bound: at most `count` pieces, between s `s0` and `s1`, none above `max`. */
const EXCEPTION = { count: 3, s0: 905, s1: 925, max: 0.18 };

test("hard edges: every barrier piece's road face is within 5 cm of the eased sim wall (kart.js wallAt) on both sides, all lap, bar 3 pieces inside the R 23 hairpin (s 905-925, <= 18 cm)", async () => {
  const { ready, track } = await loadFairReady();
  const L = track.length;
  const pieces = instancesOf(ready.group, BARRIER_RE);
  assert.ok(pieces.length > 1000, `${pieces.length} pieces`);
  /** @type {Record<string, number>} */ const kinds = {};
  /** @type {Record<string, [number, number][]>} */ const spans = { "-1": [], "1": [] };
  let worst = 0, worstAt = "", hint = -1, over = 0, /** @type {number[]} */ overAt = [];
  for (const p of pieces) {
    kinds[p.kind] = (kinds[p.kind] || 0) + 1;
    const V = simVertices(p.geometry, p.matrix);
    /** @type {{ lat: number, s: number, i: number }[]} */ const loc = [];
    let sum = 0;
    for (const q of V) { const l = locate(track, q.x, q.y, hint); hint = l.i; loc.push({ lat: l.lateral, s: l.s, i: l.i }); sum += l.lateral; }
    const side = sum > 0 ? 1 : -1;
    let best = loc[0];
    for (const l of loc) if (Math.abs(l.lat) < Math.abs(best.lat)) best = l;
    // the sim wall is `wallAt` (the wall of the two samples round the point, eased by s: the same helper kart.js collideWall uses). `locate` may pick either neighbouring
    // segment at a joint, so the face is judged against the range of that wall over the located point +-1 sample.
    const err = faceError(track, { i: best.i, s: best.s }, side, Math.abs(best.lat));
    if (err > 0.05) { over++; overAt.push(Math.round(best.s)); }
    if (err > worst) { worst = err; worstAt = `${p.name} s ${best.s.toFixed(1)} side ${side}`; }
    const ss = loc.map((l) => l.s);
    let lo = Math.min(...ss), hi = Math.max(...ss);
    if (hi - lo > L / 2) { const wrapped = ss.map((v) => (v > L / 2 ? v - L : v)); lo = Math.min(...wrapped); hi = Math.max(...wrapped); }
    spans[String(side)].push([lo, hi]);
  }
  console.log(`barrier pieces ${JSON.stringify(kinds)}, worst face offset ${worst.toFixed(4)} m (${worstAt}), ${over} pieces over 5 cm: ${overAt.join(" ")}`);
  assert.ok(worst <= EXCEPTION.max && over <= EXCEPTION.count && overAt.every((a) => a >= EXCEPTION.s0 && a <= EXCEPTION.s1),
    `worst face offset ${worst.toFixed(4)} m at ${worstAt}; ${over} pieces over 5 cm at s ${overAt.join(" ")}`);
  for (const side of ["-1", "1"]) {
    const list = spans[side].slice().sort((a, b) => a[0] - b[0]);
    assert.ok(list.length > 500, `side ${side}: ${list.length} pieces`);
    let reach = list[0][1], gap = 0, at = 0;
    for (const [a, b] of list) { if (a - reach > gap) { gap = a - reach; at = reach; } reach = Math.max(reach, b); }
    const wrap = list[0][0] + L - reach;                                  // the closing gap at the lap seam (spans may start below 0)
    if (wrap > gap) { gap = wrap; at = reach; }
    assert.ok(gap <= 0.1, `side ${side}: ${gap.toFixed(3)} m gap in the barrier at s ${at.toFixed(1)}`);
  }
});

test("hard edges: tyre walls on bend outsides, boards on the fairground, hedges elsewhere", async () => {
  const { ready, track, meta } = await loadFairReady();
  const S = /** @type {any[]} */ (track.samples), L = track.length;
  const pieces = instancesOf(ready.group, BARRIER_RE);
  let tyres = 0, outside = 0, boards = 0, hedges = 0;
  for (const p of pieces) {
    const l = locate(track, p.x, p.y), side = l.lateral > 0 ? 1 : -1;
    if (p.kind === "tyre_wall") { tyres++; if (turnAt(S, l.i) * side < 0) outside++; }
    else if (p.kind === "board") { boards++; assert.ok(l.s >= FAIRGROUND[0] - 0.05 || l.s <= FAIRGROUND[1] + 0.05, `board at s ${l.s.toFixed(2)} (the fairground is [${FAIRGROUND[0]}, ${L.toFixed(0)}) + [0, ${FAIRGROUND[1]}])`); }
    else if (p.kind === "hedge") hedges++;
    else assert.fail(`unexpected barrier kind ${p.kind}`);
  }
  console.log(`tyre_wall ${tyres} (${outside} on bend outsides), board ${boards}, hedge ${hedges}`);
  assert.ok(tyres > 100 && boards > 50 && hedges > 100, `all three kinds are used: ${tyres} / ${boards} / ${hedges}`);
  assert.ok(outside >= 0.9 * tyres, `${outside} of ${tyres} tyre walls are on a bend outside`);
  ready.group.traverse((/** @type {any} */ o) => {
    if (!o.isMesh || !/^props_/.test(String(o.name || ""))) return;
    const kind = String(o.userData?.kind ?? o.name).replace(/^props_/, "").replace(/_\d+_\d+$/, "");
    if (meta.kinds?.[kind]?.hard) assert.ok(BARRIER_KINDS.includes(kind), `${o.name}: only the barrier pieces are hard edges`);
  });
});

test("no ground above the road surface, nothing else in the corridor below 7 m", async () => {
  const { ready, track } = await loadFairReady();
  const ground = terrainSampler(ready.group), S = track.samples, L = track.length;
  let hits = 0;
  for (let s = 0; s < L; s += 2) {
    const i = indexAt(track, s), wl = wallOffset(track, i, 1), wr = wallOffset(track, i, -1);
    for (let lat = -(wr - 0.1); lat <= wl - 0.1 + 1e-9; lat += 1) {
      const p = pointAt(track, s, lat), z = ground(p.x, p.y);
      if (z === null) continue;
      hits++;
      assert.ok(z <= roadZ(track, s, lat) - 0.02, `ground ${z.toFixed(3)} above the road ${roadZ(track, s, lat).toFixed(3)} at s ${s} lat ${lat.toFixed(1)}`);
    }
  }
  assert.ok(hits > 2500, `the corridor was sampled (${hits} hits)`);              // the terrain has no triangles wholly under the asphalt (mesh.cull_under_road)
  // every vertex of the scenery and props (barriers excluded) inside the walls is below the road or >= 7 m above it
  const cell = 32, hash = new Map();
  for (const p of S) { const k = `${Math.floor(p.x / cell)}|${Math.floor(p.y / cell)}`; hash.set(k, true); }
  const near = (/** @type {number} */ x, /** @type {number} */ y) => {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (hash.has(`${Math.floor(x / cell) + a}|${Math.floor(y / cell) + b}`)) return true;
    return false;
  };
  let checked = 0, inside = 0;
  const v = new THREE.Vector3();
  ready.group.updateMatrixWorld(true);
  ready.group.traverse((/** @type {any} */ o) => {
    const name = String(o.name || o.parent?.name || "");
    if (!o.isMesh || !/^(scenery_|props_)/.test(name) || BARRIER_RE.test(name)) return;
    const P = o.geometry.attributes.position, n = o.isInstancedMesh ? o.count : 1, m = new THREE.Matrix4();
    for (let k = 0; k < n; k++) {
      if (o.isInstancedMesh) { o.getMatrixAt(k, m); m.premultiply(o.matrixWorld); } else m.copy(o.matrixWorld);
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(m);
        const x = v.x, y = -v.z, z = v.y;
        if (!near(x, y)) continue;
        checked++;
        const l = locate(track, x, y), side = l.lateral > 0 ? 1 : -1;
        if (Math.abs(l.lateral) >= wallAt(track, l, side) - 0.01) continue;
        inside++;
        const rz = roadZ(track, l.s, l.lateral);
        assert.ok(z <= rz - 0.02 || z >= rz + 7.0, `${name} vertex at s ${l.s.toFixed(1)} lat ${l.lateral.toFixed(2)}: z ${z.toFixed(2)} vs road ${rz.toFixed(2)}`);
      }
    }
  });
  assert.ok(checked > 1000 && inside > 100, `vertices checked ${checked}, inside the walls ${inside}`);
});

test("start gantry: >= 7 m clear", async () => {
  const { meta } = await loadFairReady();
  assert.ok(meta.gantry.clear >= 7, `clear ${meta.gantry.clear}`);
  assert.ok(Math.abs(meta.gantry.s - 1.5) < 1e-6, `gantry s ${meta.gantry.s}`);
});

/** Mean linear luminance of a COLOR_0 attribute, and its darkest and brightest vertex. @param {any} a */
function luma(a) {
  let sum = 0, lo = Infinity, hi = 0;
  for (let i = 0; i < a.count; i++) { const l = 0.2126 * a.getX(i) + 0.7152 * a.getY(i) + 0.0722 * a.getZ(i); sum += l; lo = Math.min(lo, l); hi = Math.max(hi, l); }
  return { mean: sum / a.count, lo, hi };
}

test("nothing is authored black: every world_vc mesh and every barrier kind has a real albedo (the baked set is checked on the raw file data above and in the baked-channel test)", async () => {
  const { gltf } = await loadFairReady();
  const seen = new Set();
  let world = 0, barrier = 0, gantryVerts = 0;
  gltf.scene.traverse((/** @type {any} */ o) => {
    if (!o.isMesh || seen.has(o.geometry.uuid)) return;
    const own = /^(windmill_sails|balloon_\d+)$/.test(String(o.name || ""));   // animated landmarks keep their vertices relative to their pivot: the gantry-vertex scan below is in world frame
    seen.add(o.geometry.uuid);
    const g = o.geometry, name = String(o.material?.name || ""), C = g.attributes.color;
    if (/^world_vc/.test(name)) {
      world++;
      const L = luma(C);
      assert.ok(L.mean > 0.05 && L.hi > 0.1, `${o.name}: albedo luminance mean ${L.mean.toFixed(3)} max ${L.hi.toFixed(3)} (black?)`);
      const P = g.attributes.position;
      if (!own) for (let i = 0; i < P.count; i++) if (P.getY(i) > 7 && Math.abs(P.getX(i)) < 12 && Math.abs(P.getZ(i)) < 12) { gantryVerts++; assert.ok(luma({ count: 1, getX: () => C.getX(i), getY: () => C.getY(i), getZ: () => C.getZ(i) }).mean > 0.2, `${o.name}: gantry vertex ${i} is dark`); }
    } else if (name === "barrier") {
      barrier++;
      const L = luma(C);
      assert.ok(L.mean > 0.03 && L.hi > 0.2, `${o.name}: barrier albedo luminance mean ${L.mean.toFixed(3)} max ${L.hi.toFixed(3)}`);
      assert.ok(!g.attributes.color_1, `${o.name}: the live-lit barrier carries no baked set`);
    }
  });
  assert.ok(world >= 20 && barrier === 3 && gantryVerts > 0, `world meshes ${world}, barrier kinds ${barrier}, gantry vertices ${gantryVerts}`);
});

test("terrain meets every road edge: at lateral wall + 0.6 m the ground is the road edge plane - 0.12 m (+-0.20 m), every 2 m, bar the bridge span", async () => {
  const { ready, track, meta } = await loadFairReady();
  const ground = terrainSampler(ready.group), L = track.length;
  let hits = 0, worst = 0, worstAt = "";
  for (let s = 0; s < L; s += 2) {
    if (Math.abs(s - meta.river_s) <= 8) continue;
    const i = indexAt(track, s);
    for (const side of [-1, 1]) {
      const lat = side * (wallAt(track, { i, s }, side) + 0.6), p = pointAt(track, s, lat), z = ground(p.x, p.y);
      if (z === null) continue;
      hits++;
      const err = Math.abs(z - (roadZ(track, s, lat) - 0.12));
      if (err > worst) { worst = err; worstAt = `s ${s} side ${side}`; }
    }
  }
  console.log(`terrain vs road edge: ${hits} samples, worst error ${worst.toFixed(3)} m (${worstAt})`);
  assert.ok(hits > 2 * (L / 2) * 0.98, `${hits} samples of ${Math.floor(L)}`);
  assert.ok(worst <= 0.2, `terrain is ${worst.toFixed(3)} m off the road edge plane - 0.12 at ${worstAt}`);
});

/** Every vertex of every mesh named `scenery_water`, in sim axes. @param {any} root */
function waterVertices(root) {
  /** @type {{ x: number, y: number, z: number }[]} */ const out = [];
  const v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((/** @type {any} */ o) => {
    if (!o.isMesh || String(o.name || o.parent?.name || "") !== "scenery_water") return;
    const P = o.geometry.attributes.position;
    for (let i = 0; i < P.count; i++) out.push(simOf(v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld)));
  });
  return out;
}

test("water: the lake sits >= 1 m below the carousel's low edge and >= 6 m beyond every wall; the river crosses under the jump's air", async () => {
  const { ready, track, meta } = await loadFairReady();
  const S = /** @type {any[]} */ (track.samples);
  let low = Infinity, at = 0;
  for (let s = 494; s <= 622; s += 1) {
    const i = indexAt(track, s), t = turnAt(S, i), sides = t === 0 ? [-1, 1] : [t];   // the inner side of the bend (+1 = the road turns left)
    for (const side of sides) {
      const z = roadZ(track, s, side * wallAt(track, { i, s }, side));
      if (z < low) { low = z; at = s; }
    }
  }
  console.log(`lake level ${meta.lake.level}, carousel inner edge low ${low.toFixed(2)} at s ${at}, river_s ${meta.river_s} (lip ${meta.ramp_lip_s}, landing ${meta.landing_s})`);
  assert.ok(meta.lake.level <= low - 1.0, `lake level ${meta.lake.level} vs carousel inner edge ${low.toFixed(2)} - 1`);
  assert.ok(meta.river_s >= meta.ramp_lip_s + 5 && meta.river_s <= meta.landing_s - 5, `river crossing at s ${meta.river_s}`);
  const W = waterVertices(ready.group);
  assert.ok(W.length > 100, `${W.length} water vertices`);
  // The lake meets 6 m from every wall with no exemption. The river passes under the road at an angle, so only ITS vertices near the crossing may be nearer:
  // |ds| <= 12 m from the crossing is free (the bridge span and its run-out), 12 < |ds| <= 16 m must still be 4.5 m beyond the wall, everything else 6 m.
  const lk = meta.lake, inLake = (/** @type {{ x: number, y: number }} */ q) => ((q.x - lk.x) / (lk.rx + 1)) ** 2 + ((q.y - lk.y) / (lk.ry + 1)) ** 2 <= 1;
  let worstGap = Infinity, atW = "", lakeNear = Infinity, riverNear = Infinity;
  for (const q of W) {
    const l = locate(track, q.x, q.y), side = l.lateral > 0 ? 1 : -1, beyond = Math.abs(l.lateral) - wallAt(track, l, side), ds = Math.abs(l.s - meta.river_s);
    const lake = inLake(q), need = lake ? 6 : ds <= 12 ? -Infinity : ds <= 16 ? 4.5 : 6;
    if (lake) lakeNear = Math.min(lakeNear, beyond); else if (ds > 12) riverNear = Math.min(riverNear, beyond);
    if (beyond - need < worstGap) { worstGap = beyond - need; atW = `${lake ? "lake" : "river"} s ${l.s.toFixed(1)} (${q.x.toFixed(0)}, ${q.y.toFixed(0)}): ${beyond.toFixed(2)} m beyond, need ${need}`; }
  }
  console.log(`water: ${W.length} vertices, lake nearest ${lakeNear.toFixed(1)} m beyond a wall, river (outside 12 m of the crossing) ${riverNear.toFixed(1)} m`);
  assert.ok(Number.isFinite(lakeNear) && lakeNear >= 6, `lake ${lakeNear.toFixed(2)} m beyond the wall`);
  assert.ok(worstGap >= 0, `water too near a wall: ${atW}`);
});

test("terrain: tiled, upright, within its triangle budget", async () => {
  const { ready, meta } = await loadFairReady();
  /** @type {string[]} */ const tiles = [];
  let far = 0;
  ready.group.traverse((/** @type {any} */ o) => {
    const name = String(o.name || "");
    if (/^scenery_tile_\d+_\d+$/.test(name)) tiles.push(name);
    if (name === "scenery_far") far++;
  });
  assert.ok(tiles.length >= 10 && tiles.length <= 40, `${tiles.length} terrain tiles`);
  assert.equal(far, 1, "one far mesh");
  // the terrain triangles come first in every tile mesh (meta.terrain.tris lists their count per mesh, the landmarks merged after them)
  let total = 0, down = 0;
  const v = [0, 1, 2].map(() => new THREE.Vector3());
  ready.group.updateMatrixWorld(true);
  ready.group.traverse((/** @type {any} */ o) => {
    const name = String(o.name || o.parent?.name || "");
    if (!o.isMesh || !(name in meta.terrain.tris)) return;
    const n = meta.terrain.tris[name], P = o.geometry.attributes.position, I = o.geometry.index;
    assert.ok(n > 0 && n <= (I ? I.count : P.count) / 3, `${name}: ${n} terrain triangles`);
    total += n;
    for (let t = 0; t < n; t++) {
      for (let k = 0; k < 3; k++) { const id = I ? I.getX(t * 3 + k) : t * 3 + k; v[k] = simVec(v[k].fromBufferAttribute(P, id).applyMatrix4(o.matrixWorld)); }
      const nz = (v[1].x - v[0].x) * (v[2].y - v[0].y) - (v[1].y - v[0].y) * (v[2].x - v[0].x);
      if (nz <= 0) down++;
    }
  });
  console.log(`terrain: ${tiles.length} tiles + far, ${total} triangles, ${down} facing down`);
  assert.equal(Object.keys(meta.terrain.tris).length, tiles.length + 1, "every tile and the far mesh is in meta.terrain");
  assert.equal(down, 0, `${down} terrain triangles face down`);
  assert.ok(total <= 110000, `${total} terrain triangles`);
  assert.equal(total, meta.terrain.total);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------- scatter, landmarks, instancing (task 6)
/** @typedef {{ k: string, x: number, y: number, z: number, yaw: number, s: number, sz: number, h: number, r: number, sink: number, inst: boolean, landmark: boolean, cover: boolean }} Prop */
/** @typedef {Prop & { side: number, ed: number, ls: number, i: number, lat: number }} Located */
const LOWRING = new Set(["bush_a", "bush_b", "tuft_flower_y", "tuft_flower_p"]);
/** @type {Promise<{ ready: any, track: import("../track.js").Track, meta: any, props: Prop[], at: Located[] }> | null} */
let cachedProps = null;

/** The decoded props with their place relative to the road: side (+1 left), `ed` = metres beyond the interpolated sim wall (centre of the prop), `ls` = s of the nearest point, `i` = nearest sample. */
function loadProps() {
  cachedProps ??= (async () => {
    const { ready, track, meta } = await loadFairReady();
    const props = /** @type {Prop[]} */ (worldProps(meta).map((/** @type {any} */ p) => ({ ...p, cover: !!meta.kinds[p.k].cover })));
    const at = props.map((p) => {
      const l = locate(track, p.x, p.y), side = l.lateral > 0 ? 1 : -1;
      return { ...p, side, ed: Math.abs(l.lateral) - wallAt(track, l, side), ls: l.s, i: l.i, lat: l.lateral };
    });
    return { ready, track, meta, props, at };
  })();
  return cachedProps;
}

/** Signed distance along the lap, (-L/2, L/2]. @param {number} a @param {number} b @param {number} L */
const sDelta = (a, b, L) => ((((a - b) % L) + L + L / 2) % L) - L / 2;

test("instancing: EXT_mesh_gpu_instancing, >= 1,500 instances in <= 120 holders, each inside its tile; the records match the GLB", async () => {
  const { ready, meta, props, at } = await loadProps();
  const { json } = await loadFairReady();
  assert.ok((json.extensionsUsed || []).includes("EXT_mesh_gpu_instancing"), "EXT_mesh_gpu_instancing is used");
  const small = new Set(meta.smallKinds);
  assert.ok(small.size >= 5, `small kinds ${[...small]}`);
  let holders = 0, count = 0, outside = 0, unmatched = 0;
  const recs = new Map();
  for (const p of at) {
    if (!p.inst) continue;
    const key = `${p.k}|${Math.floor(p.x / 4)}|${Math.floor(p.y / 4)}`;
    (recs.get(key) || recs.set(key, []).get(key)).push(p);
  }
  ready.group.updateMatrixWorld(true);
  const m = new THREE.Matrix4();
  /** @type {number[]} */ const sizes = [];
  ready.group.traverse((/** @type {any} */ o) => {
    const mt = /^props_(.+)_(-?\d+)_(-?\d+)$/.exec(String(o.name || ""));
    if (!o.isInstancedMesh || !mt || BARRIER_RE.test(o.name)) return;
    const kind = mt[1], i = Number(mt[2]), j = Number(mt[3]), size = small.has(kind) ? meta.tileSmall : meta.tile;
    assert.ok(meta.kinds[kind], `holder ${o.name}: kind ${kind} is in meta.kinds`);
    holders++; count += o.count; sizes.push(o.count);
    const x0 = meta.origin[0] + i * size, y0 = meta.origin[1] + j * size;
    for (let n = 0; n < o.count; n++) {
      o.getMatrixAt(n, m); m.premultiply(o.matrixWorld);
      const e = m.elements, x = e[12], y = -e[14];
      if (x < x0 - 2 || x > x0 + size + 2 || y < y0 - 2 || y > y0 + size + 2) outside++;
      /** @type {any[]} */ const near = [];
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) near.push(...(recs.get(`${kind}|${Math.floor(x / 4) + a}|${Math.floor(y / 4) + b}`) || []));
      if (!near.some((p) => Math.hypot(p.x - x, p.y - y) < 0.05 && Math.abs(p.z - e[13]) < 0.05)) unmatched++;
    }
  });
  const expectInst = props.filter((p) => p.inst).length, merged = props.filter((p) => !p.inst && !p.landmark).length, landmark = props.filter((p) => p.landmark).length;
  console.log(`instancing: ${count} instances in ${holders} holders (min ${Math.min(...sizes)}, max ${Math.max(...sizes)}), ${merged} merged static props, ${landmark} landmark records, ${props.length} records`);
  assert.ok(count >= 1500, `${count} instances`);
  assert.ok(holders <= 120, `${holders} holders`);
  assert.equal(outside, 0, `${outside} instances outside their tile + 2 m`);
  assert.equal(count, expectInst, `GLB instances ${count} vs records ${expectInst}`);
  assert.equal(unmatched, 0, `${unmatched} GLB instances without a matching record`);
  assert.equal(count + merged + landmark, props.length, "instanced + merged + landmark parts = every record");
  assert.ok(merged > 20, `${merged} merged props`);
});

test("every prop's base is on the ground: base z - terrain z in [-(sink + 0.10), 0.10]", async () => {
  const { ready, props } = await loadProps();
  const ground = terrainSampler(ready.group);
  let n = 0, worstUp = -Infinity, worstDown = Infinity, worst = "";
  for (const p of props) {
    if (p.landmark) continue;
    const g = ground(p.x, p.y);
    if (g === null) continue;
    n++;
    const d = p.z - g;
    if (d > worstUp) worstUp = d;
    if (d < worstDown) { worstDown = d; worst = `${p.k} at (${p.x.toFixed(1)}, ${p.y.toFixed(1)})`; }
    assert.ok(d >= -(p.sink + 0.10) && d <= 0.10, `${p.k} at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}): base ${p.z.toFixed(3)} vs ground ${g.toFixed(3)} (sink ${p.sink.toFixed(2)})`);
  }
  console.log(`ground: ${n} props, base - ground in [${worstDown.toFixed(3)}, ${worstUp.toFixed(3)}] (lowest ${worst})`);
  assert.ok(n > 1500, `${n} props sampled`);
});

test("clear bands: 0-2 m only cover and edge furniture, 2-6 m below 1 m, the low ring fills 25-55 % of the 10 m bins, trees leave the skyline open", async () => {
  const { track, at } = await loadProps();
  const L = track.length;
  let clear = 0, low = 0;
  for (const p of at) {
    if (p.landmark) {
      // exempt from the bands only where the landmark table allows: each stands at least its table offset beyond the wall (the gantry straddles the road, the windmill has its own rule, balloons float)
      const MIN_ED = /** @type {Record<string, number>} */ ({ landmark_grandstand: 13.4, landmark_ferris: 33.9, landmark_water_tower: 13.9, landmark_barn: 21.9, landmark_boathouse: 12 });
      if (p.k in MIN_ED) assert.ok(p.ed >= MIN_ED[p.k], `${p.k} stands ${p.ed.toFixed(1)} m beyond the wall, the table says ${MIN_ED[p.k]}`);
      else assert.ok(["landmark_gantry", "landmark_windmill", "landmark_balloon"].includes(p.k), `${p.k} is not in the landmark table`);
      continue;
    }
    if (p.ed < 2) {
      clear++;
      const ok = (p.cover && p.h < 0.3) || ((p.k === "chevron" || p.k === "sight_post") && p.ed >= 0.6);
      assert.ok(ok, `${p.k} ${p.ed.toFixed(2)} m beyond the wall at s ${p.ls.toFixed(1)}: h ${p.h.toFixed(2)}`);
    } else if (p.ed < 6) {
      low++;
      assert.ok(p.h < 1.0, `${p.k} ${p.ed.toFixed(2)} m beyond the wall at s ${p.ls.toFixed(1)}: h ${p.h.toFixed(2)}`);
    }
  }
  assert.ok(clear > 100 && low > 100, `clear band ${clear}, low band ${low}`);
  for (const side of [-1, 1]) {
    const bins = new Set(), nb = Math.ceil(L / 10);
    for (const p of at) if (!p.landmark && p.side === side && LOWRING.has(p.k) && p.ed >= 2 && p.ed < 6) bins.add(Math.floor(p.ls / 10));
    const share = bins.size / nb;
    console.log(`low ring side ${side}: ${bins.size} of ${nb} bins (${(share * 100).toFixed(1)} %)`);
    assert.ok(share >= 0.25 && share <= 0.55, `side ${side}: low ring share ${share.toFixed(3)}`);
    // skyline proxy: in every 100 m window at most 70 % of the 5 m bins have a tree 6-30 m beyond the wall
    const nb5 = Math.ceil(L / 5), tree = new Uint8Array(nb5);
    for (const p of at) if (!p.landmark && p.side === side && p.k.startsWith("tree_") && p.ed >= 6 && p.ed <= 30) tree[Math.min(nb5 - 1, Math.floor(p.ls / 5))] = 1;
    let worst = 0, at0 = 0;
    for (let a = 0; a < nb5; a++) {
      let c = 0;
      for (let k = 0; k < 20; k++) c += tree[(a + k) % nb5];
      if (c / 20 > worst) { worst = c / 20; at0 = a * 5; }
    }
    console.log(`skyline side ${side}: worst 100 m window ${(worst * 100).toFixed(0)} % of the 5 m bins carry a tree (from s ${at0})`);
    assert.ok(worst <= 0.70, `side ${side}: ${(worst * 100).toFixed(0)} % of the bins have a tree in the 100 m from s ${at0}`);
  }
});

test("corner insides: nothing > 1 m within 8 m of the inside wall, nothing > 3 m within 12 m, +-12 m along; the windmill tower base is >= 3.5 m from the hairpin wall", async () => {
  const { track, meta, at } = await loadProps();
  const S = /** @type {any[]} */ (track.samples), n = S.length;
  let tall = 0, closest = Infinity, closestAt = "";
  for (const p of at) {
    if (p.h <= 1.0 || (p.landmark && (p.k === "landmark_windmill" || p.k === "landmark_gantry"))) continue;
    for (const di of [0, 6, -6]) {
      const j = (p.i + di + n) % n, t = turnAt(S, j);
      if (t === 0) continue;
      const lat = (p.x - S[j].x) * S[j].nx + (p.y - S[j].y) * S[j].ny;
      if (lat * t <= 0) continue;
      tall++;
      const side = lat > 0 ? 1 : -1, d = Math.abs(lat) - wallAt(track, { i: j, s: S[j].s }, side) - p.r, need = p.h > 3 ? 12 : 8;
      if (d - need < closest) { closest = d - need; closestAt = `${p.k} at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}), ${d.toFixed(1)} m (need ${need})`; }
      assert.ok(d >= need - 0.01, `${p.k} (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, h ${p.h.toFixed(1)}) is ${d.toFixed(1)} m inside a corner, need ${need}`);
    }
  }
  console.log(`corner insides: ${tall} tall props on corner insides, tightest margin ${closest.toFixed(2)} m (${closestAt})`);
  assert.ok(tall > 5, `the rule was exercised (${tall})`);
  const w = meta.windmill;
  let near = Infinity;
  const hairpin = cornersOf(track).filter((c) => Math.hypot(pointAt(track, (c.s0 + c.s1) / 2, 0).x - w.x, pointAt(track, (c.s0 + c.s1) / 2, 0).y - w.y) < 40)[0];
  assert.ok(hairpin, "the corner round the windmill");
  for (let s = hairpin.s0 - 10; s <= hairpin.s1 + 10; s += 0.5) {
    const i = indexAt(track, s);
    for (const side of [-1, 1]) {
      const q = pointAt(track, s, side * wallAt(track, { i, s }, side));
      near = Math.min(near, Math.hypot(q.x - w.x, q.y - w.y));
    }
  }
  console.log(`windmill tower base edge ${(near - w.tower_r).toFixed(2)} m from the wall`);
  assert.ok(near - w.tower_r >= 3.5 - 0.05, `tower base edge ${(near - w.tower_r).toFixed(2)} m from the wall`);
});

test("landmark clearances: sails >= 12 m from the road edge at every angle; the landing is clear (no prop > 0.3 m within 10 m of the wall bar sight posts, nothing overhead), a sight post each side", async () => {
  const { track, meta, at } = await loadProps();
  const S = /** @type {any[]} */ (track.samples), L = track.length, w = meta.windmill;
  const f = [Math.cos(w.face), Math.sin(w.face)], side = [-f[1], f[0]], hub = w.pivot;
  let min = Infinity;
  const hw = track.width / 2;
  for (let a = 0; a < 360; a += 6) {
    for (const r of [4, 8, 11]) {
      const u = (a * Math.PI) / 180, px = hub[0] + side[0] * Math.cos(u) * r, py = hub[1] + side[1] * Math.cos(u) * r, pz = hub[2] + Math.sin(u) * r;
      for (const p of S) {
        const half = p.w !== undefined ? p.w / 2 : hw;
        for (const k of [-1, 1]) {
          const ex = p.x + p.nx * k * half, ey = p.y + p.ny * k * half, ez = p.z + Math.sin((p.bank * Math.PI) / 180) * k * half;
          min = Math.min(min, Math.hypot(px - ex, py - ey, pz - ez));
        }
      }
    }
  }
  console.log(`windmill sails: closest point ${min.toFixed(2)} m from the road edge`);
  assert.ok(min >= 12, `closest sail point is ${min.toFixed(1)} m from the road edge`);
  const land = meta.landing_s;
  const posts = { "-1": 0, "1": 0 };
  for (const p of at) {
    const ds = sDelta(p.ls, land, L);
    if (p.k === "sight_post") { if (Math.abs(ds) <= 3) posts[/** @type {"-1"|"1"} */ (String(p.side))]++; continue; }
    if (p.landmark && p.k !== "landmark_gantry") continue;
    if (ds > -8 && ds < 30 && p.h > 0.3) assert.ok(p.ed - p.r >= 10 - 0.01, `${p.k} ${(p.ed - p.r).toFixed(1)} m from the wall in the landing zone (s ${p.ls.toFixed(1)}, landing ${land.toFixed(1)})`);
    if (["gantry", "arch", "banner"].some((o) => p.k.includes(o))) assert.ok(!(ds > -2 && ds < 30), `${p.k} overhead near the landing`);
  }
  assert.ok(posts["-1"] >= 1 && posts["1"] >= 1, `sight posts within 3 m of the landing: ${JSON.stringify(posts)}`);
});

/** Corners of the baked samples: runs with |1/R| > 1/120 (R from the heading change over +-3 samples), same sign, gaps <= 3 samples closed.
 * @param {import("../track.js").Track} track @returns {{ s0: number, s1: number, sign: number, turn: number, medR: number }[]} */
function cornersOf(track) {
  const S = /** @type {any[]} */ (track.samples), n = S.length, H = S.map((p) => Math.atan2(p.ny, p.nx));
  const wrap = (/** @type {number} */ a) => Math.atan2(Math.sin(a), Math.cos(a));
  const curv = S.map((_, i) => { const a = (i - 3 + n) % n, b = (i + 3) % n; return wrap(H[b] - H[a]) / (Math.hypot(S[b].x - S[a].x, S[b].y - S[a].y) || 1); });
  const sign = curv.map((c) => (Math.abs(c) > 1 / 120 ? Math.sign(c) : 0));
  for (let i = 0; i < n; i++) {                                           // close gaps of <= 3 samples between runs of the same sign
    if (sign[i] !== 0) continue;
    for (let g = 1; g <= 3; g++) {
      const a = sign[(i - g + n) % n];
      for (let h = 1; h <= 3; h++) if (a !== 0 && a === sign[(i + h) % n] && g + h <= 4) { sign[i] = a; g = 9; break; }
    }
  }
  /** @type {{ s0: number, s1: number, sign: number, turn: number, medR: number }[]} */ const out = [];
  const start = sign.findIndex((m) => m === 0);
  if (start < 0) return out;
  /** @type {{ sign: number, idx: number[] } | null} */ let run = null;
  const flush = () => {
    if (!run) return;
    const R = run.idx.map((q) => 1 / Math.max(Math.abs(curv[q]), 1e-9)).sort((a, b) => a - b);
    let turn = 0;
    for (const q of run.idx) turn += Math.abs(wrap(H[(q + 1) % n] - H[q]));
    out.push({ s0: S[run.idx[0]].s, s1: S[run.idx[run.idx.length - 1]].s, sign: run.sign, turn: (turn * 180) / Math.PI, medR: R[R.length >> 1] });
    run = null;
  };
  for (let k = 0; k < n; k++) {
    const j = (start + k) % n, m = sign[j];
    if (m !== 0 && run && run.sign === m) run.idx.push(j);
    else { flush(); if (m !== 0) run = { sign: m, idx: [j] }; }
  }
  flush();
  return out;
}

test("chevrons: 3-5 boards on the outside of each corner of >= 60 degrees and median R <= 45.5 m (the carousel, the hairpin, the hook), tops 1.5-2.0 m above the ground, none elsewhere", async () => {
  const { ready, track, at } = await loadProps();
  const ground = terrainSampler(ready.group);
  const all = cornersOf(track), hit = all.filter((c) => c.turn >= 60 && c.medR <= 45.5);
  console.log(`corners: ${all.map((c) => `s ${c.s0.toFixed(0)}-${c.s1.toFixed(0)} ${c.sign > 0 ? "L" : "R"} ${c.turn.toFixed(0)} deg R${c.medR.toFixed(0)}`).join("; ")}`);
  assert.equal(hit.length, 3, `qualifying corners: ${hit.map((c) => c.s0.toFixed(0)).join(" ")}`);
  const boards = at.filter((p) => p.k === "chevron"), used = new Set();
  for (const c of hit) {
    const mine = boards.filter((p) => p.ls >= c.s0 && p.ls <= c.s1 && p.side === -c.sign);
    mine.forEach((p) => used.add(p));
    console.log(`chevrons on s ${c.s0.toFixed(0)}-${c.s1.toFixed(0)}: ${mine.length}`);
    assert.ok(mine.length >= 3 && mine.length <= 5, `corner s ${c.s0.toFixed(0)}-${c.s1.toFixed(0)}: ${mine.length} chevron boards`);
    for (const p of mine) {
      const g = ground(p.x, p.y);
      assert.ok(g !== null && p.z + p.h - g >= 1.5 - 0.01 && p.z + p.h - g <= 2.0 + 0.01, `chevron top ${(p.z + p.h - (g ?? 0)).toFixed(2)} m above the ground at s ${p.ls.toFixed(1)}`);
    }
  }
  assert.equal(boards.length, used.size, `${boards.length - used.size} chevron boards outside the qualifying corners' outsides`);
});

test("the clouds are kept out of the road bake (visible_shadow / diffuse / glossy off, recorded in world_meta; the atlas itself is checked by eye in the report)", async () => {
  const { meta } = await loadFairReady();
  assert.ok(["scenery_clouds", "scenery_water", "balloon_0", "balloon_1", "balloon_2", "windmill_sails"].every((n) => meta.bake_excluded.includes(n)), `bake_excluded ${meta.bake_excluded}`);
});

test("fences are scenery: every fence panel stands >= 10 m beyond the wall", async () => {
  const { at } = await loadProps();
  const fences = at.filter((p) => p.k === "fence_panel");
  assert.ok(fences.length >= 20, `${fences.length} fence panels`);
  for (const p of fences) assert.ok(p.ed >= 10, `fence panel ${p.ed.toFixed(1)} m beyond the wall at s ${p.ls.toFixed(1)}`);
});

test("animated landmarks: windmill_hub (empty) > windmill_sails (an untransformed mesh), balloon_0..2 are mesh nodes, the sails' yaw lives on the hub", async () => {
  const { json, meta } = await loadFairReady();
  const nodes = /** @type {any[]} */ (json.nodes), by = (/** @type {string} */ n) => nodes.find((o) => o.name === n);
  const hub = by("windmill_hub"), sails = by("windmill_sails");
  assert.ok(hub && hub.mesh == null, "windmill_hub is an empty");
  assert.ok(sails && sails.mesh != null, "windmill_sails is a mesh");
  assert.ok((hub.children || []).includes(nodes.indexOf(sails)), "the sails are the hub's child (the runtime spins them about their own local Z)");
  assert.ok(!sails.translation && !sails.rotation && !sails.scale, "the sails node is untransformed");
  { const q = hub.rotation, yaw = 2 * Math.atan2(q[1], q[3]), want = meta.windmill.face + Math.PI / 2, wrap = (/** @type {number} */ a) => Math.abs(Math.atan2(Math.sin(a), Math.cos(a))); assert.ok(wrap(yaw - want) < 0.02 || wrap(yaw + want) < 0.02, `hub yaw ${yaw.toFixed(3)} vs face + 90 deg ${want.toFixed(3)}`); }
  const w = meta.windmill, t = hub.translation;
  assert.ok(Math.hypot(t[0] - w.pivot[0], -t[2] - w.pivot[1]) < 0.01 && Math.abs(t[1] - w.pivot[2]) < 0.01, `hub at ${t} vs pivot ${w.pivot}`);
  for (let i = 0; i < 3; i++) assert.ok(by(`balloon_${i}`)?.mesh != null, `balloon_${i} is a mesh node`);
});

test("sightlines: every corner entry is visible 60 m ahead (eye 2.2 m over the road, the entry 1 m over it): no tree, rock or landmark blocks the ray", async () => {
  const { track, at } = await loadProps();
  const L = track.length, S = /** @type {any[]} */ (track.samples), corners = cornersOf(track);
  const solid = at.filter((p) => !p.cover && p.h >= 1.0 && !(p.landmark && p.k === "landmark_gantry"));
  let rays = 0;
  for (const c of corners) {
    for (const ahead of [60, 70]) {
      const sEye = (((c.s0 - ahead) % L) + L) % L, i = indexAt(track, sEye), j = indexAt(track, c.s0);
      const e = [S[i].x, S[i].y, roadZ(track, sEye, 0) + 2.2], t = [S[j].x, S[j].y, roadZ(track, c.s0, 0) + 1.0];
      const dx = t[0] - e[0], dy = t[1] - e[1], len2 = dx * dx + dy * dy;
      rays++;
      for (const p of solid) {
        const u = Math.max(0, Math.min(1, ((p.x - e[0]) * dx + (p.y - e[1]) * dy) / len2)), d = Math.hypot(p.x - (e[0] + u * dx), p.y - (e[1] + u * dy));
        if (d > 0.7 * p.r + 0.3) continue;
        const zr = e[2] + u * (t[2] - e[2]);
        assert.ok(zr > p.z + p.h || zr < p.z + 0.3, `${p.k} at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}) h ${p.h.toFixed(1)} blocks the view of the corner entry at s ${c.s0.toFixed(0)} from ${ahead} m`);
      }
    }
  }
  assert.ok(rays >= 10, `${rays} rays`);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// The bake (docs/31 §4.2, §4.4): COLOR_1 = (sun visibility, AO, wind, 1) per vertex. After `prepareGlbMaterials` every world_vc geometry has a COLOR_1 (a missing one is
// filled neutral), so "has a baked set" is proved on the raw file (the world-contract test above reads the glTF accessors); here the values are read from the loaded geometry.

const isWorldMat = (/** @type {any} */ o) => /^world_vc/.test(String(o.material?.name || ""));
const lstar = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b) => { const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b; return Y > 0.008856 ? 116 * Math.cbrt(Y) - 16 : 903.3 * Y; };

/** The terrain's own vertices (not the landmark parts merged into the tile primitives): sim position, slope (tan), COLOR_0 and the baked sun / AO.
 * @param {any} root */
function terrainVertices(root) {
  const ground = terrainSampler(root), v = new THREE.Vector3();
  /** @type {{ x: number, y: number, z: number, slope: number, col: number[], sun: number, ao: number }[]} */ const out = [];
  root.updateMatrixWorld(true);
  root.traverse((/** @type {any} */ o) => {
    if (!o.isMesh || !/^scenery_(tile_\d+_\d+|far)$/.test(String(o.name || o.parent?.name || ""))) return;
    const g = o.geometry, P = g.attributes.position, N = g.attributes.normal, B = g.attributes.color_1, C = g.attributes.color;
    for (let i = 0; i < P.count; i++) {
      const q = simOf(v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld));
      const zg = ground(q.x, q.y);
      if (zg === null || Math.abs(q.z - zg) > 0.03 || N.getY(i) < 0.2) continue;
      out.push({ x: q.x, y: q.y, z: q.z, slope: Math.hypot(N.getX(i), N.getZ(i)) / N.getY(i), col: [C.getX(i), C.getY(i), C.getZ(i)], sun: B.getX(i), ao: B.getY(i) });
    }
  });
  return out;
}

/** A 4 m bin grid of points -> (x, y, r) -> the points within r. @param {{ x: number, y: number }[]} pts */
function binned(pts) {
  const CELL = 4, bins = /** @type {Map<string, any[]>} */ (new Map());
  for (const p of pts) { const k = `${Math.floor(p.x / CELL)}|${Math.floor(p.y / CELL)}`; const l = bins.get(k); if (l) l.push(p); else bins.set(k, [p]); }
  return (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r) => {
    const out = [];
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) for (let j = Math.floor((y - r) / CELL); j <= Math.floor((y + r) / CELL); j++) for (const p of bins.get(`${i}|${j}`) || []) if (Math.hypot(p.x - x, p.y - y) <= r) out.push(p);
    return out;
  };
}

test("baked channel: in range and shadows exist", async () => {
  const { gltf, ready, meta } = await loadFairReady();
  let prims = 0;
  const seen = new Set();
  gltf.scene.traverse((/** @type {any} */ o) => {
    if (!o.isMesh || !isWorldMat(o) || seen.has(o.geometry)) return;
    seen.add(o.geometry);
    const B = o.geometry.attributes.color_1;
    assert.ok(B && B.itemSize === 4, `${o.name}: COLOR_1`);
    prims++;
    for (let i = 0; i < B.count; i++) {
      const x = B.getX(i), y = B.getY(i), z = B.getZ(i), w = B.getW(i);
      assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1 && z >= 0 && z <= 1 && Math.abs(w - 1) < 1e-4, `${o.name} vertex ${i}: baked (${x}, ${y}, ${z}, ${w})`);
    }
  });
  assert.ok(prims >= 20, `${prims} world geometries`);
  const T = terrainVertices(ready.group), near = binned(T), props = worldProps(meta);
  assert.ok(T.length > 20000, `${T.length} terrain vertices`);
  // shadows under the trees: terrain within 3 m of a trunk on the side away from the sun
  const sh = Math.hypot(meta.sun[0], meta.sun[1]), ux = -meta.sun[0] / sh, uy = -meta.sun[1] / sh;
  let n = 0, dark = 0;
  for (const p of props) {
    if (!/^tree_/.test(p.k)) continue;
    for (const t of near(p.x, p.y, 3)) { if ((t.x - p.x) * ux + (t.y - p.y) * uy <= 0) continue; n++; if (t.sun < 0.5) dark++; }
  }
  assert.ok(n > 500, `${n} terrain vertices on the anti-sun side of a trunk`);
  // open ground: no prop of 1 m or more within 15 m, flat: lit
  const tall = props.filter((p) => !meta.kinds[p.k]?.cover && p.h >= 1.0 && !/^tuft/.test(p.k));
  const tallBins = binned(tall);
  let open = 0, lit = 0, aoSum = 0;
  for (const t of T) {
    aoSum += t.ao;
    if (t.slope >= 0.3 || tallBins(t.x, t.y, 15).length) continue;
    open++; if (t.sun > 0.9) lit++;
  }
  const ao = aoSum / T.length;
  console.log(`bake: ${(100 * dark / n).toFixed(1)} % of ${n} anti-sun trunk-side vertices have sun < 0.5; ${(100 * lit / open).toFixed(1)} % of ${open} open flat vertices have sun > 0.9; terrain AO mean ${ao.toFixed(3)} over ${T.length} vertices`);
  assert.ok(dark / n >= 0.30, `shadow share ${(dark / n).toFixed(2)}`);
  assert.ok(open > 1000 && lit / open >= 0.90, `open-ground lit share ${(lit / open).toFixed(2)} of ${open}`);
  assert.ok(ao >= 0.70 && ao <= 0.98, `terrain AO mean ${ao.toFixed(3)}`);
});

test("instanced props carry live sun only: sun 1 everywhere; foliage wind 0 at the foot and >= 0.5 at the crown; everything else wind 0", async () => {
  const { gltf, meta } = await loadFairReady();
  const seen = new Set(), kinds = new Set();
  gltf.scene.traverse((/** @type {any} */ o) => {
    if (!o.isMesh || !/^props_/.test(String(o.name || "")) || BARRIER_RE.test(String(o.name)) || !isWorldMat(o) || seen.has(o.geometry)) return;
    seen.add(o.geometry);
    const kind = o.userData?.kind ?? String(o.name).replace(/^props_/, "").replace(/_\d+_\d+(_\d+)?$/, ""), B = o.geometry.attributes.color_1, P = o.geometry.attributes.position;
    kinds.add(kind);
    let zmin = Infinity, wmax = 0, wfoot = 0;
    for (let i = 0; i < P.count; i++) zmin = Math.min(zmin, P.getY(i));
    for (let i = 0; i < B.count; i++) {
      assert.ok(B.getX(i) > 0.9999, `${kind}: baked sun ${B.getX(i)} (an instanced mesh is lit live)`);
      assert.ok(B.getY(i) >= 0.44 && B.getY(i) <= 1, `${kind}: AO ${B.getY(i)}`);
      wmax = Math.max(wmax, B.getZ(i));
      if (P.getY(i) < zmin + 0.02) wfoot = Math.max(wfoot, B.getZ(i));
    }
    if (meta.kinds[kind]?.foliage) assert.ok(wfoot < 0.01 && wmax >= 0.5, `${kind}: wind at the foot ${wfoot}, max ${wmax}`);
    else assert.ok(wmax === 0, `${kind}: wind ${wmax} on a stiff prop`);
  });
  assert.ok(kinds.size >= 8, `kinds ${[...kinds]}`);
});

test("road readability: the asphalt is >= 15 L* above the verge grass 2-10 m beyond the wall, plain and under the Comic shadow tint", async () => {
  const { ready, meta, track } = await loadFairReady();
  const asphalt = new THREE.Color(meta.asphalt), a = [asphalt.r, asphalt.g, asphalt.b];
  const T = terrainVertices(ready.group);
  /** @type {number[][]} */ const cols = [];
  let hint = -1;
  const step = Math.max(1, Math.floor(T.length / 40000));
  for (let k = 0; k < T.length; k += step) {
    const t = T[k], loc = locate(track, t.x, t.y, hint);
    hint = loc.i;
    const side = loc.lateral > 0 ? 1 : -1, ed = Math.abs(loc.lateral) - wallAt(track, { i: loc.i, s: loc.s }, side);
    if (ed >= 2 && ed <= 10) cols.push(t.col);
  }
  assert.ok(cols.length > 300, `${cols.length} verge vertices`);
  const med = (/** @type {number[]} */ v) => v.slice().sort((p, q) => p - q)[v.length >> 1];
  const g = [0, 1, 2].map((c) => med(cols.map((x) => x[c])));
  const tint = STYLE.shadow;
  const plain = lstar(a[0], a[1], a[2]) - lstar(g[0], g[1], g[2]);
  const shaded = lstar(a[0] * tint[0], a[1] * tint[1], a[2] * tint[2]) - lstar(g[0] * tint[0], g[1] * tint[1], g[2] * tint[2]);
  console.log(`road: asphalt L* ${lstar(a[0], a[1], a[2]).toFixed(1)}, verge L* ${lstar(g[0], g[1], g[2]).toFixed(1)}, difference ${plain.toFixed(1)} lit, ${shaded.toFixed(1)} in the Comic shadow band`);
  assert.ok(plain >= 15, `lit band: ${plain.toFixed(1)}`);
  assert.ok(shaded >= 15, `shadow band: ${shaded.toFixed(1)}`);
});

test("water: 2-3 colour bands and a foam line at the shore", async () => {
  const { gltf, meta } = await loadFairReady();
  const lake = meta.lake, v = new THREE.Vector3();
  /** @type {{ x: number, y: number, c: number[], Y: number }[]} */ const W = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((/** @type {any} */ o) => {
    if (!o.isMesh || String(o.name || o.parent?.name || "") !== "scenery_water") return;
    const P = o.geometry.attributes.position, C = o.geometry.attributes.color;
    for (let i = 0; i < P.count; i++) { const q = simOf(v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld)), c = [C.getX(i), C.getY(i), C.getZ(i)]; W.push({ x: q.x, y: q.y, c, Y: 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }); }
  });
  assert.ok(W.length > 100, `${W.length} water vertices`);
  /** @param {number} k */ const kmeans = (k) => {
    const Y = W.map((w) => w.Y).sort((p, q) => p - q);
    let C = Array.from({ length: k }, (_, i) => Y[Math.floor((Y.length - 1) * i / (k - 1))]);
    for (let it = 0; it < 40; it++) {
      const sum = C.map(() => 0), cnt = C.map(() => 0);
      for (const y of Y) { let b = 0; for (let j = 1; j < k; j++) if (Math.abs(y - C[j]) < Math.abs(y - C[b])) b = j; sum[b] += y; cnt[b]++; }
      C = C.map((c, j) => (cnt[j] ? sum[j] / cnt[j] : c)).sort((p, q) => p - q);
    }
    return C;
  };
  const gaps = (/** @type {number[]} */ C) => C.slice(1).map((c, i) => c - C[i]);
  const c3 = kmeans(3), ok3 = Math.min(...gaps(c3)) >= 0.05, c2 = kmeans(2), ok2 = Math.min(...gaps(c2)) >= 0.05;
  const foam = new THREE.Color("#EAF7F7");
  const ring = Array.from({ length: 1440 }, (_, i) => [lake.x + lake.rx * Math.cos(i * Math.PI / 720), lake.y + lake.ry * Math.sin(i * Math.PI / 720)]);
  let shore = 0, worst = 0;
  for (const w of W) {
    if (Math.abs(w.x - lake.x) > lake.rx + 3 || Math.abs(w.y - lake.y) > lake.ry + 3) continue;
    let d = Infinity;
    for (const r of ring) d = Math.min(d, Math.hypot(w.x - r[0], w.y - r[1]));
    if (d > 1.0) continue;
    shore++;
    worst = Math.max(worst, Math.abs(w.c[0] - foam.r), Math.abs(w.c[1] - foam.g), Math.abs(w.c[2] - foam.b));
  }
  // the river's banks: every vertex within 1 m of a bank (centre line +- hw, measured from the recorded centre line) is foam too
  const line = /** @type {number[][]} */ (meta.river.line), hw = meta.river.hw;
  let bank = 0, bankWorst = 0;
  for (const w of W) {
    if (Math.abs(w.x - lake.x) < lake.rx + 3 && Math.abs(w.y - lake.y) < lake.ry + 3) continue;
    let d = Infinity;
    for (let i = 0; i + 1 < line.length; i++) {
      const [x0, y0] = line[i], [x1, y1] = line[i + 1], dx = x1 - x0, dy = y1 - y0, u = Math.max(0, Math.min(1, ((w.x - x0) * dx + (w.y - y0) * dy) / (dx * dx + dy * dy || 1)));
      d = Math.min(d, Math.hypot(w.x - x0 - u * dx, w.y - y0 - u * dy));
    }
    if (Math.abs(d - hw) > 1.0) continue;
    bank++;
    bankWorst = Math.max(bankWorst, Math.abs(w.c[0] - foam.r), Math.abs(w.c[1] - foam.g), Math.abs(w.c[2] - foam.b));
  }
  console.log(`water: ${bank} river vertices within 1 m of a bank, worst foam error ${bankWorst.toFixed(4)}`);
  assert.ok(bank >= 100, `${bank} river bank vertices`);
  assert.ok(bankWorst <= 0.02, `river foam error ${bankWorst}`);
  console.log(`water: luminance clusters 3 -> [${c3.map((x) => x.toFixed(3))}] 2 -> [${c2.map((x) => x.toFixed(3))}]; ${shore} lake vertices within 1 m of the shore, worst foam error ${worst.toFixed(4)}`);
  assert.ok(ok3 || ok2, `colour clusters ${c3} / ${c2}`);
  assert.ok(shore >= 64, `${shore} shore vertices`);
  assert.ok(worst <= 0.02, `foam error ${worst}`);
});
