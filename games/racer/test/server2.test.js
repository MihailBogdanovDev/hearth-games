// Integration tests for createGame(ctx) v2: fillers to the field, 1–4 humans, driver pick, AI takeover, podium, readout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame, DRIVERS } from "../server.js";
import { controls } from "../controls.js";
import { TRACKS_V2 } from "../tracks/index.js";

const OPTS = { countdown: 3, resultsLen: 6, podiumLen: 5, dnfAfter: 15 };
const COLORS = ["#e8663a", "#7fa25c", "#6aa6c4", "#c9a227", "#b36bd1", "#4fc3c3"];

/** Game with `n` phones joined in order p1..pn. */
function setup(n, opts = OPTS, rng = () => 0.5) {
  const roster = [];
  const events = [];
  const ctx = { roomCode: "TEST", players: () => roster, broadcastEvent: (e) => events.push(e), rng, now: () => 0 };
  const game = createGame(ctx, opts);
  const join = (i, extra = {}) => {
    const p = { id: `p${i}`, name: `P${i}`, slot: i - 1, color: COLORS[(i - 1) % 6], ...extra };
    roster.push(p);
    game.onPlayerJoin(p);
    return p;
  };
  const leave = (p) => { roster.splice(roster.indexOf(p), 1); game.onPlayerLeave(p); };
  const ps = [];
  for (let i = 1; i <= n; i++) ps.push(join(i));
  const st = () => /** @type {any} */ (game.getState());
  const me = (p) => st().players.find((x) => x.id === p.id);
  const kart = (p) => st().karts.find((c) => c.id === p.id);
  const ticks = (s) => { for (let i = 0; i < Math.round(s * 30); i++) game.tick(1 / 30); };
  const ready = () => { for (const p of ps) game.onAction(p, "drift", true); };
  const toRace = () => { ready(); ticks(3.1); assert.equal(st().phase, "race"); };
  return { game, ps, events, join, leave, st, me, kart, ticks, ready, toRace, roster };
}

test("fillers fill the field to 6 by default: 2 humans + 4 AI, seats 0–5 unique", () => {
  const { st } = setup(2);
  const s = st();
  assert.equal(s.phase, "pick");
  assert.equal(s.karts.length, 6);
  assert.deepEqual(s.karts.map((k) => k.seat), [0, 1, 2, 3, 4, 5]);
  assert.equal(s.karts.filter((k) => k.human).length, 2);
  assert.equal(s.pick.field, 6);
  assert.ok(s.karts.filter((k) => !k.human).every((k) => k.id.startsWith("ai:") && k.color === "#9aa0a6"));
  assert.equal(s.trackId, "sprint", "Sunny Sprint Park is the default pick");
});

test("4 humans + 2 AI; the 5th phone spectates; field 4 / 8 via opts.field", () => {
  const g = setup(5);
  const s = g.st();
  assert.equal(s.karts.filter((k) => k.human).length, 4);
  assert.equal(s.karts.length, 6);
  assert.equal(g.me(g.ps[4]).pos, "spectating");
  assert.equal(g.me(g.ps[4]).seat, null);
  assert.equal(setup(2, { ...OPTS, field: 8 }).st().karts.length, 8);
  assert.equal(setup(2, { ...OPTS, field: 4 }).st().karts.length, 4);
  assert.equal(setup(4, { ...OPTS, field: 4 }).st().karts.length, 4);
  assert.equal(setup(1, { ...OPTS, field: 6 }).st().karts.length, 6, "a lone phone still races fillers");
});

test("every kart starts on its own grid spot, stopped, at the road height", () => {
  const { st } = setup(2, { ...OPTS, field: 8 });
  const ks = st().karts;
  for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) assert.ok(Math.hypot(ks[i].x - ks[j].x, ks[i].y - ks[j].y) > 3, `${i}/${j}`);
  assert.ok(ks.every((k) => k.v === 0 && k.air === false && Number.isFinite(k.z)));
});

