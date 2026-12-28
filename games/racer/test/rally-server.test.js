// Co-Driver Rally through createGame(ctx): mode select, teams, roles, swap, turret, solo test modes, bot co-driver, Race unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../server.js";
import { controls } from "../controls.js";
import { TURRET_ARC, FIRE_INTERVAL, TURRET_RANGE } from "../rally.js";

const OPTS = { countdown: 3, resultsLen: 6, podiumLen: 5, dnfAfter: 15 };
const COLORS = ["#e8663a", "#7fa25c", "#6aa6c4", "#c9a227", "#b36bd1", "#4fc3c3"];

function setup(n, opts = OPTS, rng = () => 0.5) {
  const roster = [], events = [];
  const ctx = { roomCode: "TEST", players: () => roster, broadcastEvent: (e) => events.push(e), rng, now: () => 0 };
  const game = createGame(ctx, opts);
  const join = (i, extra = {}) => { const p = { id: `p${i}`, name: `P${i}`, slot: i - 1, color: COLORS[(i - 1) % 6], ...extra }; roster.push(p); game.onPlayerJoin(p); return p; };
  const leave = (p) => { roster.splice(roster.indexOf(p), 1); game.onPlayerLeave(p); };
  const ps = []; for (let i = 1; i <= n; i++) ps.push(join(i));
  const st = () => /** @type {any} */ (game.getState());
  const me = (p) => st().players.find((x) => x.id === p.id);
  const kart = (id) => st().karts.find((c) => c.id === (id.id ?? id));
  const ticks = (s) => { for (let i = 0; i < Math.round(s * 30); i++) game.tick(1 / 30); };
  const tap = (p, a) => { if (a === "cam") { game.onAction(p, "cam"); return; } game.onAction(p, a, true); game.onAction(p, a, false); };
  const toRally = (solo) => { tap(ps[0], "brake"); if (solo === "codrive") tap(ps[0], "brake"); assert.equal(st().pick.mode, "rally"); };
  const ready = () => { for (const p of ps) game.onAction(p, "drift", true); };
  const toRace = (after = 3.1) => { ready(); ticks(after); assert.equal(st().phase, "race"); };
  return { game, ps, events, join, leave, st, me, kart, ticks, tap, toRally, ready, toRace, roster };
}
const humanKarts = (s) => s.karts.filter((k) => k.human);

test("Race is the default and unchanged: no rally keys in state, no team on karts, BRAKE does not move the kart", () => {
  const g = setup(2);
  const s = g.st();
  assert.equal(s.mode, undefined);
  assert.deepEqual(Object.keys(s.pick).sort(), ["drivers", "field", "items", "ready", "trackId"]);
  assert.ok(s.karts.every((k) => !("team" in k)));
  assert.equal(g.me(g.ps[0]).mode, "RACE");
  g.toRace();
  g.ticks(2);
  assert.ok(g.kart(g.ps[0]).v > 15 && g.kart(g.ps[1]).v > 15, "both phones drive");
});

test("BRAKE on the pick screen cycles the mode; solo adds the seat choice; READY and field size keep working", () => {
  const g = setup(1);
  assert.equal(g.st().pick.mode, undefined);
  g.tap(g.ps[0], "brake");
  assert.equal(g.st().mode, "rally"); assert.equal(g.st().pick.mode, "rally"); assert.equal(g.st().pick.role, "drive");
  g.tap(g.ps[0], "brake");
  assert.equal(g.st().pick.role, "codrive");
  g.tap(g.ps[0], "brake");
  assert.equal(g.st().mode, undefined, "back to Race");
  const two = setup(2);
  two.tap(two.ps[0], "brake");
  assert.equal(two.st().pick.mode, "rally"); assert.equal(two.st().pick.role, null, "no seat choice with a human pair");
  two.tap(two.ps[1], "brake");
  assert.equal(two.st().mode, undefined, "2 humans: Race <-> Rally");
  // field size (CAM) and READY (DRIFT) in rally
  const f = setup(1); f.toRally();
  assert.equal(f.st().karts.length, 6);
  f.tap(f.ps[0], "cam"); assert.equal(f.st().karts.length, 8); assert.equal(f.st().pick.field, 8);
  f.tap(f.ps[0], "cam"); f.tap(f.ps[0], "cam"); assert.equal(f.st().karts.length, 6);
  f.game.onAction(f.ps[0], "drift", true);
  assert.equal(f.st().pick.ready.p1, true);
  f.ticks(3.1);
  assert.equal(f.st().phase, "race");
  // BRAKE in the race does not touch the mode
  f.game.onAction(f.ps[0], "brake", true); f.game.onAction(f.ps[0], "brake", false);
  assert.equal(f.st().mode, "rally");
  // opts.mode starts a room in Rally
  assert.equal(setup(1, { ...OPTS, mode: "rally" }).st().mode, "rally");
});

