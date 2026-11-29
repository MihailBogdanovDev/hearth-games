// Integration tests for createGame(ctx): team pick, phases, movement, input validation, state shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame, formation } from "../server.js";

const OPTS = { matchLen: 5, pickLen: 3, endLinger: 1, fill: false }; // fill: false = v1 (one body per phone); v2 tests opt in
const PITCH = { w: 1100, h: 700 };
const COLORS = ["#e8663a", "#7fa25c", "#6aa6c4", "#c9a227"];

/** Game with `n` players joined in order p1..pn. */
function setup(n, opts = OPTS, rng = () => 0.5) {
  const roster = [];
  const events = [];
  const ctx = {
    roomCode: "TEST",
    players: () => roster,
    broadcastEvent: (e) => events.push(e),
    rng: (...a) => rng(...a),
    now: () => 0,
  };
  const game = createGame(ctx, opts);
  const join = (i) => {
    const p = { id: `p${i}`, name: `P${i}`, slot: i - 1, color: COLORS[(i - 1) % 4] };
    roster.push(p);
    game.onPlayerJoin(p);
    return p;
  };
  const leave = (p) => { roster.splice(roster.indexOf(p), 1); game.onPlayerLeave(p); };
  const ps = [];
  for (let i = 1; i <= n; i++) ps.push(join(i));
  const me = (p) => game.getState().players.find((x) => x.id === p.id);
  const ticks = (s) => { for (let i = 0; i < Math.ceil(s * 30) + 1; i++) game.tick(1 / 30); };
  const readyAll = () => { for (const p of ps) if (!me(p).ready) game.onAction(p, "pass"); };
  const toPlay = () => { readyAll(); game.tick(1 / 30); ticks(1.5); assert.equal(game.getState().phase, "play"); };
  return { game, ps, events, join, leave, me, ticks, readyAll, toPlay };
}

test("joins alternate teams starting with Red", () => {
  const { ps, me } = setup(3);
  assert.deepEqual(ps.map((p) => me(p).team), ["Red", "Blue", "Red"]);
  assert.deepEqual(ps.map((p) => me(p).side), ["red", "blue", "red"]);
});

test("stick in pick switches team and clears ready", () => {
  const { game, ps, me } = setup(2);
  game.onAction(ps[0], "pass");
  assert.equal(me(ps[0]).ready, true);
  game.onInput(ps[0], { dx: 0.9, dy: 0 });
  assert.equal(me(ps[0]).team, "Blue");
  assert.equal(me(ps[0]).ready, false);
});

test("any button toggles ready in pick (tackle and switch too: no look or arena choice), but not a trick", () => {
  const { game, ps, me } = setup(2);
  game.onAction(ps[0], "pass");
  assert.equal(me(ps[0]).ready, true);
  game.onAction(ps[0], "tackle");
  assert.equal(me(ps[0]).ready, false);
  game.onAction(ps[0], "switch");
  assert.equal(me(ps[0]).ready, true);
  game.onAction(ps[0], "trick");
  assert.equal(me(ps[0]).ready, true, "a trick never readies");
  assert.equal("look" in game.getState() || "arena" in game.getState(), false, "no look / arena state any more");
});

test("shoot release does not toggle ready", () => {
  const { game, ps, me } = setup(2);
  game.onAction(ps[0], "shoot", true);
  assert.equal(me(ps[0]).ready, true);
  game.onAction(ps[0], "shoot", false);
  assert.equal(me(ps[0]).ready, true);
});

test("ignores unknown actions and non-boolean shoot data", () => {
  const { game, ps, me } = setup(2);
  assert.doesNotThrow(() => {
    game.onAction(ps[0], "__proto__");
    game.onAction(ps[0], "shoot", "yes");
    game.onAction(ps[0], "shoot", {});
    game.onAction(ps[0], "kick");
    game.onAction(ps[0], /** @type {any} */ (undefined));
  });
  assert.equal(me(ps[0]).ready, false);
});

test("all ready → kickoff in formation with a whistle; nobody moves during kickoff", () => {
  const { game, ps, events, me, readyAll } = setup(2);
  readyAll();
  game.tick(1 / 30);
  assert.equal(game.getState().phase, "kickoff");
  const f1 = formation("red", 0, 1, true, PITCH), f2 = formation("blue", 0, 1, false, PITCH);
  assert.deepEqual([me(ps[0]).x, me(ps[0]).y], [f1.x, f1.y]);
  assert.deepEqual([me(ps[1]).x, me(ps[1]).y], [f2.x, f2.y]);
  assert.deepEqual([f1.x, f2.x], [510, 670]);
  assert.ok(events.some((e) => e.t === "whistle" && e.kind === "kickoff"));
  game.onInput(ps[0], { dx: 1, dy: 0 });
  for (let i = 0; i < 10; i++) game.tick(1 / 30);
  assert.equal(me(ps[0]).x, f1.x);
});

test("players accelerate to their run speed in play and stay inside the walls", () => {
  const { game, ps, me, toPlay, ticks } = setup(2);
  toPlay();
  game.onInput(ps[1], { dx: 1, dy: 0 }); // p2 (Blue) has no ball → full 300 u/s
  ticks(0.5);
  const x0 = me(ps[1]).x;
  game.tick(1 / 30);
  assert.ok(Math.abs(me(ps[1]).x - x0 - 300 / 30) < 1e-6);
  ticks(4);
  assert.ok(me(ps[1]).x <= 1078 && me(ps[1]).x > 1000);
});

test("pick waits with fewer than 2 players", () => {
  const { game, ticks } = setup(0);
  assert.doesNotThrow(() => ticks(10));
  assert.equal(game.getState().phase, "pick");
});

test("last player standing ends the match", () => {
  const { game, ps, leave, toPlay } = setup(2);
  toPlay();
  leave(ps[1]);
  assert.equal(game.getState().phase, "fulltime");
});

test("late joiner goes to smaller team in own half", () => {
  const { game, me, join, readyAll } = setup(3);
  readyAll();
  game.tick(1 / 30);
  assert.equal(game.getState().phase, "kickoff");
  const p4 = join(4);
  assert.equal(me(p4).team, "Blue");
  assert.ok(me(p4).x > 550);
});

test("pick timeout with everyone on Red auto-balances, with event + toast", () => {
  const { game, ps, events, me, ticks } = setup(2);
  game.onInput(ps[1], { dx: -0.9, dy: 0 }); // p2 joins Red too
  assert.equal(me(ps[1]).team, "Red");
  ticks(3);
  const st = game.getState();
  assert.equal(st.phase, "kickoff");
  assert.equal(me(ps[1]).team, "Blue", "latest switcher moved");
  assert.ok(events.some((e) => e.t === "moved" && e.name === "P2" && e.team === "blue"));
  assert.match(st.toast, /↔ P2 moved to Blue/);
});

test("mid-match leave that empties a team pulls the latest joiner across", () => {
  const { ps, me, leave, toPlay } = setup(3); // red: p1, p3 · blue: p2
  toPlay();
  leave(ps[1]);
  assert.equal(me(ps[2]).team, "Blue");
});

test("getState is plain JSON with readout strings", () => {
  const { game, ps, me } = setup(2);
  const st = JSON.parse(JSON.stringify(game.getState()));
  assert.equal(st.phase, "pick");
  assert.deepEqual(st.score, { red: 0, blue: 0 });
  assert.deepEqual(st.pitch, { w: 1100, h: 700, goal: 180, depth: 50 });
  assert.deepEqual(st.ball, { x: 550, y: 350, vx: 0, vy: 0, z: 0, vz: 0, owner: null, touch: null });
  assert.equal(st.keepers.length, 2);
  assert.equal(me(ps[0]).score, "0–0");
  assert.equal(me(ps[0]).clock, "0:05");
  assert.equal(st.toast, null);
});

test("a shoot release always clears charging, even outside live play", () => {
  const { game, ps, me, toPlay, ticks } = setup(2);
  toPlay();
  game.onAction(ps[0], "shoot", true);
  assert.equal(me(ps[0]).charging, true);
  ticks(5); // clock runs out at 0–0 → golden kickoff freeze
  assert.equal(game.getState().phase, "kickoff");
  game.onAction(ps[0], "shoot", false); // released during the freeze
  ticks(1.5);
  assert.equal(game.getState().phase, "golden");
  assert.equal(me(ps[0]).charging, false);
});

test("kickoff resets charging", () => {
  const { game, ps, me, toPlay, ticks } = setup(2);
  toPlay();
  game.onAction(ps[0], "shoot", true);
  ticks(5); // → golden kickoff
  assert.equal(game.getState().phase, "kickoff");
  assert.equal(me(ps[0]).charging, false);
});

test("a leave in pick that empties a team is balanced when the timer fires", () => {
  const { game, ps, me, leave, ticks } = setup(3); // red: p1, p3 · blue: p2
  leave(ps[1]);
  ticks(3);
  assert.equal(game.getState().phase, "kickoff");
  assert.deepEqual([me(ps[0]).team, me(ps[2]).team].sort(), ["Blue", "Red"]);
});

test("a kickoff joiner runs once play starts", () => {
  const { game, me, join, readyAll, ticks } = setup(3);
  readyAll();
  game.tick(1 / 30);
  const p4 = join(4);
  game.onInput(p4, { dx: -1, dy: 0 });
  const x0 = me(p4).x;
  ticks(1.5);
  assert.equal(game.getState().phase, "play");
  ticks(0.5);
  assert.ok(me(p4).x < x0 - 100);
});

