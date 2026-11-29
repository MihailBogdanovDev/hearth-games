// The 3D HUD's pure half (docs/29 §7): models with defaults, banners, pick and results rows, and the viewport layout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hudModel, standings, createBanners, pickModel, resultRows, fmtTime, ordinal, speedShown, label, ITEMS } from "../screen/hud3d.js";
import { viewportPlan, pickViewKarts } from "../screen/layout3d.js";

const k = (id, seat, extra = {}) => ({ id, name: id.toUpperCase(), color: "#e8663a", seat, human: seat < 2, driver: "snaps", lap: 1, pos: seat + 1, v: 30, ...extra });
const st = (karts, extra = {}) => ({ phase: "race", trackId: "downtown", trackName: "Downtown Neon", laps: 3, karts, ...extra });

test("hud model: place, lap x/3, item, drift tier, speed (×1.3 shown), with defaults for missing fields", () => {
  const s = st([k("a", 0, { item: "nitro", driftTier: 2, boost: 1, wrongWay: true }), k("b", 1)]);
  const m = hudModel(s.karts[0], s);
  assert.deepEqual([m.place, m.field, m.lap, m.laps, m.item, m.tier, m.speed, m.boost, m.wrongWay], [1, 2, 2, 3, "nitro", 2, Math.round(30 * 3.6 * 1.3), true, true]);
  const bare = hudModel({ id: "z", name: "Z", v: undefined }, { phase: "race", karts: [] });
  assert.equal(bare.item, null); assert.equal(bare.tier, 0); assert.equal(bare.speed, 0); assert.equal(bare.lap, 1); assert.equal(bare.laps, 3);
  assert.equal(hudModel(k("a", 0, { item: "bogus", driftTier: 9, lap: 7 }), s).item, null);
  assert.equal(hudModel(k("a", 0, { driftTier: 9, lap: 7 }), s).tier, 3);
  assert.equal(hudModel(k("a", 0, { lap: 7 }), s).lap, 3, "lap never reads past the lap count");
  assert.equal(hudModel(k("a", 0), { ...s, phase: "countdown" }).place, 0);
  for (const id of Object.keys(ITEMS)) assert.ok(hudModel(k("a", 0, { item: id }), s).item === id);
});

test("formatting", () => {
  assert.equal(fmtTime(75.5), "1:15.50"); assert.equal(fmtTime(null), "–");
  assert.deepEqual([1, 2, 3, 4, 11, 12, 21, 8].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "21st", "8th"]);
  assert.equal(ordinal(0), "–"); assert.equal(speedShown(-10), speedShown(10)); assert.equal(speedShown(NaN), 0);
  assert.equal(label("Ann", true), "Ann · BOT"); assert.equal(label("x".repeat(40)).length, 16);
});

test("standings are in race order", () => {
  const rows = standings(st([k("a", 0, { pos: 3 }), k("b", 1, { pos: 1 }), k("c", 2, { pos: 2, human: false })]));
  assert.deepEqual(rows.map((r) => r.id), ["b", "c", "a"]);
});

test("banners: GO for all; LAP, FINAL LAP, RESPAWN, FINISH per kart; they expire; junk is ignored", () => {
  const b = createBanners();
  b.push({ t: "go" }, 0); b.push({ t: "lap", id: "a", lap: 1 }, 0); b.push({ t: "finallap", id: "a" }, 0.1); b.push(null, 0); b.push({ t: "lap", id: 5, lap: 1 }, 0);
  assert.equal(b.active("b", 0.5)?.text, "GO!");
  assert.equal(b.active("a", 0.5)?.text, "FINAL LAP");
  assert.equal(b.active("b", 5), null);
  b.push({ t: "respawn", id: "b" }, 5); b.push({ t: "finish", id: "b" }, 6);
  assert.equal(b.active("b", 6.1)?.text, "FINISH!");
});

test("pick model: humans with their driver and READY, field size, bots to fill", () => {
  const s = st([k("a", 0), k("b", 1), k("c", 2, { human: false })], { phase: "pick", pick: { trackId: "downtown", ready: { a: true }, drivers: { a: "dart" }, field: 6, items: false } });
  const m = pickModel(s);
  assert.equal(m.track, "Downtown Neon"); assert.equal(m.field, 6); assert.equal(m.bots, 4); assert.equal(m.items, false);
  assert.deepEqual(m.rows.map((r) => [r.name, r.driver, r.ready]), [["A", "DART", true], ["B", "SNAPS", false]]);
  const old = pickModel({ phase: "pick", cars: [{ id: "x", name: "X", seat: 0, human: true }], trackName: "T" });
  assert.equal(old.field, 8); assert.equal(old.rows.length, 1);
});

test("results: finishers by time, then the rest by place; DNF", () => {
  const rows = resultRows(st([k("a", 0, { finished: true, time: 80 }), k("b", 1, { finished: true, time: 70 }), k("c", 2, { pos: 3 })]));
  assert.deepEqual(rows.map((r) => [r.name, r.time]), [["B", "1:10.00"], ["A", "1:20.00"], ["C · BOT", "DNF"]]);
});

test("viewport layout: 1 full, 2 side by side, 3 = 2x2 with the 4th quarter free for the minimap, 4 = 2x2", () => {
  const W = 1000, H = 600, one = viewportPlan(1, W, H, 4), two = viewportPlan(2, W, H, 4), three = viewportPlan(3, W, H, 4), four = viewportPlan(4, W, H, 4);
  assert.deepEqual(one.rects, [{ x: 0, y: 0, w: W, h: H }]); assert.equal(one.minimap, null);
  assert.equal(two.rects.length, 2); assert.equal(two.rects[0].y, two.rects[1].y); assert.ok(two.rects[1].x > two.rects[0].x && two.rects[0].h === H, "side by side, full height");
  assert.equal(three.rects.length, 3); assert.ok(three.minimap && three.minimap.x > 0 && three.minimap.y > 0, "minimap is the bottom-right quarter");
  assert.equal(four.rects.length, 4); assert.equal(four.minimap, null);
  for (const p of [two, three, four]) for (const r of [...p.rects, ...(p.minimap ? [p.minimap] : [])]) assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= W + 1e-9 && r.y + r.h <= H + 1e-9);
  assert.equal(viewportPlan(0, W, H).rects.length, 1); assert.equal(viewportPlan(9, W, H).rects.length, 4);
});

test("viewport karts: humans by seat (max 4), else the leader", () => {
  const ks = [k("c", 2, { human: true }), k("a", 0), k("f1", 5, { human: false, pos: 1 }), k("b", 1)];
  assert.deepEqual(pickViewKarts(ks).map((x) => x.id), ["a", "b", "c"]);
  assert.deepEqual(pickViewKarts([k("f", 3, { human: false, pos: 2 }), k("g", 4, { human: false, pos: 1 })]).map((x) => x.id), ["g"]);
  assert.deepEqual(pickViewKarts([]), []);
});

test("results prefer the server ranking (state.results); the podium phase counts as racing", () => {
  const s = st([k("a", 0)], { phase: "podium", results: [{ id: "b", name: "B", color: "#fff", pos: 2, time: null, bestLap: null, human: false }, { id: "a", name: "A", color: "#fff", pos: 1, time: 61.5, bestLap: 20, human: true }] });
  assert.deepEqual(resultRows(s).map((r) => [r.place, r.name, r.time]), [[1, "A", "1:01.50"], [2, "B · BOT", "DNF"]]);
  assert.equal(hudModel(s.karts[0], s).place, 1);
});
