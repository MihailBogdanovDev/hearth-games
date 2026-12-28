import { test } from "node:test";
import assert from "node:assert/strict";
import { createFighter, startMove, stepFighter, glide as slide, part, hurt, blockHit, actionable, STAGE_HALF, HIT_W, PUSH_W } from "../fighter.js";
import { MOVES, movesOf } from "../moves.js";
import { CAST } from "../cast.js";
import { resolve, hitbox, hurtbox, regenGuard, applyHit, applyDamage, SCALE, GUARD_MAX, TECH_PUSH, CRUSH_TICKS, ULT_BLOCK_ADV } from "../hit.js";

const mk = (gap = 1.35, ca = "ringo", cb = "ringo") => [
  createFighter({ id: "a", char: ca, side: "a", x: 0 }), createFighter({ id: "b", char: cb, side: "b", x: gap })];
/** put f in the first active tick of move id */
function active(f, id, extra = 0) { startMove(f, id); f.mt = movesOf(f.char)[id].startup + extra; }
const types = (ev) => ev.map((e) => e.type);
const near = (got, want, msg) => assert.ok(Math.abs(got - want) < 1e-9, `${msg ?? ""} got ${got}, want ${want}`);
/** one live sim tick for both, as the server runs it; returns the events */
function step(a, b, t) { slide(a, b); stepFighter(a, b, t); stepFighter(b, a, t); part(a, b); return resolve(a, b, t); }
/** `n` live ticks; returns [tick index (1-based), event] pairs */
function glide(a, b, n) { const out = []; for (let t = 1; t <= n; t++) for (const e of step(a, b, t)) out.push([t, e]); return out; }

test("jab hits in range 0.75 from pushbox edge, misses at 0.8", () => {
  let [a, b] = mk(HIT_W + 0.75);
  active(a, "L1");
  assert.deepEqual(types(resolve(a, b, 10)).slice(0, 1), ["hit"]);
  [a, b] = mk(HIT_W + 0.8);
  active(a, "L1");
  assert.deepEqual(resolve(a, b, 10), []);
  assert.equal(b.hpNow, 1000);
  const hb = hitbox(a); assert.ok(hb.x1 > hb.x0); assert.equal(hitbox(b), null); assert.ok(hurtbox(b).x1 > hurtbox(b).x0);
});

test("reach is scaled by the animal's reach", () => {
  const [a, b] = mk(HIT_W + 0.8, "dart"); // dart reach 1.1 -> 0.825
  active(a, "L1");
  assert.equal(types(resolve(a, b, 10))[0], "hit");
});

test("a hit lowers hpNow, stuns, knocks back away, sets connected, emits hitstop; each move hits once", () => {
  const [a, b] = mk();
  active(a, "L1");
  const ev = resolve(a, b, 10);
  assert.deepEqual([ev[0].type, ev[0].by, ev[0].on, ev[0].move, ev[0].dmg, ev[0].scaled, ev[0].hitstop], ["hit", "a", "b", "L1", 30, 30, 3]);
  assert.equal(b.hpNow, 970); assert.equal(b.state, "hitstun"); assert.equal(b.stun, 9); assert.equal(a.connected, true);
  a.mt++; // second active tick, same move instance
  assert.deepEqual(resolve(a, b, 11), []);
  assert.equal(b.hpNow, 970);
});

test("block stops strikes, costs guard 8/20/100, guard 0 -> guardCrush 30 t", () => {
  for (const [id, cost] of [["L1", 8], ["H", 20]]) {
    const [a, b] = mk(1.2); b.block = true;
    active(a, id);
    const ev = resolve(a, b, 10);
    assert.equal(ev[0].type, "block"); assert.equal(b.hpNow, 1000); assert.equal(b.guard, 100 - cost);
    assert.equal(b.state, "blockstun"); assert.equal(b.stun, MOVES[id].blockstun);
  }
  const [a, b] = mk(1.2); b.block = true; b.guard = 8;
  active(a, "L1");
  const ev = resolve(a, b, 10);
  assert.deepEqual(types(ev), ["block", "guardCrush"]);
  assert.equal(b.state, "crushed"); assert.equal(b.stun, CRUSH_TICKS); assert.equal(b.guard, 0);
});

