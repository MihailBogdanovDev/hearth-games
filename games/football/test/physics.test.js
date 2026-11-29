// Unit tests for player + ball integration, walls, posts and goal detection (docs/13 §Rules).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PITCH, BALL_R, stepPlayer, stepBall, goalFor, clampBall, carryTo } from "../physics.js";

const DT = 1 / 30;
const speed = (o) => Math.hypot(o.vx, o.vy);
const GY = (PITCH.h - PITCH.goal) / 2; // 260

test("pitch constants match the spec", () => {
  assert.deepEqual(PITCH, { w: 1100, h: 700, goal: 180, depth: 50, postR: 8 });
  assert.equal(BALL_R, 10);
});

test("stepPlayer accelerates at 1600 u/s² up to max speed", () => {
  const p = { x: 550, y: 350, vx: 0, vy: 0 };
  stepPlayer(p, 1, 0, DT, 260);
  assert.ok(Math.abs(speed(p) - 1600 * DT) < 1e-9);
  for (let i = 0; i < 14; i++) stepPlayer(p, 1, 0, DT, 260);
  assert.ok(Math.abs(p.vx - 260) < 1e-9);
});

test("stepPlayer decelerates to rest with no stick", () => {
  const p = { x: 550, y: 350, vx: 260, vy: 0 };
  for (let i = 0; i < 6; i++) stepPlayer(p, 0, 0, DT, 260);
  assert.equal(speed(p), 0);
});

test("stepPlayer bounces off a wall with restitution 0.7", () => {
  const p = { x: 22, y: 350, vx: -260, vy: 0 };
  stepPlayer(p, -1, 0, DT, 260);
  assert.ok(p.x >= 22);
  assert.ok(Math.abs(p.vx - 182) < 1e-9);
});

test("ball friction is v × e^(−1.1·t)", () => {
  const b = { x: 300, y: 350, vx: 300, vy: 0 };
  for (let i = 0; i < 30; i++) stepBall(b, DT);
  assert.ok(Math.abs(b.vx - 300 * Math.exp(-1.1)) < 0.5);
});

test("ball bounces off the side wall with restitution 0.7", () => {
  const b = { x: 550, y: 15, vx: 0, vy: -300 };
  stepBall(b, DT);
  assert.ok(b.vy > 0);
  assert.ok(Math.abs(b.vy - 300 * 0.7 * Math.exp(-1.1 * DT)) < 1);
  assert.ok(b.y >= BALL_R);
});

test("1300 u/s shot cannot tunnel a post", () => {
  const b = { x: 100, y: GY, vx: -1300, vy: 0 };
  let posts = 0;
  for (let i = 0; i < 15; i++) { const r = stepBall(b, DT); if (r.post) posts++; assert.equal(r.goal, null); }
  assert.ok(b.x > 0, "bounced back into the pitch");
  assert.equal(posts, 1);
});

test("a fast ball through the mouth scores for the attacking team (swept)", () => {
  const left = { x: 60, y: 350, vx: -1300, vy: 0 };
  let goal = null;
  for (let i = 0; i < 3 && !goal; i++) goal = stepBall(left, DT).goal;
  assert.equal(goal, "blue");
  const right = { x: 1040, y: 350, vx: 1300, vy: 0 };
  goal = null;
  for (let i = 0; i < 3 && !goal; i++) goal = stepBall(right, DT).goal;
  assert.equal(goal, "red");
});

test("ball outside the mouth bounces off the end wall, no goal", () => {
  const b = { x: 15, y: 200, vx: -500, vy: 0 };
  const r = stepBall(b, DT);
  assert.equal(r.goal, null);
  assert.ok(b.vx > 0);
});

test("goalFor maps crossings to the scoring team", () => {
  assert.equal(goalFor(-1, 350), "blue");
  assert.equal(goalFor(1101, 350), "red");
  assert.equal(goalFor(-1, 200), null);
  assert.equal(goalFor(550, 350), null);
});

test("carried ball is clamped inside walls", () => {
  const out = { x: -12, y: 200, vx: 0, vy: 0 };
  clampBall(out);
  assert.equal(out.x, BALL_R);
  const mouth = { x: -12, y: 350, vx: 0, vy: 0 };
  clampBall(mouth);
  assert.equal(mouth.x, -12);
  const top = { x: 550, y: -5, vx: 0, vy: 0 };
  clampBall(top);
  assert.equal(top.y, BALL_R);
});

test("a carried ball can't pass through a post", () => {
  const b = { x: 22, y: 238, vx: 0, vy: 0 }; // carrier at (22, 272) turns from up to left
  const r = carryTo(b, -12, 272);
  assert.equal(r.goal, null);
  assert.equal(r.post, true);
  assert.ok(Math.hypot(b.x - 0, b.y - 260) >= BALL_R + PITCH.postR - 1e-9, "outside the post");
});

test("a carried ball dribbled into the mouth scores", () => {
  const b = { x: 30, y: 350, vx: 0, vy: 0 };
  assert.deepEqual(carryTo(b, -4, 350), { goal: "blue", post: false });
});