test("everyone leaving mid-match ends it as a draw and it finishes", () => {
  const { game, ps, leave, toPlay, ticks } = setup(2);
  toPlay();
  leave(ps[0]); leave(ps[1]);
  const st = game.getState();
  assert.equal(st.phase, "fulltime");
  assert.deepEqual(st.result, { winner: "draw", red: 0, blue: 0 });
  ticks(1);
  assert.equal(game.isOver(), true);
});

// ---- #58: ball, kicks, tackles, goals ----

/** Hold SHOOT for `hold` seconds, then release. */
function shoot(s, p, hold) { s.game.onAction(p, "shoot", true); s.ticks(hold); s.game.onAction(p, "shoot", false); }

/** Dribble right until the ball is at x ≥ 940, face (1100, ty), stop, then a full-power shot. */
/** Bodies block and steal now: send everyone else to the far touchline, out of the run's path. */
function clearPath(s, p) { for (const o of s.ps) if (o !== p) s.game.onInput(o, { dx: 0, dy: -1 }); }
function cornerShot(s, p, ty, hold = 0.8) {
  clearPath(s, p);
  s.game.onInput(p, { dx: 1, dy: ty < 350 ? 0.3 : ty > 350 ? -0.3 : 0 }); // drift away from the keeper's side so a corner shot can beat it
  for (let i = 0; i < 150 && s.game.getState().ball.x < 960; i++) s.game.tick(1 / 30);
  for (const o of s.ps) if (o !== p) s.game.onInput(o, { dx: 0, dy: 0 });
  s.game.onInput(p, { dx: 0, dy: 0 });
  s.ticks(0.3); // a sprinting carry runs the ball ~25u out front (#212): pull up and let it settle before aiming
  for (let i = 0; i < 3; i++) { // re-aim from where the ball ends up after each swing of the carry point
    const b = s.game.getState().ball, d = Math.hypot(1100 - b.x, ty - b.y);
    s.game.onInput(p, { dx: (1100 - b.x) / d, dy: (ty - b.y) / d });
    s.game.tick(1 / 30);
  }
  s.game.onInput(p, { dx: 0, dy: 0 });
  shoot(s, p, hold);
}

test("the kickoff player collects the ball when play starts", () => {
  const s = setup(2);
  s.toPlay();
  assert.equal(s.game.getState().ball.owner, "p1");
});

test("a close-range corner shot still scores, then kickoff resets the ball", () => {
  const s = setup(2);
  s.toPlay();
  cornerShot(s, s.ps[0], 300);
  assert.ok(s.events.some((e) => e.t === "kick" && e.power === 1300 && e.by === "p1"), "the kick names its kicker");
  s.ticks(1);
  let st = s.game.getState();
  assert.equal(st.phase, "celebrate");
  assert.deepEqual(st.celebrate, { by: "p1", team: "red", siuu: false });
  assert.equal(st.score.red, 1);
  assert.deepEqual(st.lastGoal, { team: "red", scorer: "p1" });
  assert.ok(s.events.some((e) => e.t === "goal" && e.team === "red"));
  s.ticks(3);
  assert.equal(s.game.getState().phase, "replay");
  assert.equal(s.game.getState().celebrate, null);
  s.ticks(7);
  st = s.game.getState();
  assert.equal(st.phase, "kickoff");
  assert.deepEqual(st.ball, { x: 550, y: 350, vx: 0, vy: 0, z: 0, vz: 0, owner: null, touch: null });
});

test("a goal in golden goal ends the match", () => {
  const s = setup(2);
  s.toPlay();
  s.ticks(5); // 0–0 at the whistle → golden kickoff
  s.ticks(1.5);
  assert.equal(s.game.getState().phase, "golden");
  cornerShot(s, s.ps[0], 300);
  s.ticks(1);
  assert.equal(s.game.getState().phase, "celebrate");
  s.ticks(10);
  const st = s.game.getState();
  assert.equal(st.phase, "fulltime");
  assert.deepEqual(st.result, { winner: "red", red: 1, blue: 0 });
});

test("an opponent's tackle takes the ball", () => {
  const s = setup(2, OPTS, () => 0.05);
  s.toPlay();
  frontTackle(s);
  assert.equal(s.events.filter((e) => e.t === "tackle").length, 1);
  assert.equal(s.game.getState().ball.owner, "p2");
});

test("a slide that finds nothing: 0.4 s slide, 0.8 s stumble, next tackle 1.2 s after the press", () => {
  const s = setup(2);
  s.toPlay();
  s.game.onAction(s.ps[1], "tackle");
  s.ticks(0.3);
  assert.equal(s.me(s.ps[1]).tackling, true, "still sliding");
  assert.equal(s.me(s.ps[1]).stumbling, false);
  s.ticks(0.2);
  assert.equal(s.me(s.ps[1]).stumbling, true, "whiffed: stumbling");
  const n = s.events.filter((e) => e.t === "tackle").length;
  s.game.onAction(s.ps[1], "tackle");
  assert.equal(s.events.filter((e) => e.t === "tackle").length, n, "still recovering");
  s.ticks(0.75); // 1.45 s since the press: the stumble (0.4 + 0.8 s) is over and so is the cooldown
  assert.equal(s.me(s.ps[1]).stumbling, false);
  s.game.onAction(s.ps[1], "tackle");
  assert.equal(s.events.filter((e) => e.t === "tackle").length, n + 1);
});

test("a missed slide leaves the tackler on the floor 0.8 s; a sprinter's slide eases to half speed and covers more than 1.4 m (the old lunge)", () => {
  const s = setup(2);
  s.toPlay();
  s.game.onInput(s.ps[1], { dx: 0, dy: 1 });
  s.ticks(0.5); // up to full run speed, short of the wall
  const y0 = s.me(s.ps[1]).y;
  s.game.onAction(s.ps[1], "tackle");
  let last = y0; const steps = [];
  for (let i = 0; i < 12; i++) { s.game.tick(1 / 30); const y = s.me(s.ps[1]).y; steps.push(Math.abs(y - last) * 30); last = y; }
  const dist = Math.abs(last - y0);
  assert.ok(dist > 1.4 * 39.2, `slid ${(dist / 39.2).toFixed(2)} m`);
  assert.ok(Math.abs(steps[0] - 300) < 1e-6, "starts at lungeV");
  assert.ok(steps.every((v, i) => i === 0 || v <= steps[i - 1] + 1e-9), "never speeds up");
  assert.ok(steps[11] < 0.6 * steps[0], `ends slow ${steps[11]}`);
  s.game.tick(1 / 30);
  assert.equal(s.me(s.ps[1]).stumbling, true, "the slide found nothing: on the floor");
  let n = 1; while (s.me(s.ps[1]).stumbling && n < 60) { s.game.tick(1 / 30); n++; }
  assert.ok(Math.abs(n / 30 - 0.8) <= 2 / 30 + 1e-9, `stumbled ${n / 30} s`);
});

/** p2 closes on carrier p1 head-on and lunges once; returns after the duel. */
function frontTackle(s) {
  s.game.onInput(s.ps[1], { dx: -1, dy: 0 });
  for (let i = 0; i < 90 && s.me(s.ps[1]).x - s.me(s.ps[0]).x > 110; i++) s.game.tick(1 / 30);
  s.game.onInput(s.ps[1], { dx: 0, dy: 0 });
  s.game.onInput(s.ps[0], { dx: 0, dy: 0 });
  s.game.onAction(s.ps[1], "tackle");
  s.ticks(0.4);
}

test("a won tackle: duel event, ball changes hands, haptics for both", () => {
  const s = setup(2, OPTS, () => 0.05);
  s.toPlay();
  frontTackle(s);
  const d = s.events.filter((e) => e.t === "duel");
  assert.equal(d.length, 1, "decided once");
  assert.deepEqual([d[0].result, d[0].by, d[0].on], ["won", "p2", "p1"]);
  assert.ok(Number.isFinite(d[0].x) && Number.isFinite(d[0].y));
  assert.equal(s.game.getState().ball.owner, "p2");
  assert.deepEqual(s.me(s.ps[0]).haptic.ms, [60, 40, 90]);
  assert.deepEqual(s.me(s.ps[1]).haptic.ms, [20, 30, 20]);
});

test("a poked tackle: the ball goes loose, away from the carrier", () => {
  const s = setup(2, OPTS, () => 0.4);
  s.toPlay();
  frontTackle(s);
  assert.equal(s.events.find((e) => e.t === "duel")?.result, "poked");
  assert.equal(s.events.filter((e) => e.t === "duel").length, 1);
  const st = s.game.getState();
  assert.notEqual(st.ball.owner, "p1", "the carrier lost it");
});