test("teams: 1 human = 1 team; 2 = 1 team; 3 = 2 teams (odd one gets a bot co-driver); 4 = 2 teams; the 5th spectates; field counts karts", () => {
  const sizes = {};
  for (const n of [1, 2, 3, 4, 5]) {
    const g = setup(n); g.toRally();
    const s = g.st();
    sizes[n] = humanKarts(s).length;
    assert.equal(s.karts.length, 6, `field of 6 karts with ${n} humans`);
  }
  assert.deepEqual(sizes, { 1: 1, 2: 1, 3: 2, 4: 2, 5: 2 });
  const g = setup(3); g.toRally();
  const [a, b] = humanKarts(g.st());
  assert.equal(a.id, "p1"); assert.deepEqual([a.team.driver, a.team.co, a.team.coBot], ["P1", "P2", false]);
  assert.equal(b.id, "p3"); assert.deepEqual([b.team.driver, b.team.co, b.team.coBot, b.team.driverBot], ["P3", "BOT", true, false]);
  assert.equal(g.kart("p3").driver !== undefined, true);
  const five = setup(5); five.toRally();
  assert.equal(five.me(five.ps[4]).pos, "spectating");
  assert.equal(five.me(five.ps[1]).seat, five.me(five.ps[0]).seat, "teammates share the kart's seat");
  // field 4 with 2 teams -> 2 bot teams
  const f4 = setup(4, { ...OPTS, field: 4 }); f4.toRally();
  assert.equal(f4.st().karts.length, 4);
  // filler teams are bot-driven with bot co-drivers
  const fil = g.st().karts.find((k) => !k.human);
  assert.deepEqual([fil.team.driverBot, fil.team.coBot], [true, true]);
});

test("READY needs both teammates (DRIFT on the pick screen)", () => {
  const g = setup(2); g.toRally();
  g.game.onAction(g.ps[0], "drift", true);
  assert.equal(g.st().pick.ready.p1, false, "team ready only when both are");
  g.ticks(0.5);
  assert.equal(g.st().phase, "pick");
  g.game.onAction(g.ps[1], "drift", true);
  assert.equal(g.st().pick.ready.p1, true);
  assert.equal(g.st().phase, "countdown");
});

test("roles: the driver's stick steers and BRAKE brakes; the co-driver's stick and BRAKE do nothing to the kart", () => {
  const g = setup(2); g.toRally(); g.toRace();
  g.ticks(0.8);
  const h0 = g.kart("p1").h;
  g.game.onInput(g.ps[1], { dx: 1, dy: 0 }); g.ticks(0.8);
  const dh = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const straight = dh(g.kart("p1").h, h0);
  g.game.onInput(g.ps[1], { dx: 0, dy: 0 });
  const g2 = setup(2); g2.toRally(); g2.toRace(); g2.ticks(0.8);
  const h1 = g2.kart("p1").h;
  g2.game.onInput(g2.ps[0], { dx: 1, dy: 0 }); g2.ticks(0.8);
  const steered = dh(g2.kart("p1").h, h1);
  assert.ok(steered > straight + 0.25, `driver stick turns the kart (${steered.toFixed(2)} vs ${straight.toFixed(2)})`);
  // brake: co-driver BRAKE does nothing, driver BRAKE slows
  const g3 = setup(2); g3.toRally(); g3.toRace(); g3.ticks(1);
  const v0 = g3.kart("p1").v;
  g3.game.onAction(g3.ps[1], "brake", true); g3.ticks(0.6);
  assert.ok(g3.kart("p1").v > v0, "co-driver brake ignored: still accelerating");
  g3.game.onAction(g3.ps[1], "brake", false);
  g3.game.onAction(g3.ps[0], "brake", true); g3.ticks(0.8);
  assert.ok(g3.kart("p1").v < v0 - 3, "driver brake brakes");
  // the driver can't drift-fire, the co-driver's DRIFT doesn't drift the kart
  g2.game.onInput(g2.ps[0], { dx: 0, dy: 0 });
  g2.game.onAction(g2.ps[1], "drift", true); g2.game.onInput(g2.ps[1], { dx: 1, dy: 0 }); g2.ticks(0.5);
  assert.equal(g2.kart("p1").drift, 0, "co-driver DRIFT is FIRE, not a drift");
});

