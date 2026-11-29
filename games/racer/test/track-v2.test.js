// Track definition v2 (docs/29 §2/§2.1): height, banking, ramps, boosts, item rows, the two new tracks, the exporter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bakeTrack, selfOverlaps, heightAt, bankAt, slopeAt, rampAt, boostAt, itemRowsNear, pointAt, PAD_HALF } from "../track.js";
import { TRACKS_V2, trackById } from "../tracks/index.js";
import { exportTrack, toJson } from "../tools/export-track.js";
import { planSvg } from "../tools/preview-track.js";
import { OFFROAD } from "../kart.js";
import { refDriver, simulate } from "./drivers2.js";

const near = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ tol) => Math.abs(a - b) <= tol;

test("registry: Sunny Sprint Park first (the default), then Hilltop Fair and the two v2 tracks, nothing legacy", () => {
  assert.deepEqual(TRACKS_V2.map((t) => t.id), ["sprint", "fair", "downtown", "boardwalk"]);
  assert.equal(trackById("downtown")?.name, "Downtown Neon");
  assert.equal(trackById("meadow"), null, "v1 tracks are retired");
});

test("3D arc length includes the height change; z and bank follow the control points", () => {
  const def = { id: "t", name: "t", points: /** @type {any} */ ([[0, 0, 0, 0], [100, 0, 10, 8], [100, 100, 10, 8], [0, 100, 0, 0]]) };
  const flat = bakeTrack({ ...def, points: def.points.map((/** @type {number[]} */ p) => [p[0], p[1]]) });
  const t = bakeTrack(def);
  assert.ok(t.length > flat.length);
  assert.equal(t.width, 12);
  assert.ok(near(Math.max(...t.samples.map((p) => p.z)), 10, 1.5));
  assert.ok(near(Math.max(...t.samples.map((p) => p.bank)), 8, 2));
  for (let i = 0; i < t.samples.length; i++) {
    const a = t.samples[i], b = t.samples[(i + 1) % t.samples.length];
    if (i + 1 < t.samples.length) assert.ok(near(b.s - a.s, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), 1e-9));
  }
});

test("slopeAt sign: climbing is positive, descending negative; heightAt interpolates", () => {
  const t = bakeTrack(/** @type {any} */ ({ id: "t", name: "t", points: [[0, 0, 0], [100, 0, 6], [200, 0, 6], [200, 100, 0], [0, 100, 0]] }));
  const S = t.samples;
  const up = S.findIndex((p) => p.z > 2 && p.x < 100), down = S.findIndex((p, i) => i > 60 && p.z > 2 && p.y > 20 && p.x > 190);
  assert.ok(slopeAt(t, S[up].s + 0.3) > 0, "uphill");
  assert.ok(slopeAt(t, S[down].s + 0.3) < 0, "downhill");
  const mid = (S[10].s + S[11].s) / 2;
  assert.ok(near(heightAt(t, mid), (S[10].z + S[11].z) / 2, 1e-9));
  assert.ok(near(heightAt(t, t.length + 3), heightAt(t, 3), 1e-9), "wraps");
  assert.ok(near(bankAt(t, mid), (S[10].bank + S[11].bank) / 2, 1e-9));
});

test("lookups hit exactly their spans (wrapping across the line too)", () => {
  const t = bakeTrack(/** @type {any} */ ({
    id: "t", name: "t", points: [[0, 0], [100, 0], [100, 100], [0, 100]],
    ramps: [{ s: 50, len: 10, lift: 0.4 }, { s: 380, len: 20, lift: 0.3 }],
    boosts: [{ s: 120, lateral: 2, len: 8 }],
    itemRows: [{ s: 30 }, { s: 200 }, { s: 390 }],
  }));
  assert.equal(rampAt(t, 49.9), null);
  assert.deepEqual(rampAt(t, 50), { lift: 0.4, len: 10, s0: 50 });
  assert.deepEqual(rampAt(t, 60), { lift: 0.4, len: 10, s0: 50 });
  assert.equal(rampAt(t, 60.1), null);
  assert.equal(rampAt(t, t.length + 55)?.s0, 50, "wrapped query");
  const L = t.length, wrap = bakeTrack(/** @type {any} */ ({ id: "w", name: "w", points: [[0, 0], [100, 0], [100, 100], [0, 100]], ramps: [{ s: L - 5, len: 10, lift: 0.4 }] }));
  assert.equal(rampAt(wrap, 2)?.s0, wrap.length - 5, "a ramp spanning the line");
  assert.equal(boostAt(t, 119.9, 2), false);
  assert.equal(boostAt(t, 120, 2), true);
  assert.equal(boostAt(t, 128, 2 + PAD_HALF), true);
  assert.equal(boostAt(t, 128.1, 2), false);
  assert.equal(boostAt(t, 124, 2 + PAD_HALF + 0.1), false);
  assert.equal(boostAt(t, 124, 2 - PAD_HALF - 0.1), false);
  assert.deepEqual(itemRowsNear(t, 0, 100).map((r) => r.s), [30]);
  assert.deepEqual(itemRowsNear(t, 25, 175).map((r) => r.s), [30, 200]);
  assert.deepEqual(itemRowsNear(t, 31, 100).map((r) => r.s), []);
  assert.deepEqual(itemRowsNear(t, 385, 100).map((r) => r.s), [390, 30].filter((s) => (s - 385 + L) % L <= 100));
});

