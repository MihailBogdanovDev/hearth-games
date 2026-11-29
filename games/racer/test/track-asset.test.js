// Generated track GLBs (docs/29 §9): the drawn road IS the driven road, anchors exist, budgets hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { parseGlb } from "../tools/glb.js";
import { join } from "node:path";
import { artDir, trackArgs, TRACK_IDS } from "../tools/build-tracks.js";

const MAX_BYTES = 8 * 1024 * 1024;
const here = (/** @type {string} */ p) => new URL(p, import.meta.url);

/** @param {string} id */
function load(id) {
  const file = here(`../assets/tracks/${id}.glb`);
  const { json } = parseGlb(readFileSync(file));
  const track = JSON.parse(readFileSync(here(`../tools/out/${id}.track.json`), "utf8"));
  return { json, track, bytes: statSync(file).size };
}

/** Extents of the ribbon the sim drives: samples +- width/2 along the left normal, banked, in glTF axes (x, z, -y). */
function expected(track) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of track.samples) {
    const hw = (p.w ?? track.width) / 2;                                  // per-point width (sprint) or the nominal width
    const n = Math.hypot(p.nx, p.ny), s = Math.sin((p.bank * Math.PI) / 180);
    for (const k of [-1, 1]) {
      const v = [p.x + (p.nx / n) * hw * k, p.z + hw * k * s, -(p.y + (p.ny / n) * hw * k)];
      for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], v[i]); hi[i] = Math.max(hi[i], v[i]); }
    }
  }
  return { lo, hi };
}

for (const id of TRACK_IDS) {
  test(`${id}.glb: parses, within the 8 MB budget, has a road node and the item-box empties (3 per row, or the row's own count)`, () => {
    const { json, bytes, track } = load(id);
    assert.ok(bytes <= MAX_BYTES, `${bytes} bytes`);
    const road = json.nodes.find((/** @type {any} */ n) => n.name === "road");
    assert.ok(road && road.mesh != null, "road mesh node");
    const boxes = json.nodes.filter((/** @type {any} */ n) => /^itembox_\d_\d$/.test(n.name || ""));
    assert.equal(boxes.length, track.itemRows.reduce((/** @type {number} */ n, /** @type {any} */ r) => n + (r.count || 3), 0));
    assert.ok(boxes.every((/** @type {any} */ n) => n.mesh == null), "item boxes are empties");
    assert.ok(json.nodes.some((/** @type {any} */ n) => n.name === "start"), "start anchor");
    assert.ok(json.nodes.some((/** @type {any} */ n) => /^light_\d+$/.test(n.name || "")), "light anchors");
    assert.ok(json.images && json.images.length >= 1 && json.images.length <= 2, "one baked atlas");
  });

  test(`${id}.glb: road mesh bounding box matches the driven road within 1 m`, () => {
    const { json, track } = load(id);
    const road = json.nodes.find((/** @type {any} */ n) => n.name === "road");
    assert.ok(!road.matrix && !road.translation && !road.scale && !road.rotation, "road node is untransformed");
    const prim = json.meshes[road.mesh].primitives;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of prim) {
      const a = json.accessors[p.attributes.POSITION];
      for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], a.min[i]); hi[i] = Math.max(hi[i], a.max[i]); }
    }
    const e = expected(track);
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.abs(lo[i] - e.lo[i]) <= 1, `min[${i}] ${lo[i]} vs ${e.lo[i]}`);
      assert.ok(Math.abs(hi[i] - e.hi[i]) <= 1, `max[${i}] ${hi[i]} vs ${e.hi[i]}`);
    }
  });
}

test("downtown.glb (night) has emissive neon and window materials", () => {
  const { json } = load("downtown");
  const emissive = json.materials.filter((/** @type {any} */ m) => m.emissiveFactor && Math.max(...m.emissiveFactor) > 0 && !m.emissiveTexture);
  assert.ok(emissive.length >= 3, emissive.map((/** @type {any} */ m) => m.name).join(","));
  assert.ok(emissive.some((/** @type {any} */ m) => /^neon_/.test(m.name)));
  assert.ok(json.materials.some((/** @type {any} */ m) => m.name === "baked" && m.emissiveTexture));
});

test("build-tracks wires the art workspace and output paths", () => {
  const a = trackArgs("downtown", [], { HEARTH_ART: "X:\\art" });
  assert.match(a[0], /downtown\.track\.json$/);
  assert.match(a[1], /art[\\/]packs$/);
  assert.match(a[2], /assets[\\/]tracks[\\/]downtown\.glb$/);
  assert.equal(a[3], "--preview");
});

test("artDir: HEARTH_ART wins, else D:\\Projects on Windows, else ~/hearth-art/racer", () => {
  assert.equal(artDir({ HEARTH_ART: "X:\\art" }, "darwin", "/Users/me"), "X:\\art");
  assert.equal(artDir({}, "win32", "C:\\Users\\me"), "D:\\Projects\\hearth-art\\racer");
  assert.equal(artDir({}, "darwin", "/Users/me"), join("/Users/me", "hearth-art", "racer"));
  assert.equal(artDir({}, "linux", "/home/me"), join("/home/me", "hearth-art", "racer"));
});