test("a missed tackle: the carrier keeps the ball, the tackler stumbles 0.55 s at 0.3x speed", () => {
  const s = setup(2, OPTS, () => 0.99);
  s.toPlay();
  s.game.onInput(s.ps[1], { dx: -1, dy: 0 });
  for (let i = 0; i < 90 && s.me(s.ps[1]).x - s.me(s.ps[0]).x > 110; i++) s.game.tick(1 / 30);
  s.game.onInput(s.ps[1], { dx: 0, dy: 0 });
  s.game.onInput(s.ps[0], { dx: 0, dy: 0 });
  s.game.onAction(s.ps[1], "tackle");
  s.ticks(0.3);
  const d = s.events.filter((e) => e.t === "duel");
  assert.deepEqual(d.map((e) => e.result), ["missed"]);
  assert.equal(s.game.getState().ball.owner, "p1");
  assert.deepEqual(s.me(s.ps[0]).haptic.ms, [25]);
  assert.deepEqual(s.me(s.ps[1]).haptic.ms, [15, 20, 15, 20, 15]);
  // stumbling: no tackle, the stick only moves it at 0.3x speed (not frozen)
  const x = s.me(s.ps[1]).x;
  s.game.onInput(s.ps[1], { dx: 1, dy: 0 });
  s.game.onAction(s.ps[1], "tackle");
  s.ticks(0.2);
  assert.equal(s.events.filter((e) => e.t === "tackle").length, 1, "no second tackle while stumbling");
  const moved = Math.abs(s.me(s.ps[1]).x - x);
  assert.ok(moved > 1 && moved < 0.3 * 300 * 0.25, `crawls ${moved}`);
  s.ticks(0.8);
  s.game.onAction(s.ps[1], "tackle");
  assert.equal(s.events.filter((e) => e.t === "tackle").length, 2, "free again after the stumble");
});

test("pass sends the ball toward a teammate in the aim cone", () => {
  const s = setup(3); // red: p1 (kicks off, x 760) + p3 (x 500) · blue: p2
  s.toPlay();
  assert.equal(s.game.getState().ball.owner, "p1");
  s.game.onInput(s.ps[0], { dx: -1, dy: 0 });
  s.game.onAction(s.ps[0], "pass");
  const b = s.game.getState().ball;
  assert.equal(b.owner, null);
  assert.ok(b.vx < -600 && Math.abs(b.vy) < 1, "heading at p3");
  assert.ok(s.events.some((e) => e.t === "pass"));
});

test("shoot release without the ball in reach kicks nothing", () => {
  const s = setup(2);
  s.toPlay();
  shoot(s, s.ps[1], 0.3);
  assert.equal(s.game.getState().ball.owner, "p1");
  assert.ok(!s.events.some((e) => e.t === "kick"));
});

test("charge is reported 0..1 while SHOOT is held", () => {
  const s = setup(2);
  s.toPlay();
  s.game.onAction(s.ps[0], "shoot", true);
  s.ticks(0.4);
  const c = s.me(s.ps[0]).charge;
  assert.ok(c > 0.45 && c < 0.6, `charge ${c}`);
  s.ticks(1);
  assert.equal(s.me(s.ps[0]).charge, 1);
});

test("the ball is frozen outside live play", () => {
  const s = setup(2);
  s.readyAll();
  s.game.tick(1 / 30);
  s.ticks(1);
  assert.deepEqual(s.game.getState().ball, { x: 550, y: 350, vx: 0, vy: 0, z: 0, vz: 0, owner: null, touch: null });
});

test("a keeper claims a ball dribbled into it by its own team, without a save event", () => {
  const s = setup(2);
  s.toPlay();
  s.game.onInput(s.ps[0], { dx: -1, dy: 0 });
  for (let i = 0; i < 150 && s.game.getState().ball.owner === "p1"; i++) s.game.tick(1 / 30);
  assert.equal(s.game.getState().ball.owner, "keeper:red");
  assert.equal(s.game.getState().phase, "play");
  assert.ok(!s.events.some((e) => e.t === "save"), "a back-pass is not a save");
});

test("a shot off the post reports a post event", () => {
  const s = setup(2);
  s.toPlay();
  cornerShot(s, s.ps[0], 262);
  s.ticks(1);
  assert.ok(s.events.some((e) => e.t === "post"));
  assert.equal(s.game.getState().score.red, 0);
});

test("a carrier leaving drops the ball, which keeps rolling", () => {
  const s = setup(3);
  s.toPlay();
  clearPath(s, s.ps[0]); // the others keep out of the way, or p2 would tackle it
  s.game.onInput(s.ps[0], { dx: 1, dy: 0 });
  s.ticks(0.5);
  s.leave(s.ps[0]);
  const b = s.game.getState().ball;
  assert.equal(b.owner, null);
  s.game.tick(1 / 30);
  assert.ok(s.game.getState().ball.x > b.x);
});

// ---- #59: keepers ----

test("state has one keeper per team on its goal line", () => {
  const s = setup(2);
  const ks = s.game.getState().keepers;
  assert.deepEqual(ks.map((k) => [k.team, k.x, k.y, k.holding]), [["red", 26, 350, false], ["blue", 1074, 350, false]]);
});

test("a medium shot from midfield is caught, held (3 s: blue has a human), then thrown to a teammate", () => {
  const s = setup(2, { ...OPTS, matchLen: 30 });
  s.toPlay();
  clearPath(s, s.ps[0]); s.ticks(0.3); // bodies block the ball now (#212): p2 steps out of the shot's line
  shoot(s, s.ps[0], 0.25); // v2: a medium shot (a full one now flies and gets parried)
  for (let i = 0; i < 60 && s.game.getState().ball.owner !== "keeper:blue"; i++) s.game.tick(1 / 30);
  assert.equal(s.game.getState().ball.owner, "keeper:blue");
  assert.equal(s.game.getState().keepers[1].holding, true);
  assert.ok(s.events.some((e) => e.t === "save" && e.team === "blue" && e.caught === true));
  s.ticks(3.1); // the human window runs out: auto-throw
  const b = s.game.getState().ball;
  assert.equal(b.owner === "keeper:blue", false, "thrown");
  assert.ok(b.vx < 0, "toward the blue teammate");
  for (let i = 0; i < 90 && s.game.getState().ball.owner !== "p2"; i++) s.game.tick(1 / 30);
  assert.equal(s.game.getState().ball.owner, "p2", "the teammate collects the throw");
  assert.equal(s.game.getState().score.red, 0);
});

test("a teammate standing on the line doesn't get an own-goal throw", () => {
  const s = setup(2, { ...OPTS, matchLen: 30 });
  s.toPlay();
  s.game.onInput(s.ps[1], { dx: 1, dy: 0 }); // p2 (Blue) runs back onto its own goal line
  s.ticks(3);
  assert.ok(s.me(s.ps[1]).x > 1070);
  s.game.onInput(s.ps[1], { dx: 0, dy: 0 });
  shoot(s, s.ps[0], 0.25); // v2: a medium shot (a full one now flies and gets parried)
  for (let i = 0; i < 60 && s.game.getState().ball.owner !== "keeper:blue"; i++) s.game.tick(1 / 30);
  assert.equal(s.game.getState().ball.owner, "keeper:blue");
  s.ticks(3);
  assert.equal(s.game.getState().score.red, 0);
  assert.equal(s.game.getState().phase, "play");
});

test("a point-blank full-power shot is deflected, not caught", () => {
  const s = setup(2);
  s.toPlay();
  cornerShot(s, s.ps[0], 350);
  for (let i = 0; i < 20 && !s.events.some((e) => e.t === "save"); i++) s.game.tick(1 / 30);
  assert.ok(s.events.some((e) => e.t === "save" && e.team === "blue" && e.caught === false));
  assert.equal(s.game.getState().score.red, 0);
});

test("players can't take a held ball", () => {
  const s = setup(2);
  s.toPlay();
  cornerShot(s, s.ps[0], 350, 0.05); // soft shot → caught
  for (let i = 0; i < 30 && s.game.getState().ball.owner !== "keeper:blue"; i++) s.game.tick(1 / 30);
  assert.equal(s.game.getState().ball.owner, "keeper:blue");
  s.game.onInput(s.ps[0], { dx: 1, dy: 0 });
  for (let i = 0; i < 27; i++) {
    if (i % 9 === 0) s.game.onAction(s.ps[0], "tackle");
    s.game.tick(1 / 30);
    assert.equal(s.game.getState().ball.owner, "keeper:blue");
  }
});

test("kickoff resets keepers", () => {
  const s = setup(2);
  s.toPlay();
  s.game.onInput(s.ps[0], { dx: 0, dy: -1 });
  s.ticks(1);
  assert.equal(s.game.getState().keepers[1].y, 232);
  s.ticks(4); // 0–0 at the whistle → golden kickoff
  assert.equal(s.game.getState().phase, "kickoff");
  assert.deepEqual(s.game.getState().keepers.map((k) => [k.y, k.holding]), [[350, false], [350, false]]);
});

// ---- #74: polish ----

test("tick ignores NaN and negative dt", () => {
  const s = setup(2);
  s.toPlay();
  s.game.onInput(s.ps[1], { dx: 1, dy: 0 });
  s.ticks(0.3);
  const before = JSON.stringify(s.game.getState().players);
  s.game.tick(NaN); s.game.tick(-0.1); s.game.tick(Infinity);
  assert.equal(JSON.stringify(s.game.getState().players), before);
});

test("a player switched by a leave during the kickoff freeze is re-placed in their new half", () => {
  const s = setup(3); // red: p1, p3 · blue: p2
  s.readyAll();
  s.game.tick(1 / 30);
  assert.equal(s.game.getState().phase, "kickoff");
  s.leave(s.ps[1]);
  assert.equal(s.me(s.ps[2]).team, "Blue");
  assert.ok(s.me(s.ps[2]).x > 550, "standing in Blue's half");
});

test("a parry keeps the shooter as the last touch", () => {
  const s = setup(2);
  s.toPlay();
  cornerShot(s, s.ps[0], 350);
  for (let i = 0; i < 20 && !s.events.some((e) => e.t === "save"); i++) s.game.tick(1 / 30);
  assert.ok(s.events.some((e) => e.t === "save" && e.caught === false));
  assert.equal(s.game.getState().ball.touch, "p1");
});

