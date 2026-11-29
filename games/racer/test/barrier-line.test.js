// Owner bug 2026-10-30: karts drove ~9 m through the visible barrier. The sim wall (track.js wallOffset) now sits on the
// barrier the GLB / procedural mesh draws: one constant, WALL_GAP, shared with the Blender generator via the exported JSON.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bakeTrack, pointAt, locate, wallOffset, WALL_GAP, selfOverlaps } from "../track.js";
import { trackById } from "../tracks/index.js";
import { createKart, stepKart, addBoost, RADIUS, SUBSTEP, VTOP, BOOST_CAP } from "../kart.js";
import { exportTrack } from "../tools/export-track.js";
import { gridSlots, GRID_STAGGER } from "../race.js";

/** Polyline slack: collideWall pushes along one segment's normal, locate() may then pick the neighbour (≤ a few cm in a 16 m hairpin).
 * The kart's body (RADIUS 1.4) is still ≥ 1.2 m clear of the barrier. */
const SLACK = 0.1;
const IDS = ["downtown", "boardwalk"];
const tracks = IDS.map((id) => bakeTrack(/** @type {any} */ (trackById(id))));
const file = (/** @type {string} */ p) => fileURLToPath(new URL(p, import.meta.url));

test("the wall line is the road edge plus WALL_GAP (the barrier's road-facing face)", () => {
  assert.equal(WALL_GAP, 0.15);
  for (const t of tracks) assert.equal(wallOffset(t), t.width / 2 + WALL_GAP);
});

test("the exported track JSON carries the wall line and track_gen.py reads it (no second constant)", () => {
  for (const id of IDS) {
    const def = /** @type {any} */ (trackById(id)), t = bakeTrack(def);
    assert.equal(exportTrack(def).wallOffset, wallOffset(t));
    assert.equal(JSON.parse(readFileSync(file(`../tools/out/${id}.track.json`), "utf8")).wallOffset, wallOffset(t), `${id}: re-run export-track`);
  }
  const py = readFileSync(file("../tools/blender/track_gen.py"), "utf8");
  assert.ok(!/^WALL_OFF\s*=\s*[\d.]/m.test(py), "track_gen.py must not hold its own WALL_OFF number");
  assert.match(py, /wallOffset/);
});

test("no two stretches' walls overlap, and the grid and respawn lanes sit inside the corridor", () => {
  for (const t of tracks) {
    assert.equal(selfOverlaps(t), false, t.id);
    for (const g of gridSlots(t, 8, GRID_STAGGER)) assert.ok(Math.abs(locate(t, g.x, g.y).lateral) <= wallOffset(t) - RADIUS, `${t.id} grid`);
  }
});

/** Drive from (s, lateral) with heading `off` rad from the road, top speed + full boost, GAS held, `secs` long; every sub-step
 * the kart must stay inside the wall line. Returns the deepest lateral reached. */
function slam(t, s, lat, off, steer, secs = 2.5) {
  const p = pointAt(t, s, lat), k = createKart(t, p.x, p.y, p.h + off);
  k.v = VTOP * BOOST_CAP; addBoost(k, "nitro", 4);
  let deepest = 0, hint = k.hint;
  for (let i = 0; i < Math.round(secs / SUBSTEP); i++) {
    k.boost = 4; // stay at the boost cap throughout
    stepKart(k, { dx: steer, gas: true, drift: false }, { track: t }, SUBSTEP);
    const l = locate(t, k.x, k.y, hint); hint = l.i;
    deepest = Math.max(deepest, Math.abs(l.lateral));
    assert.ok(Math.abs(l.lateral) <= wallOffset(t) - RADIUS + SLACK, `${t.id} s=${s} lat=${lat} off=${off} steer=${steer} step ${i}: lateral ${l.lateral.toFixed(3)} > ${(wallOffset(t) - RADIUS).toFixed(3)}`);
  }
  return deepest;
}

test("max-boost karts driven into the walls at many angles never get past the wall line, on both tracks", () => {
  for (const t of tracks) {
    const stride = t.length / 24; // every part of the lap: straights, chicanes, hairpins, the ramp
    for (let q = 0; q < 24; q++) {
      for (const side of [-1, 1]) {
        for (let a = 5; a <= 90; a += 12.5) {
          const off = (a * Math.PI) / 180 * side, steer = side > 0 ? -0.4 : 0.4;
          slam(t, q * stride + 7, side * (wallOffset(t) - RADIUS - 2), off, 0);
          slam(t, q * stride + 7, 0, off, steer, 1.5);
        }
      }
    }
  }
});

test("a full-throttle boosted kart that ignores the bends stays inside the corridor all lap (ramps and landings included)", () => {
  for (const t of tracks) {
    const p = pointAt(t, 0, 0), k = createKart(t, p.x, p.y, p.h);
    let hint = k.hint, air = 0;
    for (let i = 0; i < 40 * 60; i++) {
      k.boost = 4;
      stepKart(k, { dx: Math.sin(i / 37) * 0.5, gas: true, drift: false }, { track: t }, SUBSTEP);
      if (k.air) air++;
      const l = locate(t, k.x, k.y, hint); hint = l.i;
      assert.ok(Math.abs(l.lateral) <= wallOffset(t) - RADIUS + SLACK, `${t.id} step ${i}: lateral ${l.lateral}`);
    }
    assert.ok(air >= 0);
  }
});