test("guard regenerates 15/s while not blocking", () => {
  const [, b] = mk(); b.guard = 40;
  regenGuard(b, 1); assert.equal(b.guard, 55);
  b.block = true; regenGuard(b, 1); assert.equal(b.guard, 55);
  b.block = false; regenGuard(b, 10); assert.equal(b.guard, GUARD_MAX);
});

test("damage scaling 100,100,80,70,..., floor 30 %; ULT never scaled", () => {
  assert.deepEqual(SCALE, [1, 1, 0.8]);
  const [a, b] = mk(); const got = [];
  for (let i = 0; i < 10; i++) { b.hpNow = 5000; b.state = "idle"; b.invuln = 0; b.y = 0; b.combo = i; got.push(applyHit(a, b, "H", 1).find((e) => e.type === "hit").scaled); }
  assert.deepEqual(got, [100, 100, 80, 70, 60, 50, 40, 30, 30, 30]);
  b.combo = 7; const u = applyHit(a, b, "ULT", 1).find((e) => e.type === "hit");
  assert.equal(u.scaled, 280);
  assert.equal(b.combo, 8);
  applyDamage(b, 1e6); assert.equal(b.hpNow, 0);
});

test("combo counts on the defender and resets when actionable", () => {
  const [a, b] = mk();
  active(a, "L1"); resolve(a, b, 10); assert.equal(b.combo, 1);
  b.state = "idle"; resolve(a, b, 10); assert.equal(b.combo, 0);
});

test("juggle cap: 4th airborne hit whiffs and the fighter is invuln until landing", () => {
  const [a, b] = mk(1.2);
  hurt(b, { launch: true, dir: 1 }); assert.ok(b.y > 0);
  b.x = 1.2;
  for (let i = 1; i <= 3; i++) {
    b.invuln = 0; b.y = 0.5; active(a, "AIR_P"); b.x = 1.2;
    assert.equal(types(resolve(a, b, 20 + i))[0], "hit", `hit ${i}`);
    assert.equal(b.juggle, i);
  }
  assert.ok(b.invuln > 0);
  const hp = b.hpNow; b.y = 0.5; b.x = 1.2; active(a, "AIR_P");
  assert.deepEqual(resolve(a, b, 30), []); assert.equal(b.hpNow, hp);
  for (let t = 31; t < 60 && b.state !== "knockdown"; t++) stepFighter(b, a, t);
  assert.equal(b.state, "knockdown");
});

test("hitstun decays by 1 per hit from the 6th", () => {
  const [a, b] = mk(); const stuns = [];
  for (let i = 0; i < 8; i++) { b.state = "idle"; b.combo = i; applyHit(a, b, "H", 1); stuns.push(b.stun); b.invuln = 0; }
  assert.deepEqual(stuns, [16, 16, 16, 16, 16, 15, 14, 13]);
});

test("L3 knockback into wall bounces once per combo (+8 stun), second time no bounce", () => {
  const [a, b] = mk(); a.x = STAGE_HALF - 1.2; b.x = STAGE_HALF - 0.4;
  const e1 = applyHit(a, b, "L3", 1);
  assert.ok(!types(e1).includes("wall"), "not before the body gets there");
  const w1 = glide(a, b, 6);
  assert.deepEqual(w1.map(([, e]) => e.type), ["wall"]); assert.equal(b.x, STAGE_HALF);
  b.state = "idle"; b.x = STAGE_HALF - 0.4; b.invuln = 0;
  applyHit(a, b, "L3", 2);
  assert.deepEqual(glide(a, b, 6), []); assert.equal(b.stun, 14 - 6);
  b.state = "idle"; b.combo = 0; resolve(a, b, 5); b.x = STAGE_HALF - 0.4;
  applyHit(a, b, "L3", 3);
  assert.deepEqual(glide(a, b, 6).map(([, e]) => e.type), ["wall"]);
});

test("knockback moves nobody on the hit's tick, then 1.0 m over six ticks", () => {
  const [a, b] = mk(1.2); active(a, "S_FWD"); a.mt = MOVES.S_FWD.startup + MOVES.S_FWD.active - 1;
  assert.equal(types(resolve(a, b, 0))[0], "hit");
  assert.equal(b.x, 1.2); assert.equal(a.x, 0);
  glide(a, b, 6); near(b.x, 2.2);
});

