// Wall pass maths (docs/24 §2, #225): the ball goes off the wall and comes back to the passer's run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WALL_RANGE, WALL_CONE_DEG, LEAD, wallPlan } from "../wall.js";
import { PITCH, BALL_R, stepBall } from "../physics.js";

const P = (x, y, vx = 0, vy = 0, id = "me") => ({ id, team: "red", x, y, vx, vy });
const mate = (x, y) => ({ id: "m", team: "red", x, y, vx: 0, vy: 0 });
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

test("constants", () => assert.deepEqual([WALL_RANGE, WALL_CONE_DEG, LEAD], [220, 50, 0.6]));

test("a wall within 220 u along the stick is found; farther or none is not", () => {
  assert.ok(wallPlan(P(500, 100), { x: 0, y: -1 }, []));
  assert.equal(wallPlan(P(500, 300), { x: 0, y: -1 }, []), null, "300 away");
  assert.equal(wallPlan(P(500, 350), { x: 0.7, y: -0.7 }, []), null, "open court");
  assert.equal(wallPlan(P(500, 100), { x: 0, y: 0 }, []), null, "no stick");
});

test("a teammate inside the 50° cone means no wall pass; outside it does not block", () => {
  assert.equal(wallPlan(P(500, 100), { x: 0, y: -1 }, [mate(520, 30)]), null, "inside the cone");
  assert.ok(wallPlan(P(500, 100), { x: 0, y: -1 }, [mate(500, 500)]), "directly the other way");
  const a = (50 * Math.PI) / 180;
  const at = (k) => mate(500 + 200 * Math.sin(a * k), 100 - 200 * Math.cos(a * k));
  assert.equal(wallPlan(P(500, 100), { x: 0, y: -1 }, [at(0.98)]), null);
  assert.ok(wallPlan(P(500, 100), { x: 0, y: -1 }, [at(1.05)]));
});

test("goal mouths are not walls", () => {
  assert.equal(wallPlan(P(100, 350), { x: -1, y: 0 }, []), null);
  assert.ok(wallPlan(P(100, 150), { x: -1, y: 0 }, []));
});

test("a standing passer: the bounce point is straight above and the ball returns to him", () => {
  const p = wallPlan(P(500, 100), { x: 0, y: -1 }, []);
  near(p.hit.y, BALL_R); near(p.hit.x, 500);
  near(p.target.x, 500); near(p.target.y, 100);
  near(p.dir.x, 0); near(p.dir.y, -1);
  assert.equal(p.wall, "top");
});

test("a running passer: the target is where he will be in 0.6 s, and the bounce lies between", () => {
  const p = wallPlan(P(500, 150, 200, 0), { x: 0, y: -1 }, []);
  near(p.target.x, 500 + 200 * LEAD); near(p.target.y, 150);
  assert.ok(p.hit.x > 500 && p.hit.x < p.target.x);
  assert.ok(p.dir.x > 0 && p.dir.y < 0);
  assert.ok(p.speed >= 400 && p.speed <= 1000);
});

test("the target stays inside the court", () => {
  const p = wallPlan(P(1050, 100, 400, 0), { x: 0, y: -1 }, []);
  assert.ok(p.target.x <= PITCH.w - BALL_R);
});

test("each wall works", () => {
  assert.equal(wallPlan(P(500, 600), { x: 0, y: 1 }, []).wall, "bottom");
  assert.equal(wallPlan(P(100, 100), { x: -1, y: 0 }, []).wall, "left");
  assert.equal(wallPlan(P(1000, 100), { x: 1, y: 0 }, []).wall, "right");
});

test("simulated with the real ball physics, it comes back to the run point at about 0.6 s", () => {
  for (const [px, py, vx, vy, sx, sy] of [[500, 100, 0, 0, 0, -1], [500, 150, 200, 0, 0, -1], [300, 600, -150, 0, 0, 1], [150, 200, 0, 120, -1, 0]]) {
    const plan = wallPlan(P(px, py, vx, vy), { x: sx, y: sy }, []);
    assert.ok(plan, `${px},${py}`);
    const b = { x: px, y: py, vx: plan.dir.x * plan.speed, vy: plan.dir.y * plan.speed, z: 0, vz: 0 };
    let best = Infinity, atLead = Infinity;
    for (let i = 1; i <= 144; i++) {
      stepBall(b, 1 / 120);
      const d = Math.hypot(b.x - plan.target.x, b.y - plan.target.y);
      if (i > 24) best = Math.min(best, d);
      if (i === 72) atLead = d;
    }
    assert.ok(atLead < 60, `at 0.6 s from ${px},${py}: ${atLead}`);
    assert.ok(best < 30, `passes the run point (${best})`);
  }
});

test("a blocker on the first leg rejects the plan", () => {
  const opps = [{ id: "o", team: "blue", x: 500, y: 60, vx: 0, vy: 0 }];
  assert.equal(wallPlan(P(500, 100), { x: 0, y: -1 }, [], opps), null);
  assert.ok(wallPlan(P(500, 100), { x: 0, y: -1 }, [], [{ id: "o", team: "blue", x: 800, y: 300, vx: 0, vy: 0 }]));
});