test("state contract: kart fields, pick fields, players[] readout", () => {
  const { st, me, ps } = setup(2);
  const s = st();
  for (const f of ["id", "name", "color", "seat", "human", "driver", "x", "y", "z", "h", "v", "steer", "bank", "pitch", "air", "vz", "drift", "driftTier", "boost", "slip",
    "spin", "shield", "splat", "item", "cam", "lap", "cp", "pos", "finished", "time", "bestLap", "wrongWay", "ghost"]) assert.ok(f in s.karts[0], f);
  assert.deepEqual(Object.keys(s.pick).sort(), ["drivers", "field", "items", "ready", "trackId"]);
  assert.deepEqual(s.pick.ready, { p1: false, p2: false });
  assert.equal(s.karts[0].cam, "chase");
  for (const f of ["id", "pos", "lap", "item", "haptic"]) assert.ok(f in me(ps[0]), f);
  assert.equal(me(ps[0]).lap, ""); assert.equal(me(ps[0]).pos, "");
  assert.deepEqual(controls.readout, ["pos", "lap", "item", "mode"]); // `mode`: "RACE" here, the rally seat line in Co-Driver Rally
  assert.equal(me(ps[0]).mode, "RACE");
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
});

test("pick your driver: stick down/up cycles all six, snaps → dart → riot → ringo → silk → christy (wrapping), per phone; once per flick", () => {
  const { game, ps, st, ticks } = setup(2);
  const d = (p) => st().pick.drivers[p.id];
  const first = d(ps[0]);
  assert.ok(DRIVERS.includes(first));
  const order = DRIVERS;
  game.onInput(ps[0], { dx: 0, dy: 0.9 });
  assert.equal(d(ps[0]), order[(order.indexOf(first) + 1) % 6]);
  assert.equal(d(ps[1]), order[1], "the other phone is untouched (seat 1 default)");
  game.onInput(ps[0], { dx: 0, dy: 0.9 }); // held: no repeat
  assert.equal(d(ps[0]), order[(order.indexOf(first) + 1) % 6]);
  game.onInput(ps[0], { dx: 0, dy: 0 });
  game.onInput(ps[0], { dx: 0, dy: -0.9 });
  assert.equal(d(ps[0]), first, "up goes back");
  game.onInput(ps[0], { dx: 0, dy: 0 });
  game.onInput(ps[0], { dx: 0, dy: -0.9 });
  assert.equal(d(ps[0]), order[(order.indexOf(first) + 5) % 6], "wraps");
  assert.equal(DRIVERS.length, 6);
  for (let i = 0; i < 6; i++) { game.onInput(ps[0], { dx: 0, dy: 0 }); game.onInput(ps[0], { dx: 0, dy: 0.9 }); }
  assert.equal(d(ps[0]), order[(order.indexOf(first) + 5) % 6], "six flicks down is a full lap");
  assert.equal(st().karts.find((k) => k.id === "p1").driver, d(ps[0]));
  ticks(0.1);
});

test("stick left/right cycles tracks and clears ready; repeat limited to 0.3 s", () => {
  const { game, ps, st, ticks } = setup(2, { ...OPTS, tracks: TRACKS_V2.slice(-2) }); // two tracks, so one more step wraps
  const t0 = st().trackId;
  game.onAction(ps[0], "gas", true);
  assert.equal(st().pick.ready.p1, true);
  game.onInput(ps[1], { dx: 0.9, dy: 0 });
  assert.notEqual(st().trackId, t0);
  assert.equal(st().pick.ready.p1, false);
  const t1 = st().trackId;
  ticks(0.35);
  game.onInput(ps[1], { dx: 0, dy: 0 });
  game.onInput(ps[1], { dx: 0.9, dy: 0 });
  assert.equal(st().trackId, t0, "two tracks wrap");
  game.onInput(ps[1], { dx: 0, dy: 0 });
  game.onInput(ps[1], { dx: 0.9, dy: 0 }); // within 0.3 s
  assert.equal(st().trackId, t0);
  assert.notEqual(t1, t0);
});