test("a second hit replaces what is left of the glide; a knockdown without knockback ends it", () => {
  const [a, b] = mk(1.2); applyHit(a, b, "S_FWD", 0); glide(a, b, 2); near(b.x, 1.74);
  applyHit(a, b, "L3", 2); glide(a, b, 6); near(b.x, 1.74 + 0.9);
  b.state = "idle"; b.invuln = 0; applyHit(a, b, "S_FWD", 3); glide(a, b, 2);
  const x = b.x; applyHit(a, b, "SWEEP", 4); assert.equal(b.push, null);
  glide(a, b, 6); near(b.x, x);
});

test("the wall event comes on the tick the body arrives, once, with +8 stun once", () => {
  const [a, b] = mk(); a.x = 3; b.x = 4.2;
  applyHit(a, b, "S_FWD", 0);
  const ev = glide(a, b, 3);
  assert.deepEqual(ev.map(([t, e]) => [t, e.type, e.by, e.on, e.move, e.hitstop]), [[1, "wall", "a", "b", "S_FWD", 0]]);
  assert.equal(b.x, STAGE_HALF); assert.equal(b.stun, 14 - 3 + 8);
  applyHit(a, b, "L3", 3); // again, pinned in the corner
  assert.deepEqual(glide(a, b, 6), []); assert.equal(b.stun, 14 - 6, "no second bounce");
});

test("the wall event waits for a body that needs a few ticks, and comes from a body already there on the first", () => {
  const [a, b] = mk(); a.x = 2.6; b.x = 3.8; applyHit(a, b, "S_FWD", 0);
  assert.deepEqual(glide(a, b, 6).map(([t, e]) => [t, e.type]), [[3, "wall"]]);
  const [c, d] = mk(); c.x = 3.3; d.x = STAGE_HALF; applyHit(c, d, "S_FWD", 0);
  assert.deepEqual(glide(c, d, 6).map(([t, e]) => [t, e.type]), [[1, "wall"]]);
});

/** The same exchange from both sides: `a` attacks from the left of one copy, `b` from the right of the other. The two must mirror each other. */
function bothSides(ax, gap, prep, note) {
  const [a, b] = mk(), [c, d] = mk();
  a.x = ax; b.x = ax + gap; d.x = -ax; c.x = -ax - gap; // d attacks c
  a.facing = 1; b.facing = -1; c.facing = 1; d.facing = -1;
  prep(a, b); prep(d, c);
  let hits = 0;
  for (let t = 1; t <= 40; t++) {
    const one = step(a, b, t), two = step(c, d, t);
    hits += one.filter((e) => ["hit", "block", "tech"].includes(e.type)).length;
    near(d.x, -a.x, `${note} tick ${t} attacker`); near(c.x, -b.x, `${note} tick ${t} defender`);
    assert.deepEqual(two.map((e) => e.type), one.map((e) => e.type), note);
  }
  assert.ok(hits > 0, `${note}: nothing landed`);
}

test("no side advantage: a rush, a tech and a blocked hit end mirrored from either side", () => {
  for (const gap of [0.6, 1.0, 1.5, 2.5]) bothSides(-1, gap, (att) => startMove(att, "S_FWD"), `rush ${gap}`);
  bothSides(0, 1.0, (att) => startMove(att, "GRAB"), "tech in the open");
  bothSides(3.4, 1.0, (att) => startMove(att, "GRAB"), "tech at a wall");
  bothSides(0, 1.2, (att, def) => { def.block = true; def.blockAt = 0; startMove(att, "H"); }, "blocked");
});

test("tech in the open: each glides 0.5; at the wall the other gets the missing part", () => {
  const [a, b] = mk(1.0); active(a, "GRAB");
  assert.deepEqual(types(resolve(a, b, 0)), ["tech"]); assert.equal(a.x, 0); assert.equal(b.x, 1.0);
  glide(a, b, 6); near(a.x, -0.5); near(b.x, 1.5);
  const [c, d] = mk(); c.x = 3.4; d.x = 4.4; active(c, "GRAB"); resolve(c, d, 0);
  glide(c, d, 6); near(d.x, STAGE_HALF); near(d.x - c.x, 1.0 + TECH_PUSH);
});