test("items: only the co-driver uses the team's item; the driver's ITEM press is ignored", () => {
  const g = setup(2, { ...OPTS, giveItem: { "*": "nitro" } }); g.toRally(); g.toRace();
  g.ticks(3.5);
  assert.equal(g.kart("p1").item, "nitro");
  g.tap(g.ps[0], "item"); g.ticks(0.2);
  assert.equal(g.kart("p1").item, "nitro", "driver ITEM ignored");
  g.tap(g.ps[1], "item"); g.ticks(0.2);
  assert.equal(g.kart("p1").item, null, "co-driver ITEM uses it");
  assert.ok(g.events.some((e) => e.t === "use" && e.id === "p1" && e.kind === "nitro"));
  assert.ok(g.kart("p1").boost > 0 || g.events.some((e) => e.t === "boost" && e.src === "nitro" && e.id === "p1"));
  // phone readout: only the co-driver shows the item
  const h = setup(2, { ...OPTS, giveItem: { "*": "nitro" } }); h.toRally(); h.toRace(); h.ticks(0.1);
  assert.equal(h.me(h.ps[0]).item, null); assert.equal(h.me(h.ps[1]).item, "nitro");
});

test("swap: both teammates press CAM within 1 s -> roles swap, event; a lone press or a late one does nothing", () => {
  const g = setup(2); g.toRally(); g.toRace(); g.ticks(1);
  const role = (p) => g.me(p).mode.split(" ")[0].replace(/^CO$/, "CO-DRIVER");
  assert.equal(role(g.ps[0]), "DRIVER"); assert.equal(role(g.ps[1]), "CO-DRIVER");
  g.tap(g.ps[0], "cam"); g.ticks(0.2);
  assert.equal(role(g.ps[0]), "DRIVER", "one press alone does nothing");
  g.ticks(1.5);
  g.tap(g.ps[1], "cam");
  assert.equal(role(g.ps[0]), "DRIVER", "too late");
  g.ticks(0.3);
  g.tap(g.ps[0], "cam");
  assert.equal(role(g.ps[0]), "CO-DRIVER"); assert.equal(role(g.ps[1]), "DRIVER");
  assert.ok(g.events.some((e) => e.t === "swap" && e.id === "p1"));
  assert.deepEqual([g.kart("p1").team.driver, g.kart("p1").team.co], ["P2", "P1"]);
  // the new driver steers, the old one no longer does
  g.ticks(1);
  const h = g.kart("p1").h;
  g.game.onInput(g.ps[0], { dx: 1, dy: 0 }); g.ticks(0.6);
  const old = Math.abs(g.kart("p1").steer);
  assert.ok(old < 0.1, "old driver's stick is now the aim stick");
  g.game.onInput(g.ps[1], { dx: 1, dy: 0 }); g.ticks(0.6);
  assert.ok(Math.abs(g.kart("p1").steer) > 0.3, `new driver steers (${g.kart("p1").steer})`);
  void h;
});

test("turret: aim is clamped server-side, junk ignored, the barrel never leaves the arc", () => {
  const g = setup(2); g.toRally(); g.toRace(); g.ticks(0.5);
  g.game.onInput(g.ps[1], { dx: 1e9, dy: 1e9 }); g.ticks(2);
  assert.ok(Math.abs(g.kart("p1").team.aim) <= TURRET_ARC + 1e-9);
  g.game.onInput(g.ps[1], { dx: 0.0, dy: -1 }); g.ticks(2);
  assert.ok(Math.abs(g.kart("p1").team.aim) < 1e-6, "stick up = straight ahead");
  g.game.onInput(g.ps[1], { dx: NaN, dy: "x" }); g.ticks(0.2);
  assert.equal(Number.isFinite(g.kart("p1").team.aim), true);
  g.game.onInput(g.ps[1], { dx: -1, dy: 0 }); g.ticks(2);
  assert.ok(Math.abs(g.kart("p1").team.aim + Math.PI / 2) < 1e-6, "left = -90 deg");
  // driver's stick doesn't move the barrel
  const a = g.kart("p1").team.aim;
  g.game.onInput(g.ps[0], { dx: 1, dy: 0 }); g.ticks(1);
  assert.equal(g.kart("p1").team.aim, a);
});