for (const def of TRACKS_V2) {
  const t = bakeTrack(def), S = t.samples, n = S.length;
  test(`${t.id}: closed loop 1000–1350 m, v2 metadata`, () => {
    assert.ok(t.length >= 1000 && t.length <= 1350, `length ${t.length.toFixed(0)}`);
    assert.equal(t.width, t.id === "downtown" ? 12 : 14);
    assert.equal(t.time, t.id === "downtown" ? "night" : "day");
    assert.equal(t.dressing, t.id);
    const a = S[0], b = S[n - 1];
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= 2.5, "first/last sample within a spacing");
  });
  test(`${t.id}: heights continuous (|Δz| ≤ 0.6 m between samples), within ±4 m on Downtown`, () => {
    for (let i = 0; i < n; i++) assert.ok(Math.abs(S[(i + 1) % n].z - S[i].z) <= 0.6, `Δz at s ${S[i].s.toFixed(0)}`);
    if (t.id === "downtown") assert.ok(S.every((p) => Math.abs(p.z) <= 4.5));
  });
  test(`${t.id}: banks within ±12° (±15° on sprint, ±13° on the fair), and tilt the inside of the corner down`, () => {
    for (const p of S) assert.ok(Math.abs(p.bank) <= (t.id === "sprint" ? 15 : t.id === "fair" ? 13 : 12), `bank ${p.bank}`);
    for (let i = 0; i < n; i++) {
      if (Math.abs(S[i].bank) < 4) continue;
      const a = S[(i - 2 + n) % n], b = S[(i + 2) % n], turn = a.tx * b.ty - a.ty * b.tx; // + = turning left
      assert.ok(Math.abs(turn) < 0.1 || turn * S[i].bank <= 0, `bank ${S[i].bank.toFixed(1)} vs turn ${turn.toFixed(2)} at s ${S[i].s.toFixed(0)}`);
    }
  });
  test(`${t.id}: no self-overlap; spacing ≈ 2 m`, () => {
    assert.equal(selfOverlaps(t), false);
    assert.ok(near(t.length / n, 2, 0.1));
  });
  test(`${t.id}: curvature radius ≥ 14 m, and ≥ 4 distinct drift corners (R < 40 m)`, () => {
    const corners = /** @type {number[]} */ ([]);
    for (let i = 0; i < n; i++) {
      const a = S[(i - 1 + n) % n], b = S[i], c = S[(i + 1) % n];
      const ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y), ca = Math.hypot(a.x - c.x, a.y - c.y);
      const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)), r = area2 < 1e-9 ? Infinity : (ab * bc * ca) / (2 * area2);
      assert.ok(r >= 14, `tight (${r.toFixed(1)}) at s ${b.s.toFixed(0)}`);
      if (r < 40 && (!corners.length || b.s - corners[corners.length - 1] > 20)) corners.push(b.s);
      else if (r < 40) corners[corners.length - 1] = b.s;
    }
    assert.ok(corners.length >= 4, `${corners.length} corners`);
  });
  test(`${t.id}: 1 ramp, 2 boost pads, 3 item rows; all spans inside the lap and on the road`, () => {
    assert.equal(t.ramps.length, 1);
    assert.equal(t.boosts.length, 2);
    assert.equal(t.itemRows.length, 3);
    for (const r of t.ramps) { assert.ok(r.lift >= 0.3 && r.lift <= 0.5); assert.ok(rampAt(t, r.s + r.len / 2)); assert.equal(rampAt(t, r.s - 1), null); }
    for (const b of t.boosts) { assert.ok(Math.abs(b.lateral) + PAD_HALF <= t.width / 2); assert.ok(boostAt(t, b.s + b.len / 2, b.lateral)); assert.equal(boostAt(t, b.s + b.len / 2, b.lateral + 4), false); }
    for (const row of t.itemRows) { assert.ok(row.s >= 0 && row.s < t.length); assert.deepEqual(itemRowsNear(t, row.s - 10, 20).map((q) => q.s), [row.s]); }
    const pts = [...t.ramps, ...t.boosts, ...t.itemRows].map((q) => pointAt(t, q.s, 0));
    assert.ok(pts.every((p) => Number.isFinite(p.x)));
  });
}

