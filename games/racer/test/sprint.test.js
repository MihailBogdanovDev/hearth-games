// Sunny Sprint Park (research §4): the layout passes the §1.3 limits, the wall follows the per-point width, the hairpin apron is
// dirt, item rows are 5 across, the export carries width, and six bots race three clean laps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, wallOffset, widthAt, surfaceAt, locate, pointAt, KERB, WALL_GAP } from "../track.js";
import { trackById, TRACKS_V2 } from "../tracks/index.js";
import { createKart, stepKart, collideKarts, SUBSTEP } from "../kart.js";
import { createBrain, decide } from "../bot.js";
import { createEntry, progress, watch, gridSlots, wrapDelta, GRID_STAGGER } from "../race.js";
import { createItems } from "../items.js";
import { exportTrack } from "../tools/export-track.js";
import { analyze, violations, LIMITS } from "../tools/check-track.js";
import { buildTrackMeshes, itemAnchors, sampleAt } from "../screen/track-mesh.js";
import { readFileSync } from "node:fs";
import { toJson } from "../tools/export-track.js";

const def = /** @type {any} */ (trackById("sprint"));
const t = bakeTrack(def);

test("sprint is the first (default) track, day, 3 laps", () => {
  assert.equal(TRACKS_V2[0].id, "sprint");
  assert.equal(t.name, "Sunny Sprint Park");
  assert.equal(t.time, "day");
  assert.equal(t.laps, 3);
});

test("check-track: the layout meets research §1.3 (lap, corner radius, ramp runout, item rows, grade)", () => {
  const r = analyze(t);
  assert.deepEqual(violations(r), []);
  assert.ok(r.length >= LIMITS.lapMin && r.length <= LIMITS.lapMax);
  assert.equal(r.ramps.length, 1);
  assert.equal(r.rows.length, 3);
  assert.ok(r.widthMin >= 13.9 && r.widthMax <= 18.1, `${r.widthMin}..${r.widthMax}`);
  assert.ok(r.zMin <= -1.9 && r.zMax >= 5.9, "−2 … +6 m");
  const car = r.corners.find((c) => c.dir === "L" && c.angle > 120);
  assert.ok(car && car.width >= 17.5, "the Carousel is a banked 18 m left");
  const bankMid = t.samples.find((p) => p.s >= car.s + car.arc / 2);
  assert.ok(bankMid && bankMid.bank <= -13, `Carousel bank ${bankMid?.bank}`);
});

test("per-point width: the wall follows it; old tracks are unchanged", () => {
  const S = t.samples;
  const a = S.find((p) => p.s > 20 && p.w >= 15.9), c = S.find((p) => p.w >= 17.9);
  assert.ok(a && c, "16 m on the straight, 18 m in the Carousel");
  const ia = S.indexOf(a), ic = S.indexOf(c);
  assert.ok(Math.abs(wallOffset(t, ic, 1) - (9 + WALL_GAP)) < 0.2);
  assert.ok(Math.abs(wallOffset(t, ia, 1) - (a.w / 2 + WALL_GAP)) < 1e-9);
  assert.ok(Math.abs(widthAt(t, c.s) - c.w) < 1e-9);
  const dt = bakeTrack(/** @type {any} */ (trackById("downtown")));
  assert.ok(dt.samples.every((p) => p.w === 12 && p.al === 0 && p.ar === 0));
  assert.equal(wallOffset(dt, 10), wallOffset(dt));
});

test("the hairpin apron is dirt on the inside (right) only, bounded by a wall", () => {
  assert.equal(def.aprons.length, 1);
  const ap = t.aprons[0], mid = ap.s + ap.len / 2, i = locate(t, pointAt(t, mid, 0).x, pointAt(t, mid, 0).y).i, w = t.samples[i].w;
  assert.equal(surfaceAt(t, -(w / 2 + KERB + 2), null, i), "dirt", "right of the kerb");
  assert.equal(surfaceAt(t, w / 2 + KERB + 2, null, i), "grass", "left has no apron");
  assert.equal(surfaceAt(t, -(w / 2), null, i), "tarmac");
  assert.ok(Math.abs(wallOffset(t, i, -1) - (w / 2 + 5 + WALL_GAP)) < 1e-9, "wall past the apron");
  assert.ok(Math.abs(wallOffset(t, i, 1) - (w / 2 + WALL_GAP)) < 1e-9);
  assert.equal(surfaceAt(t, -(w / 2 + 1.5)), "grass", "no sample index = the old uniform rule");
});

test("item rows are 5 boxes across inside the road; other tracks keep their count", () => {
  const w = createItems(t);
  assert.equal(w.boxes.length, 15);
  for (const b of w.boxes) assert.ok(Math.abs(b.lateral) <= widthAt(t, b.s) / 2 - 1, `lateral ${b.lateral}`);
  const row = w.boxes.filter((b) => b.s === t.itemRows[0].s).map((b) => b.lateral);
  assert.ok(row[1] - row[0] <= 2.8 + 1e-9 && row[1] - row[0] > 2.5, `pitch ${row[1] - row[0]}`);
  assert.equal(createItems(bakeTrack(/** @type {any} */ (trackById("downtown")))).boxes.length, 12);
});