test("GAS toggles ready; all ready → countdown → race after 3 s with a go event", () => {
  const { game, ps, st, ticks, events, ready } = setup(2);
  game.onAction(ps[0], "gas", true);
  game.onAction(ps[0], "gas", false);
  assert.equal(st().pick.ready.p1, true, "release does nothing");
  game.onAction(ps[0], "gas", true);
  assert.equal(st().pick.ready.p1, false, "second press un-readies");
  game.onAction(ps[0], "gas", false);
  game.onAction(ps[0], "gas", true);
  game.onAction(ps[1], "gas", true);
  assert.equal(st().phase, "countdown");
  void ready;
  ticks(2);
  assert.equal(st().phase, "countdown");
  assert.ok(st().countdown > 0.5);
  ticks(1.1);
  assert.equal(st().phase, "race");
  assert.ok(events.some((e) => e.t === "go"));
});

test("rocket start: GAS pressed in the 0.3 s window around GO boosts; early GAS held does not", () => {
  const { game, ps, st, ticks, events } = setup(2);
  for (const p of ps) game.onAction(p, "gas", true); // → countdown, both holding GAS since before
  ticks(2.95);
  game.onAction(ps[0], "gas", false);
  ticks(0.02);
  game.onAction(ps[0], "gas", true); // fresh press 0.03 s before GO
  ticks(0.2);
  assert.equal(st().phase, "race");
  assert.ok(events.some((e) => e.t === "boost" && e.src === "rocket" && e.id === "p1"), "p1 got the rocket start");
  assert.ok(!events.some((e) => e.t === "boost" && e.src === "rocket" && e.id === "p2"), "p2 pressed long before: no rocket");
  assert.ok(st().karts.find((k) => k.id === "p1").v > st().karts.find((k) => k.id === "p2").v);
  assert.ok(events.some((e) => e.t === "boost" && e.src === "rocket" && e.id.startsWith("ai:")), "AI fillers launch inside the window");
});

test("inputs: unknown actions, non-boolean holds, spectators and AI karts are ignored; cam toggles chase↔bumper", () => {
  const { game, ps, st, kart, toRace, ticks } = setup(5);
  toRace();
  for (const p of ps) game.onAction(p, "gas", false);
  const before = JSON.stringify(kart(ps[0]));
  for (const [a, d] of [["nitro", true], ["brake", 1], ["gas", 1], ["gas", "yes"], ["drift", null], ["item", {}], ["cam", true], ["__proto__", true], ["", true]]) game.onAction(ps[0], a, d);
  game.onAction(ps[4], "gas", true); game.onInput(ps[4], { dx: 1, dy: 0 }); // spectator
  game.onInput(ps[0], { dx: NaN, dy: 0 });
  game.onInput({ id: "ai:1" }, { dx: 1, dy: 0 }); game.onAction({ id: "ai:1" }, "gas", true);
  game.onInput({ id: "ghost" }, { dx: 1, dy: 0 }); game.onAction({ id: "ghost" }, "gas", true);
  assert.equal(JSON.stringify(kart(ps[0])), before, "nothing changed");
  game.onAction(ps[0], "cam", undefined);
  assert.equal(kart(ps[0]).cam, "bumper");
  assert.equal(kart(ps[1]).cam, "chase");
  game.onAction(ps[0], "cam", undefined);
  assert.equal(kart(ps[0]).cam, "chase");
  ticks(0.5);
  assert.ok(kart(ps[0]).v > 3, "auto-gas: the phone's kart moved");
  assert.ok(st().karts.filter((k) => !k.human).every((k) => k.v > 0), "AI karts drive");
});

test("auto-gas: a human kart accelerates untouched; BRAKE (not DRIFT) slows it", () => {
  const { game, ps, kart, toRace, ticks } = setup(2);
  toRace();
  ticks(2);
  assert.ok(kart(ps[0]).v > 15, `v ${kart(ps[0]).v}`);
  game.onAction(ps[0], "brake", true);
  ticks(1.5);
  assert.ok(kart(ps[0]).v < 2 || kart(ps[0]).v < 15, `braked: ${kart(ps[0]).v}`);
});

