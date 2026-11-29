// Laps, checkpoints, positions, wrong way and respawn (docs/15 §3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEntry, progress, order, watch, gridSlots, respawnPoint, LAPS, LANE, STAGGER, WRONG_AFTER, STUCK_AFTER, RESET_HOLD, GHOST_LEN } from "../race.js";
import { bakeTrack, locate } from "../track.js";
import { trackById } from "../tracks/index.js";

const track = bakeTrack(/** @type {any} */ (trackById("downtown")));
const L = track.length, CP = track.checkpoints;

/** Drive an entry from s `a` forward (or back if `b < a`) to `b` in 1 u steps; returns the events.
 * Times advance 0.02 s per step. @param {any} e @param {number} a @param {number} b @param {{ t: number }} clock */
function drive(e, a, b, clock) {
  const out = [];
  const dir = Math.sign(b - a);
  let s = a;
  while (dir > 0 ? s < b : s > b) {
    const next = dir > 0 ? Math.min(b, s + 1) : Math.max(b, s - 1);
    clock.t += 0.02;
    const ev = progress(e, track, ((s % L) + L) % L, ((next % L) + L) % L, clock.t);
    if (ev) out.push(ev);
    s = next;
  }
  return out;
}

test("grid start does not count a lap; cp 1 fires once at length/8", () => {
  const e = createEntry(), clock = { t: 0 };
  const evs = drive(e, -6, 10, clock);
  assert.deepEqual(evs, []);
  assert.equal(e.lap, 0); assert.equal(e.next, 1);
  const more = drive(e, 10, CP[1] + 2, clock);
  assert.deepEqual(more.map((x) => x.t), ["cp"]);
  assert.equal(more[0].cp, 1);
  assert.equal(e.next, 2);
});

test("full lap in order counts once, time = raceTime − lapStart", () => {
  const e = createEntry(), clock = { t: 0 };
  const evs = drive(e, -6, L + 3, clock);
  const laps = evs.filter((x) => x.t === "lap");
  assert.equal(laps.length, 1);
  assert.equal(e.lap, 1);
  assert.equal(evs.filter((x) => x.t === "cp").length, 7);
  assert.ok(Math.abs(laps[0].time - e.lapTimes[0]) < 1e-9);
  assert.ok(laps[0].time > 0 && laps[0].time <= clock.t);
  assert.equal(e.next, 1);
});

test("skipping a checkpoint (teleport past cp3) → crossing 0 does not count", () => {
  const e = createEntry(), clock = { t: 0 };
  drive(e, -6, CP[2] + 1, clock);
  assert.equal(e.next, 3);
  const evs = drive(e, CP[4] + 1, L + 3, clock); // jumped from cp2 to past cp4
  assert.equal(evs.filter((x) => x.t === "lap").length, 0);
  assert.equal(e.lap, 0);
});

test("reverse over line then forward does not count", () => {
  const e = createEntry(), clock = { t: 0 };
  drive(e, L - 6, L + 5, clock);       // over the line at the start: nothing
  drive(e, L + 5, L - 20, clock);      // back over it
  const evs = drive(e, L - 20, L + 5, clock);
  assert.equal(evs.filter((x) => x.t === "lap").length, 0);
  assert.equal(e.lap, 0); assert.equal(e.next, 1);
  // after a full lap, reversing over the line and forward again adds nothing either
  drive(e, 5, L + 3, clock);
  assert.equal(e.lap, 1);
  drive(e, L + 3, L - 10, clock);
  drive(e, L - 10, L + 3, clock);
  assert.equal(e.lap, 1);
});

test("3rd lap → finish with total time; lapTimes length 3; bestLap = min", () => {
  const e = createEntry(), clock = { t: 0 };
  const evs = drive(e, -6, LAPS * L + 3, clock);
  const fin = evs.filter((x) => x.t === "finish");
  assert.equal(fin.length, 1);
  assert.equal(e.finished, true);
  assert.equal(e.lapTimes.length, 3);
  assert.equal(e.bestLap, Math.min(...e.lapTimes));
  assert.ok(Math.abs(/** @type {number} */ (e.time) - fin[0].time) < 1e-9);
  assert.equal(evs.filter((x) => x.t === "lap").length, 2, "laps 1–2 are 'lap', lap 3 is 'finish'");
  // nothing more once finished
  assert.deepEqual(drive(e, 3, L + 3, clock), []);
});