test("export carries per-sample width / apron and the wall offset", () => {
  const j = exportTrack(def);
  assert.ok(j.samples.every((p) => typeof p.w === "number" && typeof p.al === "number" && typeof p.ar === "number"));
  assert.equal(j.wallOffset, Math.round((7 + WALL_GAP) * 1000) / 1000);
  assert.ok(Math.max(...j.samples.map((p) => p.w)) >= 17.9);
  assert.equal(j.itemRows[0].count, 5);
  assert.equal(j.aprons.length, 1);
});

test("six bots race 3 laps: all finish, no resets, laps 34–48 s, inside the walls, the jump lands on the road", () => {
  const slots = gridSlots(t, 8, GRID_STAGGER).slice(0, 6);
  const N = slots.length;
  const karts = slots.map((g, i) => createKart(t, g.x, g.y, g.h, locate(t, g.x, g.y).i + 0 * i));
  const brains = karts.map((_, i) => createBrain(1 + 0.02 * (i % 3 - 1)));
  const es = karts.map((k) => { const e = createEntry(); e.s = k.s; return e; });
  const laps = karts.map(() => /** @type {number[]} */ ([]));
  const done = karts.map(() => false);
  let time = 0, resets = 0, outside = 0, landings = 0, badLanding = 0, maxOver = 0, dirtSteps = 0;
  const finishedAt = karts.map(() => 0);
  while (time < 400 && done.some((d) => !d)) {
    for (let i = 0; i < N; i++) {
      if (done[i]) continue;
      const k = karts[i], sPrev = k.s;
      const others = karts.filter((o, j) => j !== i);
      const near = others.reduce((a, o) => (Math.hypot(o.x - k.x, o.y - k.y) < Math.hypot(a.x - k.x, a.y - k.y) ? o : a), others[0]);
      const input = decide(brains[i], k, t, Math.hypot(near.x - k.x, near.y - k.y) < 30 ? near : null, SUBSTEP, null);
      const ev = stepKart(k, input, { track: t }, SUBSTEP);
      for (const e of ev) if (e.t === "land") { landings++; if (k.surface !== "tarmac") badLanding++; }
      if (k.surface === "dirt") dirtSteps++;
      const idx = k.hint, side = k.lateral < 0 ? -1 : 1, over = Math.abs(k.lateral) - wallOffset(t, idx, side);
      maxOver = Math.max(maxOver, over);
      if (over > 0.05) outside++;
      const pe = progress(es[i], t, sPrev, k.s, time, SUBSTEP);
      if (pe?.t === "lap" || pe?.t === "finish") {
        laps[i].push(pe.t === "lap" ? pe.time : time - laps[i].reduce((a, b) => a + b, 0));
        if (pe.t === "finish") { done[i] = true; finishedAt[i] = time; }
      }
      const w = watch(es[i], wrapDelta(k.s - sPrev, t.length), k.v, { gas: input.gas, brake: false }, SUBSTEP);
      if (w) resets++;
    }
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) collideKarts(karts[i], karts[j]);
    time += SUBSTEP;
  }
  const all = laps.flat(), avg = all.reduce((a, b) => a + b, 0) / all.length;
  console.log(`  sprint 6 bots: finish ${finishedAt.map((x) => x.toFixed(0)).join("/")} s, laps ${Math.min(...all).toFixed(1)}–${Math.max(...all).toFixed(1)} (avg ${avg.toFixed(1)}), resets ${resets}, landings ${landings}, dirt steps ${dirtSteps}, max over-wall ${maxOver.toFixed(3)}`);
  assert.ok(done.every(Boolean), `finished ${done.filter(Boolean).length}/${N}`);
  assert.equal(resets, 0, "no stuck / wrong-way resets");
  assert.equal(outside, 0, "never past the wall line");
  assert.ok(landings >= N * 3 - 1, `jumped ${landings}×`);
  assert.equal(badLanding, 0, "every jump lands on the road");
  for (const l of all) assert.ok(l >= 34 && l <= 48, `lap ${l.toFixed(1)} s`);
});

test("fallback renderer: road, walls and the dirt apron follow the per-point width; the committed export is current", () => {
  const m = buildTrackMeshes(t), plain = buildTrackMeshes({ ...t, aprons: [], samples: t.samples.map((p) => ({ ...p, al: 0, ar: 0 })) });
  assert.ok(m.road.vertexCount > 0 && m.deco.vertexCount > plain.deco.vertexCount, "the apron adds geometry");
  assert.ok(Math.abs(sampleAt(t, t.samples.find((p) => p.w >= 17.9)?.s ?? 0).w - 18) < 0.2);
  assert.equal(itemAnchors(t).length, 15);
  const file = JSON.parse(readFileSync(new URL("../tools/out/sprint.track.json", import.meta.url), "utf8"));
  assert.deepEqual(file, JSON.parse(toJson(exportTrack(def))), "run node games/racer/tools/export-track.js sprint");
});
