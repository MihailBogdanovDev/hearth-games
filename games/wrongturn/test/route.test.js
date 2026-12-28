// @ts-check
// The course: roads that meet, handing a kart from road to road, and race progress.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pointAt, locate, slopeAt, wallAt } from "../road.js";
import { createKart, stepKart, RADIUS } from "../kart.js";
import { createBrain, decide, radiusAt } from "../bot.js";
import { ROADS, pickForks, buildRoute, roadOf, advance, progressOf, toFork, wedge, laneTo } from "../route.js";
import { HALF, FORK_LEN, SPRINT_LEN, RUNOFF } from "../tuning.js";

const DT = 1 / 60;
let draw = 0;
const route = buildRoute(pickForks(() => [0.1, 0.9][draw++ % 2])); // mixed, so each road is driven on both sides
/** Every road of the course. */
const roads = route.legs.flatMap((l) => (l.kind === "fork" ? [l.left, l.right] : [l.road])).map((r) => /** @type {import('../road.js').Road} */ (r));
/** A kart on leg `leg` at distance `s`, `lateral` left of the middle. @param {number} leg @param {0 | 1 | -1} side @param {number} s */
function on(leg, side, s, lateral = 0) {
  const pos = { leg, side }, road = roadOf(route, pos), p = pointAt(road, s, lateral);
  return { pos, road, kart: createKart(road, p.x, p.y, p.h) };
}

/** A bot drives the whole course, taking `side` at every fork. Each side is driven once and shared by the tests.
 * @param {1 | -1} side */
function drive(side) {
  const done = runs.get(side);
  if (done) return done;
  const { pos, kart } = on(0, 0, 10), brain = createBrain();
  const run = { time: 0, walls: 0, clearance: Infinity, maxStep: 0, worstProgress: 0, forks: /** @type {{ id: string, t: number }[]} */ ([]), events: /** @type {string[]} */ ([]) };
  let progress = progressOf(route, pos, kart), entered = 0;
  while (progress < route.finish && run.time < 200) {
    const road = roadOf(route, pos), x = kart.x, y = kart.y;
    const input = decide(brain, kart, road, null, DT, { lane: laneTo(route, pos, kart, side) });
    run.walls += stepKart(kart, input, { road }, DT).filter((e) => e.t === "wall").length;
    wedge(route, pos, kart);
    const ev = advance(route, pos, kart);
    run.time += DT;
    if (ev === "fork") { assert.equal(pos.side, side); entered = run.time; }
    if (ev === "join") run.forks.push({ id: road.id, t: run.time - entered });
    if (ev) run.events.push(ev);
    const on = roadOf(route, pos), loc = locate(on, kart.x, kart.y, kart.hint); // the wall pins a kart to this line, so a light touch shows too
    run.clearance = Math.min(run.clearance, wallAt(on, loc, loc.lateral < 0 ? -1 : 1) - RADIUS - Math.abs(loc.lateral));
    run.maxStep = Math.max(run.maxStep, Math.hypot(kart.x - x, kart.y - y));
    const now = progressOf(route, pos, kart);
    run.worstProgress = Math.min(run.worstProgress, now - progress);
    progress = now;
  }
  runs.set(side, run);
  return run;
}
/** @type {Map<number, any>} */ const runs = new Map();

test("both roads at every fork, sides shuffled, and the same list builds the same course", () => {
  let i = 0;
  const forks = pickForks(() => [0.1, 0.9][i++ % 2]);
  assert.equal(forks.length, 5);
  for (const f of forks) assert.deepEqual([f.left, f.right].sort(), ["roofs", "sewer"]);
  assert.ok(new Set(forks.map((f) => f.left)).size === 2);
  assert.equal(pickForks(Math.random, 2).length, 2);
  assert.deepEqual(buildRoute(forks), buildRoute(JSON.parse(JSON.stringify(forks))));
  assert.deepEqual(Object.values(ROADS).map((r) => [r.name, r.home]), [["SEWER", "snaps"], ["ROOFTOPS", "dart"]]);
});

