// Wall collisions (docs/15 §2, moved from the retired car.js into kart.js): impact, scrub, slide, figure-8 junction.
import { test } from "node:test";
import assert from "node:assert/strict";
import { collideWall, RADIUS, SUBSTEP } from "../kart.js";
import { bakeTrack, locate, pointAt, wallOffset, wallAt } from "../track.js";
import { trackById } from "../tracks/index.js";

const VMAX = 40;
const track = bakeTrack(/** @type {any} */ (trackById("downtown")));
/** @param {number} x @param {number} y @param {number} h */
const createCar = (x, y, h) => ({ x, y, h, v: 0, lat: 0 });
/** World velocity. @param {any} c */
const vel = (c) => [c.v * Math.cos(c.h) - c.lat * Math.sin(c.h), c.v * Math.sin(c.h) + c.lat * Math.cos(c.h)];

/** A car at the wall at sample 40, its velocity `speed` at `angle` from straight into the wall. */
function atWall(speed, angle) {
  const p = track.samples[40], W = wallOffset(track);
  // Outward = +normal (left side). Heading: into the wall rotated toward the tangent.
  const ox = p.nx, oy = p.ny, tx = p.tx, ty = p.ty;
  const dx = ox * Math.cos(angle) + tx * Math.sin(angle), dy = oy * Math.cos(angle) + ty * Math.sin(angle);
  const c = createCar(p.x + ox * (W - RADIUS + 0.3), p.y + oy * (W - RADIUS + 0.3), Math.atan2(dy, dx));
  c.v = speed;
  return { c, p, W };
}

test("wall: head-on hit pushes back inside, removes outward velocity, returns impact", () => {
  const { c, W } = atWall(20, 0);
  const impact = collideWall(c, track, locate(track, c.x, c.y, 40));
  assert.ok(Math.abs(impact - 20) < 0.5, `impact ${impact}`);
  const l = locate(track, c.x, c.y, 40);
  assert.ok(l.lateral <= W - RADIUS + 1e-6, `lat ${l.lateral}`);
  assert.ok(Math.hypot(c.v, c.lat) < 1, `speed ${Math.hypot(c.v, c.lat)}`);
});

test("wall: 45° hit scrubs ~40 % of the remaining speed", () => {
  const { c, p } = atWall(20, Math.PI / 4);
  const impact = collideWall(c, track, locate(track, c.x, c.y, 40));
  assert.ok(impact > 8, `impact ${impact}`);
  const [vx, vy] = vel(c);
  const b = track.samples[41], ex = b.x - p.x, ey = b.y - p.y, el = Math.hypot(ex, ey); // the wall segment's outward normal
  assert.ok(vx * (-ey / el) + vy * (ex / el) <= 1e-6, "no outward velocity");
  assert.ok(Math.abs(Math.hypot(vx, vy) - 20 * Math.SQRT1_2 * 0.6) < 0.6, `speed ${Math.hypot(vx, vy)}`);
});

test("glancing wall hit slides along it (keeps most tangential speed)", () => {
  const { c } = atWall(20, (80 * Math.PI) / 180);
  const impact = collideWall(c, track, locate(track, c.x, c.y, 40));
  assert.ok(impact > 0 && impact < 8, `impact ${impact}`);
  assert.ok(Math.hypot(c.v, c.lat) > 19, `speed ${Math.hypot(c.v, c.lat)}`);
});

test("inside the wall line: no collision", () => {
  const p = pointAt(track, 100, 5);
  const c = createCar(p.x, p.y, p.h); c.v = 30;
  assert.equal(collideWall(c, track, locate(track, c.x, c.y)), 0);
  assert.equal(c.v, 30);
});

test("top speed into wall in SUBSTEP steps never passes wall", () => {
  const { c, W } = atWall(VMAX, 0.2);
  const back = track.samples[40];
  c.x -= back.nx * 6; c.y -= back.ny * 6; // start 6 u inside, aimed out
  let hint = 40;
  for (let i = 0; i < Math.ceil(0.5 / SUBSTEP); i++) {
    c.x += Math.cos(c.h) * c.v * SUBSTEP; c.y += Math.sin(c.h) * c.v * SUBSTEP;
    const l = locate(track, c.x, c.y, hint); hint = l.i;
    collideWall(c, track, l);
    const after = locate(track, c.x, c.y, hint);
    assert.ok(Math.abs(after.lateral) <= W, `step ${i}: lat ${after.lateral}`);
  }
});

// ---- figure-8 crossover (#102) ----
import { X8, X8_PASSES } from "./x8.js";
import { indexAt, otherLateral, surfaceAt } from "../track.js";

test("no wall inside the crossover zone", () => {
  const s = X8_PASSES[0], p = pointAt(X8, s, wallOffset(X8) + 1);
  const c = createCar(p.x, p.y, p.h); c.v = 20;
  const loc = locate(X8, c.x, c.y, indexAt(X8, s));
  assert.equal(collideWall(c, X8, loc), 0);
  assert.equal(c.x, p.x);
  const q = pointAt(X8, s + 60, wallOffset(X8) + 1), d = createCar(q.x, q.y, q.h);
  assert.ok(collideWall(d, X8, locate(X8, d.x, d.y, indexAt(X8, s + 60))) >= 0);
  assert.notEqual(d.x, q.x, "outside the zone the wall still pushes back");
});

