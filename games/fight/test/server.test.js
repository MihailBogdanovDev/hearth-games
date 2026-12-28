// Integration tests for createGame(ctx): a duel through the phone path, input validation, hit-stop, ult, state shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame, cleanStick, shoveX, HAPTIC, simMatch, START_X } from "../server.js";
import { createFighter, startPush } from "../fighter.js";
import * as Tag from "../tag.js";
import { controls } from "../controls.js";

/** @param {number} n players: p1 = riot (slot 2), p2 = ringo (slot 3: 1000 HP, so a jab is exactly 3 %) */
function setup(n = 2, slots = [2, 3]) {
  const roster = [], events = [];
  const game = createGame({ roomCode: "TEST", players: () => roster, broadcastEvent: (e) => events.push(e), rng: () => 0.5, now: () => 0 });
  const ps = [];
  for (let i = 0; i < n; i++) { const p = { id: `p${i + 1}`, name: `P${i + 1}`, slot: slots[i], color: "#fff" }; roster.push(p); game.onPlayerJoin(p); ps.push(p); }
  for (const p of ps) game.onAction(p, "punch"); // READY: the night starts
  const st = () => game.getState();
  const t1 = () => game.tick(1 / 30);
  const ticks = (n2) => { for (let i = 0; i < n2; i++) t1(); };
  const fighter = (id) => st().fighters.find((f) => f.id === id);
  const me = (p) => st().players.find((x) => x.id === p.id);
  const toFight = () => { for (let i = 0; i < 90 && st().match.phase !== "fight"; i++) t1(); assert.equal(st().match.phase, "fight"); };
  /** p1 walks until the gap is under 0.95 m */
  const closeIn = () => { game.onInput(ps[0], { dx: 1, dy: 0 }); for (let i = 0; i < 120 && st().stage.gap > 0.95; i++) t1(); game.onInput(ps[0], { dx: 0, dy: 0 }); };
  const ev = (t) => events.filter((e) => e.t === t);
  /** p1 heavies p2 down to Last Stand (<= 25 %), then p2 is free to ult */
  const toLastStand = () => {
    for (let i = 0; i < 40 && fighter("p2").lastStand !== "ready"; i++) { game.onAction(ps[0], "heavy"); ticks(26); }
    assert.equal(fighter("p2").lastStand, "ready");
    ticks(30);
  };
  /** both walk at each other until the gap is under 0.95 m */
  const closeBoth = () => { game.onInput(ps[0], { dx: 1, dy: 0 }); game.onInput(ps[1], { dx: -1, dy: 0 }); for (let i = 0; i < 120 && st().stage.gap > 0.95; i++) t1(); game.onInput(ps[0], { dx: 0, dy: 0 }); game.onInput(ps[1], { dx: 0, dy: 0 }); ticks(2); };
  /** p1 walks in and heavies p2 until the round is over and round 2's intro has reset everybody */
  const koRound = () => {
    game.onInput(ps[0], { dx: 1, dy: 0 });
    for (let i = 0; i < 3000 && st().match.round < 2; i++) { if (st().match.phase === "fight" && i % 26 === 0) game.onAction(ps[0], "heavy"); t1(); }
    assert.equal(st().match.round, 2);
    game.onInput(ps[0], { dx: 0, dy: 0 });
  };
  const toRoundFight = () => { for (let i = 0; i < 200 && st().match.phase !== "fight"; i++) t1(); assert.equal(st().match.phase, "fight"); };
  return { closeBoth, koRound, toRoundFight, game, ps, events, st, t1, ticks, fighter, me, toFight, closeIn, ev, toLastStand, roster };
}

const keysOf = (o, out = []) => {
  if (Array.isArray(o)) o.forEach((x) => keysOf(x, out));
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { out.push(k); keysOf(v, out); }
  return out;
};

test("controls: PUNCH south, HEAVY east, SPECIAL west, ULT north (all taps), BLOCK r1 (hold); readout tip + ult", () => {
  const b = Object.fromEntries(controls.buttons.map((x) => [x.id, x]));
  assert.deepEqual(Object.keys(b), ["punch", "heavy", "special", "ult", "block"]);
  assert.deepEqual(["punch", "heavy", "special", "ult"].map((k) => [b[k].slot, b[k].mode]), [["south", "tap"], ["east", "tap"], ["west", "tap"], ["north", "tap"]]);
  assert.deepEqual([b.block.slot, b.block.mode], ["r1", "hold"]);
  assert.deepEqual(controls.readout, ["tip", "ult"]);
  assert.equal(controls.layout, "gamepad");
});