test("eleven legs, five forks, and both roads of a fork are 435 m", () => {
  assert.deepEqual(route.legs.map((l) => l.kind), ["shared", "fork", "shared", "fork", "shared", "fork", "shared", "fork", "shared", "fork", "sprint"]);
  assert.deepEqual(route.legs.filter((l) => l.kind !== "sprint").map((l) => l.fork), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  for (const f of route.legs.filter((l) => l.kind === "fork")) {
    for (const r of [f.left, f.right]) assert.ok(Math.abs(/** @type {any} */ (r).length - FORK_LEN) < 1);
    assert.equal(f.nominal, FORK_LEN);
  }
  for (let i = 1; i < route.legs.length; i++) assert.ok(Math.abs(route.legs[i].base - route.legs[i - 1].base - route.legs[i - 1].nominal) < 1e-9);
  const sprint = route.legs[10];
  assert.ok(Math.abs(/** @type {any} */ (sprint.road).length - (SPRINT_LEN + RUNOFF)) < 0.01);
  assert.equal(route.finish, sprint.base + SPRINT_LEN);
  assert.equal(route.length, sprint.base + sprint.nominal);
});

test("roads meet: every fork road starts and ends 7 m left or right of the shared road's middle", () => {
  for (let i = 1; i < route.legs.length; i += 2) {
    const before = roadOf(route, { leg: i - 1, side: 0 }), after = roadOf(route, { leg: i + 1, side: 0 });
    for (const side of /** @type {const} */ ([1, -1])) {
      const road = roadOf(route, { leg: i, side });
      for (const [a, b] of [[pointAt(road, 0, 0), pointAt(before, before.length, side * HALF)], [pointAt(road, road.length, 0), pointAt(after, 0, side * HALF)]]) {
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.1, `leg ${i} side ${side}`);
        assert.ok(Math.abs(a.h - b.h) < 0.05, `leg ${i} side ${side}: heading ${a.h - b.h}`);
      }
    }
  }
});

test("the two roads of a fork never run through each other: inner edges cross by 0.2 m at most", () => {
  const orders = new Set();
  for (const f of route.legs.filter((l) => l.kind === "fork")) {
    const left = /** @type {import('../road.js').Road} */ (f.left), right = /** @type {import('../road.js').Road} */ (f.right);
    orders.add(left.id);
    for (const [a, b, inner] of /** @type {const} */ ([[left, right, -1], [right, left, 1]])) {
      for (const q of a.samples) {
        const p = pointAt(a, q.s, (inner * q.w) / 2), loc = locate(b, p.x, p.y);
        const cross = b.samples[loc.i].w / 2 + inner * loc.lateral; // how far a's inner edge reaches into b
        assert.ok(cross <= 0.2, `${a.id} into ${b.id} at s ${q.s.toFixed(0)}: ${cross.toFixed(2)} m`);
      }
    }
  }
  assert.equal(orders.size, 2);
});

test("no bend is tighter than 18 m, on any road", () => {
  for (const road of roads) for (let s = 5; s <= road.length - 5; s += 2) assert.ok(radiusAt(road, s) >= 18, `${road.id} s ${s}: ${radiusAt(road, s)}`);
});

test("every road begins and ends nearly straight and flat: a bot cannot see a bend on the next one", () => {
  for (const road of roads) {
    for (const [from, to] of [[0, 12], [road.length - 12, road.length]]) {
      const h = pointAt(road, from === 0 ? 0 : road.length, 0).h;
      for (let s = from; s <= to; s += 2) assert.ok(Math.abs(pointAt(road, s, 0).h - h) < 0.1, `${road.id} s ${s}`);
    }
    assert.equal(slopeAt(road, 0), 0);
    assert.equal(slopeAt(road, road.length), 0);
  }
});

test("a bot drives the whole course down either side: no wall hit, never moves more than 0.8 m in 1/60 s", () => {
  for (const side of /** @type {const} */ ([1, -1])) {
    const run = drive(side);
    assert.equal(run.walls, 0);
    assert.ok(run.clearance > 0.01, `side ${side}: ${run.clearance} m from the wall`);
    assert.ok(run.maxStep < 0.8, `step ${run.maxStep}`);
    assert.ok(run.time > 120 && run.time < 165, `time ${run.time}`);
    assert.deepEqual(run.events, Array(5).fill(["fork", "join"]).flat());
    assert.ok(run.worstProgress > -0.01, `progress ${run.worstProgress}`);
  }
});

test("the two roads take the same time within 0.3 s", () => {
  const all = [...drive(1).forks, ...drive(-1).forks];
  const mean = (/** @type {string} */ id) => { const t = all.filter((f) => f.id === id).map((f) => f.t); assert.equal(t.length, 5); return t.reduce((a, b) => a + b) / t.length; };
  assert.ok(Math.abs(mean("sewer") - mean("roofs")) < 0.3, `sewer ${mean("sewer")} roofs ${mean("roofs")}`);
});