test("grab connects on blocking / blockstun / startup / recovery target; idle target with nothing held techs", () => {
  const prep = {
    blocking: (b) => { b.block = true; },
    blockstun: (b) => { b.block = true; blockHit(b, 6); },
    startup: (b) => { startMove(b, "H"); b.mt = 2; },
    recovery: (b) => { startMove(b, "H"); b.mt = 8 + 3 + 2; },
  };
  for (const [name, f] of Object.entries(prep)) {
    const [a, b] = mk(1.0); f(b); active(a, "GRAB");
    const ev = resolve(a, b, 10);
    assert.equal(ev[0].type, "grab", name); assert.equal(b.hpNow, 1000 - 110, name); assert.equal(b.state, "knockdown", name);
  }
  const [a, b] = mk(1.0); active(a, "GRAB");
  const ev = resolve(a, b, 10);
  assert.deepEqual(types(ev), ["tech"]); assert.equal(b.hpNow, 1000);
  glide(a, b, 6); near(Math.abs(b.x - a.x), 1.0 + TECH_PUSH);
  const [c, d] = mk(1.0); d.dx = 1; active(c, "GRAB"); // walking, holding nothing
  assert.equal(types(resolve(c, d, 10))[0], "tech");
});

test("grab never hits an airborne target", () => {
  const [a, b] = mk(1.0); b.y = 0.5; b.state = "air"; active(a, "GRAB");
  assert.deepEqual(resolve(a, b, 10), []);
});

test("strike active on the grab's active tick beats the grab", () => {
  const [a, b] = mk(1.0); active(a, "GRAB"); active(b, "L1");
  const ev = resolve(a, b, 10);
  assert.equal(ev[0].type, "hit"); assert.equal(ev[0].by, "b"); assert.equal(a.hpNow, 970); assert.equal(b.hpNow, 1000);
});

test("same-tick hits: faster startup wins, equal startup trades", () => {
  let [a, b] = mk(1.0); active(a, "L1"); active(b, "H");
  let ev = resolve(a, b, 10);
  assert.deepEqual(ev.filter((e) => e.type === "hit").map((e) => e.by), ["a"]); assert.equal(a.hpNow, 1000);
  [a, b] = mk(1.0); active(a, "L1"); active(b, "L1");
  ev = resolve(a, b, 10);
  assert.ok(types(ev).includes("trade")); assert.equal(a.hpNow, 970); assert.equal(b.hpNow, 970);
});

test("UP is head-invulnerable ticks 1-6 and beats an AIR_K landing in that window", () => {
  const [a, b] = mk(1.0); a.y = 0.4; a.state = "air"; a.airT = 5;
  startMove(b, "UP");
  for (let mt = 0; mt < 6; mt++) {
    b.mt = mt; if (mt > 0) b.invuln = 6 - mt; // as stepFighter maintains it
    active(a, "AIR_K"); a.y = 0.4;
    assert.deepEqual(resolve(a, b, 10), [], `mt ${mt}`);
  }
  assert.equal(b.hpNow, 1000);
});

test("counter stance reverses a strike for 120, whiffed counter recovers 14", () => {
  const [a, b] = mk(1.0, "ringo", "silk"); startMove(b, "S_OWN"); b.mt = 6; active(a, "H");
  const ev = resolve(a, b, 10);
  assert.equal(ev[0].type, "counter"); assert.equal(ev[0].by, "b"); assert.equal(ev[0].on, "a"); assert.equal(ev[0].dmg, 120);
  assert.equal(a.hpNow, 880); assert.equal(b.hpNow, 950); assert.equal(a.state, "knockdown");
  assert.equal(movesOf("silk").S_OWN.recovery, 14); assert.equal(hitbox(b), null);
});

test("blocked hit pushes attacker back 0.15 (all of it when defender is at the wall)", () => {
  const [a, b] = mk(1.2); b.block = true; active(a, "L1");
  resolve(a, b, 10); assert.equal(a.x, 0); glide(a, b, 2); near(a.x, -0.12); glide(a, b, 1); near(a.x, -0.15); assert.equal(b.x, 1.2); assert.equal(a.push, null);
  const [c, d] = mk(1.2); c.x = STAGE_HALF - 1.2; d.x = STAGE_HALF; d.block = true; active(c, "L1");
  resolve(c, d, 10); glide(c, d, 3); assert.ok(Math.abs(c.x - (STAGE_HALF - 1.35)) < 1e-9); assert.equal(d.x, STAGE_HALF);
});

