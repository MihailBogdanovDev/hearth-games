// @ts-check
// How often and how sharp the alley is drawn (docs/40 §6 "Budgets"): only a computer that is slow gets less, not one whose display is.
import test from "node:test";
import assert from "node:assert/strict";
import { createPace } from "../platform/client/screen/alley/pace.js";

/**
 * A display that offers `hz` frames a second, and a computer that needs `cost(ratio)` seconds for a picture: what takes longer than one beat misses the next.
 * @param {{ hz: number, cost?: (ratio: number) => number, changed?: boolean }} world
 */
function machine(world, p = createPace()) {
  let ratio = 1, dt = 1 / world.hz, t = 0;
  /** @type {{ t: number, dt: number, skip: boolean, ratio: number, giveUp: boolean }[]} */ const log = [];
  return {
    world, log,
    /** @param {number} seconds */
    run(seconds) {
      const from = log.length;
      for (const end = t + seconds; t < end;) {
        const f = p.frame(dt, world.changed ?? true);
        ratio = f.ratio; log.push({ t, dt, ...f });
        dt = f.skip ? 1 / world.hz : Math.max(1, Math.ceil((world.cost?.(ratio) ?? 0.004) * world.hz - 1e-6)) / world.hz;
        t += dt;
      }
      return log.slice(from);
    },
    /** One long wait. @param {number} seconds */
    stall(seconds) { dt = seconds; t += seconds; },
  };
}
const changes = (/** @type {any[]} */ log) => log.filter((f, i) => i && f.ratio !== log[i - 1].ratio);
const gaveUp = (/** @type {any[]} */ log) => log.filter((f) => f.giveUp).length;

for (const hz of [24, 25, 30, 50, 60, 120]) test(`a display of ${hz} a second and a computer that keeps up: all of it, for as long as one likes`, () => {
  const log = machine({ hz }).run(300);
  assert.ok(log.every((f) => f.ratio === 1 && !f.giveUp));
  assert.ok(log.filter((f) => f.skip).length <= 8, "at most one short look at what the display does");
});

test("energy saver on, off and on again: nothing changes", () => {
  const m = machine({ hz: 60 });
  for (const hz of [60, 30, 60, 30, 60]) { m.world.hz = hz; assert.ok(m.run(40).every((f) => f.ratio === 1 && !f.giveUp), `${hz}`); }
});

test("a display that shakes a little is still the same display", () => {
  for (const hz of [24, 30, 60]) {
    const p = createPace();
    for (let i = 0; i < hz * 120; i++) { const f = p.frame((1 + 0.2 * Math.sin(i * 2.3)) / hz, true); assert.ok(f.ratio === 1 && !f.giveUp, `${hz}`); }
  }
});

test("too slow for the display: less sharp after 3 s, and it stays there when that helps", () => {
  const m = machine({ hz: 60, cost: (r) => 0.028 * r * r }), log = m.run(25); // 30 a second, then 60
  const [first, ...more] = changes(log);
  assert.ok(first.ratio === 0.75 && first.t > 2.9 && first.t < 4.5, `${first.t}`);
  assert.equal(more.length, 0);
  const slow30 = machine({ hz: 30, cost: (r) => 0.06 * r * r }).run(20); // 15 a second on a display of 30
  assert.ok(changes(slow30).length && slow30.at(-1)?.ratio !== 1);
});

test("less sharp and no faster: full sharpness again, once and for all", () => {
  const log = machine({ hz: 60, cost: () => 0.031 }).run(400), c = changes(log);
  assert.ok(c.length >= 2 && c.length <= 3, c.map((f) => `${f.t.toFixed(0)}:${f.ratio}`).join());
  assert.equal(log.at(-1)?.ratio, 1);
  assert.equal(gaveUp(log), 0, "30 a second is slow, but goes on");
});

test("fast again: sharp again; and no pumping when it was only just enough", () => {
  const m = machine({ hz: 60, cost: (r) => 0.028 * r * r });
  m.run(20); m.world.cost = () => 0.004;
  assert.equal(m.run(60).at(-1)?.ratio, 1);
  const log = machine({ hz: 60, cost: (r) => 0.028 * r * r }).run(1200), c = changes(log);
  assert.ok(c.length <= 12, `${c.length} changes in 20 minutes`);
  c.forEach((f, i) => assert.ok(!i || f.t - c[i - 1].t > 9.9, `two changes near ${f.t} s`));
});

test("hopeless: least sharp first, then it gives up, once; also when a picture takes more than a second", () => {
  for (const cost of [0.066, 0.09, 0.3, 1.5]) for (const hz of [30, 60]) {
    const log = machine({ hz, cost: () => cost }).run(120), end = log.find((f) => f.giveUp);
    assert.equal(gaveUp(log), 1, `${cost} at ${hz}`);
    assert.ok(end && end.t > 12 && end.t < (cost > 1 ? 40 : 20) && log.some((f) => f.ratio === 0.5 && f.t < end.t), `${cost} at ${hz}: after ${end?.t}`);
  }
});

test("one hiccup changes nothing: a stall, or skins that load", () => {
  const m = machine({ hz: 60 });
  m.run(5); m.stall(2); m.run(3); m.stall(30); m.run(3);
  for (let i = 0; i < 12; i++) { m.stall(0.5); m.run(0.7); } // six skins, each in two gulps
  m.run(30);
  assert.ok(m.log.every((f) => f.ratio === 1 && !f.giveUp));
});

for (const [hz, least, most] of [[24, 24, 24], [30, 30, 30], [50, 30, 50], [60, 29.5, 31], [75, 30, 38], [120, 29.5, 31], [144, 30, 37]]) test(`a minute without a change, at ${hz}: about 30 a second, never less when there are 30`, () => {
  const m = machine({ hz, changed: false });
  m.run(5);
  assert.ok(m.run(53).every((f) => !f.skip));
  m.run(8);
  const calm = m.run(20), drawn = calm.filter((f) => !f.skip).length / 20;
  assert.ok(drawn >= least - 0.3 && drawn <= most + 0.3, `${drawn}`);
  m.world.changed = true;
  assert.ok(m.run(30).every((f) => !f.skip), "any change ends it at once");
});

for (const hz of [24, 30]) for (const share of [0.1, 0.2, 0.3]) test(`a display of ${hz} whose frames shake, ${share * 100}% of them: still all of it`, () => {
  for (let seed = 1; seed <= 5; seed++) {
    const p = createPace();
    let n = seed, was = 0;
    const rand = () => (n = (n * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < hz * 300; i++) { // some frames come late, so the wait after each of them is short
      const late = rand() < share ? 0.45 * rand() : 0, f = p.frame((1 + late - was) / hz, true);
      was = late;
      assert.ok(f.ratio === 1 && !f.giveUp, `seed ${seed}: ${f.ratio} after ${Math.round(i / hz)} s`);
    }
  }
});