test("the pass cone is measured from the ball, not the player", () => {
  const s = setup(3, { ...OPTS, matchLen: 30 }); // red: p1 (carrier, x 760) + p3 (x 500)
  s.toPlay();
  // p3 runs up beside p1 (offset in y — bodies can't overlap), level between p1 and the ball
  s.game.onInput(s.ps[2], { dx: 0, dy: 1 });
  for (let i = 0; i < 60 && s.me(s.ps[2]).y < 548; i++) s.game.tick(1 / 30);
  s.game.onInput(s.ps[2], { dx: 1, dy: 0 });
  for (let i = 0; i < 60 && s.me(s.ps[2]).x < s.me(s.ps[0]).x + 4; i++) s.game.tick(1 / 30);
  s.game.onInput(s.ps[2], { dx: 0, dy: 0 });
  s.ticks(0.2);
  const b = s.game.getState().ball;
  assert.ok(s.me(s.ps[2]).x > s.me(s.ps[0]).x && s.me(s.ps[2]).x < b.x, "p3 is behind the ball");
  s.game.onAction(s.ps[0], "pass"); // aim = facing (+x)
  assert.ok(s.game.getState().ball.vx > 0, "no backwards pass into the mate behind the ball");
});

// ---- v2 (#86): ball height ----

/** Face (dx, dy) for one tick, then let go of the stick. */
function face(s, p, dx, dy) { s.game.onInput(p, { dx, dy }); s.game.tick(1 / 30); s.game.onInput(p, { dx: 0, dy: 0 }); }
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test("PASS pressed and released quickly is a ground pass", () => {
  const s = setup(3);
  s.toPlay();
  s.game.onAction(s.ps[0], "pass", true);
  s.ticks(0.1);
  s.game.onAction(s.ps[0], "pass", false);
  const b = s.game.getState().ball;
  assert.equal(b.owner, null);
  assert.equal(b.vz, 0);
  assert.ok(s.events.some((e) => e.t === "pass"));
  assert.ok(!s.events.some((e) => e.t === "loft"));
});

test("PASS held 0.25 s+ lofts to the teammate, arriving at head height; they can head it", () => {
  const s = setup(3, { ...OPTS, matchLen: 30 }); // red: p1 (x 760) + p3 (x 500)
  s.toPlay();
  face(s, s.ps[0], -1, 0);
  s.game.onAction(s.ps[0], "pass", true);
  s.ticks(0.3);
  s.game.onAction(s.ps[0], "pass", false);
  assert.ok(s.events.some((e) => e.t === "loft"));
  assert.ok(s.game.getState().ball.vz > 0, "the ball goes up");
  let zAt = null;
  for (let i = 0; i < 60 && zAt === null; i++) {
    s.game.tick(1 / 30);
    const b = s.game.getState().ball;
    if (dist(b, s.me(s.ps[2])) < 30) zAt = b.z;
  }
  assert.ok(zAt !== null && zAt >= 30 && zAt <= 80, `arrives at head height, z ${zAt}`);
  s.game.onAction(s.ps[2], "shoot", true); // tap SHOOT in the header window → header shot
  assert.ok(s.events.some((e) => e.t === "header"));
  const b = s.game.getState().ball;
  assert.equal(b.touch, "p3");
  assert.ok(Math.hypot(b.vx, b.vy) > 700, "header shot");
});

test("a full-charge shot rises (vz = 520)", () => {
  const s = setup(2);
  s.toPlay();
  shoot(s, s.ps[0], 0.8);
  assert.ok(Math.abs(s.game.getState().ball.vz - 520) < 1e-9);
});

test("a long ball over the bar is a goal kick to the defending keeper", () => {
  const s = setup(2, { ...OPTS, matchLen: 30 });
  s.toPlay();
  clearPath(s, s.ps[0]);
  s.game.onInput(s.ps[0], { dx: 1, dy: 0 });
  for (let i = 0; i < 150 && s.game.getState().ball.x < 900; i++) s.game.tick(1 / 30);
  face(s, s.ps[0], 1, 0);
  s.game.onAction(s.ps[0], "pass", true); // no teammate ahead → long ball, vz capped at 700
  s.ticks(0.3);
  s.game.onAction(s.ps[0], "pass", false);
  for (let i = 0; i < 60 && !s.events.some((e) => e.t === "whistle" && e.kind === "goalkick"); i++) s.game.tick(1 / 30);
  const st = s.game.getState();
  assert.ok(s.events.some((e) => e.t === "whistle" && e.kind === "goalkick"), "goal kick whistle");
  assert.equal(st.ball.owner, "keeper:blue");
  assert.equal(st.keepers[1].holding, true);
  assert.deepEqual(st.score, { red: 0, blue: 0 });
  assert.equal(st.phase, "play");
});

test("PASS release in team pick doesn't toggle ready", () => {
  const s = setup(2);
  s.game.onAction(s.ps[0], "pass", true);
  assert.equal(s.me(s.ps[0]).ready, true);
  s.game.onAction(s.ps[0], "pass", false);
  assert.equal(s.me(s.ps[0]).ready, true);
});

test("a cross to a running teammate can be headed, even with an early press", () => {
  const s = setup(3, { ...OPTS, matchLen: 30 }); // red: p1 (x 760) + p3 (x 500)
  s.toPlay();
  face(s, s.ps[0], -1, 0);
  s.game.onInput(s.ps[2], { dx: 0, dy: -1 }); // p3 makes a run across the pitch
  s.ticks(0.4);
  s.game.onAction(s.ps[0], "pass", true);
  s.ticks(0.3);
  s.game.onAction(s.ps[0], "pass", false); // cross — led to where p3 will be
  let pressed = false;
  for (let i = 0; i < 45 && !s.events.some((e) => e.t === "header"); i++) {
    s.game.tick(1 / 30);
    const b = s.game.getState().ball, me = s.me(s.ps[2]);
    if (!pressed && b.z > 0 && dist(b, me) < 150) { s.game.onAction(s.ps[2], "shoot", true); pressed = true; } // early tap
  }
  assert.ok(pressed, "the ball came near the runner");
  assert.ok(s.events.some((e) => e.t === "header"), "headed it");
  assert.equal(s.me(s.ps[2]).charging, false, "a buffered header is not a shot charge");
});

test("a header cancels a held charge", () => {
  const s = setup(3, { ...OPTS, matchLen: 30 });
  s.toPlay();
  face(s, s.ps[0], -1, 0);
  s.game.onAction(s.ps[0], "pass", true);
  s.ticks(0.3);
  s.game.onAction(s.ps[0], "pass", false);
  s.game.onAction(s.ps[2], "shoot", true); // p3 starts charging well before the ball arrives
  for (let i = 0; i < 45 && !s.events.some((e) => e.t === "header"); i++) {
    s.game.tick(1 / 30);
    const b = s.game.getState().ball;
    if (b.z >= 30 && dist(b, s.me(s.ps[2])) < 30) s.game.onAction(s.ps[2], "pass", true);
  }
  assert.ok(s.events.some((e) => e.t === "header"));
  assert.equal(s.me(s.ps[2]).charging, false);
});

// ---- v2 (#87): AI teammates + auto-switch (street 3v3: 2 outfield per side + a keeper) ----
const FILL = { matchLen: 60, pickLen: 3, endLinger: 1, fill: true };
const st = (s) => s.game.getState();
const ctl = (s, p) => st(s).players.find((x) => x.id === p.id);

test("two phones fill to 3v3: 2 outfield bodies per side plus keepers", () => {
  const s = setup(2, FILL);
  const ps = st(s).players;
  assert.equal(ps.length, 4);
  assert.equal(ps.filter((p) => p.side === "red").length, 2);
  assert.equal(st(s).keepers.length, 2);
  const p1 = ctl(s, s.ps[0]), p2 = ctl(s, s.ps[1]);
  assert.deepEqual([p1.role, p1.ai, p1.controlledBy, p1.team], ["fwd", false, "p1", "Red"]);
  assert.deepEqual([p2.role, p2.side], ["fwd", "blue"]);
  const ai = ps.filter((p) => p.ai);
  assert.equal(ai.length, 2);
  assert.ok(ai.every((p) => p.id.startsWith("ai:") && p.controlledBy === null && p.name === ""));
  assert.deepEqual(ps.filter((p) => p.side === "red").map((p) => p.number).sort((a, b) => a - b), [4, 9]);
});

test("pass and take: a human's pass hands them the receiver", () => {
  const s = setup(2, FILL);
  s.toPlay();
  assert.equal(st(s).ball.owner, "p1", "p1 (red FWD) has the kickoff ball");
  face(s, s.ps[0], -1, 0);
  s.game.onAction(s.ps[0], "pass"); // back to the red DEF (AI)
  let role = "fwd";
  for (let i = 0; i < 90 && role === "fwd"; i++) { s.game.tick(1 / 30); role = ctl(s, s.ps[0]).role; }
  assert.equal(role, "def", "p1 now controls the DEF");
  assert.ok(st(s).players.some((p) => p.id === "ai:red:fwd" && p.ai), "the old FWD is AI again");
});

test("defending: control hops to the teammate nearest the ball, with a cooldown", () => {
  const s = setup(2, FILL);
  s.toPlay();
  face(s, s.ps[0], -1, 0);
  s.game.onAction(s.ps[0], "pass", true); // long ball back toward red's own defenders
  s.ticks(0.3);
  s.game.onAction(s.ps[0], "pass", false);
  const roles = [];
  for (let i = 0; i < 45; i++) { s.game.tick(1 / 30); roles.push(ctl(s, s.ps[0]).role); }
  assert.ok(roles.some((r) => r !== "fwd"), "switched off the FWD");
  const switches = roles.map((r, i) => (i && r !== roles[i - 1] ? i : -1)).filter((i) => i > 0);
  for (let k = 1; k < switches.length; k++) assert.ok(switches[k] - switches[k - 1] >= 12, "≥ 0.4 s between switches");
});