test("progress never goes backwards at a fork or a join, and both sides count the same", () => {
  const half = (/** @type {1 | -1} */ side) => { const { pos, kart } = on(1, side, roadOf(route, { leg: 1, side }).length / 2); return progressOf(route, pos, kart); };
  assert.ok(Math.abs(half(1) - half(-1)) < 0.5);
  assert.ok(Math.abs(half(1) - route.legs[1].base - FORK_LEN / 2) < 0.5);
  // handed over a little past the end, on either side of the middle
  for (const [leg, side, lateral, event, next] of /** @type {const} */ ([[0, 0, 3, "fork", 1], [0, 0, -3, "fork", -1], [1, 1, 2, "join", 0], [9, -1, 0, "join", 0]])) {
    const road = roadOf(route, { leg, side }), p = pointAt(road, road.length + 0.4, lateral), kart = createKart(road, p.x, p.y, p.h);
    const pos = { leg, side: /** @type {0 | 1 | -1} */ (side) }, before = progressOf(route, pos, kart);
    assert.equal(advance(route, pos, kart), event);
    assert.deepEqual(pos, { leg: leg + 1, side: next });
    assert.ok(kart.s > 0.1 && kart.s < 0.7, `s ${kart.s}`);
    assert.ok(progressOf(route, pos, kart) >= before);
    const loc = locate(roadOf(route, pos), p.x, p.y);
    assert.deepEqual([kart.s, kart.lateral, kart.hint], [loc.s, loc.lateral, loc.i]);
  }
  const end = on(10, 0, roadOf(route, { leg: 10, side: 0 }).length);
  assert.equal(advance(route, end.pos, end.kart), null);
});

test("metres to the next fork, and the lane eases over to a side on the way there", () => {
  const len = roadOf(route, { leg: 0, side: 0 }).length;
  const at = (/** @type {number} */ d) => { const c = on(0, 0, len - d); return { to: toFork(route, c.pos, c.kart), lane: laneTo(route, c.pos, c.kart, -1) }; };
  assert.ok(Math.abs(/** @type {number} */ (at(200).to) - 200) < 0.1);
  assert.equal(at(100).lane, undefined);
  assert.ok(Math.abs(/** @type {number} */ (at(60).lane) + HALF / 2) < 0.1);
  assert.equal(at(10).lane, -HALF);
  for (const [leg, side] of /** @type {const} */ ([[1, 1], [10, 0]])) {
    const c = on(leg, side, 50);
    assert.equal(toFork(route, c.pos, c.kart), null);
    assert.equal(laneTo(route, c.pos, c.kart, 1), undefined);
  }
});

test("the middle of the fork pushes a kart to its nearer side by at most 1.4 m in total, without taking speed", () => {
  const len = roadOf(route, { leg: 0, side: 0 }).length;
  for (const [lateral, side] of [[0.2, 1], [-0.2, -1], [0, 1]]) {
    const { pos, road, kart } = on(0, 0, len - 19, lateral); // the last 20 m are straight
    kart.v = 30;
    let pushed = 0;
    while (kart.s < road.length - 1e-6) {
      stepKart(kart, { dx: 0, gas: true, drift: false }, { road }, DT);
      const y = kart.y, v = kart.v;
      wedge(route, pos, kart);
      pushed += Math.abs(kart.y - y);
      assert.equal(kart.v, v);
    }
    assert.ok(pushed <= 1.4 + 1e-6 && pushed > 1, `pushed ${pushed}`);
    assert.ok(Math.abs(kart.lateral - side * 1.4) < 0.01 && Math.abs(kart.y - side * 1.4) < 0.01);
  }
  const clear = on(0, 0, len - 1, 4), y = clear.kart.y; // already on a side
  wedge(route, clear.pos, clear.kart);
  assert.equal(clear.kart.y, y);
});

test("a kart that reverses off the start of a road keeps s at 0 and stays on that road", () => {
  for (const [leg, side] of /** @type {const} */ ([[1, 1], [2, 0], [10, 0]])) {
    const { pos, road, kart } = on(leg, side, 2);
    for (let t = 0; t < 2; t += DT) {
      stepKart(kart, { dx: 0, gas: false, drift: false, brake: true }, { road }, DT);
      wedge(route, pos, kart);
      assert.equal(advance(route, pos, kart), null);
    }
    assert.equal(kart.s, 0);
    assert.ok(kart.x < pointAt(road, 0, 0).x - 3);
    assert.deepEqual(pos, { leg, side });
    assert.equal(progressOf(route, pos, kart), route.legs[leg].base);
  }
});
