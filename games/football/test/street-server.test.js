// Street Events through createGame: the mode switch in team pick, events only in live play, knock-downs, the ball kick, big goals, solo vs bots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../server.js";
import { createEvents, KO_LEN, IMPACT_R, BIG_W, METEOR_WARN } from "../events.js";

function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const COLORS = ["#e8663a", "#7fa25c", "#6aa6c4", "#c9a227"];

/** `kinds`: "h" phone, "b" lobby bot. Street mode unless opts.mode says otherwise. */
function setup(kinds, opts = {}, seed = 1) {
  const roster = [], events = [], rng = mulberry(seed);
  const ctx = { roomCode: "TEST", players: () => roster, broadcastEvent: (e) => events.push(e), rng, now: () => 0 };
  const game = createGame(ctx, { matchLen: 120, pickLen: 3, endLinger: 1, fill: true, mode: "street", expose: true, ...opts });
  let nb = 0, nh = 0;
  const ps = kinds.split("").map((k) => {
    const p = k === "b" ? { id: `bot:${++nb}`, name: `Bot ${nb}`, slot: roster.length, color: "#d9a441", bot: true } : { id: `p${++nh}`, name: `P${nh}`, slot: roster.length, color: COLORS[nh % 4] };
    if (opts.chars?.[roster.length]) Object.assign(p, { char: opts.chars[roster.length] });
    roster.push(p); game.onPlayerJoin(p); return p;
  });
  const st = () => /** @type {any} */ (game.getState());
  const ticks = (s) => { for (let i = 0; i < Math.ceil(s * 30); i++) game.tick(1 / 30); };
  const toPlay = () => { for (const p of ps) if (!p.bot && !st().players.find((x) => x.id === p.id).ready) game.onAction(p, "pass"); ticks(0.1); ticks(1.6); assert.equal(st().phase, "play"); };
  /** Tick with the ball parked at the centre, so the bots can't score mid-test. */
  const park = (secs) => { for (let i = 0; i < Math.ceil(secs * 30); i++) { const b = /** @type {any} */ (game).sim.ball; Object.assign(b, { x: 550, y: 350, vx: 0, vy: 0, z: 0, vz: 0, owner: null }); game.tick(1 / 30); } };
  return { game, ps, events, st, ticks, park, toPlay, sim: /** @type {any} */ (game).sim };
}

test("classic is the default and has no events, ever", () => {
  const s = setup("hb", { mode: undefined });
  assert.equal(s.st().mode, "classic");
  s.toPlay(); s.ticks(100);
  assert.equal(s.st().ev, null);
  assert.equal(s.events.filter((e) => e.t === "event" || e.t === "meteor").length, 0);
  assert.equal(s.st().pitch.goal, 180);
});

test("TRICK in team pick flips Classic / Street Events; never in play", () => {
  const s = setup("hb", { mode: undefined });
  assert.equal(s.st().mode, "classic");
  s.game.onAction(s.ps[0], "trick");
  assert.equal(s.st().mode, "street");
  assert.equal(s.st().players.find((p) => p.id === "p1").ready, false, "still not readied");
  s.game.onAction(s.ps[0], "trick");
  assert.equal(s.st().mode, "classic");
  s.game.onAction(s.ps[0], "trick"); s.toPlay();
  s.game.onAction(s.ps[0], "trick");
  assert.equal(s.st().mode, "street", "play: a trick, not a mode switch");
});

test("street solo: one phone vs a lobby bot plays on, with events and no crash", () => {
  const s = setup("hb", { eventFirst: 5 });
  s.toPlay();
  const seen = new Set();
  for (let i = 0; i < 30 * 70; i++) { s.game.tick(1 / 30); const e = s.st().ev; if (e) seen.add(e.kind); }
  assert.ok(seen.size >= 2, `saw ${[...seen]}`);
  assert.equal(s.st().players.filter((p) => !p.ai).length, 1);
  assert.equal(s.st().players.length, 4);
});

test("state stays small", () => {
  const s = setup("hb", { eventFirst: 3, eventKinds: ["meteor"] });
  s.toPlay();
  let max = 0, base = JSON.stringify(setup("hb", { mode: "classic" }).st()).length;
  for (let i = 0; i < 30 * 20; i++) { s.game.tick(1 / 30); max = Math.max(max, JSON.stringify(s.st().ev).length); }
  assert.ok(max < 500, `ev ${max} bytes`);
  assert.ok(JSON.stringify(s.st()).length < base * 1.6 + 1500);
});

