import { test } from "node:test";
import assert from "node:assert/strict";
import { createFighter } from "../fighter.js";
import { spawn, stepProjectiles } from "../projectile.js";

const mk = () => [createFighter({ id: "a", char: "dart", side: "a", x: -3 }), createFighter({ id: "b", char: "ringo", side: "b", x: 3 })];

test("projectile: one per owner, travels 6 m/s along facing", () => {
  const [a, b] = mk(); const list = [];
  const p = spawn(list, a, 1, "S_OWN"); assert.ok(p); assert.equal(spawn(list, a, 2, "S_OWN"), null); assert.equal(list.length, 1);
  const x0 = p.x; stepProjectiles(list, [a, b], 2);
  assert.ok(Math.abs(p.x - x0 - 0.2) < 1e-9); assert.equal(p.dir, 1); assert.equal(p.owner, "a");
  assert.ok(spawn(list, b, 2, "S_OWN"));
});

test("projectile hits for 70 via the shared path and is consumed", () => {
  const [a, b] = mk(); b.x = -1.5; const list = []; spawn(list, a, 1, "S_OWN");
  let ev = []; for (let t = 2; t < 20 && !ev.length; t++) ev = stepProjectiles(list, [a, b], t);
  assert.equal(ev[0].type, "hit"); assert.equal(ev[0].dmg, 70); assert.equal(ev[0].move, "S_OWN"); assert.equal(ev[0].hitstop, 6);
  assert.equal(b.hpNow, 930); assert.equal(b.state, "hitstun"); assert.equal(list.length, 0);
});

test("blocked projectile = blockstun + guard", () => {
  const [a, b] = mk(); b.x = -1.5; b.block = true; const list = []; spawn(list, a, 1, "S_OWN");
  let ev = []; for (let t = 2; t < 20 && !ev.length; t++) ev = stepProjectiles(list, [a, b], t);
  assert.equal(ev[0].type, "block"); assert.equal(b.state, "blockstun"); assert.equal(b.guard, 80); assert.equal(b.hpNow, 1000);
  assert.equal(list.length, 0);
});

test("projectile leaves the stage and is removed", () => {
  const [a, b] = mk(); a.x = 0; b.x = -4.4; const list = []; spawn(list, a, 1, "S_OWN");
  for (let t = 2; t < 40; t++) stepProjectiles(list, [a, b], t);
  assert.equal(list.length, 0); assert.equal(b.hpNow, 1000);
});

test("projectile flies at 0.6 m: a jumper above 0.75 is cleared, same x on the ground is hit", () => {
  const [a, b] = mk(); b.x = -1.5; b.y = 1.0; b.state = "air"; const list = []; spawn(list, a, 1, "S_OWN");
  for (let t = 2; t < 20; t++) stepProjectiles(list, [a, b], t);
  assert.equal(b.hpNow, 1000);
  const [c, d] = mk(); d.x = -1.5; const l2 = []; spawn(l2, c, 1, "S_OWN");
  let ev = []; for (let t = 2; t < 20 && !ev.length; t++) ev = stepProjectiles(l2, [c, d], t);
  assert.equal(ev[0].type, "hit");
});

test("a blocked projectile neither pushes back nor connects its far-away owner", () => {
  const [a, b] = mk(); a.x = -4; b.x = -1.5; b.block = true; const list = []; spawn(list, a, 1, "S_OWN");
  let ev = []; for (let t = 2; t < 20 && !ev.length; t++) ev = stepProjectiles(list, [a, b], t);
  assert.equal(ev[0].type, "block"); assert.equal(ev[0].raw, 70); assert.equal(a.x, -4); assert.equal(a.connected, false);
});

test("two opposing projectiles cancel each other", () => {
  const [a, b] = mk(); a.x = -0.5; b.x = 0.5; const list = [];
  spawn(list, a, 1, "S_OWN"); spawn(list, b, 1, "S_OWN"); assert.equal(list.length, 2);
  stepProjectiles(list, [a, b], 2);
  assert.equal(list.length, 0); assert.equal(a.hpNow, 900); assert.equal(b.hpNow, 1000);
});

test("projectile passes a knocked-down fighter", () => {
  const [a, b] = mk(); b.x = -1.5; b.state = "knockdown"; const list = []; spawn(list, a, 1, "S_OWN");
  for (let t = 2; t < 12; t++) stepProjectiles(list, [a, b], t);
  assert.equal(b.hpNow, 1000);
});