test("downtown: one flagged tunnel, ramp lift 0.35, banks up to 8°, heights ±4 m, a 90° corner (R ≈ 16–20) after the straight", () => {
  const t = bakeTrack(/** @type {any} */ (trackById("downtown")));
  assert.equal(t.tunnels.length, 1);
  assert.ok(t.tunnels[0].len >= 60 && t.tunnels[0].s + t.tunnels[0].len < t.length);
  assert.equal(t.ramps[0].lift, 0.35);
  assert.ok(near(Math.max(...t.samples.map((p) => Math.abs(p.bank))), 8, 1));
  assert.ok(Math.max(...t.samples.map((p) => p.z)) >= 3);
  assert.ok(Math.min(...t.samples.map((p) => p.z)) <= -2);
  const S = t.samples, a = S.find((p) => p.s >= 250), b = S.find((p) => p.s >= 330);
  assert.ok(a && b && Math.abs(a.tx * b.ty - a.ty * b.tx) > 0.95, "≈ 90° left within 80 m of the straight's end");
  assert.ok(t.itemRows[0].s >= 120 && t.itemRows[0].s <= 180, "first row ≈ 150 m after the start");
});

test("boardwalk: dune crest ~2 m on the sand and a width-14 hairpin; the pier is raised ~3 m and the ramp (lift 0.45) sits at its end before the road drops", () => {
  const t = bakeTrack(/** @type {any} */ (trackById("boardwalk")));
  assert.equal(t.ramps[0].lift, 0.45);
  const top = Math.max(...t.samples.map((p) => p.z));
  assert.ok(near(top, 3, 0.4), `pier ${top}`);
  const r = t.ramps[0];
  assert.ok(heightAt(t, r.s) >= 2.6, "ramp starts on the pier");
  assert.ok(heightAt(t, r.s + r.len + 60) <= 1, "and the road falls away after it");
  assert.equal(t.width, 14);
  const after = t.samples.filter((p) => p.s > r.s + 120 && p.s < r.s + 300).map((p) => p.z);
  assert.ok(near(Math.max(...after), 2, 0.3), `dune ${Math.max(...after)}`);
  const S = t.samples;
  assert.ok(S.some((p) => p.s > r.s + 60 && p.s < r.s + 200 && p.ty > 0.99), "the hairpin turns the road back up the other side of the pier");
});

for (const id of ["downtown", "boardwalk"]) {
  test(`${id}: exported JSON shape, finite numbers, 8 even checkpoints; committed file is current`, () => {
    const def = /** @type {any} */ (trackById(id)), o = exportTrack(def), t = bakeTrack(def);
    assert.deepEqual(Object.keys(o), ["note", "id", "name", "time", "width", "wallOffset", "length", "samples", "ramps", "boosts", "itemRows", "tunnels", "checkpoints", "start", "dressing"]);
    assert.match(o.note, /Z-up|z is up/);
    assert.match(o.note, /\(x, z, -y\)/);
    assert.equal(o.id, id);
    assert.equal(o.samples.length, t.samples.length);
    assert.deepEqual(Object.keys(o.samples[0]), ["x", "y", "z", "nx", "ny", "bank", "s"]);
    const nums = [];
    (function walk(/** @type {any} */ v) { if (typeof v === "number") nums.push(v); else if (v && typeof v === "object") Object.values(v).forEach(walk); })(o);
    assert.ok(nums.length > 1000 && nums.every(Number.isFinite));
    assert.equal(o.checkpoints.length, 8);
    o.checkpoints.forEach((c, k) => assert.ok(near(c, (k * o.length) / 8, 0.01)));
    assert.equal(o.start.s, 0);
    for (const p of o.samples) assert.equal(p.x, Math.round(p.x * 1000) / 1000);
    const file = JSON.parse(readFileSync(fileURLToPath(new URL(`../tools/out/${id}.track.json`, import.meta.url)), "utf8"));
    assert.deepEqual(file, JSON.parse(toJson(o)), "run node games/racer/tools/export-track.js " + id);
  });
}

test("plan preview renders an SVG with every overlay", () => {
  const svg = planSvg(/** @type {any} */ (trackById("downtown")));
  assert.match(svg, /^<svg /);
  for (const c of ["#e5332a", "#19d3da", "#ffb81c"]) assert.ok(svg.includes(c), c);
});

test("apron factor changes nothing elsewhere: Sunny Sprint Park keeps the off-road factor and its main-branch lap times", () => {
  const t = bakeTrack(/** @type {any} */ (trackById("sprint")));
  assert.ok(t.samples.every((p) => p.af === OFFROAD), "no sprint sample carries an apron factor");
  const r = simulate(t, refDriver(), { laps: 3 }); // origin/main: 110.4500 s (37.7635, 36.3393, 36.3472)
  assert.ok(near(r.time, 110.45, 0.01), `3 laps ${r.time.toFixed(4)} s`);
});
