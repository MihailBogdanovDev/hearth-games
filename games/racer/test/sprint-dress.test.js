// Sunny Sprint Park's dressing (research §4, docs/29): the generated GLB carries the named animated nodes, and the placement list the
// generator exports (tools/out/sprint.props.json) keeps every prop clear of the road, the jump landing and the camera's corridor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { parseGlb, triangleCount } from "../tools/glb.js";
import { WALL_GAP } from "../track.js";

const here = (/** @type {string} */ p) => new URL(p, import.meta.url);
const glbFile = here("../assets/tracks/sprint.glb");
const { json } = parseGlb(readFileSync(glbFile));
const track = JSON.parse(readFileSync(here("../tools/out/sprint.track.json"), "utf8"));
const props = JSON.parse(readFileSync(here("../tools/out/sprint.props.json"), "utf8"));
const S = /** @type {any[]} */ (track.samples), L = track.length;
/** @type {any[]} */ const nodes = json.nodes;
const node = (/** @type {string} */ n) => nodes.find((o) => o.name === n);

test("sprint.glb: within the 8 MB budget, baked day look, item boxes follow the rows' counts", () => {
  assert.ok(statSync(glbFile).size <= 8 * 1024 * 1024);
  const meta = node("track_meta");
  assert.equal(meta.extras.look, "day");
  const want = track.itemRows.reduce((/** @type {number} */ a, /** @type {any} */ r) => a + (r.count || 3), 0);
  assert.equal(nodes.filter((o) => /^itembox_\d_\d$/.test(o.name || "")).length, want);
  assert.ok(json.materials.some((/** @type {any} */ m) => m.name === "baked" && m.emissiveTexture), "baked world atlas");
  assert.ok(json.materials.some((/** @type {any} */ m) => m.name === "baked_road_lm" && m.emissiveTexture), "road lightmap atlas");
  assert.ok(triangleCount(json) < 450000, "triangle count " + triangleCount(json));
});

test("sprint.glb: the windmill sails are a named mesh node under the hub, balloons and water are named", () => {
  const hub = node("windmill_hub"), sails = node("windmill_sails");
  assert.ok(hub && hub.mesh == null, "windmill_hub is an empty");
  assert.ok(sails && sails.mesh != null, "windmill_sails is a mesh");
  assert.ok((hub.children || []).includes(nodes.indexOf(sails)), "the sails are the hub's child (they turn about their own local Z)");
  assert.ok(!sails.translation && !sails.rotation, "the sails node is untransformed (the runtime sets its rotation)");
  for (const n of ["balloon_0", "balloon_1", "balloon_2"]) assert.ok(node(n)?.mesh != null, n);
  const water = node("scenery_water");
  assert.ok(water && water.mesh != null, "water mesh (hidden in the minimap, scrolled at runtime)");
  const prim = json.meshes[water.mesh].primitives[0];
  assert.ok(prim.attributes.TEXCOORD_0 != null && prim.attributes.COLOR_0 != null, "water carries UV0 and vertex colours");
});

test("sprint.glb: instanced props share meshes (the GLB stays small)", () => {
  const inst = nodes.filter((o) => /^inst_/.test(o.name || ""));
  assert.ok(inst.length >= 300, "instances " + inst.length);
  const meshes = new Set(inst.map((o) => o.mesh));
  assert.ok(meshes.size < inst.length / 4, `${meshes.size} meshes for ${inst.length} instances`);
});

/** Nearest sample and signed lateral (+ left) of a point. @param {number} x @param {number} y */
function nearest(x, y) {
  let bi = 0, bd = Infinity;
  for (let i = 0; i < S.length; i++) { const d = Math.hypot(S[i].x - x, S[i].y - y); if (d < bd) { bd = d; bi = i; } }
  const p = S[bi];
  return { i: bi, d: bd, s: p.s, lat: (x - p.x) * p.nx + (y - p.y) * p.ny, p };
}
const gap = (/** @type {any} */ p, /** @type {number} */ lat) => (lat > 0 ? p.al : p.ar) + WALL_GAP;
/** +1 = the road turns left here, -1 right, 0 straight enough (> R 90 over +-8 m). @param {number} i */
function turnAt(i) {
  const a = S[(i - 4 + S.length) % S.length], b = S[(i + 4) % S.length];
  const h0 = Math.atan2(a.ny, a.nx) , h1 = Math.atan2(b.ny, b.nx);
  const dh = Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0));
  const arc = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return Math.abs(dh) / arc > 1 / 90 ? Math.sign(dh) : 0;
}

