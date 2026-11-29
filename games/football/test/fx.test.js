// Unit tests for the renderer's pure helpers (screen/fx.js): interpolation, particles, shake, edge arrows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lerpState, createParticles, createShake, canvasSize, frameAlpha, roundRectPath, spriteVariant, hudScale, edgeArrow } from "../screen/fx.js";

const st = (over = {}) => ({
  phase: "play",
  ball: { x: 800, y: 500, vx: 0, vy: 0, owner: null },
  players: [{ id: "p1", x: 100, y: 100 }],
  keepers: [{ team: "red", x: 26, y: 500, holding: false }, { team: "blue", x: 1574, y: 500, holding: false }],
  ...over,
});

test("lerpState lerps players and the ball halfway", () => {
  const a = st(), b = st({ ball: { x: 860, y: 500, vx: 0, vy: 0, owner: null }, players: [{ id: "p1", x: 120, y: 140 }] });
  const f = lerpState(a, b, 0.5);
  assert.equal(f.ball.x, 830);
  assert.deepEqual([f.players[0].x, f.players[0].y], [110, 120]);
  assert.equal(f.phase, "play");
});

test("lerpState snaps on a big jump", () => {
  const f = lerpState(st(), st({ ball: { x: 100, y: 500, vx: 0, vy: 0, owner: null } }), 0.5);
  assert.equal(f.ball.x, 100);
});

test("lerpState snaps on phase change", () => {
  const f = lerpState(st(), st({ phase: "goal", ball: { x: 860, y: 500, vx: 0, vy: 0, owner: null } }), 0.5);
  assert.equal(f.ball.x, 860);
});

test("lerpState snaps when a keeper takes the ball", () => {
  const f = lerpState(st(), st({ ball: { x: 860, y: 500, vx: 0, vy: 0, owner: "keeper:blue" } }), 0.5);
  assert.equal(f.ball.x, 860);
});

test("lerpState handles players present in one state", () => {
  const f = lerpState(st({ players: [] }), st({ players: [{ id: "p2", x: 300, y: 300 }] }), 0.5);
  assert.deepEqual([f.players[0].x, f.players[0].y], [300, 300]);
});

test("lerpState with no previous state returns the latest, flagged as a full snap", () => {
  const b = st();
  const f = lerpState(null, b, 0.3);
  assert.equal(f.ball, b.ball);
  assert.deepEqual(f.snap, { all: true, ball: true });
});

test("a keeper catch snaps only the ball; players keep lerping", () => {
  const a = st(), b = st({ ball: { x: 860, y: 500, vx: 0, vy: 0, owner: "keeper:blue" }, players: [{ id: "p1", x: 120, y: 100 }] });
  const f = lerpState(a, b, 0.5);
  assert.equal(f.ball.x, 860);
  assert.equal(f.players[0].x, 110, "players still lerp");
  assert.deepEqual(f.snap, { all: false, ball: true });
});

test("a big ball jump flags a ball snap; a normal frame flags none", () => {
  assert.deepEqual(lerpState(st(), st({ ball: { x: 100, y: 500, vx: 0, vy: 0, owner: null } }), 0.5).snap, { all: false, ball: true });
  assert.deepEqual(lerpState(st(), st(), 0.5).snap, { all: false, ball: false });
  assert.deepEqual(lerpState(st(), st({ phase: "goal" }), 0.5).snap, { all: true, ball: true });
});

test("particles burst and expire", () => {
  const p = createParticles();
  p.burst(10, 10, "#fff", 5, 100, 0.5, () => 0.5);
  assert.equal(p.list.length, 5);
  p.step(0.2);
  assert.equal(p.list.length, 5);
  p.step(0.31);
  assert.equal(p.list.length, 0, "particles expire");
});

test("shake kicks, caps at 18, and decays to zero", () => {
  const s = createShake();
  s.kick(14); s.kick(14);
  assert.equal(s.amp, 18);
  for (let i = 0; i < 60; i++) s.step(() => 1, 1 / 60);
  assert.deepEqual(s.step(() => 1, 1 / 60), { x: 0, y: 0 });
});