test("a carried ball stops at the side wall", () => {
  const b = { x: 550, y: 20, vx: 0, vy: 0 };
  carryTo(b, 550, -14);
  assert.equal(b.y, BALL_R);
});

test("obstacle cannot be tunnelled", () => {
  const b = { x: 200, y: 350, vx: -1300, vy: 0 };
  const keeper = { id: "keeper:red", x: 26, y: 350, r: 22 };
  let hit = null, goal = null;
  for (let i = 0; i < 6 && !hit && !goal; i++) ({ hit, goal } = stepBall(b, DT, [keeper]));
  assert.equal(hit, "keeper:red");
  assert.equal(goal, null);
  assert.ok(Math.hypot(b.x - 26, b.y - 350) <= 22 + BALL_R + 1e-9);
  assert.ok(b.vx < -1000, "velocity left for the caller to resolve");
});

test("stepBall without obstacles reports no hit", () => {
  assert.equal(stepBall({ x: 550, y: 350, vx: 100, vy: 0 }, DT).hit, null);
});

// ---- v2 (#86): ball height ----
import { GRAVITY, BAR_Z, FOOT_Z, HEAD_MIN, HEAD_MAX, KEEPER_Z } from "../physics.js";

const air = (o) => ({ x: 550, y: 350, vx: 0, vy: 0, z: 0, vz: 0, ...o });
const run = (b, s, obs) => { const out = []; for (let i = 0; i < Math.round(s * 30); i++) out.push(stepBall(b, DT, obs)); return out; };

test("height constants match doc 14", () => {
  assert.deepEqual([GRAVITY, BAR_Z, FOOT_Z, HEAD_MIN, HEAD_MAX, KEEPER_Z], [1400, 90, 30, 30, 80, 110]);
});

test("the ball flies under gravity (exact arc)", () => {
  const b = air({ vz: 700 });
  run(b, 0.5);
  assert.ok(Math.abs(b.z - (700 * 0.5 - 0.5 * 1400 * 0.25)) < 0.5, `z ${b.z}`);
});

test("it bounces at 0.45 and settles", () => {
  const b = air({ z: 0, vz: 700 });
  let fell = false, apex = 0;
  for (let i = 0; i < 90; i++) {
    stepBall(b, DT);
    if (b.vz < 0) fell = true;
    if (fell && b.vz <= 0 && b.z > apex && i > 30) apex = b.z;   // second hop
    if (fell && b.vz > 0) apex = Math.max(apex, b.z);
  }
  const want = (0.45 * 700) ** 2 / (2 * 1400); // ≈ 35.4
  assert.ok(Math.abs(apex - want) < 3, `second hop apex ${apex} vs ${want}`);
  run(b, 3);
  assert.equal(b.z, 0);
  assert.equal(b.vz, 0);
});

test("air drag is lighter than ground friction", () => {
  const up = air({ vx: 600, z: 300, vz: 0 }), down = air({ vx: 600 });
  run(up, 0.2); run(down, 0.2);
  assert.ok(Math.abs(up.vx - 600 * Math.exp(-0.25 * 0.2)) < 1, `air ${up.vx}`);
  assert.ok(Math.abs(down.vx - 600 * Math.exp(-1.1 * 0.2)) < 1, `ground ${down.vx}`);
});

test("goal only under the bar; the bar bounces; over the bar is out", () => {
  const low = air({ x: 60, vx: -1300, z: 50, vz: 0 });
  assert.equal(run(low, 0.1).find((r) => r.goal)?.goal, "blue");
  const bar = air({ x: 60, vx: -1300, z: 90, vz: 0 });
  const rb = run(bar, 0.1);
  assert.ok(rb.some((r) => r.bar), "bar hit");
  assert.ok(!rb.some((r) => r.goal), "no goal off the bar");
  assert.ok(bar.vx > 0, "bounced back");
  const over = air({ x: 1040, vx: 1300, z: 150, vz: 0 });
  const ro = run(over, 0.1);
  assert.equal(ro.find((r) => r.over)?.over, "right");
  assert.ok(!ro.some((r) => r.goal));
});

test("posts only stand under the bar; walls are always there", () => {
  const b = air({ x: 100, y: GY, vx: -1300, z: 150, vz: 0 });
  assert.ok(!run(b, 0.05).some((r) => r.post), "flies over the post");
});

test("a keeper obstacle can't touch a ball above its reach", () => {
  const keeper = { id: "keeper:red", x: 26, y: 350, r: 22, maxZ: KEEPER_Z };
  const high = air({ x: 200, vx: -1300, z: 160, vz: 0 });
  assert.ok(!run(high, 0.15, [keeper]).some((r) => r.hit));
  const low = air({ x: 200, vx: -1300, z: 40, vz: 0 });
  assert.ok(run(low, 0.15, [keeper]).some((r) => r.hit === "keeper:red"));
});