test("state shape matches docs/34 §8 and has no \"hp\" key anywhere (deep scan)", () => {
  const { st, toFight, ticks, game, ps } = setup(2);
  const pick = setup(2); // (a second night, still at the pick screen after joining only)
  const roster = [{ id: "q", name: "Q", slot: 0, color: "#fff" }];
  const g0 = createGame({ roomCode: "T", players: () => roster, broadcastEvent() {}, rng: () => 0.5, now: () => 0 });
  g0.onPlayerJoin(roster[0]);
  const s0 = g0.getState();
  assert.equal(s0.phase, "pick");
  assert.deepEqual(Object.keys(s0.pick).sort(), ["chooser", "mode", "picks", "warm"]);
  assert.equal(s0.pick.chooser, "q");
  assert.equal(s0.pick.mode, "duel");
  assert.equal(s0.match, null);
  toFight(); ticks(40);
  game.onAction(ps[0], "heavy"); ticks(40);
  const s = st();
  assert.equal(s.phase, "match");
  assert.equal(s.mode, "duel");
  assert.deepEqual(Object.keys(s.stage).sort(), ["gap", "half"]);
  assert.equal(s.stage.half, 4.5);
  assert.deepEqual(Object.keys(s.match).sort(), ["clock", "phase", "result", "round", "sudden", "toWin", "wins"]);
  assert.deepEqual(Object.keys(s.fighters[0]).sort(), ["active", "char", "combo", "facing", "guard", "hitOn", "hpPct", "id", "lastStand", "move", "mt", "out", "red", "side", "state", "team", "ult", "x", "y"]);
  assert.deepEqual(Object.keys(s.players[0]).sort(), ["haptic", "id", "name", "pred", "role", "tip", "ult"]);
  assert.ok(Array.isArray(s.projectiles));
  assert.deepEqual(s.players.map((p) => p.role), ["fighter", "fighter"]);
  assert.ok(s.bracket && s.crowd);
  for (const o of [s, s0, pick.st()]) assert.ok(!keysOf(o).includes("hp"), "no hp field, ever");
  assert.equal(JSON.stringify(JSON.parse(JSON.stringify(s))), JSON.stringify(s), "plain JSON");
  assert.ok(s.fighters.every((f) => f.hpPct <= 100 && f.hpPct >= 0 && f.hpPct === Math.round(f.hpPct * 10) / 10));
  assert.ok(s.players.every((p) => p.tip.length <= 24));
});

test("the phone line: GRAB for the round's first 3 s, then the own special and the upward one take turns every 3 s; stick toward names the forward one; ULT and LAST STAND come first", () => {
  const { game, ps, st, t1, ticks, me, toFight, fighter } = setup(2, [0, 1]); // snaps, dart
  const tip = (p = ps[0]) => me(p).tip;
  assert.equal(fighter("p1").char, "snaps");
  t1(); assert.equal(tip(), "Get ready!");
  toFight(); assert.equal(tip(), "GRAB = BLOCK+PUNCH");
  ticks(89); assert.equal(tip(), "GRAB = BLOCK+PUNCH");
  t1(); assert.equal(tip(), "SPECIAL = TAIL WHIP");
  ticks(89); assert.equal(tip(), "SPECIAL = TAIL WHIP");
  t1(); assert.equal(tip(), "UP+SPEC = GATOR CHOMP");
  ticks(90); assert.equal(tip(), "SPECIAL = TAIL WHIP");
  game.onInput(ps[0], { dx: 1, dy: 0 }); assert.equal(tip(), "SPECIAL = DEATH ROLL");
  game.onInput(ps[0], { dx: -1, dy: 0 }); assert.equal(tip(), "SPECIAL = TAIL WHIP", "away is not toward");
  game.onInput(ps[1], { dx: -1, dy: 0 }); assert.equal(tip(ps[1]), "SPECIAL = FLYING KICK", "the right-hand fighter's toward is left");
  for (const p of ps) game.onInput(p, { dx: 0, dy: 0 });
  // a side switch: p1 jumps over p2 and toward turns round with him
  game.onInput(ps[0], { dx: 1, dy: 0 }); for (let i = 0; i < 200 && st().stage.gap > 1.1; i++) t1();
  game.onInput(ps[0], { dx: 1, dy: -1 }); t1(); game.onInput(ps[0], { dx: 0, dy: 0 }); ticks(40);
  assert.equal(fighter("p1").facing, -1, "he landed on the other side");
  game.onInput(ps[0], { dx: -1, dy: 0 }); assert.equal(tip(), "SPECIAL = DEATH ROLL");
  game.onInput(ps[0], { dx: 1, dy: 0 }); assert.notEqual(tip(), "SPECIAL = DEATH ROLL");
  assert.ok(st().players.every((p) => p.tip.length <= 24));
});

test("invalid ids and NaN / huge stick values are ignored or clamped", () => {
  const { game, ps, st, toFight, ticks, fighter } = setup(2);
  toFight();
  for (const id of ["lead", "kick", "grab", "__proto__", "constructor", "", "PUNCH", 7, null, undefined]) assert.doesNotThrow(() => game.onAction(ps[0], id));
  assert.doesNotThrow(() => game.onAction(ps[0], "punch", { x: Infinity, y: NaN }));
  assert.doesNotThrow(() => game.onAction(ps[0], "block", "yes"));
  assert.doesNotThrow(() => game.onInput(ps[0], undefined));
  assert.doesNotThrow(() => game.onInput(ps[0], { dx: "5", dy: {} }));
  ticks(2);
  assert.equal(st().fighters[0].state, "attack", "the one valid punch (stick data junk read as 0) still fires");
  ticks(28);
  // clamping: a crafted huge / diagonal stick is no faster than a unit stick
  assert.deepEqual(cleanStick(1e9, 0), { dx: 1, dy: 0 });
  assert.deepEqual(cleanStick(NaN, -Infinity), { dx: 0, dy: 0 });
  const d = cleanStick(1, 1); assert.ok(Math.abs(Math.hypot(d.dx, d.dy) - 1) < 1e-9);
  const x0 = fighter("p1").x;
  game.onInput(ps[0], { dx: 1e12, dy: 0 }); ticks(30); game.onInput(ps[0], { dx: 0, dy: 0 });
  assert.ok(fighter("p1").x - x0 <= 1.4 * 0.9 + 0.05, "a huge stick walks at the walk speed, not faster");
  game.onInput(ps[0], { dx: NaN, dy: NaN }); const x1 = fighter("p1").x; ticks(30);
  assert.equal(fighter("p1").x, x1, "NaN stick = neutral");
});

