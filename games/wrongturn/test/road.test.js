// @ts-check
// Open roads (no wrapping anywhere), kart pace and the bot's lane.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeRoad, locate, pointAt, indexAt, heightAt, widthAt, wallAt, rampAt, boostAt, WALL_GAP } from "../road.js";
import { createKart, stepKart } from "../kart.js";
import { createBrain, decide } from "../bot.js";

const DT = 1 / 30;
const straight = bakeRoad({ id: "t", name: "t", width: 14, points: [[0, 0], [50, 0], [100, 0], [200, 0]] });

test("an open road ends where its last point is", () => {
  assert.ok(Math.abs(straight.length - 200) < 0.01);
  assert.deepEqual(locate(straight, 0, 3), { i: 0, s: 0, lateral: 3 });
  assert.ok(Math.abs(locate(straight, 200, -2).s - 200) < 0.01);
  assert.ok(Math.abs(straight.samples[straight.samples.length - 1].x - 200) < 0.01);
});

test("nothing wraps: past the end stays at the end, and a point beyond it lies straight on", () => {
  assert.ok(Math.abs(locate(straight, 230, 0).s - 200) < 0.01);
  assert.equal(locate(straight, -30, 0).s, 0);
  assert.ok(Math.abs(locate(straight, 230, 0, 2).s - 200) < 0.01); // a hint from the far end doesn't trap it
  const p = pointAt(straight, 220, 5);
  assert.ok(Math.abs(p.x - 220) < 0.01 && Math.abs(p.y - 5) < 0.01 && Math.abs(p.h) < 1e-6);
  const q = pointAt(straight, -20, -5);
  assert.ok(Math.abs(q.x + 20) < 0.01 && Math.abs(q.y + 5) < 0.01 && Math.abs(q.h) < 1e-6);
  assert.equal(indexAt(straight, -1), 0);
  assert.equal(indexAt(straight, 500), straight.samples.length - 2);
});

test("height, width, walls, ramps and boost pads hold at the ends instead of coming round", () => {
  const hill = bakeRoad({
    id: "h", name: "h", points: [[0, 0, 0, 0, 14], [100, 0, 5, 0, 20], [200, 0, 10, 0, 28]],
    ramps: [{ s: 2, len: 6, lift: 0.2 }], boosts: [{ s: 2, lateral: 0, len: 6 }],
  });
  const L = hill.length;
  assert.equal(heightAt(hill, -10), heightAt(hill, 0));
  assert.equal(heightAt(hill, L + 10), heightAt(hill, L));
  assert.equal(widthAt(hill, L + 10), 28);
  assert.equal(wallAt(hill, { i: hill.samples.length - 2, s: L }), 14 + WALL_GAP);
  assert.ok(rampAt(hill, 4) && boostAt(hill, 4, 0));
  assert.ok(!rampAt(hill, L + 4) && !boostAt(hill, L + 4, 0));
  assert.ok(!rampAt(hill, 4 - L) && !boostAt(hill, 4 - L, 0));
});

const long = bakeRoad({ id: "long", name: "long", width: 14, points: [[0, 0], [700, 0], [1300, 0], [2000, 0]] });

test("pace scales top speed", () => {
  for (const [pace, top] of [[1, 30], [0.5, 15]]) {
    const k = createKart(long, 10, 0, 0);
    for (let t = 0; t < 8; t += DT) stepKart(k, { dx: 0, gas: true, drift: false }, { road: long, pace }, DT);
    assert.ok(Math.abs(k.v - top) < 0.1, `pace ${pace}: ${k.v}`);
  }
});

test("a bot holds the lane it is given", () => {
  const road = bakeRoad({ id: "wide", name: "wide", width: 20, points: [[0, 0], [50, 0], [100, 0], [200, 0]] });
  const k = createKart(road, 0, 0, 0), brain = createBrain();
  for (let t = 0; t < 20 && k.s < 150; t += DT) {
    const input = decide(brain, k, road, null, DT, { lane: 4 });
    assert.ok(input.gas, "gas is automatic");
    stepKart(k, input, { road }, DT);
  }
  assert.ok(k.s >= 150);
  assert.ok(Math.abs(k.lateral - 4) < 0.5, `lateral ${k.lateral}`);
});

test("a bot never brakes against its own boost on a straight", () => {
  const boosted = () => Object.assign(createKart(long, 10, 0, 0), { v: 30, boost: 3 });
  const bot = boosted(), flat = boosted(), brain = createBrain();
  let braked = 0;
  for (let i = 0; i < 90; i++) {
    const input = decide(brain, bot, long, null, DT);
    if (input.brake) braked++;
    stepKart(bot, input, { road: long }, DT);
    stepKart(flat, { dx: 0, gas: true, drift: false }, { road: long }, DT);
  }
  assert.equal(braked, 0);
  assert.ok(Math.abs(bot.x - flat.x) < 1, `bot ${bot.x}, constant gas ${flat.x}`);
});

test("a spin wears off", () => {
  const k = Object.assign(createKart(long, 10, 0, 0), { spin: 0.8 });
  for (let i = 0; i < 30; i++) stepKart(k, { dx: 0, gas: true, drift: false }, { road: long }, DT);
  assert.equal(k.spin, 0);
});