test("events only advance in live play: a goal pauses them, the kickoff after cancels", () => {
  const s = setup("hb", { eventFirst: 5, eventKinds: ["biggoal"] });
  s.toPlay();
  s.park(8.5); // 2 s warn + start at 5 → live
  assert.equal(s.st().ev.kind, "biggoal"); assert.equal(s.st().ev.stage, "live");
  const left = s.st().ev.left;
  s.sim.ball.x = -20; s.sim.ball.y = 350; s.sim.ball.owner = null; s.sim.ball.touchSid = "p1"; // in the red net
  s.ticks(0.2);
  assert.equal(s.st().phase, "celebrate");
  const frozen = s.st().ev;
  s.ticks(2);
  assert.equal(s.st().ev.left, frozen.left, "frozen while celebrating");
  assert.ok(s.st().ev.left <= left);
  assert.ok(s.st().ev.gw > 1, "the goal stays big through the celebration and replay");
  s.ticks(8.2); // celebrate 3 + replay 7 → kickoff
  assert.equal(s.st().phase, "kickoff");
  assert.equal(s.st().ev, null, "the kickoff ends the event");
});

test("no event announces late in a close match", () => {
  const s = setup("hb", { eventFirst: 5, matchLen: 20 });
  s.toPlay(); s.ticks(19);
  assert.equal(s.events.filter((e) => e.t === "event").length, 0);
});

test("blackout state carries the spotlight picks every screen draws", () => {
  const a = setup("hb", { eventFirst: 3, eventKinds: ["blackout"] }, 4), b = setup("hb", { eventFirst: 3, eventKinds: ["blackout"] }, 4);
  a.toPlay(); b.toPlay();
  const seen = [];
  for (let i = 0; i < 30 * 12; i++) { a.game.tick(1 / 30); b.game.tick(1 / 30); const e = a.st().ev; if (e && e.sp) seen.push(JSON.stringify(e.sp)); assert.deepEqual(a.st().ev, b.st().ev); }
  assert.ok(seen.some((x) => x !== "[]"));
});

/** A game with a scripted event source: step() lands one meteor at (x,y) on the next live tick. */
function withMeteor(at) {
  const real = createEvents(() => 0.5, { first: 9999 });
  let fire = false;
  const ev = { ...real, arm: () => { fire = true; }, step: () => { const impacts = fire ? [at] : []; fire = false; return { out: [], impacts }; }, view: () => ({ kind: "meteor", stage: "live", left: 5, dur: 12, m: [] }) };
  const s = setup("hb", { events: ev }, 2);
  return s;
}

test("a meteor knocks bodies in its 1.5 m down for 1 s: ball dropped, no moves, then up again", () => {
  const s = withMeteor({ x: 550, y: 350 });
  s.toPlay();
  const A = s.sim.bodies.get("ai:red:fwd"), B = s.sim.bodies.get("ai:blue:fwd"), C = s.sim.bodies.get("ai:red:def");
  Object.assign(A, { x: 540, y: 350 }); Object.assign(B, { x: 400, y: 200 }); Object.assign(C, { x: 580, y: 360 });
  s.sim.ball.owner = A.id; s.sim.ball.x = 560; s.sim.ball.y = 350;
  s.sim.ev.arm(); s.game.tick(1 / 30);
  const st = s.st();
  assert.equal(st.players.find((p) => p.body === A.id).down, true);
  assert.equal(st.players.find((p) => p.body === C.id).down, true);
  assert.equal(st.players.find((p) => p.body === B.id).down, false, "out of the circle");
  assert.equal(s.sim.ball.owner, null, "the carrier drops it");
  assert.ok(Math.hypot(s.sim.ball.vx, s.sim.ball.vy) > 300, "ball kicked away");
  const hit = s.events.find((e) => e.t === "meteor");
  assert.ok(hit && hit.x === 550 && hit.y === 350 && hit.hit.length === 2);
  // down bodies cannot move, act or take the ball
  const p1 = s.ps[0];
  s.game.onInput(p1, { dx: 1, dy: 0 });
  const bodyP1 = s.sim.bodies.get(s.st().players.find((p) => p.id === "p1").body);
  s.ticks(KO_LEN - 0.2);
  if (bodyP1.downT > 0) assert.equal(bodyP1.vx, 0, "the stick does nothing while down");
  s.ticks(0.5);
  assert.ok(s.st().players.every((p) => !p.down), "up after about a second");
});

test("a downed body cannot shoot or tackle, and a downed carrier cannot be refused the knock", () => {
  const s = withMeteor({ x: 300, y: 350 });
  s.toPlay();
  const f = [...s.sim.bodies.values()].find((b) => b.controlledBy === "p1");
  Object.assign(f, { x: 300, y: 350 });
  s.sim.ev.arm(); s.game.tick(1 / 30);
  assert.ok(f.downT > 0);
  s.game.onAction(s.ps[0], "shoot", true); s.game.onAction(s.ps[0], "tackle");
  assert.equal(f.charging, false); assert.equal(f.tackleT <= 0, true);
});