test("phone press -> jab lands -> hit event, hpPct drops 3, tip + haptic set", () => {
  const { game, ps, st, fighter, ticks, toFight, closeIn, ev, me } = setup(2);
  toFight(); closeIn();
  assert.equal(fighter("p2").hpPct, 100);
  game.onAction(ps[0], "punch"); ticks(8);
  const hit = ev("hit").find((e) => e.by === "p1" && e.on === "p2");
  assert.ok(hit, "a hit event");
  assert.equal(hit.move, "L1");
  assert.equal(fighter("p2").hpPct, 97);
  assert.deepEqual(me(ps[0]).haptic, { n: 1, ms: HAPTIC.landLight });
  assert.equal(me(ps[1]).haptic.n, 0, "a light hit does not buzz the victim");
  assert.ok(me(ps[0]).tip.length > 0 && me(ps[0]).tip.length <= 24);
  assert.ok(st().fighters[0].ult > 0 && st().fighters[1].ult > 0, "the meter moved");
});

test("a phone only affects its own fighter", () => {
  const { game, ps, fighter, ticks, toFight } = setup(2);
  toFight();
  const x2 = fighter("p2").x;
  game.onInput(ps[0], { dx: 1, dy: 0 }); game.onAction(ps[0], "heavy"); ticks(20);
  assert.equal(fighter("p2").x, x2);
  assert.equal(fighter("p2").state, "idle");
});

test("BLOCK hold + PUNCH = grab event", () => {
  const { game, ps, fighter, ticks, toFight, closeIn, ev } = setup(2);
  toFight(); closeIn();
  game.onAction(ps[1], "block", true);
  game.onAction(ps[0], "block", true);
  game.onAction(ps[0], "punch"); ticks(10);
  const g = ev("grab").find((e) => e.by === "p1" && e.on === "p2");
  assert.ok(g, "grab beats a guard");
  assert.equal(fighter("p2").hpPct, 89);
  assert.equal(fighter("p2").state, "knockdown");
});

test("blocking: BLOCK held takes a block event, the defender's meter moves, no chip", () => {
  const { game, ps, fighter, ticks, toFight, closeIn, ev, me } = setup(2);
  toFight(); closeIn();
  game.onAction(ps[1], "block", true);
  game.onAction(ps[0], "punch"); ticks(8);
  assert.ok(ev("block").some((e) => e.by === "p1" && e.on === "p2"));
  assert.equal(fighter("p2").hpPct, 100);
  assert.deepEqual(me(ps[1]).haptic.ms, HAPTIC.blocked);
  assert.ok(fighter("p2").guard < 100);
});

test("hitstop freezes the clock (and the fighters)", () => {
  const { game, ps, st, t1, fighter, ticks, toFight, closeIn, ev } = setup(2);
  toFight(); closeIn();
  game.onAction(ps[0], "heavy");
  for (let i = 0; i < 30 && !ev("hit").length; i++) t1();
  assert.equal(ev("hit")[0].move, "H");
  const c = st().match.clock, mt = fighter("p1").mt;
  ticks(5);
  assert.equal(st().match.clock, c, "the clock holds through the 6 t hit-stop");
  assert.equal(fighter("p1").mt, mt, "so do the fighters");
  ticks(8);
  assert.ok(st().match.clock < c);
  assert.ok(fighter("p1").mt > mt);
});

test("ult: Last Stand charge -> ultStart, 4 t flash, 75 t freeze, ultHit, knockdown", () => {
  const { game, ps, st, t1, fighter, ticks, toLastStand, toFight, closeIn, ev, me } = setup(2);
  toFight(); closeIn(); toLastStand();
  assert.ok(ev("lastStand").some((e) => e.id === "p2" && e.on === true));
  assert.equal(me(ps[1]).tip, "LAST STAND!");
  assert.equal(fighter("p2").ult, 100);
  assert.equal(me(ps[1]).ult, 100);
  assert.equal(fighter("p1").lastStand, null);
  game.onAction(ps[0], "ult"); ticks(3); // p1 has no meter: ignored, and never kept as a stale request
  assert.equal(ev("ultStart").length, 0);
  const hp1 = fighter("p1").hpPct;
  game.onAction(ps[1], "ult"); t1();
  assert.ok(ev("ultStart").some((e) => e.by === "p2"));
  assert.ok(ev("lastStand").some((e) => e.id === "p2" && e.on === false), "the charge is spent");
  assert.equal(fighter("p2").state, "ult");
  assert.equal(fighter("p2").lastStand, "used");
  const mt = fighter("p2").mt;
  ticks(3);
  assert.equal(fighter("p2").mt, mt, "4 t flash freeze");
  for (let i = 0; i < 20 && !ev("ultHit").length; i++) t1();
  assert.ok(ev("ultHit").some((e) => e.by === "p2" && e.on === "p1"));
  assert.equal(fighter("p1").state, "knockdown", "the knockdown is already on");
  assert.ok(fighter("p1").hpPct <= hp1 - 25.4, "280 of riot's 1100 lands at the hit");
  assert.deepEqual(me(ps[0]).haptic.ms, HAPTIC.ultHit);
  const c = st().match.clock;
  ticks(70);
  assert.equal(st().match.clock, c, "the cinematic freezes the clock");
  ticks(20);
  assert.ok(st().match.clock < c, "then the clock runs");
  assert.ok(ev("knockdown").length >= 1);
});