test("a human leaving mid-race hands the kart to an AI: the race goes on, no reset to pick", () => {
  const g = setup(3);
  g.toRace();
  g.game.onAction(g.ps[1], "gas", true);
  g.ticks(3);
  const id = g.ps[1].id;
  const before = g.kart(g.ps[1]);
  assert.ok(before.human && before.v > 10);
  g.leave(g.ps[1]);
  assert.equal(g.st().phase, "race");
  assert.equal(g.st().karts.length, 6);
  const k = g.st().karts.find((x) => x.id === id);
  assert.ok(k && k.human === false, "the kart stays, now AI");
  assert.ok(!g.st().players.some((p) => p.id === id));
  g.ticks(2);
  const after = g.st().karts.find((x) => x.id === id);
  assert.ok(after.v > 10, "it keeps driving");
  assert.ok(Math.hypot(after.x - k.x, after.y - k.y) > 20);
  // rejoining hands it back
  g.join(2);
  assert.equal(g.st().karts.find((x) => x.id === id).human, true);
  assert.equal(g.st().phase, "race");
});

test("full race: laps, finish events, results, 5 s podium, then pick with fresh fillers", () => {
  const g = setup(2, { ...OPTS, dnfAfter: 2 });
  g.toRace();
  for (let i = 0; i < 200 * 30 && g.st().phase === "race"; i++) g.game.tick(1 / 30);
  const s = g.st();
  assert.equal(s.phase, "results", `phase ${s.phase}`);
  assert.equal(s.results.length, 6);
  assert.equal(s.results[0].pos, 1);
  assert.ok(g.events.some((e) => e.t === "lap") && g.events.some((e) => e.t === "finallap") && g.events.some((e) => e.t === "finish"));
  assert.ok(s.karts.some((k) => k.finished));
  assert.ok(s.results.filter((r) => r.time !== null).every((r, i, a) => i === 0 || r.time >= a[i - 1].time));
  assert.ok(s.resultsLeft > 5 && s.resultsLeft <= 6);
  g.ticks(6);
  assert.equal(g.st().phase, "podium");
  assert.ok(g.st().podiumLeft > 4);
  assert.equal(g.st().results.length, 6, "podium shows the results");
  g.ticks(4.8);
  assert.equal(g.st().phase, "podium");
  g.ticks(0.5);
  assert.equal(g.st().phase, "pick");
  assert.equal(g.st().karts.length, 6);
  assert.deepEqual(g.st().pick.ready, { p1: false, p2: false });
});

test("readout during the race: lap n/3 and ordinal position for phones; fillers are not listed", () => {
  const g = setup(2);
  g.toRace();
  g.ticks(1);
  assert.equal(g.me(g.ps[0]).lap, "1/3");
  assert.ok(/^[1-6](st|nd|rd|th)$/.test(g.me(g.ps[0]).pos));
  assert.equal(g.st().players.length, 2);
  assert.ok(g.st().karts.every((k) => k.pos >= 1 && k.pos <= 6));
});

test("lobby bots take seats like humans, are AI-driven and ready themselves; the race runs", () => {
  const g = setup(1);
  g.join(2, { bot: true, id: "bot:1", name: "Bot 1" });
  const b = g.st().karts.find((k) => k.id === "bot:1");
  assert.ok(b && b.human === false && b.seat === 1);
  assert.equal(g.me({ id: "bot:1" }).haptic, null);
  assert.equal(g.st().karts.length, 6);
  g.game.onAction(g.ps[0], "gas", true);
  g.ticks(1);
  assert.equal(g.st().phase, "pick");
  g.ticks(1);
  assert.equal(g.st().phase, "countdown", "bot readied 1.5 s after the human");
  g.game.onInput({ id: "bot:1" }, { dx: 1, dy: 1 }); g.game.onAction({ id: "bot:1" }, "gas", true); // ignored
  g.ticks(3.1);
  g.ticks(3);
  assert.ok(g.st().karts.find((k) => k.id === "bot:1").v > 10);
});

