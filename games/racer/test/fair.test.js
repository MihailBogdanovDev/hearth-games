// @ts-check
// Hilltop Fair (docs/31 §2): the layout-tool track meets its design numbers (lap, corner mix, start, items, jump, pads, banking, height).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, selfOverlaps, bankAt, widthAt } from "../track.js";
import { fair } from "../tracks/fair.js";
import { TRACKS_V2, trackById } from "../tracks/index.js";
import { analyze, violations } from "../tools/check-track.js";
import { refDriver, cutterDriver, simulate } from "./drivers2.js";

const t = bakeTrack(fair), r = analyze(t);

test("fair is registered second, day, 3 laps, on the procedural mesh", () => {
  assert.equal(TRACKS_V2[1].id, "fair");
  assert.equal(trackById("fair")?.name, "Hilltop Fair");
  assert.equal(t.time, "day");
  assert.equal(t.laps, 3);
  assert.equal(t.dressing, "fair");
});

test("fair passes the checker", () => {
  assert.deepEqual(violations(r), []);
  assert.equal(selfOverlaps(t), false);
});

test("fair lap is 1,280–1,350 m", () => {
  assert.ok(r.length >= 1280 && r.length <= 1350, `lap ${r.length.toFixed(0)}`);
});

test("fair corners: 9–11, one hairpin, a drift-tier mix", () => {
  const c = r.corners;
  assert.ok(c.length >= 9 && c.length <= 11, `${c.length} corners`);
  assert.ok(r.minRadius >= 22, `min radius ${r.minRadius.toFixed(1)}`);
  assert.equal(c.filter((q) => q.radius < 30).length, 1, "exactly one corner under 30 m (the hairpin)");
  assert.ok(c.filter((q) => q.arc >= 44).length >= 5, "at least 5 corners long enough for the top drift tier");
  assert.ok(c.filter((q) => q.arc < 44).length >= 2, "at least 2 short ones");
});

test("fair start: a long wide straight before a gentle first corner", () => {
  const first = r.corners.reduce((a, q) => (q.s < a.s ? q : a));
  assert.ok(first.s >= 100, `first corner at s ${first.s.toFixed(0)}`);
  assert.ok(first.radius >= 40, `first corner radius ${first.radius.toFixed(1)}`);
  assert.ok(first.width >= 16, `first corner width ${first.width.toFixed(1)}`);
  for (let s = 0; s <= 120; s += 5) assert.ok(widthAt(t, s) >= 16, `width ${widthAt(t, s).toFixed(1)} at s ${s}`);
});

test("fair items: 3 rows, spread, none at the start", () => {
  const rows = /** @type {number[]} */ (t.itemRows.map((q) => q.s)).sort((a, b) => a - b);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((s) => s > 120), "none in s 0–120");
  assert.ok(rows[0] <= 250, `first row at ${rows[0].toFixed(0)}`);
  for (let i = 0; i < rows.length; i++) {
    /** @type {number} */ const gap = i + 1 < rows.length ? rows[i + 1] - rows[i] : rows[0] + t.length - rows[i];
    assert.ok(gap <= 0.4 * t.length, `gap ${gap.toFixed(0)} m after row ${i}`);
  }
});

test("fair jump: one ramp with a clear runout", () => {
  assert.equal(r.ramps.length, 1);
  assert.ok(r.ramps[0].runout >= 45, `runout ${r.ramps[0].runout.toFixed(0)}`);
});

test("fair pads: a centre pad on the climb, an offset one on the carousel exit", () => {
  assert.equal(t.boosts.length, 2);
  const centre = t.boosts.filter((b) => b.lateral === 0), off = t.boosts.filter((b) => Math.abs(b.lateral) >= 4);
  assert.equal(centre.length, 1);
  assert.equal(off.length, 1);
  assert.ok(centre[0].s > 650 && centre[0].s < 900, `climb pad at s ${centre[0].s.toFixed(0)}`);
  assert.ok(off[0].s >= 600 && off[0].s <= 640, `exit pad at s ${off[0].s.toFixed(0)}`);
});