test("ult: a full meter (carried across rounds) is spent, and a blocked ult is ultBlock with chip", () => {
  const { game, ps, st, t1, fighter, ticks, toFight, ev } = setup(2);
  toFight();
  game.onInput(ps[0], { dx: 1, dy: 0 }); // p1 walks in every round and heavies p2 until its meter is full
  for (let i = 0; i < 3000 && fighter("p1").ult < 100; i++) { if (st().match.phase === "fight" && i % 26 === 0) game.onAction(ps[0], "heavy"); t1(); }
  assert.equal(fighter("p1").ult, 100, "the meter filled across rounds (it carries over)");
  assert.equal(st().match.round, 2);
  for (let i = 0; i < 600 && !(st().match.phase === "fight" && st().stage.gap < 0.95); i++) t1();
  assert.equal(fighter("p1").ult, 100, "...and survived the round reset");
  game.onInput(ps[0], { dx: 0, dy: 0 });
  game.onAction(ps[1], "block", true);
  for (let i = 0; i < 60 && !(fighter("p1").state === "idle" && fighter("p2").state === "idle"); i++) t1(); // both done with the last heavy
  const before = fighter("p2").hpPct;
  game.onAction(ps[0], "ult"); t1();
  assert.equal(ev("ultStart").length, 1);
  assert.equal(fighter("p1").ult, 0, "the meter is spent");
  ticks(60);
  assert.equal(ev("ultBlock").length, 1);
  assert.equal(ev("ultHit").length, 0);
  assert.equal(Math.round((before - fighter("p2").hpPct) * 10) / 10, 5.6, "chip is 20 % of 280");
});

test("leave mid-ult: the phone leaves during the flash freeze; the seat becomes a bot and the ult finishes", () => {
  const { game, ps, st, t1, ticks, toLastStand, toFight, closeIn, ev, roster } = setup(2);
  toFight(); closeIn(); toLastStand();
  game.onAction(ps[1], "ult"); t1();
  assert.ok(ev("ultStart").length === 1);
  roster.splice(1, 1); game.onPlayerLeave(ps[1]);
  assert.doesNotThrow(() => ticks(200));
  assert.ok(ev("ultHit").length === 1, "the move still lands");
  assert.equal(st().players.length, 1);
  assert.ok(st().fighters.some((f) => f.id === "p2"), "its fighter stays in the match");
  assert.equal(JSON.stringify(JSON.parse(JSON.stringify(st()))), JSON.stringify(st()));
  // the other phone leaving mid-cinematic: nobody is left, the room resets cleanly
  const w = setup(2);
  w.toFight(); w.closeIn(); w.toLastStand();
  w.game.onAction(w.ps[1], "ult"); w.t1();
  w.roster.splice(0, 2); w.game.onPlayerLeave(w.ps[0]); w.game.onPlayerLeave(w.ps[1]);
  assert.doesNotThrow(() => w.ticks(120));
  assert.equal(w.st().phase, "waiting");
  assert.deepEqual(w.st().fighters, []);
  assert.equal(w.st().match, null);
});

test("a pending ult request dies with the phone that left", () => {
  const { game, ps, ticks, toFight, closeIn, toLastStand, st, roster, ev } = setup(2);
  toFight(); closeIn(); toLastStand();
  game.onInput(ps[0], { dx: -1, dy: 0 }); for (let i = 0; i < 120 && st().stage.gap < 2.6; i++) ticks(1); game.onInput(ps[0], { dx: 0, dy: 0 });
  assert.ok(st().stage.gap >= 2.6, "out of the bot's ult reach (1.8 m), well inside a phone's");
  game.onAction(ps[1], "ult"); // pending when the phone dies (same instant, no tick between)
  roster.splice(1, 1); game.onPlayerLeave(ps[1]);
  ticks(3);
  assert.equal(ev("ultStart").length, 0, "the pending ult died with the phone; the bot that takes the seat is too far to ult");
});

test("a fighter that leaves loses its hold; a rejoin takes the seat back", () => {
  const { game, ps, fighter, ticks, toFight, closeIn, toLastStand, st, roster, ev } = setup(2);
  toFight(); closeIn(); toLastStand();
  game.onAction(ps[1], "block", true); game.onAction(ps[1], "ult"); // the ult request is pending when the phone dies (same instant, no tick between)
  roster.splice(1, 1); game.onPlayerLeave(ps[1]);
  ticks(6); // the bot that takes the seat has a Last Stand charge of its own and may now spend it (docs/34 §6): its ult is not the phone's request, so only the hold is checked
  game.onAction(ps[0], "heavy"); ticks(14);
  assert.ok(ev("hit").some((e) => e.on === "p2"), "its hold died: the heavy lands (the rng-0.5 bot does not block)");
  assert.ok(fighter("p2").hpPct < 25);
  roster.push(ps[1]); game.onPlayerJoin(ps[1]);
  assert.equal(st().players.find((p) => p.id === "p2").role, "fighter");
});

test("lobby bots in players[] carry role / pred / haptic like everyone (docs/34 §8)", () => {
  const roster = [{ id: "p1", name: "P1", slot: 0, color: "#fff" }, { id: "b1", name: "Bot", slot: 1, color: "#fff", bot: true }];
  const game = createGame({ roomCode: "T", players: () => roster, broadcastEvent() {}, rng: () => 0.5, now: () => 0 });
  for (const p of roster) game.onPlayerJoin(p);
  game.onAction(roster[0], "punch");
  for (const p of game.getState().players) assert.deepEqual(Object.keys(p).sort(), ["haptic", "id", "name", "pred", "role", "tip", "ult"]);
});

test("round 2: reset fields (+-1.5, full HP and guard, idle, combo 0); meter and Last Stand are kept; the same move lands again", () => {
  const { st, koRound, toRoundFight, closeIn, game, ps, ticks, ev } = setup(2);
  koRound();
  assert.equal(st().match.round, 2);
  assert.equal(st().match.wins.a, 1);
  const [a, b] = st().fighters;
  assert.deepEqual([a.x, b.x], [-1.5, 1.5]);
  for (const f of [a, b]) { assert.equal(f.hpPct, 100); assert.equal(f.guard, 100); assert.equal(f.state, "idle"); assert.equal(f.combo, 0); assert.equal(f.move, null); assert.equal(f.red, 0); }
  assert.equal(b.lastStand, "ready", "Last Stand persists across rounds");
  assert.ok(a.ult > 50 && b.ult > 30, "the meter carries over");
  toRoundFight(); closeIn();
  const hits = ev("hit").filter((e) => e.move === "H").length;
  game.onAction(ps[0], "heavy"); ticks(14);
  assert.equal(ev("hit").filter((e) => e.move === "H").length, hits + 1, "the same heavy lands in round 2 (moveSeq survives the reset)");
});

