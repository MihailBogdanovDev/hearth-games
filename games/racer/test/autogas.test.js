// Auto-gas + separate BRAKE + 150 ms drift buffer + re-slotted pad (controller-research §4.1 R-a..R-d).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack, pointAt } from "../track.js";
import { createKart, stepKart, SUBSTEP, VTOP, DRIFT_BUFFER } from "../kart.js";
import { createGame } from "../server.js";
import { controls } from "../controls.js";
import { TRACKS_V2 } from "../tracks/index.js";

const H = SUBSTEP;
const STADIUM_POINTS = /** @type {[number, number][]} */ ([[-600, 0], [-400, 0], [-200, 0], [0, 0], [200, 0], [400, 0], [600, 0], [800, 0], [900, 60], [800, 120], [600, 120], [400, 120], [200, 120], [0, 120], [-200, 120], [-400, 120], [-600, 120], [-700, 60]]);
const plain = bakeTrack({ id: "plain", name: "Plain", width: 14, points: STADIUM_POINTS });
const wide = bakeTrack({ id: "wide", name: "Wide", width: 100,
  points: Array.from({ length: 12 }, (_, i) => [Math.round(600 * Math.cos((i / 12) * 2 * Math.PI)), Math.round(600 * Math.sin((i / 12) * 2 * Math.PI))]) });
const at = (track, s, v = 0) => { const p = pointAt(track, s, 0), k = createKart(track, p.x, p.y, p.h); k.v = v; return k; };
const run = (track, k, inp, secs) => { for (let i = 0; i < Math.round(secs / H); i++) stepKart(k, typeof inp === "function" ? inp(i * H) : inp, { track }, H); };

// --- kart physics -----------------------------------------------------------------------------------------------
test("DRIFT pressed with a straight stick, steered +100 ms later: the drift starts and speed does not drop", () => {
  const k = at(wide, 0, 20);
  let vMin = 20;
  run(wide, k, (t) => { vMin = Math.min(vMin, Math.hypot(k.v, k.lat)); return { dx: t >= 0.1 ? 0.9 : 0, gas: true, drift: true }; }, 0.3);
  assert.equal(k.drift, -1, "drifting (stick right = the sim's −)");
  assert.ok(vMin >= 20 - 1e-6, `speed never dropped: ${vMin}`);
});

test("DRIFT buffer is 150 ms: steering at +200 ms does not start a drift, and a lone DRIFT never brakes", () => {
  assert.equal(DRIFT_BUFFER, 0.15);
  const k = at(wide, 0, 20);
  run(wide, k, (t) => ({ dx: t >= 0.2 ? 0.9 : 0, gas: true, drift: true }), 0.5);
  assert.equal(k.drift, 0, "press too long before the steer: no drift");
  const m = at(wide, 0, 20);
  run(wide, m, { dx: 0, gas: false, drift: true }, 1);
  assert.ok(m.v > 12, `DRIFT alone only coasts: ${m.v}`); // coast (×0.7 in 1 s), no 30 m/s² brake
  const n = at(wide, 0, 20);
  run(wide, n, { dx: 0, gas: true, drift: true }, 1);
  assert.ok(n.v >= 20, "DRIFT alone with gas: no slowing");
});

test("a press just before landing / reaching speed still counts inside the window", () => {
  const k = at(wide, 0, 9.5);
  run(wide, k, { dx: 0.9, gas: true, drift: true }, 0.1); // accelerating through 10 m/s inside 150 ms
  assert.equal(k.drift, -1);
});

test("BRAKE slows the kart, then reverses at a standstill; releasing resumes", () => {
  const k = at(plain, 620, 25);
  run(plain, k, { dx: 0, gas: false, drift: false, brake: true }, 0.6);
  assert.ok(k.v > 0 && k.v < 10, `braking v ${k.v}`);
  run(plain, k, { dx: 0, gas: false, drift: false, brake: true }, 1.5);
  assert.ok(k.v < -3, `reversing v ${k.v}`);
  run(plain, k, { dx: 0, gas: true, drift: false }, 1);
  assert.ok(k.v > 0, `back on the gas ${k.v}`);
});

// --- server -----------------------------------------------------------------------------------------------------
const OPTS = { countdown: 3, resultsLen: 6, podiumLen: 5, dnfAfter: 15 };
const COLORS = ["#e8663a", "#7fa25c", "#6aa6c4", "#c9a227", "#b36bd1", "#4fc3c3"];
function setup(n, opts = OPTS) {
  const roster = [], events = [];
  const game = createGame({ roomCode: "T", players: () => roster, broadcastEvent: (e) => events.push(e), rng: () => 0.5, now: () => 0 }, opts);
  const ps = [];
  for (let i = 1; i <= n; i++) { const p = { id: `p${i}`, name: `P${i}`, slot: i - 1, color: COLORS[i - 1] }; roster.push(p); game.onPlayerJoin(p); ps.push(p); }
  const st = () => /** @type {any} */ (game.getState());
  const kart = (p) => st().karts.find((c) => c.id === p.id);
  const ticks = (s) => { for (let i = 0; i < Math.round(s * 30); i++) game.tick(1 / 30); };
  const toRace = () => { for (const p of ps) game.onAction(p, "drift", true); for (const p of ps) game.onAction(p, "drift", false); ticks(3.1); assert.equal(st().phase, "race"); };
  return { game, ps, st, kart, ticks, toRace, events };
}