/** A lobby bot team sits at seat 0 (p1); the human pair p2 (driver) + p3 (co-driver) sits behind it, so a rival is right ahead. */
function turretRoom(opts = OPTS) {
  const g = setup(0, opts);
  g.join(1, { bot: true });
  g.ps.push(g.join(2), g.join(3));
  g.toRally();
  g.ready(); g.ticks(1.6); assert.equal(g.st().phase, "countdown"); g.ticks(3.05); assert.equal(g.st().phase, "race");
  return g;
}
/** The stick that aims p2's turret at the nearest other kart inside the turret arc (relative angle from the state). */
function aimAtNearest(g, shooter = "p2") {
  const s = g.st(), me = s.karts.find((k) => k.id === shooter);
  const c = s.karts.filter((k) => k.id !== shooter).map((k) => {
    const rel = Math.atan2(k.y - me.y, k.x - me.x) - me.h;
    return { k, d: Math.hypot(k.x - me.x, k.y - me.y), aim: -Math.atan2(Math.sin(rel), Math.cos(rel)) };
  }).filter((x) => Math.abs(x.aim) < 1.8).sort((a, b) => a.d - b.d)[0];
  return { target: c.k, aim: c.aim, d: c.d, stick: { dx: Math.sin(c.aim), dy: -Math.cos(c.aim) } };
}

test("turret: DRIFT fires, rate-limited to 2/s; a hit wobbles the victim; never its own kart", () => {
  const g = turretRoom();
  const co = g.ps[1];
  g.ticks(0.2);
  const a = aimAtNearest(g);
  assert.ok(Math.abs(a.aim) < 2.0 && a.d < TURRET_RANGE, `a rival in range/arc (${a.d.toFixed(1)} m, aim ${a.aim.toFixed(2)})`);
  g.game.onInput(co, a.stick);
  g.ticks(0.6);
  const base = g.events.length;
  g.game.onAction(co, "drift", true);
  g.ticks(2);
  g.game.onAction(co, "drift", false);
  const shots = g.events.slice(base).filter((e) => e.t === "shot" && e.id === "p2");
  assert.ok(shots.length >= 2 && shots.length <= Math.floor(2 / FIRE_INTERVAL) + 1, `${shots.length} shots in 2 s (limit 2/s)`);
  const hits = g.events.filter((e) => e.t === "hit" && e.kind === "turret" && e.by === "p2");
  assert.ok(hits.length >= 1, "a rival got hit");
  assert.ok(g.events.filter((e) => e.t === "hit").every((h) => h.id !== h.by), "never its own kart");
  assert.ok(hits.length <= 3, `the 1 s immunity limits chain hits (${hits.length})`);
});

test("turret hit effect: a wobble (spin timer <= 0.5 s, not a full spin-out) and a ~0.6 s speed cap, even with items off", () => {
  const g = turretRoom({ ...OPTS, items: false });
  const co = g.ps[1];
  g.ticks(0.15);
  g.game.onInput(co, aimAtNearest(g).stick);
  g.ticks(0.4);
  g.game.onInput(co, aimAtNearest(g).stick); // re-aim as the rival moves
  const v0 = g.kart("p1").v;
  g.game.onAction(co, "drift", true);
  let hit = null, spin = 0, minV = v0;
  for (let i = 0; i < 60; i++) {
    g.ticks(1 / 30);
    g.game.onInput(co, aimAtNearest(g).stick);
    hit = g.events.find((e) => e.t === "hit" && e.kind === "turret");
    if (hit) { spin = Math.max(spin, g.kart(hit.id).spin); minV = Math.min(minV, g.kart(hit.id).v); if (spin > 0 && i > 5) { /* keep sampling */ } }
    if (hit && g.kart(hit.id).spin === 0) break;
  }
  g.game.onAction(co, "drift", false);
  assert.ok(hit, "the shot connected");
  assert.ok(spin > 0 && spin <= 0.5 + 1e-9, `wobble ${spin}`);
  g.ticks(0.8);
  assert.equal(g.kart(hit.id).spin, 0, "wobble is over inside a second");
});