test("crossover is the union of both corridors: walls outside both, none inside either (review #1)", () => {
  const s = X8_PASSES[0];
  // inside the other branch's corridor (on its centreline, 12 u from this one): no wall
  const other = X8_PASSES[1], q = pointAt(X8, other + 12, 0);
  const a = createCar(q.x, q.y, 0); a.v = 20;
  assert.equal(collideWall(a, X8, locate(X8, a.x, a.y, indexAt(X8, s))), 0);
  assert.equal(a.x, q.x);
  // on the bisector, far outside both corridors: pushed back only by the overshoot, never a big snap
  const S = X8.samples[indexAt(X8, s)];
  const bis = { x: S.x + (S.tx + S.nx) * 25, y: S.y + (S.ty + S.ny) * 25 };
  const b = createCar(bis.x, bis.y, 0); b.v = 10;
  const before = { x: b.x, y: b.y };
  collideWall(b, X8, locate(X8, b.x, b.y, indexAt(X8, s)));
  const moved = Math.hypot(b.x - before.x, b.y - before.y);
  assert.ok(moved > 0 && moved < 25, `moved ${moved}`);
});

test("crossover surface: tarmac only within either branch's tarmac", () => {
  const s = X8_PASSES[0];
  const S = X8.samples[indexAt(X8, s)];
  const p = { x: S.x + S.nx * 12 + S.tx * 25, y: S.y + S.ny * 12 + S.ty * 25 }; // off both roads
  const l = locate(X8, p.x, p.y, indexAt(X8, s));
  assert.equal(surfaceAt(X8, l.lateral, otherLateral(X8, p.x, p.y, l)), "grass");
  const on = pointAt(X8, X8_PASSES[1] + 15, 1); // on the other road
  const lo = locate(X8, on.x, on.y, indexAt(X8, s));
  assert.equal(surfaceAt(X8, lo.lateral, otherLateral(X8, on.x, on.y, lo)), "tarmac");
});

// ---- the wall eases between samples (the fair's dirt apron grows 7 m over 12 m: 1.2 m per 2 m sample as a staircase) ----
const fairTrack = bakeTrack(/** @type {any} */ (trackById("fair")));

test("wallAt: equals wallOffset at every sample, on both sides, and wraps over the lap seam", () => {
  const S = fairTrack.samples;
  for (let i = 0; i < S.length; i++) for (const side of [-1, 1]) assert.equal(wallAt(fairTrack, { i, s: S[i].s }, side), wallOffset(fairTrack, i, side), `sample ${i}`);
  const n = S.length, end = { i: n - 1, s: fairTrack.length - 1e-6 };
  assert.ok(Math.abs(wallAt(fairTrack, end, 1) - wallOffset(fairTrack, 0, 1)) < 1e-3, "the end of the last segment is sample 0's wall");
  assert.equal(wallAt(fairTrack, { i: n - 1, s: 0 }, 1), wallOffset(fairTrack, 0, 1), "a point reading s = 0 at the end of the last segment (wrapped)");
});

test("wallAt across the fair's apron ease: continuous, monotone, no per-sample jump", () => {
  const S = fairTrack.samples, i0 = indexAt(fairTrack, 898), i1 = indexAt(fairTrack, 922);
  let maxStep = 0;
  for (let i = i0; i < i1; i++) maxStep = Math.max(maxStep, Math.abs(wallOffset(fairTrack, i + 1, -1) - wallOffset(fairTrack, i, -1)));
  assert.ok(maxStep > 1.0, `the apron really eases by ~1.2 m per sample (${maxStep.toFixed(2)})`);
  const dx = 0.05, seg = S[i0 + 1].s - S[i0].s;
  let prev = wallAt(fairTrack, { i: i0, s: S[i0].s }, -1), grew = 0;
  for (let s = S[i0].s + dx; s <= S[i1].s; s += dx) {
    const i = indexAt(fairTrack, s), w = wallAt(fairTrack, { i, s }, -1);
    assert.ok(w >= prev - 0.01, `monotone (the road narrows 7 mm per sample) at s ${s.toFixed(2)}`);
    assert.ok(w - prev <= (maxStep / seg) * dx * 1.01 + 1e-9, `no jump at s ${s.toFixed(2)}: ${(w - prev).toFixed(4)}`);
    grew += w - prev; prev = w;
  }
  assert.ok(grew > 5, `the wall moved out by ${grew.toFixed(2)} m over the ease`);
  assert.equal(wallAt(fairTrack, { i: i0, s: S[i0].s + seg / 2 }, -1), (wallOffset(fairTrack, i0, -1) + wallOffset(fairTrack, i0 + 1, -1)) / 2, "halfway is the mean");
});

test("collideWall uses the eased wall: a car mid-segment in the ease is held where the barrier is drawn", () => {
  const S = fairTrack.samples;
  let i = indexAt(fairTrack, 909), s = S[i].s + (S[i + 1].s - S[i].s) / 2;
  const w0 = wallOffset(fairTrack, i, -1), w1 = wallOffset(fairTrack, i + 1, -1), mid = (w0 + w1) / 2;
  assert.ok(w1 - w0 > 1.0);
  const p = pointAt(fairTrack, s, -(mid - RADIUS + 0.4));          // 0.4 m into the eased wall, but inside the old step wall (w0 .. w1)
  const c = { x: p.x, y: p.y, h: p.h, v: 20, lat: 0 };
  const l = locate(fairTrack, c.x, c.y, i);
  assert.ok(Math.abs(Math.abs(l.lateral) - (mid - RADIUS + 0.4)) < 0.05);
  collideWall(c, fairTrack, l);
  const after = locate(fairTrack, c.x, c.y, i);
  assert.ok(Math.abs(after.lateral) <= wallAt(fairTrack, after, -1) - RADIUS + 0.02, `pushed inside the eased wall (${Math.abs(after.lateral).toFixed(2)})`);
  assert.ok(Math.abs(after.lateral) > wallAt(fairTrack, after, -1) - RADIUS - 0.15, "and not further than the wall asks");
});