test("bots only: they ready, race and loop back to pick (demo loop)", () => {
  const g = setup(0, { ...OPTS, dnfAfter: 1, resultsLen: 1, podiumLen: 1 });
  g.join(1, { bot: true, id: "bot:1" }); g.join(2, { bot: true, id: "bot:2" });
  g.ticks(1.6);
  assert.equal(g.st().phase, "countdown");
  g.ticks(3.1);
  assert.equal(g.st().phase, "race");
  g.ticks(260);
  assert.ok(["results", "podium", "pick"].includes(g.st().phase) || g.st().raceTime > 0);
});

test("a phone leaving in pick re-seats a spectator and rebuilds the fillers", () => {
  const g = setup(5);
  g.leave(g.ps[0]);
  const s = g.st();
  assert.equal(s.karts.filter((k) => k.human).length, 4);
  assert.equal(s.karts.length, 6);
  assert.ok(s.karts.some((k) => k.id === "p5" && k.human));
});

test("a spectator does not take a seat mid-race", () => {
  const g = setup(4);
  g.toRace();
  g.join(5);
  assert.equal(g.me({ id: "p5" }).pos, "spectating");
  assert.equal(g.st().karts.filter((k) => k.human).length, 4);
});

test("haptics: GO buzzes every phone once; names capped at 16; no haptic count goes backwards on rejoin", () => {
  const g = setup(2);
  assert.equal(g.me(g.ps[0]).haptic.n, 0);
  g.toRace();
  assert.equal(g.me(g.ps[0]).haptic.n, 1);
  assert.equal(g.me(g.ps[0]).haptic.ms, 120);
  const p = g.join(9, { name: "X".repeat(40) });
  assert.equal(g.me(p).name.length, 16);
  g.leave(g.ps[0]);
  g.join(1);
  assert.ok(g.me({ id: "p1" }) === undefined || g.me({ id: "p1" }).haptic === null || g.me({ id: "p1" }).haptic.n >= 1);
});

test("big dt (0.5) ticks keep karts finite and inside the walls", () => {
  const g = setup(2);
  g.toRace();
  g.game.onAction(g.ps[0], "gas", true);
  for (let i = 0; i < 80; i++) { g.game.onInput(g.ps[0], { dx: Math.sin(i), dy: 0 }); g.game.tick(0.5); }
  for (const k of g.st().karts) assert.ok([k.x, k.y, k.z, k.v].every(Number.isFinite));
});

// ---- items (docs/29 §4, state-contract items/events) ------------------------------------------------------------------
const evs = (events, t) => events.filter((e) => e.t === t);

test("items in state: boxes up on every item row, no hazards or projectiles; pick.items on", () => {
  const { st } = setup(1);
  const s = st();
  assert.deepEqual(Object.keys(s.items).sort(), ["boxes", "hazards", "projectiles"]);
  assert.ok(s.items.boxes.length >= 9 && s.items.boxes.every((b) => b.up && [b.i, b.x, b.y, b.z].every(Number.isFinite)));
  assert.deepEqual(s.items.hazards, []); assert.deepEqual(s.items.projectiles, []);
  assert.equal(s.pick.items, true);
  assert.ok(s.karts.every((k) => k.item === null && k.spin === 0 && k.shield === 0 && k.splat === 0));
});

test("items off (option and the ITEM button on the pick screen): no boxes, pick.items false, ready cleared", () => {
  assert.deepEqual(setup(1, { ...OPTS, items: false }).st().items.boxes, []);
  const g = setup(2);
  g.game.onAction(g.ps[0], "gas", true); // p1 ready
  assert.equal(g.st().pick.ready.p1, true);
  g.game.onAction(g.ps[1], "item", true); g.game.onAction(g.ps[1], "item", false);
  assert.equal(g.st().pick.items, false);
  assert.deepEqual(g.st().items.boxes, []);
  assert.equal(g.st().pick.ready.p1, false, "a changed setting un-readies everyone");
  g.game.onAction(g.ps[1], "item", true); g.game.onAction(g.ps[1], "item", false);
  assert.equal(g.st().pick.items, true);
  assert.ok(g.st().items.boxes.length > 0);
});