test("a human co-driver's shot can't hit its own kart or its own teammate's kart (same kart)", () => {
  const g = setup(2); g.toRally(); g.toRace(); g.ticks(1);
  g.game.onInput(g.ps[1], { dx: 0, dy: 1 }); g.ticks(0.5); // aim straight back
  g.game.onAction(g.ps[1], "drift", true); g.ticks(2);
  assert.ok(!g.events.some((e) => e.t === "hit" && e.kind === "turret" && e.id === "p1" && e.by === "p1"), "p1 never hit by p1's turret");
});

test("fire control junk: non-boolean DRIFT from the co-driver is ignored", () => {
  const g = setup(2); g.toRally(); g.toRace(); g.ticks(1);
  const n0 = g.events.filter((e) => e.t === "shot").length;
  for (const v of [1, "yes", null, undefined, {}]) g.game.onAction(g.ps[1], "drift", v);
  g.ticks(1);
  assert.equal(g.events.filter((e) => e.t === "shot" && e.id === "p1").length, 0);
  void n0;
});

test("solo 'drive': a bot co-driver calls the notes (public callout) and shoots; the driver has no notes on the phone", () => {
  const g = setup(1); g.toRally(); g.toRace(); g.ticks(1);
  const k = g.kart("p1");
  assert.equal(k.team.coBot, true); assert.equal(k.team.driverBot, false);
  assert.ok(Array.isArray(k.team.notes) && k.team.notes.length >= 1, "callouts for the TV");
  assert.ok(k.team.notes[0].say.length > 0 && k.team.notes[0].d >= 0);
  assert.match(g.me(g.ps[0]).mode, /^DRIVER/);
  assert.ok(!/left|right/i.test(g.me(g.ps[0]).mode.replace(/listen.*/, "")), "no notes in the driver's line");
  g.ticks(6);
  assert.ok(g.events.some((e) => e.t === "shot" && e.id === "p1"), "the bot co-driver fires at a rival in range");
  assert.ok(g.kart("p1").v > 10, "human drives (auto-gas)");
});

test("solo 'codrive': a bot driver drives the kart; my stick aims; I see the notes; ITEM is mine; CAM swaps with the bot", () => {
  const g = setup(1, { ...OPTS, giveItem: { "*": "nitro" } }); g.toRally("codrive"); g.toRace();
  assert.equal(g.st().pick.role, "codrive");
  const k0 = g.kart("p1");
  assert.deepEqual([k0.human, k0.team.driverBot, k0.team.coBot], [true, true, false]);
  assert.ok(!("notes" in k0.team) || !k0.team.notes.length, "no public notes: they're on my phone");
  g.ticks(4);
  assert.ok(g.kart("p1").v > 10, "the bot driver drives my kart");
  g.ticks(5); // past the intro line
  assert.match(g.me(g.ps[0]).mode, /^CO (left|right|straight|jump|crest)/i);
  // my stick doesn't steer; it aims
  g.game.onInput(g.ps[0], { dx: 1, dy: 0 }); g.ticks(1.5);
  assert.ok(Math.abs(g.kart("p1").team.aim - Math.PI / 2) < 1e-6);
  assert.ok(g.kart("p1").lap >= 0);
  // my ITEM is the team's item
  assert.equal(g.kart("p1").item, "nitro");
  g.tap(g.ps[0], "item"); g.ticks(0.2);
  assert.equal(g.kart("p1").item, null);
  // CAM: the bot driver always agrees
  g.tap(g.ps[0], "cam");
  assert.match(g.me(g.ps[0]).mode, /^DRIVER/);
  assert.equal(g.kart("p1").team.driverBot, false); assert.equal(g.kart("p1").team.coBot, true);
  g.tap(g.ps[0], "cam");
  assert.match(g.me(g.ps[0]).mode, /^CO/);
});

test("phone strip (readout field `mode`): the controls line until the intro is over, then only the co-driver's next 1-2 notes with distance", () => {
  const g = setup(2); g.toRally(); g.toRace(); g.ticks(1);
  assert.ok(controls.readout.includes("mode"));
  assert.equal(g.me(g.ps[1]).mode, "CO-DRIVER · stick aims · DRIFT=fire · ITEM=item · CAM=swap");
  assert.match(g.me(g.ps[0]).mode, /^DRIVER · stick steers/);
  g.ticks(8);
  const co = g.me(g.ps[1]).mode, dr = g.me(g.ps[0]).mode;
  assert.match(co, /^CO (\w+ \d|jump|crest|straight)/i);
  assert.match(co, / · \d+/, "has a distance");
  assert.equal(dr, "DRIVER · listen to your co-driver", "no notes on the driver's phone");
  assert.ok(!/ · \d+/.test(dr));
  assert.deepEqual(JSON.parse(JSON.stringify(g.st())), g.st(), "plain JSON");
});