test("canvasSize rounds the backing store for fractional pixel ratios", () => {
  assert.deepEqual(canvasSize(1001, 700, 1.8), { cw: 1802, ch: 1260 });
  assert.deepEqual(canvasSize(0, 0, 2), { cw: 2, ch: 2 }, "never zero");
});

test("frameAlpha uses the nominal tick interval, clamped 0..1", () => {
  assert.ok(Math.abs(frameAlpha(1016, 1000, 30) - 0.48) < 1e-9);
  assert.equal(frameAlpha(1200, 1000, 30), 1);
  assert.equal(frameAlpha(990, 1000, 30), 0);
});

test("roundRectPath falls back to arcs without ctx.roundRect", () => {
  const n = { moveTo: 0, arcTo: 0, closePath: 0 };
  roundRectPath(/** @type {any} */ ({ moveTo: () => { n.moveTo++; }, arcTo: () => { n.arcTo++; }, closePath: () => { n.closePath++; } }), 0, 0, 100, 20, 10);
  assert.deepEqual(n, { moveTo: 1, arcTo: 4, closePath: 1 });
  let used = 0;
  roundRectPath(/** @type {any} */ ({ roundRect: () => { used++; } }), 0, 0, 100, 20, 10);
  assert.equal(used, 1, "native roundRect when available");
});

test("spriteVariant is a stable 1..5 look per player id", () => {
  const ids = ["p1", "p2", "abc-123", "practice-bot-0", "x"];
  for (const id of ids) {
    const v = spriteVariant(id);
    assert.ok(Number.isInteger(v) && v >= 1 && v <= 5, `${id} → ${v}`);
    assert.equal(spriteVariant(id), v, "stable");
  }
  assert.ok(new Set(["p1", "p2", "p3", "p4", "p5", "p6"].map(spriteVariant)).size >= 3, "spreads across looks");
  assert.equal(spriteVariant(""), 1);
});

test("shake decays by time, not frames (120 Hz = 60 Hz)", () => {
  const a = createShake(), b = createShake();
  a.kick(10); b.kick(10);
  a.step(() => 0.5, 1 / 60);
  b.step(() => 0.5, 1 / 120); b.step(() => 0.5, 1 / 120);
  assert.ok(Math.abs(a.amp - b.amp) < 1e-9);
});

test("hudScale grows with the screen, clamped 0.6..1.6", () => {
  assert.equal(hudScale(1280, 800), 1);
  assert.equal(hudScale(640, 400), 0.6);
  assert.equal(hudScale(3840, 2160), 1.6);
  assert.equal(hudScale(0, 0), 0.6);
});

test("lerpState also lerps the ball's height", () => {
  const a = st({ ball: { x: 800, y: 500, z: 20, vx: 0, vy: 0, owner: null } });
  const b = st({ ball: { x: 820, y: 500, z: 60, vx: 0, vy: 0, owner: null } });
  assert.equal(lerpState(a, b, 0.5).ball.z, 40);
});

test("edgeArrow: null on screen, clamped to the edge and pointing at an off-screen point", () => {
  const V = { W: 1280, H: 800 };
  assert.equal(edgeArrow({ x: 600, y: 400 }, V, 24), null);
  const a = edgeArrow({ x: 2000, y: 400 }, V, 24);
  assert.ok(a && a.x === V.W - 24 && Math.abs(a.y - 400) < 1e-9 && Math.abs(a.angle) < 1e-9);
  const b = edgeArrow({ x: -300, y: 400 }, V, 24);
  assert.ok(b && b.x === 24 && Math.abs(Math.abs(b.angle) - Math.PI) < 1e-9);
  const hud = edgeArrow({ x: -300, y: 20 }, V, 24, [{ x0: 0, y0: 0, x1: 300, y1: 100 }]);
  assert.ok(hud && hud.y > 100, "slides below the HUD");
});