test("a thrown special spawns a projectile and a special event, again in round 2", () => {
  const { st, koRound, toRoundFight, toFight, game, ps, ticks, ev } = setup(2);
  toFight();
  game.onAction(ps[1], "special"); ticks(16); // ringo: neutral special = the thrown one (12 t startup)
  assert.deepEqual(ev("special").map((e) => [e.by, e.move]), [["p2", "S_OWN"]]);
  assert.equal(ev("projectile").length, 1);
  assert.equal(ev("projectile")[0].dir, -1);
  assert.equal(st().projectiles.length + ev("hit").filter((e) => e.move === "S_OWN").length, 1);
  ticks(60); // it flies off or hits
  koRound(); toRoundFight();
  assert.equal(st().projectiles.length, 0, "a new round clears them");
  game.onAction(ps[1], "special"); ticks(16);
  assert.equal(ev("projectile").length, 2, "round 2 spawns again");
});

const near = (got, want, msg) => assert.ok(Math.abs(got - want) < 1e-9, `${msg ?? ""} got ${got}, want ${want}`);

/** p1 (riot) has the meter after round 1; p2 (ringo) throws a heavy at p1's guard; p1 flicks toward p2 in blockstun. Returns the positions around the shove. */
function shoveScenario(wall, after = 10, wait = 9) {
  const { st, fighter, koRound, toRoundFight, t1, ticks, game, ps, ev } = setup(2);
  koRound(); toRoundFight();
  assert.ok(fighter("p1").ult >= 50, "p1 carries >= 500 of meter into round 2");
  if (wall) { game.onInput(ps[1], { dx: 1, dy: 0 }); game.onInput(ps[0], { dx: 1, dy: 0 }); for (let i = 0; i < 400 && fighter("p2").x < 4.5; i++) t1(); }
  else game.onInput(ps[0], { dx: 1, dy: 0 });
  for (let i = 0; i < 200 && st().stage.gap > 0.95; i++) t1();
  game.onInput(ps[0], { dx: 0, dy: 0 }); game.onInput(ps[1], { dx: 0, dy: 0 });
  ticks(3);
  game.onAction(ps[0], "block", true);
  game.onAction(ps[1], "heavy");
  for (let i = 0; i < 40 && fighter("p1").state !== "blockstun"; i++) t1();
  assert.equal(fighter("p1").state, "blockstun");
  const x0 = fighter("p2").x, xs0 = fighter("p1").x; // the hit's own tick: the block push has not started
  ticks(wait); // 6 frozen ticks of hit-stop, then the 3-tick block push
  assert.equal(fighter("p1").state, "blockstun");
  const ult0 = fighter("p1").ult; // after the blocked hit's own meter gain
  game.onInput(ps[0], { dx: 1, dy: 0 }); // toward p2
  if (after) ticks(after); else { for (let i = 0; i < 12 && !ev("shove").length; i++) t1(); }
  return { t1, fighter, x0, xs0, x1: fighter("p2").x, xs1: fighter("p1").x, ult0, ult1: fighter("p1").ult, state: fighter("p1").state, ev };
}

test("shove: meter -500, the attacker pushed 1.5 m, the shover's blockstun ends, shove event", () => {
  const r = shoveScenario(false);
  assert.equal(r.ev("shove").length, 1);
  assert.deepEqual([r.ev("shove")[0].by, r.ev("shove")[0].on], ["p1", "p2"]);
  near(r.x1 - r.x0, 1.65, "0.15 block push + 1.5 shove");
  assert.equal(r.xs1, r.xs0, "the shover stays put");
  assert.equal(r.ult0 - r.ult1, 50, "the meter pays 500");
  assert.equal(r.state, "idle", "blockstun ended at once");
  assert.equal(r.ev("hit").filter((e) => e.on === "p1").length, 0, "no damage");
});

test("shove at the wall: the push is clamped to the stage", () => {
  const r = shoveScenario(true);
  assert.equal(r.ev("shove").length, 1);
  assert.equal(r.x0, 4.5);
  assert.equal(r.x1, 4.5, "nowhere to go: stays on the wall");
  assert.equal(r.ult0 - r.ult1, 50);
});

test("special event for S_FWD too (stick toward + SPECIAL)", () => {
  const { game, ps, toFight, ticks, ev } = setup(2);
  toFight();
  game.onInput(ps[0], { dx: 1, dy: 0 }); game.onAction(ps[0], "special"); ticks(3);
  assert.deepEqual(ev("special").map((e) => [e.by, e.move]), [["p1", "S_FWD"]]);
});

/** both throw the uppercut on the same tick: a trade between any two (silk's cane jab is slower than the shared one, docs/37) */
const upTrade = (game, ps) => { for (const p of ps) game.onInput(p, { dx: 0, dy: -1 }); for (const p of ps) game.onAction(p, "heavy"); for (const p of ps) game.onInput(p, { dx: 0, dy: 0 }); };

test("double KO: ko loser \"both\", no win awarded, the round is a draw", () => {
  const { st, ps, game, closeBoth, toFight, t1, ev } = setup(2, [0, 4]); // snaps and silk: both 950 HP
  toFight(); closeBoth();
  for (let i = 0; i < 1500 && !ev("ko").length; i++) { if (i % 90 === 0) upTrade(game, ps); t1(); }
  assert.deepEqual(ev("ko").map((e) => e.on), ["both"]);
  assert.deepEqual(st().match.wins, { a: 0, b: 0 });
  assert.equal(st().match.result, null);
  for (let i = 0; i < 400 && st().match.round < 2; i++) t1();
  assert.equal(st().match.round, 2);
  assert.deepEqual(st().match.wins, { a: 0, b: 0 });
  assert.equal(ev("lastStand").filter((e) => e.on).length, 2, "one each at 25 %, none extra on the KO tick");
});

