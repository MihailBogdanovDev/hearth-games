// smooth.js (docs/42 §6): the screen draws positions between the game's 30 states a second; everything else is the newest state's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSmooth, lerpBodies, SNAP_M } from "../screen/smooth.js";

const TICK = 1 / 30;
const st = (x, o = {}, extra = {}) => ({ phase: "match", match: { round: 1 }, fighters: [{ id: "a", x, y: 0, active: true, state: "walk", move: null, mt: 0, freeze: 0, hpPct: 100, ...o }], projectiles: [], ...extra });

test("states every tick with +-8 ms of jitter, drawn 60 times a second: the body glides", () => {
  const s = createSmooth(), jitter = (n) => (((n * 7919) % 17) - 8) / 1000;
  let n = 0, prev = null, same = 0, total = 0, most = 0;
  for (let f = 0; f < 180; f++) {
    const now = 1 + f / 60;
    while (1 + n * TICK + jitter(n) <= now) { s.push(st(n * 0.05), 1 + n * TICK + jitter(n)); n++; }
    const x = s.at(now).fighters[0].x;
    if (prev !== null) { total++; if (Math.abs(x - prev) < 1e-9) same++; most = Math.max(most, Math.abs(x - prev)); }
    prev = x;
  }
  assert.ok(same / total <= 0.05, `stands still in ${same} of ${total}`);
  assert.ok(most <= 0.06, `biggest step ${most}`);
});

test("only the positions are old: state, move, mt, freeze and hpPct come from the newest state", () => {
  const s = createSmooth();
  s.push(st(0), 1); s.push(st(0.1), 1 + TICK); s.push(st(0.2, { state: "attack", move: "H", mt: 4, freeze: 3, hpPct: 60 }), 1 + 2 * TICK);
  const f = s.at(1 + 2 * TICK).fighters[0];
  assert.deepEqual([f.state, f.move, f.mt, f.freeze, f.hpPct], ["attack", "H", 4, 3, 60]);
  assert.ok(f.x > 0 && f.x < 0.2, `x ${f.x} is in between`);
});

test("at() draws the jump height and a projectile in between too", () => {
  const s = createSmooth(), shot = (x) => ({ projectiles: [{ x, y: 0.6, dir: 1, owner: "a" }] });
  for (let i = 0; i < 3; i++) s.push(st(0, { y: i * 0.2 }, shot(i * 0.2)), 1 + i * TICK);
  const d = s.at(1 + 2 * TICK);
  assert.ok(d.fighters[0].y > 0 && d.fighters[0].y < 0.2, `y ${d.fighters[0].y}`);
  assert.ok(d.projectiles[0].x > 0 && d.projectiles[0].x < 0.2, `projectile x ${d.projectiles[0].x}`);
  assert.equal(d.projectiles[0].y, 0.6);
});

test("no in-between across a jump of more than SNAP_M, a new phase, a new round, a tag or a pause", () => {
  assert.equal(SNAP_M, 0.6);
  const cases = { far: st(SNAP_M + 0.11), phase: st(0.1, {}, { phase: "over" }), round: st(0.1, {}, { match: { round: 2 } }), active: st(0.1, { active: false }) };
  for (const [name, next] of Object.entries(cases)) {
    const s = createSmooth(); s.push(st(0), 1); s.push(next, 1 + TICK);
    assert.equal(s.at(1 + TICK + 0.01).fighters[0].x, next.fighters[0].x, name);
  }
  const p = createSmooth(); p.push(st(0), 1); p.push(st(0.1), 1.3);
  assert.equal(p.at(1.3).fighters[0].x, 0.1, "a pause over 0.25 s");
  p.push(st(0.5), 601.3);
  assert.equal(p.at(601.3).fighters[0].x, 0.5, "10 minutes later");
});

test("states that arrive bunched: the body never goes back", () => {
  const s = createSmooth();
  let prev = 0;
  const at = [1, 1.033, 1.066, 1.21, 1.211, 1.212, 1.233, 1.266];
  for (let f = 0, n = 0; f < 24; f++) {
    const now = 1 + f / 60;
    while (n < at.length && at[n] <= now) { s.push(st(n * 0.05), at[n]); n++; }
    const x = s.at(now)?.fighters[0].x ?? 0;
    assert.ok(x >= prev - 1e-9, `frame ${f}: ${prev} -> ${x}`); prev = x;
  }
});

test("lerpBodies: halfway, for bodies and projectiles; a fighter missing before takes its new place; reset empties", () => {
  const shot = (x) => ({ x, y: 0.6, dir: 1, owner: "a" });
  const a = st(0, {}, { projectiles: [shot(1)] }), b = st(0.4, { y: 0.2 }, { projectiles: [shot(1.2)] });
  b.fighters.push({ id: "b", x: 2, y: 0, active: true });
  const m = lerpBodies(a, b, 0.5);
  assert.deepEqual([m.fighters[0].x, m.fighters[0].y, m.fighters[1].x], [0.2, 0.1, 2]);
  assert.ok(Math.abs(m.projectiles[0].x - 1.1) < 1e-9);
  const s = createSmooth(); s.push(a, 1); s.reset(); assert.equal(s.at(2), null);
});