test("props: every placement is outside the barrier (never in the road corridor)", () => {
  assert.ok(props.props.length >= 250, "placements " + props.props.length);
  for (const q of props.props) {
    if (q.k === "gantry" || q.k === "arch") continue;           // these straddle the road on purpose
    const n = nearest(q.x, q.y), half = n.p.w / 2 + gap(n.p, n.lat);
    assert.ok(n.d - q.r >= half - 0.01, `${q.k} at (${q.x}, ${q.y}): ${(n.d - q.r).toFixed(1)} m from the centreline, barrier at ${half.toFixed(1)}`);
  }
});

test("props: nothing within 10 m of the jump landing, no overhead structure within 30 m after it", () => {
  const land = props.landing_s;
  assert.ok(land > 380 && land < 430, "landing " + land);
  for (const q of props.props) {
    const n = nearest(q.x, q.y), half = n.p.w / 2 + gap(n.p, n.lat);
    const ds = ((n.s - land + L / 2 + L) % L) - L / 2;            // signed distance along the lap from the landing
    if (ds > -8 && ds < 22) assert.ok(n.d - q.r - half >= 10 - 0.01, `${q.k} ${(n.d - q.r - half).toFixed(1)} m from the landing zone`);
    if (["gantry", "arch", "banner"].includes(q.k)) assert.ok(!(ds > -2 && ds < 30), `${q.k} overhead within 30 m after the landing`);
  }
});

test("props: nothing taller than 1 m within 8 m of the inside edge of a corner (chase camera corridor); tall things 12 m back", () => {
  let tall = 0;
  for (const q of props.props) {
    if (q.h <= 1.0) continue;
    const n = nearest(q.x, q.y), half = n.p.w / 2 + gap(n.p, n.lat);
    for (const di of [0, 6, -6]) {                                   // +-12 m along (the samples are 2 m apart): the camera looks ahead and behind
      const j = (n.i + di + S.length) % S.length, t = turnAt(j);
      if (t === 0) continue;
      const lat = (q.x - S[j].x) * S[j].nx + (q.y - S[j].y) * S[j].ny;
      if (lat * t > 0) { tall++; assert.ok(Math.abs(lat) - (S[j].w / 2 + gap(S[j], lat)) - q.r >= (q.h > 3 ? 12 : 8) - 0.01, `${q.k} (${q.x}, ${q.y}) is ${(Math.abs(lat) - half).toFixed(1)} m inside a corner`); }
    }
  }
  assert.ok(tall > 0, "the rule was exercised (some tall props are on corner insides, but >= 12 m back)");
});

test("start gantry: >= 7 m clearance under the beam", () => {
  const g = props.props.find((/** @type {any} */ q) => q.k === "gantry");
  assert.ok(g && g.h >= 7, "gantry underside " + g?.h);
});

test("windmill: ~40 m tall, sails stay >= 12 m from the road at every angle, the tower is well inside the Carousel", () => {
  const w = props.windmill;
  assert.ok(w.hub[2] - w.z + w.blade >= 38 && w.hub[2] - w.z + w.blade <= 46, "height " + (w.hub[2] - w.z + w.blade));
  const f = [Math.cos(w.face), Math.sin(w.face)], side = [-f[1], f[0]];
  let min = Infinity;
  for (let a = 0; a < 360; a += 6) {
    for (const r of [4, 8, 12, 17]) {
      const u = (a * Math.PI) / 180, px = w.hub[0] + side[0] * Math.cos(u) * r, py = w.hub[1] + side[1] * Math.cos(u) * r, pz = w.hub[2] + Math.sin(u) * r;
      for (const p of S) {
        for (const k of [-1, 1]) {
          const ex = p.x + p.nx * k * (p.w / 2), ey = p.y + p.ny * k * (p.w / 2), ez = p.z + Math.sin((p.bank * Math.PI) / 180) * k * (p.w / 2);
          min = Math.min(min, Math.hypot(px - ex, py - ey, pz - ez));
        }
      }
    }
  }
  assert.ok(min >= 12, `closest sail point is ${min.toFixed(1)} m from the road edge`);
  const n = nearest(w.x, w.y);
  assert.ok(n.d - 6.4 - n.p.w / 2 >= 8, "tower base " + (n.d - 6.4 - n.p.w / 2).toFixed(1) + " m from the inside edge");
});