test("sudden death: a trade does not end it, a clean hit does", () => {
  const { st, ps, game, closeBoth, toFight, ticks, ev } = setup(2, [0, 4]);
  toFight(); closeBoth();
  ticks(46 * 30); // nobody throws: a 100 %-100 % tie at time-up
  assert.equal(ev("sudden").length, 1);
  assert.equal(st().match.sudden, true);
  upTrade(game, ps); ticks(20);
  assert.ok(ev("trade").length >= 1, "a trade happened");
  assert.equal(st().match.phase, "fight", "...and the round goes on");
  assert.equal(st().match.sudden, true);
  ticks(60); closeBoth(); // the uppercut launches: both get up and close in again
  game.onAction(ps[0], "punch"); ticks(8);
  assert.equal(st().match.phase, "timeup");
  assert.deepEqual(st().match.result, { winner: "p1", by: "sudden" });
  assert.deepEqual(st().match.wins, { a: 1, b: 0 });
});

test("ult is buffered 8 ticks (R27): pressed in recovery it fires when recovery ends; pressed 9+ ticks early it is dropped", () => {
  const a = setup(2);
  a.toFight(); a.closeIn(); a.toLastStand();
  a.game.onAction(a.ps[1], "punch"); a.ticks(4);
  assert.equal(a.fighter("p2").state, "attack");
  a.game.onAction(a.ps[1], "ult");
  for (let i = 0; i < 12 && !a.ev("ultStart").length; i++) a.t1();
  assert.equal(a.ev("ultStart").length, 1, "fired once the jab's recovery ended");
  const b = setup(2);
  b.toFight(); b.closeIn(); b.toLastStand();
  b.game.onAction(b.ps[1], "heavy"); b.t1();
  b.game.onAction(b.ps[1], "ult"); // 8+3+12 = 23 ticks of heavy to go
  b.ticks(40);
  assert.equal(b.ev("ultStart").length, 0, "too early: dropped");
  assert.equal(b.fighter("p2").lastStand, "ready", "the charge is still there");
});

test("the ult starts on tick 0 and its startup is exactly 6 (active on the 7th step)", () => {
  const { game, ps, t1, fighter, toLastStand, toFight, closeIn, ev } = setup(2);
  toFight(); closeIn(); toLastStand();
  game.onAction(ps[1], "ult"); t1();
  assert.equal(ev("ultStart").length, 1);
  assert.equal(fighter("p2").mt, 0);
  assert.equal(fighter("p2").hitOn, false);
  let n = 0;
  while (!fighter("p2").hitOn && n < 30) { t1(); n++; }
  assert.equal(fighter("p2").mt, 6, "the 4 t flash freeze does not count");
});

test("a freeze takes no stick edges: two flicks in the ult flash freeze make no dash", () => {
  const { game, ps, t1, fighter, ticks, toLastStand, toFight, closeIn, ev } = setup(2);
  toFight(); closeIn(); toLastStand();
  game.onAction(ps[1], "ult"); t1();
  assert.equal(ev("ultStart").length, 1);
  for (let k = 0; k < 2; k++) { game.onInput(ps[0], { dx: -1, dy: 0 }); game.onInput(ps[0], { dx: 0, dy: 0 }); }
  ticks(4); t1();
  assert.notEqual(fighter("p1").state, "dash");
  assert.notEqual(fighter("p1").state, "hop");
});

test("no phones: tolerant of empty ticks and actions from strangers", () => {
  const game = createGame({ roomCode: "T", players: () => [], broadcastEvent() {}, rng: () => 0.5, now: () => 0 });
  game.tick(1 / 30);
  game.onAction({ id: "x", name: "X", slot: 0, color: "#fff" }, "punch");
  game.onInput({ id: "x", name: "X", slot: 0, color: "#fff" }, { dx: 1, dy: 0 });
  assert.equal(game.getState().phase, "waiting");
  assert.deepEqual(game.getState().fighters, []);
});

test("ult has priority over a mashed PUNCH: one ULT tap, then PUNCH every 2 ticks, still fires within 8 ticks, startup exactly 6", () => {
  const { game, ps, t1, fighter, toLastStand, toFight, closeIn, ev } = setup(2);
  toFight(); closeIn(); toLastStand();
  game.onAction(ps[1], "ult");
  for (let i = 0; i < 8 && !ev("ultStart").length; i++) { if (i % 2 === 0) game.onAction(ps[1], "punch"); t1(); }
  assert.equal(ev("ultStart").length, 1, "the ult beat the buffered jab");
  assert.equal(fighter("p2").state, "ult");
  assert.equal(fighter("p2").mt, 0);
  let n = 0;
  while (!fighter("p2").hitOn && n < 30) { t1(); n++; }
  assert.equal(fighter("p2").mt, 6);
});

test("shoveX: equal x pushes along the shover's facing; the stage and MAX_GAP clamp", () => {
  const f = createFighter({ id: "f", char: "ringo", side: "a", x: 0 }), o = createFighter({ id: "o", char: "riot", side: "b", x: 0 });
  assert.equal(shoveX(f, o), 1.5, "a faces +x");
  f.facing = -1; assert.equal(shoveX(f, o), -1.5);
  f.facing = 1; f.x = 3; o.x = 4; assert.equal(shoveX(f, o), 4.5, "stage clamp");
  f.x = -3.5; o.x = 1.5; assert.equal(shoveX(f, o), 1.5, "gap 5 already: MAX_GAP keeps it there");
  f.x = -2; o.x = 1; assert.equal(shoveX(f, o), 2.5 + 0, "gap 3 -> 4.5 is fine");
});