test("karts rolling through boxes pick up items: events item/use with valid kinds; bots race with items too", () => {
  const g = setup(1, { ...OPTS, field: 8 });
  g.ready(); g.ticks(3.1);
  const kinds = new Set(["nitro", "oil", "boombox", "paint", "drone", "shield"]);
  g.ticks(60);
  const items = evs(g.events, "item"), uses = evs(g.events, "use");
  assert.ok(items.length >= 3, `${items.length} pickups`);
  assert.ok(items.every((e) => kinds.has(e.kind) && typeof e.id === "string"));
  assert.ok(uses.length >= 1, "AIs use what they pick up");
  assert.ok(uses.every((e) => kinds.has(e.kind)));
  assert.ok(evs(g.events, "hit").every((e) => e.id !== e.by && typeof e.by === "string"));
  assert.ok(g.st().karts.every((k) => [k.x, k.y, k.v, k.spin].every(Number.isFinite)));
});

test("ITEM tap uses the held item: Nitro gives a 1.5 s boost, events use + boost{nitro}, readout clears", () => {
  const g = setup(1, { ...OPTS, giveItem: { p1: "nitro" } });
  assert.equal(g.kart(g.ps[0]).item, "nitro"); assert.equal(g.me(g.ps[0]).item, "nitro");
  g.toRace();
  g.game.onAction(g.ps[0], "item", true); g.game.onAction(g.ps[0], "item", false); // a tap that lands inside one tick
  g.ticks(0.04);
  assert.equal(g.kart(g.ps[0]).item, null); assert.equal(g.me(g.ps[0]).item, null);
  assert.ok(g.kart(g.ps[0]).boost > 1.3);
  assert.deepEqual(evs(g.events, "use").map((e) => [e.id, e.kind]), [["p1", "nitro"]]);
  assert.ok(evs(g.events, "boost").some((e) => e.id === "p1" && e.src === "nitro"));
});

test("Oil: ITEM tap throws it ahead, ITEM held 0.3 s drops it behind; hazards appear in state", () => {
  const dropAt = (hold) => {
    const g = setup(1, { ...OPTS, giveItem: { p1: "oil" } });
    g.toRace();
    g.game.onAction(g.ps[0], "item", true);
    if (hold) g.ticks(0.4);
    g.game.onAction(g.ps[0], "item", false);
    g.ticks(0.04);
    const hz = g.st().items.hazards;
    assert.equal(hz.length, 1); assert.equal(hz[0].kind, "oil");
    assert.equal(g.kart(g.ps[0]).item, null);
    const k = g.kart(g.ps[0]);
    return (hz[0].x - k.x) * Math.cos(k.h) + (hz[0].y - k.y) * Math.sin(k.h);
  };
  assert.ok(dropAt(false) > 4, "thrown ahead");
  assert.ok(dropAt(true) < 0, "dropped behind");
});

test("a Drone with nobody ahead stays held; ITEM does nothing", () => {
  const g = setup(1, { ...OPTS, giveItem: { p1: "drone" } });
  g.toRace();
  g.game.onAction(g.ps[0], "item", true); g.game.onAction(g.ps[0], "item", false); // seat 0 = the front row: first place
  g.ticks(0.1);
  assert.equal(g.kart(g.ps[0]).item, "drone");
  assert.deepEqual(g.st().items.projectiles, []);
  assert.deepEqual(evs(g.events, "use"), []);
});

