// @ts-check
// Layout tool (docs/31 §4.1): straights and arcs in, a closed TrackDef out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, bankAt, heightAt, widthAt } from "../track.js";
import { turtle, walk, solveFree } from "../layout.js";

const near = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ tol, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (±${tol})`);
/** Largest |Δbank| per metre on the baked track, sampled every 0.5 m round the whole lap (seam included). @param {import('../track.js').Track} t */
const maxSlope = (t) => {
  let worst = 0;
  for (let s = 0; s < t.length; s += 0.5) worst = Math.max(worst, Math.abs(bankAt(t, s + 1) - bankAt(t, s)));
  return worst;
};
/** @typedef {import("../layout.js").LayoutDesign} Design */
/** @param {Partial<Design>} [over] @returns {Design} */
const square = (over = {}) => ({
  id: "sq", name: "Square", width: 12, free: [0, 2],
  segs: /** @type {import("../layout.js").Seg[]} */ ([{ L: 60 }, { dir: "R", a: 90, r: 30 }, { L: 60 }, { dir: "R", a: 90, r: 30 }, { L: 60, mark: "far" }, { dir: "R", a: 90, r: 30 }, { L: 60 }, { dir: "R", a: 90, r: 30 }]),
  ...over,
});
test("turtle closes the loop", () => {
  const d = square(), t = bakeTrack(turtle(d)), w = walk(d.segs, solveFree(d.segs, d.free));
  near(w.pts[0].x, w.pts[w.pts.length - 1].x, 0.01, "x");
  near(w.pts[0].y, w.pts[w.pts.length - 1].y, 0.01, "y");
  near(t.length, w.s, 1, "baked length");
});

test("free straights are solved, not guessed", () => {
  // wrong placeholders in the free slots still land on the same loop as the right ones
  const d = square({ segs: square().segs.map((g, i) => (i === 0 || i === 2 ? { L: 1 } : g)) });
  const f = solveFree(d.segs, d.free);
  near(f[0], 60, 0.01, "free #0");
  near(f[2], 60, 0.01, "free #2");
  assert.deepEqual(turtle(d).points, turtle(square()).points);
});

test("a design that cannot close throws", () => {
  // shorten the straight opposite free #0: the loop would need free #0 = 10 m, under the 20 m floor
  const d = square({ segs: square().segs.map((g, i) => (i === 4 ? { ...g, L: 10 } : g)) });
  assert.throws(() => turtle(d), (/** @type {Error} */ e) => e instanceof Error && /#0\b/.test(e.message) && /10\.0 m/.test(e.message));
});

test("marks and offsets place features", () => {
  const d = square({ ramps: [{ s: "far", ds: 17, len: 8, lift: 1 }], boosts: [{ s: 100, lateral: 0, len: 6 }], itemRows: [{ s: "far" }] });
  const def = turtle(d), w = walk(d.segs, solveFree(d.segs, d.free));
  near(def.ramps?.[0].s ?? NaN, w.marks.far + 17, 0.5, "ramp");
  assert.ok(!("ds" in (def.ramps?.[0] ?? {})), "ds is consumed");
  near(def.boosts?.[0].s ?? NaN, 100, 1e-6, "boost");
  near(def.itemRows?.[0].s ?? NaN, w.marks.far, 0.5, "row");
});

test("keyframes ease", () => {
  const d = square({ z: [[40, 0], [140, 2]], w: [[0, 12], ["far", 16]] });
  const t = bakeTrack(turtle(d));
  near(heightAt(t, 90), 1, 0.05, "midpoint");
  near(heightAt(t, 10), 0, 0.05, "before");
  near(heightAt(t, 200), 2, 0.05, "after");
  near(widthAt(t, 200), 16, 0.05, "width held after the last key");
});

test("arc banking eases and follows the turn's side", () => {
  /** @type {Design} */
  const d = {
    id: "wob", name: "Wobble", width: 12, free: [0, 2],
    segs: [{ L: 60 }, { dir: "R", a: 90, r: 50, bank: 12, mark: "r" }, { L: 60 }, { dir: "R", a: 90, r: 50 }, { L: 200 }, { dir: "R", a: 90, r: 50 },
      { L: 80 }, { dir: "L", a: 40, r: 50, bank: 5, mark: "l" }, { dir: "R", a: 40, r: 50 }, { dir: "R", a: 90, r: 50 }, { L: 40 }],
  };
  const def = turtle(d), t = bakeTrack(def), w = walk(d.segs, solveFree(d.segs, d.free));
  near(bankAt(t, w.marks.r + (Math.PI / 2) * 50 / 2), 12, 0.5, "right arc");
  near(bankAt(t, w.marks.l + (Math.PI / 180) * 40 * 50 / 2), -5, 0.5, "left arc");
  near(bankAt(t, 2), 0, 0.05, "flat on the first straight");
  assert.ok(maxSlope(t) <= 1.5, `bank changes ${maxSlope(t).toFixed(2)}°/m`);
});

test("deterministic", () => {
  assert.deepEqual(turtle(square()), turtle(square()));
});

/** A square with the given arc overrides: [seg index, extras]. @param {Record<number, any>} extra */
const withArcs = (extra) => square({ segs: square().segs.map((/** @type {any} */ g, /** @type {number} */ i) => (extra[i] ? { ...g, ...extra[i] } : g)) });

test("touching banked arcs do not add up", () => {
  /** @type {import("../layout.js").Seg[]} */
  const segs = [{ L: 60 }, { dir: "R", a: 45, r: 60, bank: 10 }, { dir: "R", a: 45, r: 60, bank: 10 }, { L: 60 }, { dir: "R", a: 90, r: 30 }, { L: 60 }, { dir: "R", a: 90, r: 30 }, { L: 60 }, { dir: "R", a: 90, r: 30 }];
  const t = bakeTrack(turtle({ id: "tt", name: "Touch", width: 12, free: [0, 3], segs }));
  let top = 0;
  for (let s = 0; s < t.length; s += 0.5) top = Math.max(top, Math.abs(bankAt(t, s)));
  assert.ok(top > 9.5 && top <= 10.7, `peak bank ${top} (the spline overshoots a little; summed windows gave 20)`);
  assert.ok(maxSlope(t) <= 1.5, `bank changes ${maxSlope(t).toFixed(2)}°/m`);
});

/** A loop whose first two arcs touch, banked (side, bank) each; the baked peak and slope. A same-side pair is a 90 degree
 * corner in two halves; an opposite pair is an S-bend on the first straight. @param {["L" | "R", number]} first @param {["L" | "R", number]} second */
const touching = (first, second) => {
  const same = first[0] === second[0], R90 = /** @type {const} */ ({ dir: "R", a: 90, r: 30 });
  /** @type {import("../layout.js").Seg[]} */
  const segs = [{ L: 60 }, { dir: first[0], a: 45, r: 60, bank: first[1] }, { dir: second[0], a: 45, r: 60, bank: second[1] },
    ...(same ? [{ L: 60 }, R90, { L: 60 }, R90, { L: 60 }, R90] : [R90, { L: 60 }, R90, { L: 140 }, R90, { L: 60 }, R90])];
  const t = bakeTrack(turtle({ id: "tt", name: "Touch", width: 12, free: same ? [0, 3] : [0, 4], segs }));
  let top = 0;
  for (let s = 0; s < t.length; s += 0.5) top = Math.max(top, Math.abs(bankAt(t, s)));
  return { top, slope: maxSlope(t) };
};

test("touching arcs with different bank targets ease between them", () => {
  const lr = touching(["R", 10], ["L", 10]);
  assert.ok(lr.slope <= 1.5, `R -> L bank changes ${lr.slope.toFixed(2)}°/m`);
  assert.ok(lr.top <= 10.7, `R -> L peak ${lr.top}`);
  const rr = touching(["R", 6], ["R", 12]);
  assert.ok(rr.slope <= 1.5, `6 -> 12 bank changes ${rr.slope.toFixed(2)}°/m`);
  assert.ok(rr.top <= 12.7, `6 -> 12 peak ${rr.top}`);
});

test("a banked arc at the end of the lap eases across the seam", () => {
  const d = withArcs({ 7: { bank: 8 } }), t = bakeTrack(turtle(d));
  assert.ok(bankAt(t, t.length - 1) > 1, "the last arc is banked right up to the seam");
  assert.ok(maxSlope(t) <= 1.5, `bank changes ${maxSlope(t).toFixed(2)}°/m`);
});

test("a big bank gets a longer ease", () => {
  const t = bakeTrack(turtle(withArcs({ 1: { bank: 16 } })));
  assert.ok(maxSlope(t) <= 1.5, `bank changes ${maxSlope(t).toFixed(2)}°/m`);
});

test("turns that do not close the heading throw, naming the turn total", () => {
  const d = square({ segs: square().segs.map((g, i) => (i === 7 ? { ...g, a: 80 } : g)) });
  assert.throws(() => turtle(d), /turns sum to -350.00°/);
});

test("bad designs throw", () => {
  assert.throws(() => turtle(square({ ramps: [{ s: "nope", len: 8, lift: 1 }] })), /no mark "nope"/);
  assert.throws(() => turtle(square({ free: [0, 4] })), /parallel/);
  assert.throws(() => turtle(square({ free: [0, 1] })), /free segment #1 is not a straight/);
});

test("placed features wrap into the lap", () => {
  const d = square({ ramps: [{ s: "far", ds: 400, len: 8, lift: 1 }, { s: 5, ds: -20, len: 8, lift: 1 }] }), def = turtle(d), L = walk(d.segs, solveFree(d.segs, d.free)).s;
  for (const r of def.ramps ?? []) assert.ok(r.s >= 0 && r.s < L, `ramp s ${r.s}`);
});
