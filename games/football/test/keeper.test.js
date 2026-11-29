// Unit tests for the AI goalkeeper (docs/13 §Rules, Keeper row).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  KEEPER_R, KEEPER_SPEED, CATCH_SPEED, HOLD, HOLD_HUMAN, THROW_MAX, THROW_LOCK, DEFLECT_LOCK, LONG_THROW,
  createKeeper, stepKeeper, saveKind, deflect, holdSpot, throwAt, aimThrow, clampThrow, obstacle,
} from "../keeper.js";
import { stepBall } from "../physics.js";

const DT = 1 / 30;
const ball = (x, y, vx = 0, vy = 0) => ({ x, y, vx, vy });

test("constants match the spec + rulings", () => {
  assert.deepEqual([KEEPER_R, KEEPER_SPEED, CATCH_SPEED, HOLD, THROW_MAX, THROW_LOCK, DEFLECT_LOCK], [22, 230, 900, 1, 900, 0.5, 0.2]);
});

test("keepers start centred on their own goal line", () => {
  assert.deepEqual(createKeeper("red"), { team: "red", x: 26, y: 350, holding: 0, lock: 0 });
  assert.deepEqual(createKeeper("blue"), { team: "blue", x: 1074, y: 350, holding: 0, lock: 0 });
});

test("tracks the ball's y at up to 230 u/s", () => {
  const k = createKeeper("red");
  stepKeeper(k, ball(800, 600), 0.1);
  assert.ok(Math.abs(k.y - 373) < 1e-9);
  stepKeeper(k, ball(800, 380), 0.1);
  assert.equal(k.y, 380, "snaps when within reach");
});

test("stays within the goal mouth ±28", () => {
  const k = createKeeper("blue");
  for (let i = 0; i < 60; i++) stepKeeper(k, ball(800, 690), DT);
  assert.equal(k.y, 468);
  for (let i = 0; i < 60; i++) stepKeeper(k, ball(800, 0), DT);
  assert.equal(k.y, 232);
  assert.equal(k.x, 1074);
});

test("doesn't move while holding; timers count down", () => {
  const k = { ...createKeeper("red"), holding: 1, lock: 0.5 };
  stepKeeper(k, ball(800, 600), 0.25);
  assert.equal(k.y, 350);
  assert.equal(k.holding, 0.75);
  assert.equal(k.lock, 0.25);
});

test("catches under 900 u/s, deflects at 900+", () => {
  assert.equal(saveKind(ball(0, 0, -899, 0)), "catch");
  assert.equal(saveKind(ball(0, 0, -900, 0)), "deflect");
});

test("deflect bounces the ball back toward the pitch at 0.6", () => {
  const b = ball(40, 350, -1000, 0);
  deflect(createKeeper("red"), b);
  assert.ok(Math.abs(b.vx - 600) < 1e-9);
  assert.ok(Math.abs(b.x - (26 + KEEPER_R + 10)) < 1e-9);
});

test("holdSpot is 34u in front, toward the pitch", () => {
  assert.deepEqual(holdSpot(createKeeper("red")), { x: 60, y: 350 });
  assert.deepEqual(holdSpot(createKeeper("blue")), { x: 1040, y: 350 });
});

/** Closest an opponent gets to a ground throw's path (from the hold spot, along its direction, up to where it dies). */
function laneGap(k, t, opp) {
  const from = holdSpot(k), ox = opp.x - from.x, oy = opp.y - from.y;
  const along = ox * t.x + oy * t.y;
  const reach = Math.hypot(t.tx - from.x, t.ty - from.y);
  if (along < 0 || along > reach) return Math.hypot(ox, oy) < 0 ? 0 : Math.min(Math.hypot(ox, oy), Math.hypot(opp.x - t.tx, opp.y - t.ty));
  return Math.abs(ox * t.y - oy * t.x);
}

test("throwAt aims from the hold spot at the nearest open teammate (under), else the centre", () => {
  const k = createKeeper("red");
  const t = throwAt(k, [{ x: 100, y: 100 }, { x: 300, y: 350 }], []);
  assert.deepEqual([t.x, t.y, t.kind], [1, 0, "under"]);
  const up = throwAt(k, [{ x: 100, y: 650 }], []); // aimed from the hold spot (60, 350), not the keeper
  const l = Math.hypot(40, 300);
  assert.ok(Math.abs(up.x - 40 / l) < 1e-9 && Math.abs(up.y - 300 / l) < 1e-9);
  const c = throwAt(k, [], []);
  assert.deepEqual([c.tx, c.ty, c.kind], [550, 350, "over"], "no teammate: lob to the centre");
  assert.deepEqual([c.x, c.y], [1, 0]);
  assert.deepEqual(throwAt(createKeeper("blue"), [], []).tx, 550);
});

test("throwAt ignores teammates behind the keeper (no throws into its own net)", () => {
  for (const [team, bx] of [["blue", 1077], ["red", 23], ["blue", 1060]]) {
    const t = throwAt(createKeeper(team), [{ x: bx, y: 350 }], []);
    assert.equal(t.tx, 550, `${team} mate at ${bx}`);
  }
});

