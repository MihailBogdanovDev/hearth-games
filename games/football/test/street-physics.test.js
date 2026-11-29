// Big goals in the sim: the goal test, the bar, carried balls, keeper positioning, shot-on-target and the bots all read the current geometry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PITCH, goalGeo, GOAL, stepBall, goalFor, carryTo, mouthY } from "../physics.js";
import { createKeeper, stepKeeper } from "../keeper.js";
import { onTarget } from "../style.js";
import { decide } from "../ai.js";
import { BIG_W, BIG_H } from "../events.js";

const BIG = goalGeo(BIG_W, BIG_H);
const cy = PITCH.h / 2;

/** A ground shot at the left goal line aimed at height y; returns what stepBall says after it arrives. */
function shootAt(y, z, geo) {
  const b = { x: 60, y, vx: -900, vy: 0, z, vz: 0 };
  for (let i = 0; i < 60; i++) { const r = stepBall(b, 1 / 60, [], geo); if (r.goal || r.over) return r; }
  return { goal: null };
}

test("goalGeo: x1.6 wide, x1.3 high; GOAL is the standard one", () => {
  assert.equal(GOAL.w, 180); assert.equal(GOAL.bar, 90);
  assert.ok(Math.abs(BIG.w - 288) < 1e-9); assert.ok(Math.abs(BIG.bar - 117) < 1e-9);
  assert.equal(mouthY(BIG), (700 - 288) / 2);
});

test("a shot that misses the standard goal scores in the big one (wide of the post)", () => {
  const y = cy - 120; // 30 u outside the standard post (cy - 90), inside the big mouth (cy - 144)
  assert.equal(shootAt(y, 0, GOAL).goal, null);
  assert.equal(shootAt(y, 0, BIG).goal, "blue");
  assert.equal(goalFor(-5, y, 0), null);
  assert.equal(goalFor(-5, y, 0, BIG), "blue");
});

test("a shot over the standard bar goes in under the big one", () => {
  assert.equal(shootAt(cy, 106, GOAL).goal, null);
  assert.equal(shootAt(cy, 106, GOAL).over, "left");
  assert.equal(shootAt(cy, 106, BIG).goal, "blue");
});

test("a carried ball crosses a big goal line off-centre", () => {
  const y = cy + 120;
  const std = { x: 30, y, vx: 0, vy: 0 }, big = { x: 30, y, vx: 0, vy: 0 };
  assert.equal(carryTo(std, -20, y).goal, null);
  assert.equal(carryTo(big, -20, y, BIG).goal, "blue");
});

test("keeper tracks the wider mouth and onTarget uses it", () => {
  const std = createKeeper("red"), big = createKeeper("red");
  for (let i = 0; i < 90; i++) { stepKeeper(std, { y: 0 }, 1 / 30); stepKeeper(big, { y: 0 }, 1 / 30, 1, BIG); }
  assert.ok(big.y < std.y - 50, `${big.y} vs ${std.y}`);
  const shot = { x: 700, y: cy + 110, vx: 900, vy: 0, z: 0, vz: 0 };
  assert.equal(onTarget(shot, "red"), false);
  assert.equal(onTarget(shot, "red", BIG), true);
});

test("bots aim for the bigger goal: a shot from further out, at the far post of the wider mouth", () => {
  const me = { id: "a", team: "red", slot: "fwd", x: 1100 - 380, y: cy - 20, vx: 0, vy: 0 };
  const w = (goalW) => ({ ball: { x: me.x, y: me.y, vx: 0, vy: 0, owner: "a" }, mates: [], opps: [], carrier: me, presser: false, chaser: false, goalW });
  assert.notEqual(decide(me, w(180)).act, "shoot", "380 u is out of range on a normal goal");
  const d = decide(me, w(288));
  assert.equal(d.act, "shoot");
  const hit = (goalW) => decide({ ...me, x: 1100 - 200 }, w(goalW)).aim;
  const a = hit(180), b = hit(288);
  assert.ok(b.y / b.x > a.y / a.x, "aims wider at the far post of the big goal");
});