test("fair banking is on-camber (R +, L -); the carousel peaks at 10–14°", () => {
  for (const [i, c] of r.corners.entries()) {
    const sg = c.dir === "R" ? 1 : -1;
    for (let s = c.s; s <= c.end; s += 1) {
      const b = bankAt(t, s % t.length);
      assert.ok(b * sg >= -0.5, `corner ${i + 1} (${c.dir}) at s ${s.toFixed(0)}: bank ${b.toFixed(2)}`);
    }
  }
  const car = r.corners.find((q) => Math.abs(q.s - 494) <= 15); // the Lakeside Carousel, by position
  assert.ok(car, "a corner starts near s 494");
  let peak = 0;
  for (let s = car.s; s <= car.end; s += 1) peak = Math.max(peak, Math.abs(bankAt(t, s)));
  assert.ok(peak >= 10 && peak <= 14, `carousel peak bank ${peak.toFixed(1)}°`);
});

test("fair height: 8–10 m of climb, grade at most 8.5 %", () => {
  const range = r.zMax - r.zMin;
  assert.ok(range >= 8 && range <= 10, `z range ${range.toFixed(1)}`);
  assert.ok(r.maxGrade <= 0.085, `grade ${(100 * r.maxGrade).toFixed(1)} %`);
});

// --- the hairpin shortcut (docs/31 §2: "One shortcut") ---------------------------------------------------------------------------
const apron = t.aprons[0], HW = 8;                                        // the hairpin apron; the road there is 16 m wide
const lap = (/** @type {import('./drivers2.js').Driver} */ d) => simulate(t, d, { laps: 3 });

test("fair shortcut saves 0.5–1.5 s", () => {
  const ref = lap(refDriver());
  // the line that pays: swing out early onto the apron, hold 1 m off its wall through the apex (40–70 m in), swing back
  const cut = lap(cutterDriver(apron.s + 40, apron.s + 70, -(HW + apron.width - 1), 20));
  assert.equal(ref.respawns, 0);
  assert.equal(cut.respawns, 0, "cutting the apron never respawns");
  const saved = (ref.time - cut.time) / 3;
  assert.ok(saved >= 0.5 && saved <= 1.5, `saved ${saved.toFixed(2)} s/lap (ref ${ref.time.toFixed(2)}, cut ${cut.time.toFixed(2)})`);
});

test("a wide, slow miss onto the apron costs about a second, never a respawn", () => {
  const base = simulate(t, refDriver()), cutter = cutterDriver(apron.s + 26, apron.s + 54, -(HW + apron.width * 0.75), 10);
  let braking = false, dirt = 0;
  /** @type {import('./drivers2.js').Driver} */
  const miss = (st) => { // brakes to 8 m/s while it runs across the apron's outer half for 20 m
    const o = cutter(st), on = st.kart.s >= apron.s + 26 && st.kart.s <= apron.s + 54;
    if (on && st.kart.v > 8) braking = true; else if (!on || st.kart.v <= 8) braking = false;
    if (st.kart.surface === "dirt") dirt += Math.abs(st.kart.v) * st.dt; // metres actually driven on the apron
    return braking ? { ...o, gas: false, brake: true, drift: false } : o;
  };
  miss.reset = () => cutter.reset?.();
  const slow = simulate(t, miss);
  assert.equal(slow.respawns, 0);
  assert.ok(dirt >= 20, `only ${dirt.toFixed(1)} m on the dirt: the miss must really run on the apron`);
  const lost = slow.time - base.time;
  assert.ok(lost >= 0.5 && lost <= 2.0, `lost ${lost.toFixed(2)} s over ${dirt.toFixed(0)} m of dirt`);
});

test("an apron with a factor may not overlap another apron (af is per sample)", () => {
  const a = t.aprons[0];
  assert.throws(() => bakeTrack({ ...fair, aprons: [a, { ...a, side: "left", s: a.s + 20, factor: undefined }] }), /overlap/);
  assert.throws(() => bakeTrack({ ...fair, aprons: [{ ...a, factor: undefined }, { ...a, side: "left", s: a.s + a.len - 5, factor: 0.8 }] }), /overlap/);
  assert.doesNotThrow(() => bakeTrack({ ...fair, aprons: [a, { ...a, side: "left", s: a.s + a.len + 10, factor: undefined }] }));
});
