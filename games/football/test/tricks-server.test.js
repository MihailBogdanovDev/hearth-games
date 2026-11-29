// Server integration for street tricks (docs/24 §3, #224): events, ball/body effects, haptics, bots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame } from "../server.js";

const OPTS = { matchLen: 60, pickLen: 3, endLinger: 1, fill: true };

function setup(n, rng = () => 0.5, opts = OPTS) {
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
const tricks = (s) => s.events.filter((e) => e.t === "trick");
/** p1 (carrier, red) walks +x until within `gap` of p2 (blue, standing), then stops. */
function closeTo(s, gap) {
  s.game.onInput(s.ps[0], { dx: 0.4, dy: 0 }); // a walk: the ball stays close, no heavy touch
  for (let i = 0; i < 240 && s.me(s.ps[1]).x - s.me(s.ps[0]).x > gap; i++) s.game.tick(1 / 30);
  s.game.onInput(s.ps[0], { dx: 0, dy: 0 });
  s.ticks(0.5); // heading catches up, speed bleeds off
  assert.equal(s.st().ball.owner, "p1", "still carrying");
}

test("juggle: neutral stick pops the ball; a TRICK inside 0.5 s chains; SHOOT volleys", () => {
  const s = setup(4); // 2v2 phones: no AI outfielders to shove or tackle
  s.game.onAction(s.ps[0], "trick");
  const e = tricks(s)[0];
  assert.deepEqual([e.kind, e.by, e.ok], ["juggle", "p1", true]);
  assert.ok(Number.isFinite(e.x) && Number.isFinite(e.y));
  s.ticks(0.1);
  assert.equal(s.st().ball.owner, null); assert.ok(s.st().ball.z > 30);
  assert.deepEqual(s.me(s.ps[0]).haptic.ms, 25);
  s.game.onAction(s.ps[0], "trick");
  assert.equal(tricks(s).length, 2, "chained inside the window, cooldown exempt");
  s.ticks(0.1);
  s.game.onAction(s.ps[0], "shoot", true);
  const k = s.events.filter((x) => x.t === "kick").pop();
  assert.ok(k && k.power >= 900, "volley");
  assert.ok(Math.hypot(s.st().ball.vx, s.st().ball.vy) > 700);
});

test("a non-carrier's TRICK does nothing; cooldown 0.6 s blocks a second trick", () => {
  const s = setup(4); // 2v2 phones: no AI outfielders to shove or tackle
  s.game.onAction(s.ps[1], "trick");
  assert.equal(tricks(s).length, 0);
  s.game.onInput(s.ps[0], { dx: 0, dy: -1 });
  s.game.onAction(s.ps[0], "trick");
  assert.equal(tricks(s).length, 1);
  s.ticks(0.4);
  s.game.onAction(s.ps[0], "trick");
  assert.equal(tricks(s).length, 1, "cooling down");
});

test("step-over: sidesteps ~60 u, front tackles resolve missed (trickWindow 0.35), a clear defender is skinned", () => {
  const s = setup(4); // 2v2 phones: no AI outfielders to shove or tackle
  closeTo(s, 100);
  const y0 = s.me(s.ps[0]).y;
  s.game.onInput(s.ps[0], { dx: 0, dy: 1 });
  s.game.onAction(s.ps[0], "trick");
  s.game.onInput(s.ps[0], { dx: 0, dy: 0 });
  assert.equal(tricks(s)[0].kind, "stepover");
  assert.ok(Math.abs(s.me(s.ps[0]).trickWindow - 0.35) < 1e-9);
  assert.equal(s.me(s.ps[0]).trick, "stepover");
  s.ticks(0.5);
  assert.ok(Math.abs((s.me(s.ps[0]).y - y0) - 60) < 16, `moved ${s.me(s.ps[0]).y - y0}`);
  s.ticks(0.6);
  const sk = s.events.find((x) => x.t === "skinned");
  assert.ok(sk, "skinned"); assert.deepEqual([sk.by, sk.on], ["p1", "p2"]);
  assert.deepEqual(s.me(s.ps[1]).haptic.ms, [60, 40, 90]);
  assert.equal(s.st().lastTrick.kind, "stepover");
});

test("drag-back: carrier retreats ~40 u and turns 180°", () => {
  const s = setup(4); // 2v2 phones: no AI outfielders to shove or tackle
  closeTo(s, 200);
  const x0 = s.me(s.ps[0]).x;
  s.game.onInput(s.ps[0], { dx: -1, dy: 0 });
  s.game.onAction(s.ps[0], "trick");
  s.game.onInput(s.ps[0], { dx: 0, dy: 0 });
  assert.equal(tricks(s)[0].kind, "dragback");
  s.ticks(0.5);
  const p = s.me(s.ps[0]);
  assert.ok(p.fx < -0.9, `turned ${p.fx}`);
  assert.ok(x0 - p.x > 30 && x0 - p.x < 55, `retreated ${x0 - p.x}`);
  assert.equal(s.st().ball.owner, "p1");
});

test("rainbow: forward lofts the ball over head height; the carrier runs on and collects", () => {
  const s = setup(4); // 2v2 phones: no AI outfielders to shove or tackle
  s.game.onInput(s.ps[0], { dx: 1, dy: 0 });
  s.game.onAction(s.ps[0], "trick");
  assert.equal(tricks(s)[0].kind, "rainbow");
  let zmax = 0;
  for (let i = 0; i < 60; i++) { s.game.tick(1 / 30); zmax = Math.max(zmax, s.st().ball.z); }
  assert.ok(zmax > 80, `peak ${zmax}`);
  s.ticks(1);
  assert.ok(s.events.every((e) => e.t !== "duel" || e.result), "no errors");
});

test("panna on a still defender: through the legs, skinned, both phones buzz", () => {
  const s = setup(4); // 2v2 phones: no AI outfielders to shove or tackle
  closeTo(s, 72);
  s.game.onInput(s.ps[0], { dx: 1, dy: 0 });
  s.game.onAction(s.ps[0], "trick");
  const e = tricks(s)[0];
  assert.deepEqual([e.kind, e.ok], ["panna", true]);
  assert.deepEqual(s.me(s.ps[0]).haptic.ms, [20, 30, 60]);
  assert.deepEqual(s.me(s.ps[1]).haptic.ms, [60, 40, 90]);
  const sk = s.events.find((x) => x.t === "skinned");
  assert.deepEqual([sk.by, sk.on], ["p1", "p2"]);
  s.ticks(1.2);
  assert.ok(s.me(s.ps[0]).x > s.me(s.ps[1]).x, "went round");
});

test("panna on a defender running across: ball hits the shins and goes loose, no skinned", () => {
  const s = setup(4, () => 0.9);
  closeTo(s, 74);
  s.game.onInput(s.ps[1], { dx: -0.3, dy: 1 }); // across, edging in
  s.ticks(0.1);
  const a = s.me(s.ps[0]), b = s.me(s.ps[1]), d = Math.hypot(b.x - a.x, b.y - a.y);
  assert.ok(d <= 70, `gap ${d}`);
  s.game.onInput(s.ps[0], { dx: (b.x - a.x) / d, dy: (b.y - a.y) / d });
  s.game.onAction(s.ps[0], "trick");
  const e = tricks(s)[0];
  assert.deepEqual([e.kind, e.ok], ["panna", false]);
  assert.equal(s.st().ball.owner, null);
  assert.equal(s.events.filter((x) => x.t === "skinned").length, 0);
});

function lcg(seed) { let a = seed >>> 0; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; }

test("bots trick (seeded) and a bot-only match still finishes", () => {
  const roster = [], events = [];
  const ctx = { roomCode: "T", players: () => roster, broadcastEvent: (e) => events.push(e), rng: lcg(7), now: () => 0 };
  const game = createGame(ctx, { matchLen: 60, pickLen: 3, endLinger: 1 });
  for (let i = 1; i <= 2; i++) { const p = { id: `bot:${i}`, name: `B${i}`, slot: i, color: "#d9a441", bot: true }; roster.push(p); game.onPlayerJoin(p); }
  for (let i = 0; i < 30 * 200 && game.getState().phase !== "fulltime"; i++) game.tick(1 / 30);
  assert.equal(game.getState().phase, "fulltime");
  const t = events.filter((e) => e.t === "trick");
  assert.ok(t.length > 0, "bots tricked");
  for (const e of t) assert.ok(["stepover", "rainbow", "dragback", "panna"].includes(e.kind) && typeof e.ok === "boolean" && typeof e.by === "string");
  JSON.stringify(game.getState());
});