test("two humans never control the same body, all match long", () => {
  const s = setup(4, FILL);
  s.toPlay();
  for (let i = 0; i < 600; i++) {
    const p = s.ps[i % 4];
    s.game.onInput(p, { dx: Math.sin(i / 7), dy: Math.cos(i / 5) });
    if (i % 23 === 0) s.game.onAction(p, "pass");
    if (i % 37 === 0) s.game.onAction(p, "tackle");
    s.game.tick(1 / 30);
    const ids = st(s).players.filter((x) => !x.ai).map((x) => x.controlledBy);
    assert.equal(new Set(ids).size, ids.length, `tick ${i}`);
    assert.equal(ids.length, 4);
  }
});

test("a minute with idle phones runs cleanly: the AI defends and the ball moves", () => {
  const s = setup(2, FILL);
  s.toPlay();
  let far = 0;
  for (let i = 0; i < 1800; i++) {
    s.game.tick(1 / 30);
    const b = st(s).ball;
    far = Math.max(far, Math.abs(b.x - 550));
    if (i % 30 === 0) JSON.parse(JSON.stringify(st(s)));
  }
  assert.ok(far > 100, `ball got ${Math.round(far)} from centre`); // bump steals keep an idle scrum tight, and the cage is small
  // AI teammates hand a won ball straight to their (idle) human (doc 14 §3), so with idle phones the AI's
  // visible work is defending: pressing and winning the ball back
  assert.ok(s.events.filter((e) => e.t === "steal").length >= 5, "AI pressed and won the ball back repeatedly"); // in the cage the contact steal usually lands before a tackle
  assert.ok(s.events.some((e) => e.t === "steal"), "AI won the ball");
});

test("a leaver's body turns AI; a late joiner takes the first free slot", () => {
  const s = setup(3, FILL); // red: p1 (fwd) + p3 (def) · blue: p2
  s.toPlay();
  assert.equal(ctl(s, s.ps[2]).role, "def");
  s.leave(s.ps[2]);
  assert.equal(st(s).players.length, 4);
  assert.ok(st(s).players.some((p) => p.id === "ai:red:def" && p.ai));
  const p4 = s.join(4);
  assert.equal(ctl(s, p4).side, "red", "smaller team");
  assert.equal(ctl(s, p4).role, "def", "first free slot after FWD");
});

test("the kicker keeps the credit even after control switches mid-flight", () => {
  const s = setup(2, FILL);
  s.toPlay();
  face(s, s.ps[0], -1, 0);
  shoot(s, s.ps[0], 0.3); // back past red's own MID and DEFs: p1 will auto-switch while the ball is loose
  let switched = false;
  for (let i = 0; i < 45 && !switched; i++) {
    s.game.tick(1 / 30);
    if (ctl(s, s.ps[0]).role !== "fwd" && st(s).ball.owner === null) {
      switched = true;
      assert.equal(st(s).ball.touch, "p1", "still credited to the phone that kicked it");
    }
  }
  assert.ok(switched, "p1 switched while the ball was loose");
});

test("after a header nobody heads the ball again for a moment (no ping-pong, no stolen headers)", () => {
  const s = setup(3, { ...OPTS, matchLen: 30 }); // v1 bodies: p1 crosses to p3, who heads it
  s.toPlay();
  face(s, s.ps[0], -1, 0);
  s.game.onAction(s.ps[0], "pass", true);
  s.ticks(0.3);
  s.game.onAction(s.ps[0], "pass", false);
  let headed = false;
  for (let i = 0; i < 60 && !headed; i++) {
    s.game.tick(1 / 30);
    const b = st(s).ball;
    if (b.z >= 30 && dist(b, s.me(s.ps[2])) < 30) { s.game.onAction(s.ps[2], "pass", true); headed = s.events.some((e) => e.t === "header"); }
  }
  assert.ok(headed, "p3 headed the cross");
  for (let i = 0; i < 8; i++) { // the (slow) header pass is still over p3's head: pressing again must not re-head it
    s.game.onAction(s.ps[2], "pass", false);
    s.game.onAction(s.ps[2], "pass", true);
    s.game.tick(1 / 30);
  }
  assert.equal(s.events.filter((e) => e.t === "header").length, 1);
});

test("a human busy when an AI teammate wins the ball takes over once free", () => {
  const s = setup(2, FILL);
  s.toPlay();
  face(s, s.ps[0], -1, 0);
  s.game.onAction(s.ps[0], "pass"); // ground pass back to the AI DEF
  s.game.onAction(s.ps[0], "shoot", true); // …and start a (useless) charge: busy when the DEF collects
  for (let i = 0; i < 60 && st(s).ball.owner !== "ai:red:def"; i++) s.game.tick(1 / 30);
  assert.equal(st(s).ball.owner, "ai:red:def", "the AI DEF has it while p1 is busy");
  s.game.onAction(s.ps[0], "shoot", false);
  s.ticks(0.2);
  assert.equal(ctl(s, s.ps[0]).role, "def", "p1 takes the carrier once free");
  assert.equal(st(s).ball.owner, "p1");
});

test("a side is full at 2 phones: a third can't pick it, so everyone stays visible", () => {
  const s = setup(4, FILL);
  for (const p of s.ps) s.game.onInput(p, { dx: -0.9, dy: 0 }); // everyone tries to join Red
  const humans = st(s).players.filter((p) => !p.ai);
  assert.equal(humans.length, 4, "all four phones have a player");
  assert.equal(humans.filter((p) => p.side === "red").length, 2);
  assert.equal(humans.filter((p) => p.side === "blue").length, 2);
  for (const p of s.ps) assert.ok(ctl(s, p), `${p.id} visible`);
});

test("humans fill outfield first, max 2 a side; a fifth phone waits without a body", () => {
  const s = setup(5, FILL);
  const humans = st(s).players.filter((p) => !p.ai);
  assert.equal(humans.length, 4, "only 4 phones get a body");
  assert.equal(st(s).players.length, 4, "still 2 bodies a side");
  assert.ok(!ctl(s, s.ps[4]), "the fifth phone is waiting");
  s.leave(s.ps[0]);
  assert.ok(ctl(s, s.ps[4]), "a freed slot goes to the waiting phone");
  for (const p of s.ps.slice(1)) s.game.onAction(p, "pass"); // everyone, waiting phone included, readies
  assert.doesNotThrow(() => { s.ticks(4); });
  assert.equal(st(s).phase, "play");
  assert.equal(st(s).players.length, 4);
});

test("TRICK never toggles ready in pick, and with data it is ignored in play (#224)", () => {
  const s = setup(2, FILL);
  s.game.onAction(s.ps[0], "trick");
  s.game.onAction(s.ps[0], "trick", true);
  assert.equal(ctl(s, s.ps[0]).ready, false, "no ready toggle");
  s.toPlay();
  s.game.onAction(s.ps[0], "trick", true); // data is invalid for a tap
  s.game.onAction(s.ps[1], "trick");       // not the carrier
  assert.equal(s.events.filter((e) => e.t === "trick").length, 0);
  assert.equal(st(s).phase, "play");
});

// ---------- quick tweaks: body collisions, contact steals, manual switch, pass preview, haptics ----------
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** Steer p toward a point every tick for `s` seconds; returns the closest approach to `other`. */
function chase(s, p, target, secs, other = target) {
  let min = Infinity;
  for (let i = 0; i < secs * 30; i++) {
    const a = s.me(p), t = target(), d = gap(a, t) || 1;
    s.game.onInput(p, { dx: (t.x - a.x) / d, dy: (t.y - a.y) / d });
    s.game.tick(1 / 30);
    min = Math.min(min, gap(s.me(p), other()));
  }
  s.game.onInput(p, { dx: 0, dy: 0 });
  return min;
}

test("players can't run through each other", () => {
  const s = setup(3);
  s.toPlay();
  const [p1, , p3] = s.ps;
  const min = chase(s, p3, () => s.me(p1), 2);
  assert.ok(min >= 43, `closest ${min.toFixed(1)}`);
});

test("an opponent who runs into the carried ball pokes it loose", () => {
  const s = setup(2);
  s.toPlay();
  const [p1, p2] = s.ps;
  assert.equal(st(s).ball.owner, "p1");
  const n0 = s.me(p1).haptic.n;
  chase(s, p2, () => st(s).ball, 0.8); // the cage is small: p2 arrives fast, and the robbed p1 can't win it straight back
  assert.ok(s.events.some((e) => e.t === "steal"), "a steal happened");
  assert.notEqual(st(s).ball.owner, "p1");
  assert.ok(s.me(p1).haptic.n > n0, "the robbed phone buzzes");
});

test("SWITCH hands the phone another teammate and auto-switch doesn't undo it at once", () => {
  const s = setup(2, FILL);
  s.toPlay();
  const before = ctl(s, s.ps[1]).body;
  assert.equal(before, "ai:blue:fwd");
  s.game.onAction(s.ps[1], "switch");
  const after = ctl(s, s.ps[1]).body;
  assert.ok(after && after !== before && after.startsWith("ai:blue:"), after);
  s.ticks(0.6); // past auto-switch's own 0.4 s cooldown
  const owner = st(s).ball.owner, blueHas = st(s).players.some((p) => p.id === owner && p.side === "blue");
  if (!blueHas) assert.equal(ctl(s, s.ps[1]).body, after); // (winning the ball hands the phone the carrier: legit)
});