test("order: more laps first; same lap → further cp; same cp → further s; finished by time", () => {
  const clock = { t: 0 };
  const a = createEntry(), b = createEntry(), c = createEntry(), d = createEntry();
  drive(a, -6, L + 10, clock);              // lap 1, just past the line
  drive(b, -12, CP[5] + 2, clock);          // lap 0, cp5
  drive(c, -12, CP[5] + 30, clock);         // lap 0, cp5, further on
  drive(d, -6, 4, clock);                   // just crossed the start line
  assert.deepEqual(order([["b", b], ["d", d], ["a", a], ["c", c]], L), ["a", "c", "b", "d"]);
  const g1 = createEntry(), g2 = createEntry();
  drive(g1, L - 12, L - 7, clock); drive(g2, L - 6, L - 5, clock);
  assert.deepEqual(order([["g1", g1], ["g2", g2]], L), ["g2", "g1"], "on the grid, the car nearer the line leads");
  assert.deepEqual(order([["g2", g2], ["d", d]], L), ["d", "g2"], "past the line beats still on the grid");
  const f1 = createEntry(), f2 = createEntry();
  Object.assign(f1, { finished: true, time: 90 }); Object.assign(f2, { finished: true, time: 80 });
  assert.deepEqual(order([["f1", f1], ["a", a], ["f2", f2]], L), ["f2", "f1", "a"]);
});

test("a crossing inside a sub-step is timed where it happened, not at the step end (review #2)", () => {
  const e = createEntry();
  Object.assign(e, { lap: 2, next: 0, cpS: CP[7] });
  // step from 0.25 u before the line to 0.75 u past it, the step ending at t = 10 and lasting 0.1 s
  const ev = progress(e, track, L - 0.25, 0.75, 10, 0.1);
  assert.equal(ev?.t, "finish");
  assert.ok(Math.abs(/** @type {any} */ (ev).time - (10 - 0.1 + 0.025)) < 1e-9, `time ${/** @type {any} */ (ev).time}`);
});

test("order: a car that reversed far behind its checkpoint ranks behind (review #4)", () => {
  const clock = { t: 0 };
  const a = createEntry(), b = createEntry();
  drive(a, -6, CP[3] + 5, clock);
  drive(b, -6, CP[3] + 5, clock);
  drive(b, CP[3] + 5, CP[3] - 500, clock); // b reverses 500 u back
  assert.deepEqual(order([["b", b], ["a", a]], L), ["a", "b"]);
});

test("wrong way survives ds = 0 steps (outer verge of a bend) (review #3)", () => {
  const e = createEntry();
  let r = null;
  for (let i = 0; i < 40; i++) r = watch(e, i % 3 ? -0.2 : 0, 6, { gas: false, brake: true }, 0.05);
  assert.equal(r, "wrongway");
});

test("wrong way after 1.5 s of negative ds, clears when going forward", () => {
  const e = createEntry();
  let r = null;
  for (let t = 0; t < WRONG_AFTER - 0.1; t += 0.05) r = watch(e, -0.5, 10, { gas: true, brake: false }, 0.05);
  assert.equal(r, null);
  for (let i = 0; i < 4; i++) r = watch(e, -0.5, 10, { gas: true, brake: false }, 0.05);
  assert.equal(r, "wrongway");
  r = watch(e, 0.5, 10, { gas: true, brake: false }, 0.05);
  assert.equal(r, null);
  assert.equal(e.wrongT, 0);
});

test("stuck: |v| < 2 with gas for 3 s → respawn; brake-only standstill does not", () => {
  const e = createEntry();
  let r = null, t = 0;
  while (r !== "respawn" && t < 5) { r = watch(e, 0, 0.5, { gas: true, brake: false }, 0.05); t += 0.05; }
  assert.equal(r, "respawn");
  assert.ok(Math.abs(t - STUCK_AFTER) < 0.06, `t ${t}`);
  assert.ok(Math.abs(e.ghostT - GHOST_LEN) < 1e-9);
  const f = createEntry();
  for (let i = 0; i < 200; i++) assert.notEqual(watch(f, 0, 0, { gas: false, brake: true }, 0.05), "respawn");
});