test("shove from a far projectile block: the pushed attacker never ends past MAX_GAP", () => {
  const { st, fighter, koRound, toRoundFight, t1, ticks, game, ps, ev } = setup(2);
  koRound(); toRoundFight();
  game.onInput(ps[0], { dx: -1, dy: 0 });
  for (let i = 0; i < 200 && st().stage.gap < 4.99; i++) t1();
  game.onInput(ps[0], { dx: 0, dy: 0 }); ticks(2);
  assert.ok(st().stage.gap >= 4.99);
  game.onAction(ps[0], "block", true);
  game.onAction(ps[1], "special");
  for (let i = 0; i < 80 && fighter("p1").state !== "blockstun"; i++) t1();
  assert.equal(fighter("p1").state, "blockstun", "the projectile was blocked");
  game.onInput(ps[0], { dx: 1, dy: 0 });
  ticks(10);
  assert.equal(ev("shove").length, 1);
  assert.ok(st().stage.gap <= 5.0 + 1e-9, `gap ${st().stage.gap}`);
});

test("a shove right after a blocked hit, on the first or the second live tick, keeps what is left of the block push", () => {
  for (const wait of [6, 7]) {
    const r = shoveScenario(false, 10, wait);
    assert.equal(r.ev("shove").length, 1);
    near(r.x1 - r.x0, 1.65, `wait ${wait}`);
  }
});

test("a shove glides: six ticks to shoveX, no frozen tick moves anybody", () => {
  const r = shoveScenario(false, 0);
  near(r.x1, r.x0 + 0.15, "nothing moves on the shove's tick");
  const xs = [];
  for (let i = 0; i < 6; i++) { r.t1(); xs.push(Math.round((r.fighter("p2").x - r.x0) * 1000) / 1000); }
  assert.deepEqual(xs, [0.6, 0.96, 1.23, 1.425, 1.56, 1.65]);
});

test("knockback waits for the hit-stop: x holds on every frozen tick, then glides 1.0 m", () => {
  const { game, ps, toFight, closeIn, fighter, st, t1, ev } = setup(2);
  toFight(); closeIn();
  game.onAction(ps[1], "block", false);
  game.onInput(ps[0], { dx: 1, dy: 0 }); game.onAction(ps[0], "special"); game.onInput(ps[0], { dx: 0, dy: 0 });
  for (let i = 0; i < 40 && !ev("hit").length; i++) t1();
  assert.equal(ev("hit")[0].move, "S_FWD");
  const x0 = fighter("p2").x;
  let frozen = 0, was = x0;
  for (let i = 0; i < 20; i++) {
    t1();
    const fz = st().freeze;
    if (fz && fz.n < fz.of) { frozen++; assert.equal(fighter("p2").x, was, "frozen"); }
    was = fighter("p2").x;
  }
  assert.ok(frozen >= 5);
  near(was - x0, 1.0);
});

test("a KO blow still carries the body 1.0 m", () => {
  const { game, ps, toFight, fighter, st, t1, ticks } = setup(2);
  toFight();
  game.onInput(ps[0], { dx: 1, dy: 0 });
  for (let i = 0; i < 900 && fighter("p2").hpPct > 10; i++) { if (i % 30 === 0) game.onAction(ps[0], "heavy"); t1(); }
  ticks(30);
  const x0 = fighter("p2").x;
  game.onAction(ps[0], "special"); // S_FWD: the stick is still toward
  for (let i = 0; i < 40 && st().match.phase === "fight"; i++) t1();
  game.onInput(ps[0], { dx: 0, dy: 0 });
  assert.equal(fighter("p2").state, "ko"); assert.equal(fighter("p2").x, x0);
  ticks(20);
  near(fighter("p2").x, x0 + 1.0);
});

test("a KO blow into the wall still bounces: one wall event, on the tick the body arrives, after the round has ended", () => {
  const { game, ps, toFight, fighter, st, t1, ticks, ev } = setup(2);
  toFight();
  game.onInput(ps[1], { dx: 1, dy: 0 }); game.onInput(ps[0], { dx: 1, dy: 0 }); // p1 follows: MAX_GAP
  for (let i = 0; i < 300 && fighter("p2").x < 4.0; i++) t1();
  game.onInput(ps[1], { dx: 0, dy: 0 }); game.onInput(ps[0], { dx: 1, dy: 0 });
  for (let i = 0; i < 900 && fighter("p2").hpPct > 10; i++) { if (i % 30 === 0) game.onAction(ps[0], "heavy"); t1(); }
  ticks(30);
  assert.ok(fighter("p2").x > 3.9 && fighter("p2").x < 4.4, `${fighter("p2").x}`);
  assert.equal(ev("wall").length, 0);
  game.onAction(ps[0], "special"); // S_FWD
  for (let i = 0; i < 40 && st().match.phase === "fight"; i++) t1();
  game.onInput(ps[0], { dx: 0, dy: 0 });
  assert.equal(fighter("p2").state, "ko"); assert.equal(ev("wall").length, 0, "not on the blow's tick");
  for (let i = 0; i < 20 && !ev("wall").length; i++) t1();
  assert.equal(fighter("p2").x, 4.5);
  assert.deepEqual(ev("wall").map((e) => [e.by, e.on, e.move]), [["p1", "p2", "S_FWD"]]);
  ticks(30);
  assert.equal(ev("wall").length, 1);
});