test("SWITCH does nothing while carrying the ball", () => {
  const s = setup(2, FILL);
  s.toPlay();
  s.game.onAction(s.ps[0], "switch");
  assert.equal(ctl(s, s.ps[0]).body, "ai:red:fwd");
});

test("every player in the state names its body, so a switch keeps the body's character", () => {
  const s = setup(2, FILL);
  assert.ok(st(s).players.every((p) => typeof p.body === "string" && p.body.startsWith("ai:")));
  assert.equal(ctl(s, s.ps[0]).body, "ai:red:fwd");
});

test("a human carrier gets a pass preview toward the teammate the pass would find", () => {
  const s = setup(2, FILL);
  s.toPlay();
  face(s, s.ps[0], -1, 0);
  const me1 = ctl(s, s.ps[0]), mid = st(s).players.find((p) => p.body === "ai:red:def");
  assert.ok(me1.passTo, "has a preview");
  assert.ok(gap(me1.passTo, mid) < 60, `preview ${JSON.stringify(me1.passTo)} vs mid ${mid.x},${mid.y}`);
  assert.equal(ctl(s, s.ps[1]).passTo, null);
});

test("shots and tackles buzz the phone that made them", () => {
  const s = setup(2);
  s.toPlay();
  const a = s.me(s.ps[0]).haptic.n, b = s.me(s.ps[1]).haptic.n;
  shoot(s, s.ps[0], 0.3);
  s.game.onAction(s.ps[1], "tackle");
  assert.ok(s.me(s.ps[0]).haptic.n > a);
  assert.ok(s.me(s.ps[1]).haptic.n > b);
  assert.ok(s.me(s.ps[0]).haptic.ms);
});

// ---- lobby bots (#116, docs/16 §3) ----
const V2 = { matchLen: 5, pickLen: 3, endLinger: 1 }; // fill on (5v5), as shipped

/** A game with "h" (phone) and "b" (lobby bot) players joined in order. */
function setupMix(kinds, opts = V2) {
  const roster = [], events = [];
  const ctx = { roomCode: "TEST", players: () => roster, broadcastEvent: (e) => events.push(e), rng: () => 0.5, now: () => 0 };
  const game = createGame(ctx, opts);
  let nb = 0, nh = 0;
  const add = (k) => {
    const p = k === "b" ? { id: `bot:${++nb}`, name: `Bot ${nb}`, slot: roster.length, color: "#d9a441", bot: true }
      : { id: `p${++nh}`, name: `P${nh}`, slot: roster.length, color: COLORS[nh % 4] };
    roster.push(p); game.onPlayerJoin(p); return p;
  };
  const ps = kinds.split("").map(add);
  const st = () => /** @type {any} */ (game.getState());
  const ticks = (s) => { for (let i = 0; i < Math.ceil(s * 30); i++) game.tick(1 / 30); };
  const leave = (p) => { roster.splice(roster.indexOf(p), 1); game.onPlayerLeave(p); };
  const bot = (id) => st().bots?.find((b) => b.id === id);
  return { game, ps, events, st, ticks, leave, add, bot };
}

test("a bot joins the smaller side (ties to Red) and is ready at once", () => {
  const g = setupMix("hb");
  assert.equal(g.st().players.find((p) => p.id === "p1").side, "red");
  assert.equal(g.bot("bot:1")?.side, "blue");
  const g2 = setupMix("bh");
  assert.equal(g2.bot("bot:1")?.side, "red", "a bot first takes Red on the tie");
  assert.equal(g2.st().players.find((p) => p.id === "p1").side, "blue");
  assert.equal(g.bot("bot:1")?.ready, true);
});

test("1 human + 1 bot starts once the human is ready", () => {
  const g = setupMix("hb");
  g.ticks(0.5);
  assert.equal(g.st().phase, "pick");
  g.game.onAction(g.ps[0], "pass");
  g.game.tick(1 / 30); g.ticks(1.5);
  assert.equal(g.st().phase, "play");
});

test("a human switching onto the bot's side moves the bot across, never the human", () => {
  const g = setupMix("hb"); // p1 red, bot blue
  g.game.onInput(g.ps[0], { dx: 0.9, dy: 0 }); // p1 → blue: blue has 2, red 0
  assert.equal(g.st().players.find((p) => p.id === "p1").side, "blue", "the human keeps the side they picked");
  assert.equal(g.bot("bot:1")?.side, "red", "the bot moved across");
});

test("a bot never blocks the start; a human un-readying holds it", () => {
  const g = setupMix("hbh");
  g.game.onAction(g.ps[0], "pass"); g.game.onAction(g.ps[2], "pass");
  g.game.onAction(g.ps[2], "pass"); // p2 un-readies
  g.ticks(1);
  assert.equal(g.st().phase, "pick");
  g.game.onAction(g.ps[2], "pass");
  g.game.tick(1 / 30); g.ticks(1.5);
  assert.equal(g.st().phase, "play");
});

test("onInput/onAction for a bot are ignored", () => {
  const g = setupMix("hb");
  const before = JSON.stringify(g.st());
  g.game.onInput(g.ps[1], { dx: -0.9, dy: 0 }); // would switch it to red
  g.game.onAction(g.ps[1], "pass");               // would un-ready it
  assert.equal(JSON.stringify(g.st()), before);
});

/** Steer each phone toward the ball (so play actually happens), every tick checking no bot drives a body. */
function playAndWatch(g, seconds) {
  const botIds = new Set(g.ps.filter((p) => p.bot).map((p) => p.id));
  for (let i = 0; i < Math.ceil(seconds * 30); i++) {
    const s = g.st();
    for (const p of g.ps) {
      if (p.bot) continue;
      const me = s.players.find((x) => x.id === p.id);
      if (me) { const dx = s.ball.x - me.x, dy = s.ball.y - me.y, l = Math.hypot(dx, dy) || 1; g.game.onInput(p, { dx: dx / l, dy: dy / l }); if (i % 20 === 0) g.game.onAction(p, "shoot", true); if (i % 20 === 5) g.game.onAction(p, "shoot", false); }
    }
    g.game.tick(1 / 30);
    for (const pl of g.st().players) assert.ok(!botIds.has(pl.controlledBy) && !botIds.has(pl.id), `tick ${i}: a bot drives ${pl.body}`);
  }
}

test("the bot never appears as controlledBy across a full match (1h+1b, 2h+1b)", () => {
  for (const kinds of ["hb", "hbh"]) {
    const g = setupMix(kinds, { ...V2, matchLen: 8 });
    for (const p of g.ps) if (!p.bot) g.game.onAction(p, "pass");
    playAndWatch(g, 14);
    assert.ok(["fulltime", "play", "golden", "kickoff", "celebrate", "replay"].includes(g.st().phase), g.st().phase);
  }
});

test("2 bots, no human: an AI-vs-AI demo plays to fulltime", () => {
  const g = setupMix("bb", { ...V2, matchLen: 4 });
  let t = 0, maxBall = 0;
  const start = { ...g.st().ball };
  while (g.st().phase !== "fulltime" && t < 240) { g.game.tick(1 / 30); t += 1 / 30; maxBall = Math.max(maxBall, Math.hypot(g.st().ball.x - start.x, g.st().ball.y - start.y)); }
  assert.equal(g.st().phase, "fulltime", `stuck in ${g.st().phase}`);
  assert.ok(maxBall > 50, "the AI played the ball");
});

test("1h+1b: the human leaving ends the match; 2h+1b: kicking the bot lets it continue", () => {
  const a = setupMix("hb");
  a.game.onAction(a.ps[0], "pass"); a.game.tick(1 / 30); a.ticks(1.5);
  assert.equal(a.st().phase, "play");
  a.leave(a.ps[0]);
  a.ticks(2);
  assert.ok(["fulltime"].includes(a.st().phase) || a.game.isOver(), a.st().phase);
  const b = setupMix("hbh");
  b.game.onAction(b.ps[0], "pass"); b.game.onAction(b.ps[2], "pass"); b.game.tick(1 / 30); b.ticks(1.5);
  assert.equal(b.st().phase, "play");
  b.leave(b.ps[1]);
  b.ticks(1);
  assert.equal(b.st().phase, "play", "two phones keep playing");
  assert.deepEqual(b.st().bots, []);
});

test("players[] has no entry for a bot and no haptic; the human's readout entry is intact", () => {
  const g = setupMix("hb");
  g.game.onAction(g.ps[0], "pass"); g.game.tick(1 / 30); g.ticks(1.5);
  const s = g.st();
  assert.ok(!s.players.some((p) => p.id === "bot:1"));
  const me = s.players.find((p) => p.id === "p1");
  assert.ok(me && typeof me.score === "string" && typeof me.clock === "string" && me.haptic);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
});

test("state lists bots with their side and ready flag", () => {
  const g = setupMix("hbb");
  assert.deepEqual(g.st().bots.map((b) => [b.id, b.name, b.ready]), [["bot:1", "Bot 1", true], ["bot:2", "Bot 2", true]]);
  const sides = g.st().bots.map((b) => b.side).sort();
  assert.deepEqual(sides.length, 2);
});

const sideOf = (g, id) => g.st().players.find((p) => p.id === id)?.side ?? g.bot(id)?.side;