test("bodies stop PUSH_W apart, wider than the strike box, and every close move of every animal still lands from there", () => {
  assert.ok(PUSH_W > HIT_W);
  for (const char of Object.keys(CAST)) for (const id of ["L1", "L2", "L3", "H", "UP", "SWEEP", "GRAB", "ULT"]) {
    assert.ok(HIT_W + movesOf(char)[id].reach * CAST[char].reach >= PUSH_W + 0.02, `${char} ${id}`);
  }
});

test("ULT on block chips 20 % and crushes guard", () => {
  const [a, b] = mk(1.2); b.block = true; active(a, "ULT");
  const ev = resolve(a, b, 10);
  assert.deepEqual(types(ev), ["block", "guardCrush"]); assert.equal(ev[0].dmg, 56);
  assert.equal(b.hpNow, 1000 - 56); assert.equal(b.guard, 0); assert.equal(b.state, "crushed");
});

test("R41: a blocked ULT leaves the attacker exactly -20 (free ticks), on its first or a later active tick", () => {
  assert.equal(ULT_BLOCK_ADV, -20);
  const at = [];
  for (const gap of [1.2, 3]) { // 3: out of reach until b is put in reach on the ult's 3rd active tick
    const a = createFighter({ id: "a", char: "ringo", side: "a", x: -0.6 }), b = createFighter({ id: "b", char: "ringo", side: "b", x: -0.6 + gap });
    b.block = true; startMove(a, "ULT");
    let blockedAt = -1, aFree = -1, bFree = -1, crush = 0;
    for (let t = 1; t < 80; t++) {
      stepFighter(a, b, t); stepFighter(b, a, t); b.blockAt = t;
      if (blockedAt < 0 && a.mt === MOVES.ULT.startup + 2) b.x = a.x + 1.2; // the far case: b steps into reach on the 3rd active tick
      const ev = resolve(a, b, t);
      if (ev.some((e) => e.type === "block")) { blockedAt = t; crush += ev.filter((e) => e.type === "guardCrush").length; assert.equal(b.guard, 0); assert.equal(b.state, "crushed"); }
      if (blockedAt > 0 && aFree < 0 && actionable(a)) aFree = t;
      if (blockedAt > 0 && bFree < 0 && actionable(b)) bFree = t;
    }
    assert.ok(blockedAt > 0 && crush === 1, `gap ${gap}: blocked once, one guardCrush`);
    assert.equal(bFree - aFree, ULT_BLOCK_ADV, `gap ${gap}: blocked at ${blockedAt}, defender free ${bFree}, attacker free ${aFree}`);
    at.push(blockedAt);
  }
  assert.equal(at[1] - at[0], 2, "the second case blocks two active ticks later");
});

test("spin hits 3 times, every 3 ticks", () => {
  const [a, b] = mk(1.0, "christy"); startMove(a, "S_OWN"); let hits = 0;
  for (let t = 0; t < 30; t++) { stepFighter(a, b, t); const ev = resolve(a, b, t); hits += ev.filter((e) => e.type === "hit").length; b.invuln = 0; }
  assert.equal(hits, 3);
});

test("no hits on a knocked-down or getting-up fighter; dir is away from the attacker", () => {
  const [a, b] = mk(1.0); b.state = "knockdown"; active(a, "H");
  assert.deepEqual(resolve(a, b, 10), []);
  b.state = "getup"; b.invuln = 4; assert.deepEqual(resolve(a, b, 11), []);
  const [c, d] = mk(1.0); d.facing = 1; active(c, "L3"); resolve(c, d, 10); glide(c, d, 6); assert.ok(d.x > 1.0);
});

