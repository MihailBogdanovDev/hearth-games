// Unit tests for possession: capture, carry, kick power, pass targeting, tackles (docs/13 §Rules).
import { test } from "node:test";
import assert from "node:assert/strict";
import { REACH, CAPTURE_SPEED, TOUCH_WALK, TOUCH_SPRINT, touchDist, blockBall, frontDist, findCapturer, carry, kick, chargePower, passTarget, tackleHits } from "../ball.js";
import { PLAYER_R, BALL_R, FOOT_Z } from "../physics.js";

/** Player facing +x unless given. */
const pl = (id, team, x, y, extra = {}) => ({ id, team, x, y, vx: 0, vy: 0, fx: 1, fy: 0, kickLock: 0, ...extra });
const ball = (x, y, vx = 0, vy = 0) => ({ x, y, vx, vy, owner: null });

test("constants match the spec", () => {
  assert.equal(REACH, 30);
  assert.equal(CAPTURE_SPEED, 320);
});

test("frontDist measures from the player's front point", () => {
  assert.equal(frontDist(pl("a", "red", 100, 100), ball(142, 100)), 20);
});

test("findCapturer picks the nearest player in reach", () => {
  const near = pl("near", "red", 100, 100), far = pl("far", "blue", 110, 130, { fx: 0, fy: -1 });
  assert.equal(findCapturer(ball(140, 100), [far, near])?.id, "near");
  assert.equal(findCapturer(ball(300, 300), [near, far]), null);
});

test("a fast ball is not captured", () => {
  assert.equal(findCapturer(ball(140, 100, CAPTURE_SPEED, 0), [pl("a", "red", 100, 100)]), null);
  assert.equal(findCapturer(ball(140, 100, CAPTURE_SPEED - 1, 0), [pl("a", "red", 100, 100)])?.id, "a");
});

test("kicker cannot recapture during kick lock", () => {
  assert.equal(findCapturer(ball(140, 100), [pl("a", "red", 100, 100, { kickLock: 0.1 })]), null);
});

test("carry puts the ball 34u ahead along facing, moving with the carrier", () => {
  const b = ball(0, 0);
  carry(b, pl("a", "red", 100, 100, { fx: 0, fy: 1, vx: 5, vy: 7 }));
  assert.deepEqual([b.x, b.y, b.vx, b.vy], [100, 134, 5, 7]);
});

test("kick normalises the direction and frees the ball", () => {
  const b = { ...ball(0, 0), owner: "a" };
  kick(b, 3, 4, 500);
  assert.deepEqual([b.vx, b.vy, b.owner], [300, 400, null]);
});

test("chargePower is 500 → 1300 over 0.8 s, capped", () => {
  assert.equal(chargePower(0), 500);
  assert.equal(chargePower(0.4), 900);
  assert.equal(chargePower(2), 1300);
});

test("passTarget picks the mate closest to the aim within ±60°", () => {
  const from = pl("a", "red", 100, 100);
  const ahead = pl("b", "red", 400, 150), side = pl("c", "red", 100, 400);
  assert.equal(passTarget(from, 1, 0, [side, ahead])?.id, "b");
  assert.equal(passTarget(from, 1, 0, [side]), null, "90° is outside the cone");
});

test("pass with no teammate goes straight", () => {
  assert.equal(passTarget(pl("a", "red", 100, 100), 1, 0, []), null);
});

test("tackleHits only lands on an opponent in range", () => {
  const t = pl("t", "blue", 100, 100), carrier = pl("c", "red", 140, 100), mate = pl("m", "blue", 140, 100);
  assert.equal(tackleHits(t, carrier, ball(174, 100)), true);
  assert.equal(tackleHits(t, mate, ball(174, 100)), false);
  assert.equal(tackleHits(t, pl("c", "red", 200, 100), ball(234, 100)), false);
});

// ---- v2 (#86): ball height ----
import { shotVz, loftVz, headerReach, LOFT_SPEED } from "../ball.js";

test("feet can't collect a ball above foot height", () => {
  const p = pl("a", "red", 100, 100);
  assert.equal(findCapturer({ ...ball(140, 100), z: 29 }, [p])?.id, "a");
  assert.equal(findCapturer({ ...ball(140, 100), z: 30 }, [p]), null);
});

test("kick takes a vertical speed", () => {
  const b = { ...ball(0, 0), z: 0, vz: 0, owner: "a" };
  kick(b, 1, 0, 500, 300);
  assert.deepEqual([b.vx, b.vy, b.vz, b.owner], [500, 0, 300, null]);
  kick(b, 1, 0, 500);
  assert.equal(b.vz, 0, "ground kick by default");
});