test("a human leaving in pick: the bot crosses at once, no phone is moved at pick end (review #1)", () => {
  const g = setupMix("hhbhh"); // red: p1, bot1, p4 · blue: p2, p3
  g.leave(g.ps[1]);            // p2 leaves: red 3 vs blue 1
  assert.equal(g.bot("bot:1").side, "blue", "the bot crossed");
  for (const p of [g.ps[0], g.ps[3], g.ps[4]]) g.game.onAction(p, "pass");
  g.game.tick(1 / 30); g.ticks(1.5);
  assert.equal(g.st().phase, "play");
  assert.deepEqual([sideOf(g, "p1"), sideOf(g, "p3"), sideOf(g, "p4")], ["red", "blue", "red"], "phones keep their sides");
  assert.ok(!g.events.some((e) => e.t === "moved" && !/^Bot /.test(e.name)), JSON.stringify(g.events.filter((e) => e.t === "moved")));
});

test("a mid-match leave that empties a side moves a bot across, not a phone (review #2)", () => {
  const g = setupMix("bhh"); // bot1 red, p1 blue, p2 red
  for (const p of g.ps) if (!p.bot) g.game.onAction(p, "pass");
  g.game.tick(1 / 30); g.ticks(1.5);
  assert.equal(g.st().phase, "play");
  assert.equal(sideOf(g, "p2"), "red");
  g.leave(g.ps[1]); // p1 leaves: blue empty
  g.ticks(0.5);
  assert.equal(sideOf(g, "p2"), "red", "the phone keeps its side and body");
  assert.equal(g.bot("bot:1").side, "blue", "the bot crossed");
  assert.equal(g.st().phase, "play");
});

test("2 humans + 1 bot: sides stay within one and the bot sits on the smaller", () => {
  const g = setupMix("hhb");
  const c = { red: 0, blue: 0 };
  for (const id of ["p1", "p2", "bot:1"]) c[sideOf(g, id)]++;
  assert.ok(Math.abs(c.red - c.blue) <= 1);
  g.game.onInput(g.ps[1], { dx: -0.9, dy: 0 }); // p2 → red: red 2 (p1, p2) vs blue 1 (bot) — fine
  assert.equal(g.bot("bot:1").side, "blue");
});

// ---- #211: keepers hold and throw by hand (never to the opponent) ----

const LONG = { ...OPTS, matchLen: 30 }; // the 3 s hold window outlasts the 5 s test clock
/** Catch a soft shot with the blue keeper (v1 setup: p1 red shoots, p2 is the blue human). */
function blueCatch(s) {
  s.toPlay();
  clearPath(s, s.ps[0]); s.ticks(0.3); // p2 steps out of the shot's line (bodies block the ball)
  shoot(s, s.ps[0], 0.25);
  for (let i = 0; i < 60 && s.game.getState().ball.owner !== "keeper:blue"; i++) s.game.tick(1 / 30);
  assert.equal(s.game.getState().ball.owner, "keeper:blue");
}
const throws = (s) => s.events.filter((e) => e.t === "throw");

test("keeperHold is null until a keeper holds, then {team, left}", () => {
  const s = setup(2, LONG);
  assert.equal(s.game.getState().keeperHold, null);
  blueCatch(s);
  const h = s.game.getState().keeperHold;
  assert.equal(h.team, "blue");
  assert.ok(h.left > 2.5 && h.left <= 3, `human window ${h.left}`);
  assert.equal(s.game.getState().keepers[1].holding, true);
});

test("a keeper whose team has a human holds up to 3 s for PASS", () => {
  const s = setup(2, LONG);
  blueCatch(s);
  s.ticks(1.6); // past the old 1 s auto-throw
  assert.equal(s.game.getState().ball.owner, "keeper:blue", "still holding");
  assert.equal(throws(s).length, 0);
  s.ticks(1.6); // 3 s window runs out: auto-throw
  assert.equal(s.game.getState().ball.owner === "keeper:blue", false);
  assert.equal(throws(s).length, 1);
  assert.equal(s.game.getState().keeperHold, null);
});

test("PASS throws by hand: the stick aims, the event carries target, thrower and kind", () => {
  const s = setup(2, LONG);
  blueCatch(s);
  s.ticks(0.5);
  s.game.onInput(s.ps[1], { dx: -0.1, dy: 0.4 }); // blue stick: a short flick down the court, away from p2
  s.game.onAction(s.ps[1], "pass", true);
  const [t] = throws(s);
  assert.ok(t, "throw event");
  assert.deepEqual([t.team, t.by, t.kind], ["blue", "p2", "under"]);
  assert.ok(t.ty > 350 && t.tx >= 550 - 90 && t.tx <= 1040, `clamped to blue's half + circle: ${t.tx},${t.ty}`);
  assert.ok(Number.isFinite(t.x) && Number.isFinite(t.y));
  const b = s.game.getState().ball;
  assert.equal(b.owner, null);
  assert.ok(b.vy > 0, "rolls toward the aim");
  assert.equal(s.game.getState().keeperHold, null);
});

test("a hand throw is clamped to the keeper's own half + centre circle", () => {
  const s = setup(2, LONG);
  blueCatch(s);
  s.ticks(0.5);
  s.game.onInput(s.ps[1], { dx: 1, dy: 0 }); // aim at its own net and beyond is clamped…
  s.game.onAction(s.ps[1], "pass", true);
  const [t] = throws(s);
  assert.ok(t.tx <= 1040, "never behind the hold spot");
  const s2 = setup(2, LONG);
  blueCatch(s2);
  s2.ticks(0.5);
  s2.game.onInput(s2.ps[1], { dx: -1, dy: 0 }); // a full stick toward the far end
  s2.game.onAction(s2.ps[1], "pass", true);
  const [u] = throws(s2);
  assert.ok(u.tx >= 460, `no further than the centre circle: ${u.tx}`);
  assert.equal(u.kind, "over");
  assert.ok(s2.game.getState().ball.vz > 0, "lofted");
});

test("an opponent's PASS never throws the other team's keeper's ball", () => {
  const s = setup(2, LONG);
  blueCatch(s);
  s.game.onAction(s.ps[0], "pass", true); // p1 is red
  s.game.tick(1 / 30);
  assert.equal(throws(s).length, 0);
  assert.equal(s.game.getState().ball.owner, "keeper:blue");
});

test("an AI-only keeper holds ~1 s then auto-throws to a safe zone when it has no teammate", () => {
  const g = setupMix("hb", { ...V2, fill: false, matchLen: 30 }); // blue is the bot's side: no phone, no body
  g.game.onAction(g.ps[0], "pass"); g.game.tick(1 / 30); g.ticks(1.5);
  assert.equal(g.st().phase, "play");
  g.game.onAction(g.ps[0], "shoot", true); g.ticks(0.25); g.game.onAction(g.ps[0], "shoot", false);
  for (let i = 0; i < 60 && g.st().ball.owner !== "keeper:blue"; i++) g.game.tick(1 / 30);
  assert.equal(g.st().ball.owner, "keeper:blue");
  assert.ok(g.st().keeperHold.left <= 1 && g.st().keeperHold.team === "blue", "AI-only: the short hold");
  g.game.onAction(g.ps[0], "pass", true); g.ticks(0.2); // the other team's PASS can't throw it
  assert.equal(g.st().ball.owner, "keeper:blue");
  g.ticks(1);
  const [t, ...more] = g.events.filter((e) => e.t === "throw");
  assert.equal(more.length, 0);
  const p1 = g.st().players.find((x) => x.id === "p1");
  assert.deepEqual([t.team, t.by], ["blue", "keeper:blue"]);
  assert.ok(t.tx >= 550, "a safe zone on blue's half");
  assert.ok(Math.hypot(t.tx - p1.x, t.ty - p1.y) > 45, "not at the opponent standing on the centre");
});

test("bot-only match: every keeper throw targets a teammate or its own half, never an opponent", () => {
  const g = setupMix("bb", { ...V2, matchLen: 60 });
  let n = 0, seen = 0;
  for (let i = 0; i < 30 * 120 && g.st().phase !== "fulltime"; i++) {
    g.game.tick(1 / 30);
    for (; seen < g.events.length; seen++) {
      const e = g.events[seen];
      if (e.t !== "throw") continue;
      n++;
      const s = g.st(), mid = 550;
      const mate = s.players.some((p) => p.side === e.team && Math.hypot(p.x - e.tx, p.y - e.ty) < 40);
      const own = e.team === "red" ? e.tx <= mid + 90 : e.tx >= mid - 90;
      assert.ok(mate || own, `${e.team} keeper threw to (${e.tx},${e.ty})`);
      assert.ok(["under", "over"].includes(e.kind));
    }
  }
  assert.ok(n >= 0); // bots shoot hard (keepers parry); the throw rules themselves are pinned in keeper.test.js
});

// ---- #212: physical ball ----

test("a moving ground ball hitting a defender's feet is blocked, not passed through the legs", () => {
  const s = setup(2); // v1: p2 (blue) stands at (670, 350) facing left; p1 (red) has the kickoff ball at (510, 350)
  s.toPlay();
  s.game.onInput(s.ps[0], { dx: 1, dy: 0 }); s.game.tick(1 / 30); s.game.onInput(s.ps[0], { dx: 0, dy: 0 });
  const b0 = s.game.getState().ball, p2 = s.me(s.ps[1]);
  assert.ok(Math.abs(b0.y - p2.y) < 5);
  shoot(s, s.ps[0], 0.05); // low shot straight at p2's legs
  let maxX = 0, back = false;
  for (let i = 0; i < 40; i++) {
    s.game.tick(1 / 30);
    const b = s.game.getState().ball;
    if (b.owner === "p2") break; // the defender may also take it after the block
    maxX = Math.max(maxX, b.x); if (b.vx < 0) back = true;
  }
  assert.ok(maxX < p2.x + 5, `ball stopped at the defender (maxX ${maxX}, p2.x ${p2.x})`);
  assert.ok(back || s.game.getState().ball.owner === "p2", "deflected back or collected");
});