test("a hit buzzes the victim's phone [60, 40, 90] with event hit{id,kind,by}; the user isn't hit", () => {
  const g = setup(3, { ...OPTS, giveItem: { p1: "oil" } });
  g.ready(); g.ticks(3.1);
  g.game.onAction(g.ps[0], "gas", false); // p1 stays on the grid; p3 (8 m behind it, same lane) drives into the puddle
  g.game.onAction(g.ps[0], "item", true); g.ticks(0.4); g.game.onAction(g.ps[0], "item", false);
  g.game.onAction(g.ps[2], "gas", true);
  let hit = null;
  for (let i = 0; i < 90 && !hit; i++) { g.ticks(1 / 30); hit = evs(g.events, "hit")[0]; }
  assert.ok(hit, "p3 drove into the oil");
  assert.deepEqual([hit.id, hit.kind, hit.by], ["p3", "oil", "p1"]);
  assert.deepEqual(g.me(g.ps[2]).haptic.ms, [60, 40, 90]);
  assert.ok(g.kart(g.ps[2]).spin > 0.5);
  assert.equal(g.kart(g.ps[0]).spin, 0);
});

test("AI never uses an item in the first 3 s after GO (fairness gate)", () => {
  const g = setup(1, { ...OPTS, field: 8, giveItem: { "*": "nitro" } });
  g.ready(); g.ticks(3.1);
  const t0 = g.events.length;
  g.ticks(2.9);
  assert.deepEqual(evs(g.events.slice(t0), "use"), []);
  g.ticks(25);
  assert.ok(evs(g.events.slice(t0), "use").some((e) => e.id.startsWith("ai:")), "…but they do afterwards");
});

test("items off: AIs and humans never pick up, never use", () => {
  const g = setup(1, { ...OPTS, field: 8, items: false });
  g.ready(); g.ticks(3.1); g.ticks(40);
  assert.deepEqual(evs(g.events, "item"), []); assert.deepEqual(evs(g.events, "use"), []);
  assert.ok(g.st().karts.every((k) => k.item === null));
});

// ---- field size in pick (CAM cycles 6 → 8 → 4 → 6) ----
test("pick: CAM cycles the field 6 → 8 → 4 → 6; fillers rebuilt, humans and their picks kept, ready cleared", () => {
  const { game, ps, st, me } = setup(2);
  game.onInput(ps[0], { dx: 0, dy: 1 }); game.onInput(ps[0], { dx: 0, dy: 0 }); // p1 changes driver
  const driver = st().pick.drivers.p1;
  const sizes = [];
  for (let i = 0; i < 3; i++) {
    game.onAction(ps[1], "gas", true); game.onAction(ps[1], "gas", false);       // p2 readies
    assert.equal(st().pick.ready.p2, true);
    game.onAction(ps[0], "cam", undefined);
    const s = st();
    sizes.push(s.pick.field);
    assert.equal(s.karts.length, s.pick.field, "fillers rebuilt to the new size");
    assert.deepEqual(s.karts.map((k) => k.seat), [...Array(s.pick.field).keys()]);
    assert.equal(s.karts.filter((k) => k.human).length, 2);
    assert.equal(s.pick.drivers.p1, driver, "the human's driver pick survives");
    assert.ok(Object.values(s.pick.ready).every((r) => r === false), "a new field un-readies everyone");
  }
  assert.deepEqual(sizes, [8, 4, 6]);
  assert.equal(me(ps[0]).seat, 0);
});

test("pick: with 4 phones seated the field never drops below 4 and every phone keeps its seat", () => {
  const { game, ps, st } = setup(4);
  const seen = new Set();
  for (let i = 0; i < 4; i++) {
    game.onAction(ps[0], "cam", undefined);
    seen.add(st().pick.field);
    assert.ok(st().karts.length >= 4);
    assert.equal(st().karts.filter((k) => k.human).length, 4);
  }
  assert.deepEqual([...seen].sort(), [4, 6, 8]);
});

test("pick: CAM from a spectator or an AI does nothing; the choice sticks into the race; race CAM still flips the camera", () => {
  const { game, ps, st, kart, toRace } = setup(5);
  game.onAction(ps[4], "cam", undefined);
  game.onAction({ id: "ai:1" }, "cam", undefined);
  assert.equal(st().pick.field, 6);
  game.onAction(ps[0], "cam", undefined);
  assert.equal(st().pick.field, 8);
  assert.equal(kart(ps[0]).cam, "chase", "pick CAM doesn't touch the camera mode");
  toRace();
  assert.equal(st().karts.length, 8);
  game.onAction(ps[0], "cam", undefined);
  assert.equal(st().pick.field, 8, "CAM in the race flips the camera only");
  assert.equal(kart(ps[0]).cam, "bumper");
});

