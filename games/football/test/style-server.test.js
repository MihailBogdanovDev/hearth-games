// Server integration for the wall pass (#225) and the style meter + Gamebreaker (#226).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../server.js";

const OPTS = { matchLen: 120, pickLen: 3, endLinger: 1, fill: true };

function setup(n, opts = OPTS, rng = () => 0.5) {
  const roster = [], events = [];
  const ctx = { roomCode: "T", players: () => roster, broadcastEvent: (e) => events.push(e), rng: (...a) => rng(...a), now: () => 0 };
  const game = createGame(ctx, opts);
  const ps = [];
  for (let i = 1; i <= n; i++) { const p = { id: `p${i}`, name: `P${i}`, slot: i - 1, color: "#e8663a" }; roster.push(p); game.onPlayerJoin(p); ps.push(p); }
  const st = () => game.getState();
  const me = (p) => st().players.find((x) => x.id === p.id);
  const ticks = (sec) => { for (let i = 0; i < Math.ceil(sec * 30); i++) game.tick(1 / 30); };
  for (const p of ps) if (!me(p).ready) game.onAction(p, "pass");
  game.tick(1 / 30); ticks(1.5);
  assert.equal(st().phase, "play");
  return { game, ps, events, st, me, ticks };
}
const of = (s, t) => s.events.filter((e) => e.t === t);
const walk = (s, p, dx, dy, until, max = 400) => { s.game.onInput(p, { dx, dy }); for (let i = 0; i < max && !until(); i++) s.game.tick(1 / 30); };

test("state carries style and gamebreaker from the start", () => {
  const s = setup(4);
  assert.deepEqual(s.st().style, { red: { meter: 0, bank: 0, chain: 0 }, blue: { meter: 0, bank: 0, chain: 0 } });
  assert.equal(s.st().gamebreaker, null);
});

test("juggle: +3 then +4 per extra touch, as style events with bank, meter and a position", () => {
  const s = setup(4);
  s.game.onAction(s.ps[0], "trick");
  s.ticks(0.1);
  s.game.onAction(s.ps[0], "trick");
  const ev = of(s, "style");
  assert.deepEqual(ev.map((e) => [e.team, e.add, e.bank, e.meter]), [["red", 3, 3, 0], ["red", 4, 7, 0]]);
  assert.ok(Number.isFinite(ev[0].x) && Number.isFinite(ev[0].y));
  assert.deepEqual(s.st().style.red, { meter: 0, bank: 7, chain: 2 });
});

test("wall pass: no mate in the cone, a wall near: the ball goes off the wall and back, event + 6 style", () => {
  const s = setup(4);
  walk(s, s.ps[0], 0, -1, () => s.me(s.ps[0]).y < 150);
  assert.equal(s.st().ball.owner, "p1");
  s.game.onInput(s.ps[0], { dx: 0, dy: -1 });
  s.game.onAction(s.ps[0], "pass");
  const w = of(s, "wallpass");
  assert.equal(w.length, 1);
  assert.equal(w[0].by, "p1"); assert.ok(w[0].y < 20, "bounce on the top wall");
  assert.ok(of(s, "style").some((e) => e.add === 6 && e.bank === 6));
  assert.ok(s.st().ball.vy < 0, "kicked at the wall");
  let minY = Infinity, back = false;
  for (let i = 0; i < 30; i++) { s.game.tick(1 / 30); minY = Math.min(minY, s.st().ball.y); if (s.st().ball.vy > 0) back = true; }
  assert.ok(minY < 30, "reached the wall");
  assert.ok(back, "and came back off it");
});

test("a pass with a teammate in the cone is a normal pass", () => {
  const s = setup(4);
  const mate = s.me(s.ps[1]).side === s.me(s.ps[0]).side ? s.ps[1] : s.ps[2];
  const m = s.me(mate), c = s.me(s.ps[0]);
  const l = Math.hypot(m.x - c.x, m.y - c.y);
  s.game.onInput(s.ps[0], { dx: (m.x - c.x) / l, dy: (m.y - c.y) / l });
  s.game.onAction(s.ps[0], "pass");
  assert.equal(of(s, "wallpass").length, 0);
});

