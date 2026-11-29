// Unit tests for tackle resolution (docs/23 §3, docs/24 §5): factors, thresholds, determinism, street rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve, score, approachCos, pokeVelocity, lungeSpeed, slideSpeed, SLIDE_END_MULT, STUMBLE_MULT, inReach, assistDir, HAPTIC, POKE_SPEED, LUNGE_LEN, RECOVERY, STUMBLE, TACKLE_COOLDOWN, BASE_P, AI_TACKLE_BASE, REACH, FULL_REACH, M } from "../tackle.js";
import { touchDist } from "../ball.js";

// carrier at (500,350) facing +x; ball ahead of him at his touch distance
const carrier = (o = {}) => ({ x: 500, y: 350, vx: 0, vy: 0, fx: 1, fy: 0, trickWindow: 0, ...o });
const ballFor = (c) => { const d = touchDist(Math.hypot(c.vx, c.vy)); return { x: c.x + c.fx * d, y: c.y + c.fy * d, vx: 0, vy: 0, fx: 0, fy: 0 }; };
const at = (x, y) => ({ x, y, vx: 0, vy: 0, fx: 0, fy: 0 });
const near = at(524 + 34 - 30, 350); // 30 u (0.77 m) from a walking carrier's ball at (534,350): full strength

test("constants: 0.4 s slide, 0.35 s recovery, 0.8 s stumble at 0.15x, 1.2 s between presses, reach 1.4 m", () => {
  assert.deepEqual([LUNGE_LEN, RECOVERY, STUMBLE, TACKLE_COOLDOWN, STUMBLE_MULT], [0.4, 0.35, 0.8, 1.2, 0.15]);
  assert.ok(Math.abs(REACH - 1.4 * M) < 1e-9 && Math.abs(FULL_REACH - M) < 1e-9);
});

test("approachCos: front 1, side 0, behind -1", () => {
  const c = carrier();
  assert.ok(Math.abs(approachCos(at(550, 350), c) - 1) < 1e-9);
  assert.ok(Math.abs(approachCos(at(500, 400), c)) < 1e-9);
  assert.ok(Math.abs(approachCos(at(450, 350), c) + 1) < 1e-9);
});

test("slideSpeed: lungeV at the start of the slide, SLIDE_END_MULT x lungeV at the end, linear between, clamped outside", () => {
  assert.equal(SLIDE_END_MULT, 0.5);
  assert.equal(slideSpeed(240, LUNGE_LEN), 240);
  assert.equal(slideSpeed(240, 0), 120);
  assert.ok(Math.abs(slideSpeed(240, LUNGE_LEN / 2) - 180) < 1e-9);
  assert.equal(slideSpeed(240, 5), 240, "clamped above");
  assert.equal(slideSpeed(240, -1), 120, "clamped below");
});

test("lungeSpeed never exceeds the base SPEED nor the pre-press speed (floor 0.6 SPEED)", () => {
  assert.equal(lungeSpeed(0, 300), 180);
  assert.equal(lungeSpeed(250, 300), 250);
  assert.equal(lungeSpeed(300, 300), 300);
  assert.equal(lungeSpeed(900, 300), 300, "capped at SPEED");
  for (let v = 0; v < 1000; v += 7) assert.ok(lungeSpeed(v, 300) <= 300);
});

test("reach: ball within 1.4 m and inside the +-50 deg cone; aim assist bends the lunge to a ball in the cone", () => {
  const t = at(100, 100), dir = { x: 1, y: 0 };
  assert.equal(inReach(t, dir, at(100 + REACH - 1, 100)), true);
  assert.equal(inReach(t, dir, at(100 + REACH + 1, 100)), false);
  const ang = (deg) => at(100 + 50 * Math.cos((deg * Math.PI) / 180), 100 + 50 * Math.sin((deg * Math.PI) / 180));
  assert.equal(inReach(t, dir, ang(45)), true);
  assert.equal(inReach(t, dir, ang(55)), false);
  const bent = assistDir(t, dir, ang(40));
  assert.ok(Math.abs(Math.atan2(bent.y, bent.x) - (40 * Math.PI) / 180) < 1e-9, "points at the ball");
  assert.deepEqual(assistDir(t, dir, ang(70)), dir, "outside the cone: stays");
});

test("a front tackle on a close ball: p = BASE_P - low roll won, middle poked, high missed", () => {
  const c = carrier(), b = ballFor(c);
  assert.ok(Math.abs(score(c, b, 1, 30) - BASE_P) < 1e-9);
  assert.equal(resolve(near, c, b, () => 0.1).result, "won");
  assert.equal(resolve(near, c, b, () => 0.5).result, "poked");
  assert.equal(resolve(near, c, b, () => 0.9).result, "missed");
});