test("regression (#211): a throw never runs through, or lands on, an opponent", () => {
  const k = createKeeper("red"); // hold spot (60, 350)
  // nearest mate is marked tight; an opponent also stands on the lane to the far mate
  const mates = [{ x: 200, y: 350 }, { x: 300, y: 560 }];
  const opps = [{ x: 215, y: 350 }, { x: 110, y: 400 }];
  const t = throwAt(k, mates, opps);
  for (const o of opps) {
    if (t.kind === "under") assert.ok(laneGap(k, t, o) > 45, `lane clear of (${o.x},${o.y})`);
    assert.ok(Math.hypot(t.tx - o.x, t.ty - o.y) > 45, `target clear of (${o.x},${o.y})`);
  }
  assert.ok(Math.hypot(t.tx - 200, t.ty - 350) > 1, "not the marked teammate");
});

test("a throw picks the most open teammate", () => {
  const k = createKeeper("blue");
  const t = throwAt(k, [{ x: 800, y: 300 }, { x: 800, y: 600 }], [{ x: 780, y: 330 }]);
  assert.deepEqual([t.tx, t.ty], [800, 600]);
});

test("with every teammate covered the throw goes to a safe zone on its own half, never an opponent", () => {
  const k = createKeeper("red");
  const opps = [{ x: 200, y: 350 }, { x: 300, y: 200 }];
  const t = throwAt(k, [{ x: 205, y: 350 }, { x: 305, y: 200 }], opps);
  assert.ok(t.tx <= 550 + 1e-9, "own half");
  for (const o of opps) assert.ok(Math.hypot(t.tx - o.x, t.ty - o.y) > 45);
});

test("throw kind: short underarm rolls (speed sized to arrive ~250), long overarm is lofted", () => {
  const k = createKeeper("red"); // hold spot (60, 350)
  const u = throwAt(k, [{ x: 160, y: 350 }], []);
  assert.equal(u.kind, "under");
  assert.ok(Math.abs(u.speed - (250 + 1.1 * 100)) < 1e-9);
  assert.equal(u.vz, 0);
  const o = throwAt(k, [{ x: 60 + LONG_THROW + 50, y: 350 }], []);
  assert.equal(o.kind, "over");
  assert.ok(o.vz > 0 && o.speed <= THROW_MAX);
});

test("clampThrow keeps a hand throw on the keeper's own half plus the centre circle", () => {
  const r = createKeeper("red"), b = createKeeper("blue");
  assert.deepEqual(clampThrow(r, 300, 200), { x: 300, y: 200 });
  const far = clampThrow(r, 1000, 350);
  assert.ok(far.x <= 550 + 90 && far.x > 550, "reaches into the centre circle");
  assert.equal(clampThrow(r, 1000, 40).x, 550, "outside the circle: the halfway line");
  assert.ok(clampThrow(b, 100, 350).x >= 550 - 90);
  assert.ok(clampThrow(r, 0, 350).x >= 60, "never into its own net");
  assert.ok(clampThrow(r, 300, -50).y >= 10 && clampThrow(r, 300, 900).y <= 690);
});

test("aimThrow: the stick picks a teammate in the cone, else a spot ahead along the aim, clamped", () => {
  const k = createKeeper("red");
  const m = aimThrow(k, 1, 0, [{ x: 300, y: 380 }]);
  assert.deepEqual([m.tx, m.ty], [300, 380]);
  const free = aimThrow(k, 0, 1, [{ x: 300, y: 100 }]);
  assert.equal(free.tx, 60); assert.ok(free.ty > 350 && free.ty <= 690);
  const lob = aimThrow(k, 1, 0, []);
  assert.equal(lob.kind, "over");
  assert.ok(lob.tx <= 640, "clamped to half + circle");
  assert.deepEqual([aimThrow(k, 0, 0, []).x > 0], [true], "no stick: straight out");
});

test("hold windows: 1 s auto, 3 s when a human can aim", () => {
  assert.deepEqual([HOLD, HOLD_HUMAN], [1, 3]);
});

test("throw lock blocks re-catch", () => {
  const k = createKeeper("red");
  assert.deepEqual(obstacle(k), { id: "keeper:red", x: 26, y: 350, r: 22, maxZ: 110 }); // doc 14: reach ends at 110
  assert.equal(obstacle({ ...k, lock: 0.2 }), null);
  assert.equal(obstacle({ ...k, holding: 0.5 }), null);
});

test("a deflect locks the keeper briefly so the ball can't ping-pong", () => {
  const k = createKeeper("red");
  deflect(k, ball(40, 350, -1000, 0));
  assert.equal(k.lock, DEFLECT_LOCK);
  assert.equal(obstacle(k), null);
});

test("a hard glancing shot along the line is deflected once", () => {
  const k = createKeeper("red");
  const b = ball(80, 200, 0, 0);
  const d = Math.hypot(0 - 80, 415 - 200);
  b.vx = (-80 / d) * 1300; b.vy = (215 / d) * 1300;
  let deflects = 0;
  for (let i = 0; i < 30; i++) {
    stepKeeper(k, b, 1 / 30);
    const o = obstacle(k);
    const r = stepBall(b, 1 / 30, o ? [o] : []);
    if (r.goal) break;
    if (!r.hit) continue;
    if (saveKind(b) === "catch") break;
    deflect(k, b); deflects++;
  }
  assert.equal(deflects, 1);
});

test("slow = 2 halves the tracking speed (the other team's Gamebreaker)", () => {
  const k = createKeeper("red");
  stepKeeper(k, ball(800, 600), 0.1, 2);
  assert.ok(Math.abs(k.y - 361.5) < 1e-9);
  stepKeeper(k, ball(800, 600), 0.1);
  assert.ok(Math.abs(k.y - 384.5) < 1e-9);
});
