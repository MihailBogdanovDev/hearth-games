// Track bake / locate / surfaces (docs/15 §1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, locate, surfaceAt, pointAt, selfOverlaps, wallOffset, KERB, WALL_GAP } from "../track.js";
import { TRACKS_V2, trackById } from "../tracks/index.js";

const downtown = bakeTrack(/** @type {any} */ (trackById("downtown")));
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ""} ${a} vs ${b}`);

test("bake: closed loop, spacing ~2 u, length 1000–1300 m, s increasing from 0", () => {
  const { samples, length } = downtown;
  assert.ok(length > 1000 && length < 1300, `length ${length}`);
  assert.equal(samples[0].s, 0);
  for (let i = 1; i < samples.length; i++) {
    assert.ok(samples[i].s > samples[i - 1].s);
    const d = Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
    assert.ok(d > 1.5 && d < 2.5, `spacing ${d} at ${i}`);
  }
  const a = samples[samples.length - 1], b = samples[0];
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) <= 2.5);
});

test("normals are unit and point left of tangent", () => {
  for (const p of downtown.samples) {
    near(Math.hypot(p.nx, p.ny), 1, 1e-9);
    near(Math.hypot(p.tx, p.ty), 1, 1e-9);
    near(p.tx * p.ny - p.ty * p.nx, 1, 1e-9);
  }
});

test("locate on centreline → lateral ≈ 0 and s ≈ sample s", () => {
  const step = Math.floor(downtown.samples.length / 20);
  for (let i = 0; i < downtown.samples.length; i += step) {
    const p = downtown.samples[i];
    const l = locate(downtown, p.x, p.y);
    near(l.lateral, 0, 0.05);
    near(l.s, p.s, 0.05);
  }
});

test("locate offset 5 left → +5, right → −5", () => {
  const p = downtown.samples[37];
  near(locate(downtown, p.x + p.nx * 5, p.y + p.ny * 5, 37).lateral, 5, 0.1);
  near(locate(downtown, p.x - p.nx * 5, p.y - p.ny * 5, 37).lateral, -5, 0.1);
});

test("locate with stale hint far away still finds nearest (fallback scan)", () => {
  const n = downtown.samples.length, i = Math.floor(n / 2), p = downtown.samples[i];
  const l = locate(downtown, p.x, p.y, 0);
  near(l.s, p.s, 0.05);
  near(l.lateral, 0, 0.05);
});

test("surfaceAt: kerb counts as tarmac, beyond is grass", () => {
  const edge = downtown.width / 2 + KERB;
  assert.equal(surfaceAt(downtown, 0), "tarmac");
  assert.equal(surfaceAt(downtown, -(edge - 0.1)), "tarmac");
  assert.equal(surfaceAt(downtown, edge + 0.1), "grass");
  assert.equal(wallOffset(downtown), downtown.width / 2 + WALL_GAP);
});

test("pointAt round-trips through locate, and wraps", () => {
  for (const s of [0, 123.4, 500, downtown.length - 1]) {
    const p = pointAt(downtown, s, 3);
    const l = locate(downtown, p.x, p.y);
    near(l.lateral, 3, 0.1, `lat at ${s}`);
    const ds = Math.abs(l.s - s);
    assert.ok(Math.min(ds, downtown.length - ds) < 0.2, `s ${l.s} vs ${s}`);
  }
  const a = pointAt(downtown, downtown.length + 10, 0), b = pointAt(downtown, 10, 0);
  near(a.x, b.x, 1e-6); near(a.y, b.y, 1e-6); near(a.h, b.h, 1e-6);
});

test("8 checkpoints at k·length/8, first is 0", () => {
  assert.equal(downtown.checkpoints.length, 8);
  downtown.checkpoints.forEach((s, k) => near(s, (k * downtown.length) / 8, 1e-9));
});

test("every shipped track bakes and has no self-overlap", () => {
  assert.ok(TRACKS_V2.length >= 1);
  for (const def of TRACKS_V2) {
    const t = bakeTrack(def);
    assert.ok(t.length > 0, def.id);
    assert.equal(selfOverlaps(t), false, def.id);
  }
});

test("selfOverlaps catches a pinched track", () => {
  // A dumbbell whose waist is only 10 apart: the two sides' walls overlap.
  const t = bakeTrack({ id: "x", name: "x", width: 14,
    points: [[0, 0], [200, -5], [400, 0], [400, 200], [200, 5], [0, 200]] });
  assert.equal(selfOverlaps(t), true);
});

// ---- figure-8 crossover (#102) ----
import { inCrossover, indexAt } from "../track.js";
import { X8, X8_PASSES, X8_DEF } from "./x8.js";
import { otherLateral } from "../track.js";

test("inCrossover / indexAt basics", () => {
  for (const s of X8_PASSES) { assert.equal(inCrossover(X8, s), true); assert.equal(inCrossover(X8, s + 45), false); }
  assert.equal(inCrossover(downtown, 10), false);
  for (const i of [0, 7, 200, X8.samples.length - 1]) assert.equal(indexAt(X8, X8.samples[i].s + 0.5), i);
  assert.equal(indexAt(X8, X8.length + X8.samples[7].s + 0.1), 7);
});

test("branch kept through crossover (both directions)", () => {
  for (const s0 of X8_PASSES) {
    let hint = indexAt(X8, s0 - 30), prev = s0 - 30;
    for (let s = s0 - 29; s <= s0 + 30; s += 1) {
      const p = pointAt(X8, s, 2);
      const l = locate(X8, p.x, p.y, hint);
      hint = l.i;
      assert.ok(Math.abs(l.s - (((s % X8.length) + X8.length) % X8.length)) < 0.5, `pass ${s0.toFixed(0)}: at ${s} got ${l.s}`);
      prev = l.s;
    }
    assert.ok(prev > 0);
  }
});

test("otherLateral: null outside a crossover, the other branch's offset inside", () => {
  const p = pointAt(X8, X8_PASSES[0] + 60, 0);
  assert.equal(otherLateral(X8, p.x, p.y, locate(X8, p.x, p.y)), null);
  const q = pointAt(X8, X8_PASSES[1] + 5, 2.5), l = locate(X8, q.x, q.y, indexAt(X8, X8_PASSES[0]));
  const o = otherLateral(X8, q.x, q.y, l);
  assert.ok(o !== null && Math.abs(Math.abs(/** @type {number} */ (o)) - 2.5) < 0.3, `other ${o}`);
});

test("crossover ranges must not wrap past s = 0 (review)", () => {
  assert.throws(() => bakeTrack({ ...X8_DEF, crossover: [[0.95, 0.05]] }), /crossover/);
});