test("angle factor: front 1.0, side 0.85, behind 0.5 (a likely miss, not an automatic one)", () => {
  const c = carrier(), b = ballFor(c);
  assert.ok(Math.abs(score(c, b, 1, 0) - BASE_P) < 1e-9);
  assert.ok(Math.abs(score(c, b, 0.2, 0) - BASE_P * 0.85) < 1e-9);
  assert.ok(Math.abs(score(c, b, -0.8, 0) - BASE_P * 0.5) < 1e-9);
  assert.equal(resolve(at(490, 350), c, b, () => 0.01).result, "won", "behind can still win on a low roll");
  assert.equal(resolve(at(490, 350), c, b, () => 0.9).result, "missed");
});

test("exposure: a ball > 0.6 m off the carrier's body is easier (x1.25), a trick window harder (x0.6)", () => {
  const sprint = carrier({ vx: 255 }), far = ballFor(sprint), close = ballFor(carrier());
  assert.ok(Math.abs(score(sprint, far, 1, 0) - BASE_P * 1.25) < 1e-9);
  assert.ok(Math.abs(score(carrier(), close, 1, 0) - BASE_P) < 1e-9);
  assert.ok(Math.abs(score(carrier({ trickWindow: 0.3 }), close, 1, 0) - BASE_P * 0.6) < 1e-9);
});

test("distance falloff: 1.0 up to 1.0 m, 0.6 at 1.4 m, beyond reach is missed (late)", () => {
  const c = carrier(), b = ballFor(c);
  assert.equal(score(c, b, 1, FULL_REACH), BASE_P);
  assert.ok(Math.abs(score(c, b, 1, REACH) - BASE_P * 0.6) < 1e-9);
  assert.ok(score(c, b, 1, 48) < BASE_P && score(c, b, 1, 48) > BASE_P * 0.6);
  const r = resolve(at(534 - REACH - 5, 350), c, b, () => 0);
  assert.deepEqual([r.result, r.why], ["missed", "late"]);
});

test("p is clamped to 0.05..0.95", () => {
  const sprint = carrier({ vx: 255 });
  assert.ok(score(sprint, ballFor(sprint), 1, 0) <= 0.95);
  assert.ok(score(carrier({ trickWindow: 1 }), ballFor(carrier()), -1, REACH) >= 0.05);
});

test("a shielding carrier beats a front tackle (shield), but not a side or back one", () => {
  const c = carrier({ shielding: true }), b = ballFor(c);
  const front = resolve(near, c, b, () => 0);
  assert.deepEqual([front.result, front.why], ["missed", "shield"]);
  assert.equal(resolve(at(520, 395), c, b, () => 0).result, "won", "from the side");
  assert.equal(resolve(at(490, 350), c, b, () => 0).result, "won", "from behind");
  assert.equal(resolve(near, carrier(), b, () => 0).result, "won", "no shield, same tackle wins");
});

test("deterministic given the rng", () => {
  const c = carrier({ vx: 150 }), b = ballFor(c), t = near;
  const seq = () => { let i = 0; const v = [0.31, 0.77, 0.12]; return () => v[i++ % 3]; };
  const run = (g) => [1, 2, 3].map(() => resolve(t, c, b, g).result);
  assert.deepEqual(run(seq()), run(seq()));
});

test("poke sends the ball away from the carrier at POKE_SPEED, scattered by rng", () => {
  const c = carrier(), b = ballFor(c);
  const v0 = pokeVelocity(c, b, () => 0.5);
  assert.ok(Math.abs(v0.vx - POKE_SPEED) < 1e-6 && Math.abs(v0.vy) < 1e-6);
  const v1 = pokeVelocity(c, b, () => 1);
  assert.ok(v1.vy > 0 && v1.vx > 0 && Math.abs(Math.hypot(v1.vx, v1.vy) - POKE_SPEED) < 1e-6);
});

test("haptic patterns match the spec", () => {
  assert.deepEqual(HAPTIC.lost, [60, 40, 90]);
  assert.deepEqual(HAPTIC.won, [20, 30, 20]);
  assert.deepEqual(HAPTIC.skinned, [25]);
  assert.deepEqual(HAPTIC.whiff, [15, 20, 15, 20, 15]);
});

test("a human front tackle on an exposed ball wins or pokes >= 70% of seeded rolls; the AI's base is lower", () => {
  const sprint = carrier({ vx: 255 }), b = ballFor(sprint), t = at(b.x - 30, b.y);
  let hit = 0, aiHit = 0;
  for (let i = 0; i < 1000; i++) {
    const r = (i + 0.5) / 1000;
    if (resolve(t, sprint, b, () => r).result !== "missed") hit++;
    if (resolve(t, sprint, b, () => r, AI_TACKLE_BASE).result !== "missed") aiHit++;
  }
  assert.ok(hit >= 700, `human ${hit}/1000`);
  assert.ok(aiHit < hit);
});
