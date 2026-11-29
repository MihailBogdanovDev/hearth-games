// Unit tests for the AI teammates' brains (docs/14 §2, street 3v3 cage docs/24 §1): home spots and decisions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AI, homeSpot, decide } from "../ai.js";

const body = (id, team, slot, x, y, extra = {}) => ({ id, team, slot, x, y, vx: 0, vy: 0, ...extra });
const ball = (x, y, extra = {}) => ({ x, y, vx: 0, vy: 0, z: 0, owner: null, ...extra });
const world = (over) => ({ ball: ball(550, 350), mates: [], opps: [], carrier: null, presser: false, chaser: false, ...over });

test("AI constants match doc 14 (a tight cage: shoot from further out)", () => {
  assert.deepEqual([AI.SPEED_MULT, AI.THINK, AI.PRESSED_AT, AI.SHOOT_RANGE, AI.LEVEL], [0.92, 0.25, 80, 340, 1]);
});

test("home spots: forward + defender for the team attacking +x, mirrored for blue", () => {
  const c = ball(550, 350);
  assert.deepEqual(homeSpot("fwd", "red", c), { x: 660, y: 350 });
  assert.deepEqual(homeSpot("def", "red", c), { x: 242, y: 350 });
  assert.deepEqual(homeSpot("fwd", "blue", c), { x: 440, y: 350 });
  assert.deepEqual(homeSpot("def", "blue", c), { x: 858, y: 350 });
});

test("home spots slide with the ball and stay inside the court", () => {
  assert.equal(homeSpot("fwd", "red", ball(800, 350)).x, 660 + 0.35 * 250);
  assert.equal(homeSpot("def", "red", ball(-200, 350)).x, 45, "clamped");
  assert.equal(homeSpot("def", "red", ball(550, 650)).y, 350 + 0.25 * 300, "squeezed toward the ball");
});

test("a carrier in range shoots at the far post", () => {
  const me = body("r", "red", "fwd", 900, 300);
  const d = decide(me, world({ ball: ball(934, 300, { owner: "r" }), carrier: me }));
  assert.equal(d.act, "shoot");
  assert.ok(d.aim && d.aim.x > 0 && d.aim.y > 0, "aims toward the goal, far (lower) post");
  assert.ok(d.charge >= 0.5 && d.charge <= 1);
});

test("a pressed carrier passes to the most open teammate further forward", () => {
  const me = body("r", "red", "def", 600, 350);
  const open = body("m1", "red", "fwd", 800, 150), marked = body("m2", "red", "fwd", 800, 520);
  const opps = [body("o1", "blue", "fwd", 650, 350), body("o2", "blue", "def", 820, 510)];
  const d = decide(me, world({ ball: ball(634, 350, { owner: "r" }), carrier: me, mates: [open, marked], opps }));
  assert.equal(d.act, "pass");
  assert.ok(d.aim.y < 0, "toward the open mate (up)");
});

test("an unpressed carrier dribbles toward goal", () => {
  const me = body("r", "red", "def", 400, 350);
  const d = decide(me, world({ ball: ball(434, 350, { owner: "r" }), carrier: me, opps: [body("o", "blue", "fwd", 200, 100)] }));
  assert.equal(d.act, undefined);
  assert.ok(d.tx > me.x);
});

test("a wide carrier in the final third crosses to a mate in the box", () => {
  const me = body("r", "red", "fwd", 800, 100);
  const mate = body("m", "red", "def", 1000, 350);
  const d = decide(me, world({ ball: ball(834, 100, { owner: "r" }), carrier: me, mates: [mate] }));
  assert.equal(d.act, "loft");
  assert.ok(d.aim.x > 0 && d.aim.y > 0);
});

test("the presser closes down and tackles once the ball is inside the tackle reach", () => {
  const me = body("b", "blue", "fwd", 500, 350);
  const carrier = body("r", "red", "fwd", 540, 350);
  const d = decide(me, world({ ball: ball(540, 350, { owner: "r" }), carrier, opps: [carrier], presser: true }));
  assert.equal(d.act, "tackle");
  const far = decide(me, world({ ball: ball(774, 350, { owner: "r" }), carrier: { ...carrier, x: 740 }, opps: [carrier], presser: true }));
  assert.equal(far.act, undefined);
  assert.ok(far.tx > me.x, "closes down");
  const out = decide(me, world({ ball: ball(580, 350, { owner: "r" }), carrier: { ...carrier, x: 546 }, opps: [carrier], presser: true }));
  assert.equal(out.act, undefined, "carrier close but the ball out of reach: no lunge");
});

test("a non-presser defends goal-side of the nearest opponent", () => {
  const me = body("b", "blue", "def", 880, 350);
  const opp = body("r", "red", "fwd", 780, 330);
  const carrier = body("c", "red", "def", 500, 350);
  const d = decide(me, world({ ball: ball(534, 350, { owner: "c" }), carrier, opps: [opp, carrier] }));
  assert.ok(d.tx > opp.x, "between the opponent and its own (right) goal");
});

test("the chaser goes for a loose ball, leading it", () => {
  const me = body("r", "red", "fwd", 400, 350);
  const d = decide(me, world({ ball: ball(550, 350, { vx: 300 }), chaser: true }));
  assert.ok(Math.abs(d.tx - 640) < 1e-9);
});

test("a forward makes a run ahead of a teammate carrier", () => {
  const carrier = body("c", "red", "def", 500, 250);
  const me = body("r", "red", "fwd", 650, 350);
  const d = decide(me, world({ ball: ball(534, 250, { owner: "c" }), carrier, mates: [carrier] }));
  assert.ok(Math.abs(d.tx - 650) < 1e-9);
  assert.ok(d.ty > 350, "to the far side of the carrier");
});

test("bot: a defender in the passing lane -> a pass aimed so the server plays it off the wall", async () => {
  const { wallPlan } = await import("../wall.js");
  const me = body("a", "red", "fwd", 500, 120), mate = body("m", "red", "def", 500, 360), foe = body("o", "blue", "fwd", 500, 200);
  const w = world({ ball: ball(534, 120, { owner: "a" }), mates: [mate], opps: [foe, body("o2", "blue", "def", 560, 130)], carrier: me });
  const d = decide(me, w);
  assert.equal(d.act, "pass");
  assert.ok(d.aim && wallPlan(me, d.aim, w.mates, w.opps), "the server accepts that aim as a wall pass");
});

test("bot: a clear lane is still a direct pass to the mate", () => {
  const me = body("a", "red", "fwd", 500, 350), mate = body("m", "red", "def", 400, 350), foe = body("o", "blue", "fwd", 540, 350);
  const d = decide(me, world({ ball: ball(534, 350, { owner: "a" }), mates: [mate], opps: [foe], carrier: me }));
  assert.equal(d.act, "pass"); assert.ok(d.aim.x < -0.99);
});