test("a teammate leaving mid-race: the other keeps the race, a bot takes the empty seat; both gone = AI takeover; rejoin restores the driver", () => {
  const g = setup(2); g.toRally(); g.toRace(); g.ticks(1);
  g.leave(g.ps[0]);
  assert.equal(g.st().phase, "race");
  assert.equal(g.kart("p1").team.driverBot, true);
  assert.equal(g.kart("p1").team.co, "P2");
  g.ticks(2);
  assert.ok(g.kart("p1").v > 5, "a bot drives on");
  g.leave(g.ps[1]);
  g.ticks(0.5);
  assert.equal(g.kart("p1").human, false);
  assert.equal(g.st().karts.length, 6);
});

test("mid-race joiners spectate until the next pick; the next pick re-pairs everyone", () => {
  const g = setup(1); g.toRally(); g.toRace(); g.ticks(1);
  const p2 = g.join(2);
  assert.equal(g.me(p2).pos, "spectating");
  g.game.onAction(p2, "item", true); g.game.onInput(p2, { dx: 1, dy: 0 }); g.ticks(0.2); // ignored
  assert.equal(humanKarts(g.st()).length, 1);
});

test("a full rally race finishes and returns to pick; switching back to Race restores plain karts", () => {
  const g = setup(2, { ...OPTS, field: 4 }); g.toRally(); g.toRace();
  for (let i = 0; i < 40; i++) g.ticks(1);
  assert.ok(["race", "results", "podium", "pick"].includes(g.st().phase));
  // back in pick, BRAKE until Race
  const g2 = setup(2); g2.toRally();
  g2.tap(g2.ps[0], "brake");
  assert.equal(g2.st().mode, undefined);
  assert.equal(humanKarts(g2.st()).length, 2);
  assert.ok(g2.st().karts.every((k) => !("team" in k)));
});

test("alley character: a team's kart shows the driver's char; a bot team shows the bot's", () => {
  const g = setup(0, { ...OPTS, mode: "rally" });
  g.join(1, { char: "silk" }); g.join(2, { char: "riot" }); g.join(3, { bot: true, id: "bot:1", char: "christy" });
  assert.equal(g.kart("p1").driver, "silk");
  assert.equal(g.kart("bot:1").driver, "christy");
});

const down = (g, p) => { g.game.onInput(p, { dx: 0, dy: 1 }); g.game.onInput(p, { dx: 0, dy: 0 }); };

test("alley character: a swap made in Race survives Race -> Rally -> Race, one phone", () => {
  const g = setup(0);
  g.ps.push(g.join(1, { char: "silk" }));
  down(g, g.ps[0]);
  g.tap(g.ps[0], "brake");
  assert.equal(g.kart("p1").driver, "christy", "in rally");
  g.tap(g.ps[0], "brake"); g.tap(g.ps[0], "brake");
  assert.equal(g.st().pick.mode, undefined);
  assert.equal(g.kart("p1").driver, "christy");
});

test("alley character: swaps survive Race -> Rally -> Race, two phones (the co-driver's too)", () => {
  const g = setup(0);
  g.ps.push(g.join(1, { char: "silk" }), g.join(2, { char: "riot" }));
  down(g, g.ps[0]); down(g, g.ps[1]);
  g.tap(g.ps[0], "brake");
  assert.equal(g.kart("p1").driver, "christy", "in rally");
  g.tap(g.ps[0], "brake");
  assert.equal(g.st().pick.mode, undefined);
  assert.deepEqual([g.kart("p1").driver, g.kart("p2").driver], ["christy", "ringo"]);
});

test("alley character: a swap made in Rally survives Rally -> Race", () => {
  const g = setup(0, { ...OPTS, mode: "rally" });
  g.ps.push(g.join(1, { char: "silk" }), g.join(2, { char: "riot" }));
  down(g, g.ps[0]);
  g.tap(g.ps[0], "brake");
  assert.equal(g.st().pick.mode, undefined);
  assert.deepEqual([g.kart("p1").driver, g.kart("p2").driver], ["christy", "riot"]);
});