test("command grab hits a blocking or idle target, never airborne", () => {
  const [a, b] = mk(1.0, "riot"); active(a, "S_OWN");
  assert.equal(types(resolve(a, b, 10))[0], "grab"); assert.equal(b.hpNow, 1000 - 140);
  const [c, d] = mk(1.0, "riot"); d.block = true; active(c, "S_OWN");
  assert.equal(types(resolve(c, d, 10))[0], "grab");
  const [e, f] = mk(1.0, "riot"); f.y = 0.5; f.state = "air"; active(e, "S_OWN");
  assert.deepEqual(resolve(e, f, 10), []);
});

test("moves hit once per instance even when the tick advances without stepping the attacker (hitstop)", () => {
  const [a, b] = mk(1.0); active(a, "L1");
  assert.equal(types(resolve(a, b, 10))[0], "hit");
  b.state = "idle"; b.invuln = 0;
  for (let t = 11; t < 20; t++) assert.deepEqual(resolve(a, b, t), []); // server froze the sim; ticks keep counting
  assert.equal(b.hpNow, 970);
  const [c, d] = mk(1.0, "snaps"); startMove(c, "S_OWN"); let hits = 0, t = 0;
  for (let n = 0; n < 40; n++, t++) {
    if (n % 4 !== 3) stepFighter(c, d, t); // every 4th tick is a hitstop tick: attacker not stepped, tick still advances
    hits += resolve(c, d, t).filter((e) => e.type === "hit").length; d.invuln = 0; d.state = "idle"; d.hpNow = 1000;
  }
  assert.ok(hits <= 3 && hits >= 1, `hits ${hits}`);
});

test("block events carry the raw move damage", () => {
  const [a, b] = mk(1.2); b.block = true; active(a, "H");
  const e = resolve(a, b, 10)[0]; assert.equal(e.raw, 100); assert.equal(e.dmg, 0);
});

test("grabs connect on a counter-stance fighter and on a crushed fighter", () => {
  const [a, b] = mk(1.0, "ringo", "silk"); startMove(b, "S_OWN"); b.mt = 6; active(a, "GRAB");
  assert.equal(types(resolve(a, b, 10))[0], "grab"); assert.equal(b.hpNow, 950 - 110);
  const [c, d] = mk(1.0); blockHit(d, 30); d.state = "crushed"; active(c, "GRAB");
  assert.equal(types(resolve(c, d, 10))[0], "grab"); assert.equal(d.hpNow, 890);
});

test("UP: vulnerable again at mt 6 (boundary), wins when the air kick is still in startup", () => {
  const [a, b] = mk(1.0); a.y = 0.4; startMove(a, "AIR_K"); startMove(b, "UP"); const hpAt = [];
  for (let t = 0; t < 6; t++) { stepFighter(b, a, t); stepFighter(a, b, t); resolve(a, b, t); hpAt.push(b.hpNow); }
  assert.deepEqual(hpAt.slice(0, 5), Array(5).fill(1000)); assert.ok(hpAt[5] < 1000); // after 6 steps: mt 6: both active, equal startup -> trade
  const [c, d] = mk(1.0); c.y = 0.4; startMove(d, "UP"); const h = [];
  for (let t = 0; t < 8; t++) { stepFighter(d, c, t); if (t === 3) startMove(c, "AIR_K"); stepFighter(c, d, t); h.push(types(resolve(c, d, t))); }
  assert.equal(d.hpNow, 1000); assert.equal(c.hpNow, 910); assert.equal(c.state, "hitstun");
});

test("whiffed counter: stance leaves the fighter busy for 4 + 10 + 14 ticks", () => {
  const [a, b] = mk(3.0, "silk"); startMove(a, "S_OWN"); let n = 0;
  while (!actionable(a) || n === 0) { stepFighter(a, b, n); n++; assert.ok(n < 100); }
  assert.equal(n, 28);
});

test("silk's cane: L1 lands where snaps' misses, and its first active tick is 4", () => {
  const gap = HIT_W + 1.0;
  let [a, b] = mk(gap, "snaps");
  active(a, "L1");
  assert.deepEqual(resolve(a, b, 10), []);
  [a, b] = mk(gap, "silk");
  startMove(a, "L1");
  let n = 0;
  while (!hitbox(a) && n < 10) { stepFighter(a, b, ++n); }
  assert.equal(a.mt, 4);
  const ev = resolve(a, b, n);
  assert.deepEqual([ev[0].type, ev[0].move, ev[0].dmg], ["hit", "L1", 25]);
});