test("manual reset: gas+brake 1.5 s → respawn; ghost counts down", () => {
  const e = createEntry();
  let r = null, t = 0;
  while (r !== "respawn" && t < 5) { r = watch(e, 0, 5, { gas: true, brake: true }, 0.05); t += 0.05; }
  assert.ok(Math.abs(t - RESET_HOLD) < 0.06, `t ${t}`);
  watch(e, 0.5, 20, { gas: true, brake: false }, 0.4);
  assert.ok(Math.abs(e.ghostT - (GHOST_LEN - 0.4)) < 1e-9);
  watch(e, 0.5, 20, { gas: true, brake: false }, 2);
  assert.equal(e.ghostT, 0);
});

test("respawnPoint is on the lane at the last checkpoint, heading along track", () => {
  const e = createEntry(), clock = { t: 0 };
  drive(e, -6, CP[3] + 20, clock);
  for (const seat of [0, 1]) {
    const p = respawnPoint(track, e, seat);
    const l = locate(track, p.x, p.y);
    assert.ok(Math.abs(l.s - CP[3]) < 0.2, `s ${l.s}`);
    assert.ok(Math.abs(l.lateral - (seat ? -LANE : LANE)) < 0.1);
    const s = track.samples[l.i];
    assert.ok(Math.cos(p.h) * s.tx + Math.sin(p.h) * s.ty > 0.99);
  }
});

test("gridSlots both behind s = 0, P2 6 u further back, opposite lanes", () => {
  const [a, b] = gridSlots(track);
  const la = locate(track, a.x, a.y), lb = locate(track, b.x, b.y);
  assert.ok(Math.abs(la.s - (L - 6)) < 0.2, `a ${la.s}`);
  assert.ok(Math.abs(lb.s - (L - 6 - STAGGER)) < 0.2, `b ${lb.s}`);
  assert.ok(Math.abs(la.lateral - LANE) < 0.1 && Math.abs(lb.lateral + LANE) < 0.1);
});

// ---- figure-8 crossover (#102) ----
import { MAX_STEP, respawnAt } from "../race.js";
import { X8 } from "./x8.js";

test("a teleport-sized step crosses no checkpoint", () => {
  assert.equal(MAX_STEP, 10);
  const e = createEntry(), clock = { t: 0 };
  drive(e, -6, CP[1] - 5, clock);
  assert.equal(e.next, 1);
  assert.equal(progress(e, track, CP[1] - 5, CP[1] + 400, 1), null);
  assert.equal(e.next, 1);
  assert.ok(Math.abs(e.s - (CP[1] + 400)) < 1e-9, "s still follows the car");
  e.wrongT = 1;
  watch(e, -400, 20, { gas: true, brake: false }, 0.05);
  assert.equal(e.wrongT, 1, "a teleport step leaves wrong-way alone");
});

test("respawnAt locates on the checkpoint's own branch", () => {
  for (const k of [2, 6]) {
    const e = createEntry();
    e.cpS = X8.checkpoints[k];
    for (const seat of [0, 1]) {
      const r = respawnAt(X8, e, seat);
      assert.ok(Math.abs(r.s - e.cpS) < 0.5, `cp${k} seat ${seat}: s ${r.s} vs ${e.cpS}`);
      assert.equal(r.i, locate(X8, r.x, r.y, r.i).i);
    }
  }
});

test("gridSlots: four cars, two lanes, each row further back", () => {
  const slots = gridSlots(track);
  assert.equal(slots.length, 4);
  slots.forEach((p, seat) => {
    const l = locate(track, p.x, p.y);
    assert.ok(Math.abs(l.lateral - (seat % 2 ? -LANE : LANE)) < 0.1, `seat ${seat} lane`);
    assert.ok(Math.abs(l.s - (L - 6 - seat * STAGGER)) < 0.2, `seat ${seat} s ${l.s}`);
  });
});

test("respawnPoint for seats 2 and 3 uses the same lanes as 0 and 1", () => {
  const e = createEntry();
  for (const seat of [2, 3]) {
    const p = respawnPoint(track, e, seat), l = locate(track, p.x, p.y);
    assert.ok(Math.abs(l.lateral - (seat % 2 ? -LANE : LANE)) < 0.1);
  }
});