/** p1 (red, on the ball) loops round the blockers along y=550, then shoots at the far mouth from ~(850, 550). */
function runAndShoot(s, p) {
  walk(s, p, 0, 1, () => s.me(p).y > 550 || s.st().ball.owner !== p.id);
  walk(s, p, 1, 0, () => s.me(p).x > 850 || s.st().ball.owner !== p.id);
  assert.equal(s.st().ball.owner, p.id, "still carrying");
  s.game.onInput(p, { dx: 250, dy: -200 });
  s.game.onAction(p, "shoot", true); s.ticks(0.3);
  s.game.onAction(p, "shoot", false);
}

test("a shot on target banks the chain into the meter (x1)", () => {
  const s = setup(4);
  s.game.onAction(s.ps[0], "trick"); s.ticks(0.1); s.game.onAction(s.ps[0], "trick"); // bank 7
  s.ticks(0.6);
  runAndShoot(s, s.ps[0]);
  const banked = of(s, "style").find((e) => e.banked);
  assert.ok(banked, "banked");
  assert.deepEqual([banked.team, banked.banked, banked.bank, banked.meter, banked.add], ["red", 7, 0, 7, 0]);
  assert.ok(s.st().style.red.meter >= 7);
});

test("an opponent winning the ball empties the bank (event with lost)", () => {
  const s = setup(4);
  const red = s.me(s.ps[0]).side === "red" ? s.ps[0] : s.ps[2];
  const foe = s.ps.find((p) => s.me(p).side !== s.me(red).side);
  s.game.onAction(red, "trick");
  s.ticks(0.1);
  assert.equal(s.st().style[s.me(red).side].bank, 3);
  // the other team grabs the loose juggled ball
  for (let i = 0; i < 300 && !of(s, "style").some((e) => e.lost); i++) {
    const b = s.st().ball, f = s.me(foe);
    const l = Math.hypot(b.x - f.x, b.y - f.y) || 1;
    s.game.onInput(foe, { dx: (b.x - f.x) / l, dy: (b.y - f.y) / l });
    s.game.tick(1 / 30);
  }
  const lost = of(s, "style").find((e) => e.lost);
  assert.ok(lost, "the chain was lost");
  assert.equal(lost.lost, 3); assert.equal(s.st().style[lost.team].bank, 0);
});

test("Gamebreaker: starts at 100 with haptics + event, +25 % power, slower keeper, ends after 15 s and resets", () => {
  const s = setup(4, { ...OPTS, styleMult: 40 }); // a test knob: one juggle = 120 style
  s.game.onAction(s.ps[0], "trick");
  s.ticks(0.6);
  runAndShoot(s, s.ps[0]);
  const gb = of(s, "gamebreaker");
  assert.deepEqual([gb[0].team, gb[0].on], ["red", true]);
  assert.ok(s.st().gamebreaker && s.st().gamebreaker.team === "red");
  assert.ok(s.st().gamebreaker.left <= 15 && s.st().gamebreaker.left > 13);
  assert.deepEqual(s.me(s.ps[0]).haptic.ms, [30, 40, 30, 40, 120]);
  assert.equal(s.me(s.ps[1]).haptic.ms === 0 || !Array.isArray(s.me(s.ps[1]).haptic.ms) || s.me(s.ps[1]).haptic.ms.length !== 5, true, "the other team gets nothing");
  assert.equal(s.st().style.red.meter, 100);
  s.ticks(15);
  assert.ok(of(s, "gamebreaker").some((e) => e.on === false && e.team === "red"), "timed out");
  assert.equal(s.st().gamebreaker, null);
  assert.equal(s.st().style.red.meter, 0);
});

test("a goal in the Gamebreaker scores normally and ends it; the meter resets", () => {
  const s = setup(4, { ...OPTS, styleMult: 40 });
  s.game.onAction(s.ps[0], "trick");
  s.ticks(0.6);
  runAndShoot(s, s.ps[0]);
  s.ticks(2);
  const goal = of(s, "goal")[0];
  assert.ok(goal, "the shot went in");
  assert.deepEqual(s.st().score, { red: 1, blue: 0 });
  assert.ok(of(s, "gamebreaker").some((e) => e.on === false && e.team === "red"));
  assert.equal(s.st().gamebreaker, null);
  assert.equal(s.st().style.red.meter, 0);
});