test("auto-gas: a phone that touches nothing reaches top speed", () => {
  const g = setup(2); g.toRace();
  g.ticks(2.5);
  assert.ok(g.kart(g.ps[0]).v > 20, `v ${g.kart(g.ps[0]).v}`);
  const solo = setup(1, { ...OPTS, field: 4 });
  solo.toRace(); solo.ticks(3);
  assert.ok(solo.kart(solo.ps[0]).v > 20, `3 s v ${solo.kart(solo.ps[0]).v}`);
  assert.ok(VTOP >= 30);
});

test("BRAKE held in a race slows the kart and reverses it; DRIFT alone never brakes", () => {
  const g = setup(2); g.toRace();
  g.ticks(2);
  const v = g.kart(g.ps[0]).v, w = g.kart(g.ps[1]).v;
  g.game.onAction(g.ps[0], "brake", true);
  g.game.onAction(g.ps[1], "drift", true);
  g.ticks(0.3);
  assert.ok(g.kart(g.ps[0]).v < v - 5, `braked ${v} -> ${g.kart(g.ps[0]).v}`);
  assert.ok(g.kart(g.ps[1]).v >= w - 0.5, `DRIFT alone: ${w} -> ${g.kart(g.ps[1]).v}`);
  g.game.onAction(g.ps[0], "brake", false);
  g.ticks(1.5);
  assert.ok(g.kart(g.ps[0]).v > 10, "released: auto-gas again");
});

test("pick: DRIFT toggles READY (GAS stays accepted for old clients); BRAKE is the game mode (rally.js), never READY", () => {
  const g = setup(2);
  for (let i = 0; i < 2; i++) { g.game.onAction(g.ps[0], "brake", true); g.game.onAction(g.ps[0], "brake", false); } // Race -> Rally -> Race (two phones)
  assert.ok(!g.st().pick.ready.p1);
  assert.equal(g.st().mode, undefined);
  g.game.onAction(g.ps[0], "drift", true); g.game.onAction(g.ps[0], "drift", false);
  assert.equal(g.st().pick.ready.p1, true);
  g.game.onAction(g.ps[0], "drift", true); g.game.onAction(g.ps[0], "drift", false);
  assert.equal(g.st().pick.ready.p1, false, "second press un-readies");
  g.game.onAction(g.ps[0], "gas", true);
  assert.equal(g.st().pick.ready.p1, true, "legacy GAS still readies");
});

test("rocket start: a DRIFT press inside the window boosts; held since before does not", () => {
  const g = setup(2);
  g.game.onAction(g.ps[0], "item", true); g.game.onAction(g.ps[0], "item", false); // items toggle, un-readies nobody yet
  for (const p of g.ps) { g.game.onAction(p, "drift", true); g.game.onAction(p, "drift", false); }
  assert.equal(g.st().phase, "countdown");
  g.game.onAction(g.ps[1], "drift", true);   // p2 holds DRIFT since early
  g.ticks(2.95);
  g.game.onAction(g.ps[0], "drift", true);   // p1 presses 0.05 s before GO
  g.ticks(0.2);
  assert.equal(g.st().phase, "race");
  assert.ok(g.events.some((e) => e.t === "boost" && e.src === "rocket" && e.id === "p1"), "p1 rocket");
  assert.ok(!g.events.some((e) => e.t === "boost" && e.src === "rocket" && e.id === "p2"), "p2 held early: none");
});

test("manual reset chord is BRAKE + DRIFT held at a crawl for 1.5 s; DRIFT alone or BRAKE alone never resets", () => {
  const resets = (a) => { const g = setup(1, { ...OPTS, field: 4 }); g.toRace(); g.ticks(3); for (const x of a) g.game.onAction(g.ps[0], x, true); g.ticks(6); return g.events.filter((e) => e.t === "respawn" && e.id === "p1").length; };
  assert.equal(resets(["brake"]), 0, "brake alone: reverses");
  assert.equal(resets(["drift"]), 0);
  assert.ok(resets(["brake", "drift"]) >= 1, "chord resets once the kart is crawling");
});

test("junk input is ignored; spectators and AIs too", () => {
  const g = setup(2); g.toRace(); g.ticks(1);
  const before = JSON.stringify(g.kart(g.ps[0]));
  for (const [a, d] of [["brake", 1], ["brake", "yes"], ["brake", null], ["brake", {}], ["drift", []], ["autogas", true], ["__proto__", true], ["constructor", true]]) g.game.onAction(g.ps[0], a, d);
  g.game.onAction({ id: "ai:1" }, "brake", true); g.game.onAction({ id: "nobody" }, "brake", true);
  assert.equal(JSON.stringify(g.kart(g.ps[0])), before);
  g.ticks(1);
  assert.ok(g.kart(g.ps[0]).v > 5, "still auto-gassing");
});

test("pad: south DRIFT, east ITEM, west BRAKE, north CAM; no GAS button", () => {
  const slot = Object.fromEntries(controls.buttons.map((b) => [b.slot, b.id]));
  assert.deepEqual(slot, { south: "drift", east: "item", west: "brake", north: "cam" });
  assert.ok(!controls.buttons.some((b) => b.id === "gas"));
  assert.equal(controls.buttons.find((b) => b.id === "brake").mode, "hold");
  void TRACKS_V2;
});