test("shotVz = 120 + 400·charge (charge capped at 0.8 s)", () => {
  assert.equal(shotVz(0), 120);
  assert.equal(shotVz(0.4), 320);
  assert.equal(shotVz(5), 520);
});

test("loftVz brings the ball to head height (~55) at the target, with air drag", async () => {
  const { stepBall } = await import("../physics.js");
  for (const d of [150, 294, 400]) {
    const b = { x: 0, y: 350, vx: LOFT_SPEED, vy: 0, z: 0, vz: loftVz(d), owner: null };
    let zAt = null;
    for (let i = 0; i < 300 && zAt === null; i++) { stepBall(b, 1 / 120); if (b.x >= d) zAt = b.z; }
    assert.ok(zAt !== null && Math.abs(zAt - 55) < 8, `d ${d}: z ${zAt}`);
  }
  assert.equal(loftVz(2000), 700, "capped");
});

test("headerReach: ball 30–80 high within 30 of the player's centre", () => {
  const p = pl("a", "red", 100, 100);
  assert.equal(headerReach(p, { ...ball(120, 100), z: 50 }), true);
  assert.equal(headerReach(p, { ...ball(120, 100), z: 20 }), false, "too low: that's a foot ball");
  assert.equal(headerReach(p, { ...ball(120, 100), z: 85 }), false, "too high");
  assert.equal(headerReach(p, { ...ball(135, 100), z: 50 }), false, "too far");
});

test("a tackle can't win a loose ball in the air", () => {
  const t = pl("t", "blue", 100, 100), mate = pl("m", "blue", 400, 400);
  assert.equal(tackleHits(t, mate, { ...ball(120, 100), z: 0 }), false, "teammate carrier never");
  const carrier = pl("c", "red", 300, 300);
  assert.equal(tackleHits(t, carrier, { ...ball(120, 100), z: 0 }), true);
  assert.equal(tackleHits(t, carrier, { ...ball(120, 100), z: 60 }), false);
});

// ---- #212: physical ball ----

test("touch distance: close at walk, ~18u further ahead at sprint (docs/27 §3.5), smooth in between", () => {
  assert.equal(touchDist(0), 34);
  assert.equal(touchDist(TOUCH_WALK), 34);
  assert.equal(touchDist(TOUCH_SPRINT), 52);
  assert.equal(touchDist(1000), 52, "capped");
  const mid = touchDist((TOUCH_WALK + TOUCH_SPRINT) / 2);
  assert.ok(mid > 34 && mid < 52);
  let prev = 0;
  for (let v = 0; v <= 300; v += 10) { const d = touchDist(v); assert.ok(d >= prev); prev = d; }
});

test("carry sets the ball touchDist(speed) ahead", () => {
  const b = ball(0, 0);
  carry(b, pl("a", "red", 100, 100, { vx: 255, vy: 0 }));
  assert.deepEqual([b.x, b.y], [152, 100]);
  carry(b, pl("a", "red", 100, 100, { vx: 60, vy: 0 }));
  assert.deepEqual([b.x, b.y], [134, 100]);
});

test("blockBall reflects the ball off a body's feet with damping and pushes it clear", () => {
  const b = { ...ball(120 - 25, 100, 600, 0), z: 0 };
  const p = pl("d", "blue", 120, 100);
  assert.equal(blockBall(b, p), true);
  assert.ok(b.vx < 0 && b.vx > -600, `bounced back damped, vx=${b.vx}`);
  assert.ok(Math.hypot(b.x - p.x, b.y - p.y) >= PLAYER_R + BALL_R - 1e-9);
});

test("blockBall ignores a ball that's moving away, out of reach, or lofted above knee height", () => {
  const p = pl("d", "blue", 120, 100);
  assert.equal(blockBall({ ...ball(160, 100, 300, 0), z: 0 }, p), false, "moving away");
  assert.equal(blockBall({ ...ball(300, 100, -300, 0), z: 0 }, p), false, "far");
  assert.equal(blockBall({ ...ball(100, 100, 600, 0), z: FOOT_Z }, p), false, "lofted over the legs");
});

test("blockBall reflects off the body normal for a glancing hit", () => {
  const b = { ...ball(120, 100 - 31, 400, 100), z: 0 }; // above the body, skimming +x and down into it
  assert.equal(blockBall(b, pl("d", "blue", 120, 100)), true);
  assert.ok(b.vy < 0, "pushed away from the body");
  assert.ok(Math.abs(b.vx - 400) < 1e-6, "tangential speed kept");
});