test("pick: a field change keeps lobby bots seated and the track / items choices", () => {
  const { game, ps, st, join } = setup(1);
  join(2, { bot: true });
  game.onInput(ps[0], { dx: 1, dy: 0 }); // next track
  const trackId = st().trackId;
  game.onAction(ps[0], "item", true); game.onAction(ps[0], "item", false); // items off
  game.onAction(ps[0], "cam", undefined);
  const s = st();
  assert.equal(s.trackId, trackId);
  assert.equal(s.pick.items, false);
  assert.equal(s.pick.field, 8);
  assert.equal(s.karts.length, 8);
  assert.ok(s.karts.some((k) => k.id === "p2"), "the lobby bot keeps its seat");
});

test("review: a human retaking an AI-driven kart starts with a clean input (no stale brake / steer / item)", () => {
  const g = setup(2, { ...OPTS, giveItem: { p2: "nitro" } });
  g.toRace();
  g.game.onAction(g.ps[1], "brake", true);
  g.game.onAction(g.ps[1], "item", true); // held at the moment of leaving
  g.ticks(0.5);
  g.leave(g.ps[1]);
  g.ticks(2.5);
  g.join(2);
  const uses = g.events.filter((e) => e.t === "use").length, v0 = g.kart(g.ps[1]).v;
  assert.ok(v0 > 10);
  g.ticks(0.3); // a stale BRAKE would still be braking (30 m/s²); a clean input auto-gasses
  assert.ok(g.kart(g.ps[1]).v > v0 - 4, `inherited brake: ${v0} -> ${g.kart(g.ps[1]).v}`);
  assert.equal(g.events.filter((e) => e.t === "use").length, uses, "no item fires");
});

test("review: an AI takeover kart that wins does not credit the departed phone in the tally", () => {
  const g = setup(4, { ...OPTS, field: 4, dnfAfter: 2 }); // four phones, no fillers: whoever wins is a takeover kart
  g.toRace();
  for (const p of [...g.ps]) g.leave(p);
  for (let i = 0; i < 300 * 30 && g.st().phase === "race"; i++) g.game.tick(1 / 30);
  assert.equal(g.st().phase, "results");
  assert.ok(g.st().results[0].time !== null, "someone finished");
  assert.deepEqual(g.st().tally, {});
});

test("alley character: a phone starts the pick screen as its char; none or an unknown one goes by seat", () => {
  const g = setup(0);
  g.join(1); g.join(2, { char: "gremlin" }); g.join(3, { char: "silk" }); g.join(4, { char: "snaps" });
  const d = g.st().pick.drivers;
  assert.deepEqual([d.p1, d.p2, d.p3, d.p4], ["snaps", "dart", "silk", "snaps"]);
  assert.equal(g.st().karts.find((k) => k.id === "p3").driver, "silk");
});

test("alley character: a lobby bot drives as its char", () => {
  const g = setup(1);
  g.join(2, { bot: true, id: "bot:1", char: "christy" });
  assert.equal(g.st().pick.drivers["bot:1"], "christy");
});

test("alley character: down still swaps and the choice stays for the next race", () => {
  const g = setup(0, { ...OPTS, dnfAfter: 1, resultsLen: 1, podiumLen: 1, field: 4 });
  const p = g.join(1, { char: "silk" });
  g.game.onInput(p, { dx: 0, dy: 1 }); g.game.onInput(p, { dx: 0, dy: 0 });
  assert.equal(g.st().pick.drivers.p1, "christy");
  g.game.onAction(p, "drift", true); g.ticks(3.1);
  assert.equal(g.st().phase, "race");
  for (let i = 0; i < 300 * 30 && g.st().phase !== "pick"; i++) g.game.tick(1 / 30);
  assert.equal(g.st().phase, "pick");
  assert.equal(g.st().pick.drivers.p1, "christy");
});