test("a round reset leaves no glide behind: after a KO blow, round 2 stands still on the marks", () => {
  const { game, ps, toFight, toRoundFight, fighter, st, t1, ticks } = setup(2);
  toFight();
  game.onInput(ps[0], { dx: 1, dy: 0 });
  for (let i = 0; i < 900 && fighter("p2").hpPct > 10; i++) { if (i % 30 === 0) game.onAction(ps[0], "heavy"); t1(); }
  ticks(30);
  game.onAction(ps[0], "special");
  for (let i = 0; i < 40 && st().match.phase === "fight"; i++) t1();
  game.onInput(ps[0], { dx: 0, dy: 0 });
  for (let i = 0; i < 400 && st().match.round < 2; i++) t1();
  assert.equal(st().match.round, 2);
  for (let i = 0; i < 10; i++) { assert.deepEqual([fighter("p1").x, fighter("p2").x], [-START_X, START_X], `tick ${i}`); t1(); }
  toRoundFight();
  assert.deepEqual([fighter("p1").x, fighter("p2").x], [-START_X, START_X]);
});

test("tag.js clears a glide on the fighter it parks and on the one it brings in", () => {
  const mk = (id, side, x) => createFighter({ id, char: "ringo", side, x });
  const t = Tag.createTeam([mk("a1", "a", -1), mk("a2", "a", -1)]), [one, two] = t.members;
  startPush(one, -1); startPush(two, -1);
  assert.ok(Tag.requestTag(t, 0));
  assert.equal(one.push, null); assert.equal(two.push, null);
  startPush(two, -1); Tag.onKo(t, 1);
  t.leaving = null;
  for (let i = 0; i < Tag.AUTO_IN_TICKS; i++) Tag.stepTeam(t, 1 / 30);
  assert.equal(two.push, null); assert.equal(one.push, null);
});

test("state.freeze: hit-stop, the ult flash and the 75 t cinematic are visible to the screen (n counts down to 0 on the last frozen tick, then null)", () => {
  const { game, ps, st, t1, ticks, toLastStand, toFight, closeIn, ev } = setup(2);
  toFight(); closeIn();
  assert.equal(st().freeze, null, "nothing frozen in a plain fight");
  game.onAction(ps[0], "heavy");
  for (let i = 0; i < 30 && !ev("hit").length; i++) t1();
  const f0 = st().freeze;
  assert.ok(f0 && f0.kind === "hit" && f0.n === f0.of && f0.of >= 4, `hit-stop: ${JSON.stringify(f0)}`);
  const seen = [];
  for (let i = 0; i < f0.of + 2 && st().freeze; i++) { t1(); seen.push(st().freeze && st().freeze.n); }
  assert.deepEqual(seen.slice(0, f0.of), Array.from({ length: f0.of }, (_, i) => f0.of - 1 - i), "counts down to 0 on the last frozen tick");
  assert.equal(st().freeze, null, "the first live tick has none");
  ticks(60); toLastStand();
  game.onAction(ps[1], "ult"); t1();
  const flash = st().freeze;
  assert.ok(flash && flash.kind === "flash" && flash.of === 4, JSON.stringify(flash));
  for (let i = 0; i < 20 && !ev("ultHit").length; i++) t1();
  const cine = st().freeze;
  assert.deepEqual(cine, { n: 75, of: 75, kind: "cine", on: "p1" });
  ticks(74); assert.deepEqual(st().freeze, { n: 1, of: 75, kind: "cine", on: "p1" });
  t1(); assert.deepEqual(st().freeze, { n: 0, of: 75, kind: "cine", on: "p1" }, "the last frozen tick");
  t1(); assert.equal(st().freeze, null, "the sim resumes");
});

test("R36 at the server: mashing PUNCH into an idle dummy chains L1, L2, L3 (combo event n = 3), the dummy never actionable between the hits (the blocked string is in fighter.test.js)", () => {
  const { game, ps, st, t1, fighter, toFight, closeIn, ev } = setup(2);
  toFight(); closeIn();
  const seen = [];
  for (let i = 0; i < 40 && ev("combo").length === 0; i++) { game.onAction(ps[0], "punch"); t1(); seen.push([fighter("p2").state, fighter("p2").combo]); }
  assert.deepEqual(ev("hit").slice(0, 3).map((e) => e.move), ["L1", "L2", "L3"]);
  assert.equal(ev("combo")[0].n, 3);
  assert.ok(seen.slice(seen.findIndex((s) => s[1] === 1)).every((s) => s[0] === "hitstun" || s[0] === "knockdown"), `stunned throughout: ${JSON.stringify(seen)}`);
  assert.equal(st().freeze === null || st().freeze.kind === "hit", true);
});

test("harness lag: a side's late intents (simMatch delay) never cross into the next round", () => {
  let round = 0; const xs = [];
  // a: round 1 walks in and mashes PUNCH (b stands still, so it is KO'd); from round 2 on it sends nothing at all
  const a = (v, tick) => {
    if (round >= 2) { if (xs.length < 60) xs.push(`${v.me.x}:${v.me.state}`); return {}; }
    const d = v.opp.x - v.me.x; return Math.abs(d) > 0.9 ? { stick: { x: Math.sign(d), y: 0 } } : { stick: { x: 1, y: 0 }, press: tick % 3 ? undefined : { button: "punch", dx: 0, dy: 0 } };
  };
  simMatch({ id: "A", char: "ringo" }, { id: "B", char: "ringo" }, () => 0.5, 2, { drive: { a, b: () => ({}) }, delay: { a: 20 }, onEvent: (e) => { if (e.t === "round") round = e.round; } });
  assert.ok(xs.length >= 40, `round 2 views: ${xs.length}`);
  assert.ok(xs.every((x) => x === `${-START_X}:idle`), `A neither walks nor punches in round 2: ${xs.slice(0, 30).join(",")}`);
});