test("keepers are never hit: nothing lands within reach of a goal mouth", () => {
  const s = setup("hb", { eventFirst: 3, eventKinds: ["meteor"] }, 7);
  s.toPlay();
  let impacts = 0;
  for (let i = 0; i < 30 * 40; i++) {
    s.game.tick(1 / 30);
    for (const m of s.st().ev?.m || []) assert.ok(Math.min(Math.hypot(m.x, m.y - 350), Math.hypot(m.x - 1100, m.y - 350)) > IMPACT_R + 40);
  }
  impacts = s.events.filter((e) => e.t === "meteor").length;
  assert.ok(impacts > 5);
  assert.ok(s.events.filter((e) => e.t === "meteor").every((e) => !e.hit.some((id) => String(id).startsWith("keeper"))));
});

test("big goals: a ball that misses the standard post scores while they are big, and the goals come back", () => {
  const s = setup("hb", { eventFirst: 3, eventKinds: ["biggoal"] });
  s.toPlay(); s.park(8.5);
  assert.equal(s.st().ev.stage, "live");
  s.park(1.2); // fully grown
  assert.ok(s.st().ev.gw >= BIG_W - 0.01);
  const b = s.sim.ball;
  Object.assign(b, { x: 80, y: 350 - 120, vx: -900, vy: 0, z: 0, vz: 0, owner: null, touchSid: "p1" });
  s.ticks(0.3);
  assert.equal(s.st().phase, "celebrate", "wide of the standard post but in the big mouth");
  assert.equal(s.st().score.blue, 1);
});

test("big goals ended: the same shot is wide again", () => {
  const s = setup("hb", { eventFirst: 3, eventKinds: ["biggoal"], matchLen: 600 });
  s.toPlay();
  s.park(3 + 20 + 3 + 2);
  assert.equal(s.st().ev, null);
  const b = s.sim.ball;
  Object.assign(b, { x: 80, y: 350 - 120, vx: -900, vy: 0, z: 0, vz: 0, owner: null, touchSid: "p1" });
  s.ticks(0.4);
  assert.equal(s.st().phase, "play");
});

test("the bots dodge: an AI body in a warning circle runs out of it", () => {
  const real = createEvents(() => 0.5, { first: 9999 });
  const m = [{ x: 550, y: 350, t: METEOR_WARN }];
  const ev = { ...real, step: () => ({ out: [], impacts: [] }), meteors: () => m, view: () => ({ kind: "meteor", stage: "live", left: 5, dur: 12, m }) };
  const s = setup("hb", { events: ev });
  s.toPlay();
  const A = s.sim.bodies.get("ai:blue:fwd");
  Object.assign(A, { x: 560, y: 350, think: 0 });
  s.ticks(0.8);
  assert.ok(Math.hypot(A.x - 550, A.y - 350) > IMPACT_R, `bot still at ${Math.round(Math.hypot(A.x - 550, A.y - 350))} u`);
});

// docs/40 §7: your footballers wear your alley character
const looks = (s, side) => s.st().players.filter((p) => p.side === side).map((p) => p.look);

test("alone on red as silk: both red footballers are silk, through a manual and an automatic switch; a side without people is null", () => {
  const s = setup("hb", { mode: "classic", chars: ["silk", "riot"] });
  const check = () => { assert.deepEqual(looks(s, "red"), ["silk", "silk"]); assert.deepEqual(looks(s, "blue"), [null, null], "a lobby bot alone is not a person"); };
  check();
  s.toPlay();
  const driven = () => s.st().players.find((p) => p.id === "p1").body;
  const before = driven();
  Object.assign(s.sim.ball, { x: 900, y: 100, owner: null }); // nobody carries it: the carrier can't switch
  s.game.onAction(s.ps[0], "switch");
  assert.notEqual(driven(), before, "manual switch");
  check();
  const held = driven(), other = s.sim.bodies.get(before);
  for (let i = 0; i < 90 && driven() === held; i++) { // the loose ball stays at the other footballer's side: auto-switch takes him
    Object.assign(s.sim.ball, { x: other.x, y: other.y + 60, vx: 0, vy: 0, z: 0, vz: 0, owner: null });
    s.game.tick(1 / 30); check();
  }
  assert.notEqual(driven(), held, "automatic switch");
});

test("two people on a side each wear their own; when one leaves both wear the other's", () => {
  const s = setup("hhhh", { chars: ["silk", "riot", "dart", "ringo"] });
  s.toPlay();
  const of = (id) => s.st().players.find((p) => p.id === id).look;
  assert.deepEqual(["p1", "p2", "p3", "p4"].map(of), ["silk", "riot", "dart", "ringo"]);
  s.game.onPlayerLeave(s.ps[2]);
  assert.deepEqual(looks(s, "red"), ["silk", "silk"]);
  assert.deepEqual(looks(s, "blue").sort(), ["ringo", "riot"]);
});

test("a phone beside a lobby bot is still alone on the side; no character chosen is null", () => {
  const s = setup("hbbh", { chars: ["christy", "riot", "dart"] });
  assert.deepEqual(looks(s, "red"), ["christy", "christy"]);
  assert.deepEqual(looks(s, "blue"), [null, null], "p2 has none");
});