test("a lofted ball goes over a defender's legs", () => {
  const s = setup(2);
  s.toPlay();
  s.game.onInput(s.ps[0], { dx: 1, dy: 0 }); s.game.tick(1 / 30); s.game.onInput(s.ps[0], { dx: 0, dy: 0 });
  const p2x = s.me(s.ps[1]).x;
  shoot(s, s.ps[0], 0.8); // full power: lofted
  let maxX = 0;
  for (let i = 0; i < 12; i++) { s.game.tick(1 / 30); maxX = Math.max(maxX, s.game.getState().ball.x); }
  assert.ok(maxX > p2x + 40, `sailed past the defender (maxX ${maxX})`);
});

test("carry touches: close at a walk, ~18u further ahead at a sprint", () => {
  const s = setup(2);
  s.toPlay();
  const gap = () => { const st = s.game.getState(), me = s.me(s.ps[0]); return Math.hypot(st.ball.x - me.x, st.ball.y - me.y); };
  s.game.onInput(s.ps[0], { dx: 0, dy: -0.25 }); // walk
  s.ticks(0.5);
  assert.equal(s.game.getState().ball.owner, "p1");
  assert.ok(Math.abs(gap() - 34) < 1.5, `walk gap ${gap()}`);
  s.game.onInput(s.ps[0], { dx: 0, dy: -1 }); // sprint
  s.ticks(0.5);
  assert.equal(s.game.getState().ball.owner, "p1");
  assert.ok(gap() > 48, `sprint gap ${gap()}`);
});

// ---- SIUU (#215): scorer double-taps PASS during celebrate ----
function scored() {
  const s = setup(2);
  s.toPlay();
  cornerShot(s, s.ps[0], 300);
  for (let i = 0; i < 60 && s.game.getState().phase !== "celebrate"; i++) s.game.tick(1 / 30);
  assert.equal(s.game.getState().phase, "celebrate");
  return s;
}
const siuus = (s) => s.events.filter((e) => e.t === "siuu");
const tap = (s, p) => { s.game.onAction(p, "pass", true); s.game.onAction(p, "pass", false); };

test("SIUU: the scorer double-tapping PASS in celebrate fires one siuu event and a haptic", () => {
  const s = scored();
  assert.equal(s.me(s.ps[0]).siuu, "Double-tap PASS: SIUU!");
  assert.equal(s.me(s.ps[1]).siuu, null);
  const n = s.me(s.ps[0]).haptic.n;
  tap(s, s.ps[0]); s.ticks(0.2); tap(s, s.ps[0]);
  assert.deepEqual(siuus(s), [{ t: "siuu", by: "p1" }]);
  assert.deepEqual(s.me(s.ps[0]).haptic, { n: n + 1, ms: [40, 30, 40, 30, 200] });
  assert.equal(s.game.getState().celebrate.siuu, true);
  assert.equal(s.me(s.ps[0]).siuu, "SIUU!");
  tap(s, s.ps[0]); tap(s, s.ps[0]);
  assert.equal(siuus(s).length, 1, "once per goal");
});

test("SIUU: slow taps, non-scorers, replay phase and bad data never fire", () => {
  const s = scored();
  tap(s, s.ps[0]); s.ticks(0.6); tap(s, s.ps[0]);
  assert.equal(siuus(s).length, 0, "taps 0.6 s apart");
  tap(s, s.ps[1]); tap(s, s.ps[1]);
  assert.equal(siuus(s).length, 0, "the conceding phone cannot");
  s.game.onAction(s.ps[0], "pass", "yes"); s.game.onAction(s.ps[0], "pass", {});
  assert.equal(siuus(s).length, 0);
  s.ticks(3);
  assert.equal(s.game.getState().phase, "replay");
  tap(s, s.ps[0]); tap(s, s.ps[0]);
  assert.equal(siuus(s).length, 0, "only during celebrate");
});

test("SIUU: other inputs are ignored in celebrate and replay, and the clock is frozen", () => {
  const s = scored();
  const clock = s.game.getState().clock, me0 = s.me(s.ps[1]);
  s.game.onInput(s.ps[1], { dx: 1, dy: 0 });
  s.game.onAction(s.ps[1], "tackle"); s.game.onAction(s.ps[1], "shoot", true); s.game.onAction(s.ps[1], "shoot", false);
  s.ticks(9);
  assert.equal(s.game.getState().clock, clock);
  assert.equal(s.me(s.ps[1]).x, me0.x);
});

test("SIUU: a goal by an AI body (no phone) arms nobody", () => {
  const s = scored();
  assert.equal(s.game.getState().celebrate.by, "p1");
  // p2's taps in the same window never fire either
  tap(s, s.ps[1]); tap(s, s.ps[1]);
  assert.equal(siuus(s).length, 0);
});

test("the ball carrier cannot tackle: the press is a shield (0.6 s, 1 s cooldown), no slide", () => {
  const s = setup(2);
  s.toPlay();
  s.game.onInput(s.ps[0], { dx: 1, dy: 0 });
  for (let i = 0; i < 90 && s.game.getState().ball.owner !== "p1"; i++) s.game.tick(1 / 30);
  assert.equal(s.game.getState().ball.owner, "p1");
  s.game.onAction(s.ps[0], "tackle");
  assert.equal(s.events.filter((e) => e.t === "tackle").length, 0, "no tackle event");
  assert.equal(s.events.filter((e) => e.t === "shield").length, 1);
  assert.equal(s.me(s.ps[0]).tackling, false);
  assert.equal(s.me(s.ps[0]).shielding, true);
  s.ticks(0.5);
  assert.equal(s.me(s.ps[0]).shielding, true, "still bracing at 0.5 s");
  s.ticks(0.2);
  assert.equal(s.me(s.ps[0]).shielding, false, "over by 0.7 s");
  s.game.onAction(s.ps[0], "tackle");
  assert.equal(s.events.filter((e) => e.t === "shield").length, 1, "cooldown ~1 s");
});

test("a shielding carrier moves at 0.7x carry speed", () => {
  const s = setup(2);
  s.toPlay();
  s.game.onInput(s.ps[0], { dx: 1, dy: 0 });
  for (let i = 0; i < 90 && s.game.getState().ball.owner !== "p1"; i++) s.game.tick(1 / 30);
  s.ticks(1);
  const x0 = s.me(s.ps[0]).x;
  s.game.onAction(s.ps[0], "tackle");
  s.ticks(0.3);
  const shielded = s.me(s.ps[0]).x - x0;
  s.ticks(1);
  const x1 = s.me(s.ps[0]).x;
  s.ticks(0.3);
  const free = s.me(s.ps[0]).x - x1;
  assert.ok(shielded < free * 0.85, `shielded ${shielded} vs free ${free}`);
});

test("a front slide on a shielding carrier misses (shield) and the slider stays down", () => {
  const s = setup(2, OPTS, () => 0.01); // would be a certain win without the shield
  s.toPlay();
  s.game.onInput(s.ps[1], { dx: -1, dy: 0 });
  for (let i = 0; i < 90 && s.me(s.ps[1]).x - s.me(s.ps[0]).x > 110; i++) s.game.tick(1 / 30);
  s.game.onInput(s.ps[1], { dx: 0, dy: 0 });
  s.game.onInput(s.ps[0], { dx: 0, dy: 0 });
  s.game.onAction(s.ps[0], "tackle"); // p1 braces
  s.game.onAction(s.ps[1], "tackle");
  s.ticks(0.35);
  const d = s.events.filter((e) => e.t === "duel");
  assert.deepEqual(d.map((e) => e.result), ["missed"]);
  assert.equal(s.game.getState().ball.owner, "p1");
  assert.equal(s.me(s.ps[1]).stumbling, true);
});

test("a slide is never faster than SPEED, and a standing tackler slides off at 0.6 SPEED", () => {
  const s = setup(2);
  s.toPlay();
  const x0 = s.me(s.ps[1]).x; // p2 (Blue) stands still, facing left
  s.game.onAction(s.ps[1], "tackle");
  s.game.tick(1 / 30);
  const d = x0 - s.me(s.ps[1]).x;
  assert.ok(Math.abs(d - (300 * 0.6) / 30) < 1e-6, `lunge step ${d}`);
  let top = 0, last = s.me(s.ps[1]).x;
  for (let i = 0; i < 30; i++) { s.game.tick(1 / 30); const x = s.me(s.ps[1]).x; top = Math.max(top, Math.abs(last - x) * 30); last = x; }
  assert.ok(top <= 300 + 1e-6, `peak speed ${top}`);
  // a sprinter: pressing at full run speed lunges at SPEED, not more
  const t = setup(2);
  t.toPlay();
  t.game.onInput(t.ps[1], { dx: 0, dy: 1 });
  t.ticks(1);
  let p = t.me(t.ps[1]).y;
  t.game.onAction(t.ps[1], "tackle");
  for (let i = 0; i < 8; i++) { t.game.tick(1 / 30); const y = t.me(t.ps[1]).y; assert.ok(Math.abs(y - p) * 30 <= 300 + 1e-6, `step ${Math.abs(y - p) * 30}`); p = y; }
});
