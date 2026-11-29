import { test } from "node:test";
import assert from "node:assert/strict";
import { createFighter, press, setBlock, stick, stepFighter, actionable, hurt, blockHit, startMove,
  STAGE_HALF, MAX_GAP, PUSH_W, DASH, HOP, JUMP, BLOCK_STALE_TICKS, KD_TICKS, GETUP_TICKS } from "../fighter.js";
import { MOVES } from "../moves.js";

const mk = (ax = -1, bx = 1, ca = "ringo", cb = "ringo") => [
  createFighter({ id: "a", char: ca, side: "a", x: ax }), createFighter({ id: "b", char: cb, side: "b", x: bx })];
/** step `n` ticks from tick t0 (opp idle); returns the next tick */
function run(a, b, t0, n, each) { let t = t0; for (let i = 0; i < n; i++, t++) { const r = stepFighter(a, b, t); stepFighter(b, a, t); each?.(r, t); } return t; }

test("createFighter sets the R2 fields", () => {
  const [a] = mk(-1, 1, "riot");
  assert.equal(a.hpMax, 1100); assert.equal(a.hpNow, 1100); assert.equal(a.red, 0); assert.equal(a.guard, 100);
  assert.equal(a.lastStand, null); assert.equal(a.ultReq, false); assert.equal(a.shoveReq, false);
  assert.equal(a.facing, 1); assert.equal(a.state, "idle");
});

test("jab fires on press and takes 3+2+4 ticks", () => {
  const [a, b] = mk();
  press(a, "punch", 0, 0, 0);
  assert.equal(stepFighter(a, b, 0).started, "L1");
  const act = [], states = [];
  run(a, b, 1, 9, (r, t) => { if (r.active) act.push(t); states.push(a.state); });
  assert.deepEqual(act, [3, 4]);
  assert.deepEqual(states, [...Array(8).fill("attack"), "idle"]);
  assert.ok(actionable(a));
});

test("L,L,L string advances only within cancelOk; mashing after the ender restarts at L1", () => {
  const [a, b] = mk();
  const fireNext = (t) => { press(a, "punch", 0, 0, t); return stepFighter(a, b, t).started ?? null; };
  let t = 0;
  assert.equal(fireNext(t), "L1");
  // whiffed (connected false): buffered punch restarts at L1
  press(a, "punch", 0, 0, 1);
  const seq = []; t = run(a, b, 1, 10, (r) => { if (r.started) seq.push(r.started); });
  assert.deepEqual(seq, ["L1"]);
  // landed: L1 -> L2 -> L3, then next punch is L1
  const [c, d] = mk();
  const go = (f, g, t0) => { let t = t0, id = null; for (; t < t0 + 30 && !id; t++) { press(f, "punch", 0, 0, t); id = stepFighter(f, g, t).started ?? null; stepFighter(g, f, t); } return [id, t]; }; // mashing
  let id; [id, t] = go(c, d, 0); assert.equal(id, "L1");
  for (const want of ["L2", "L3", "L1"]) {
    c.connected = true; // Task 3 sets this on hit/block
    [id, t] = go(c, d, t); assert.equal(id, want);
  }
  // pressing after the window closed restarts at L1 even when connected
  const [e, g] = mk();
  [id, t] = go(e, g, 0); e.connected = true; t = run(e, g, t, 12); // let it all expire
  [id, t] = go(e, g, t); assert.equal(id, "L1");
});

test("L,L then HEAVY cancels into H on the hit window", () => {
  const [a, b] = mk();
  press(a, "punch", 0, 0, 0); stepFighter(a, b, 0);
  a.connected = true; press(a, "punch", 0, 0, 1);
  let t = 1, id; for (; !id; t++) { id = stepFighter(a, b, t).started; }
  assert.equal(id, "L2");
  a.connected = true;
  // still in startup: cancel not yet open
  press(a, "heavy", 0, 0, t); assert.equal(stepFighter(a, b, t++).started, undefined);
  let r; for (let i = 0; i < 6 && !r?.started; i++, t++) r = stepFighter(a, b, t);
  assert.equal(r.started, "H"); assert.equal(a.move, "H");
  // without a connect there is no cancel
  const [c, d] = mk();
  press(c, "punch", 0, 0, 0); stepFighter(c, d, 0); press(c, "heavy", 0, 0, 1);
  const seen = []; run(c, d, 1, 6, (rr) => seen.push(rr.started)); assert.ok(!seen.includes("H"));
  assert.equal(c.move, "L1");
});

test("buffered press fires on first actionable tick within 8 ticks and is dropped after", () => {
  const [a, b] = mk();
  startMove(a, "H"); // 23 ticks
  press(a, "punch", 0, 0, 1);
  let started; run(a, b, 1, 30, (r, t) => { if (r.started) started = t; });
  assert.equal(started, undefined); assert.equal(a.buf, null);
  const [c, d] = mk();
  startMove(c, "L1"); // actionable on tick 9
  press(c, "punch", 0, 0, 1);
  started = undefined; run(c, d, 1, 12, (r, t) => { if (r.started) started = t; });
  assert.equal(started, 9);
});

test("same-tick presses keep the higher priority regardless of order", () => {
  for (const order of [["punch", "heavy"], ["heavy", "punch"]]) {
    const [a, b] = mk();
    for (const bt of order) press(a, bt, 0, 0, 5);
    assert.equal(stepFighter(a, b, 5).started, "H");
  }
  const [a, b] = mk(); press(a, "special", 0, 0, 5); press(a, "heavy", 0, 0, 5); assert.equal(stepFighter(a, b, 5).started, "SIG_PROJ");
  const [c, d] = mk(); press(c, "heavy", 0, 0, 5); press(c, "punch", 0, 0, 6); assert.equal(stepFighter(c, d, 6).started, "L1"); // later tick wins
});

test("grab: PUNCH while BLOCK held starts GRAB, not L1; ult only raises a flag", () => {
  const [a, b] = mk();
  setBlock(a, true, 0); press(a, "punch", 0, 0, 0);
  assert.equal(stepFighter(a, b, 0).started, "GRAB");
  const [c] = mk(); press(c, "ult", 0, 0, 0); assert.equal(c.ultReq, true); assert.equal(c.buf, null);
});

test("stick direction picks the move (facing-relative)", () => {
  const [a, b] = mk(); press(a, "heavy", 0, 1, 0); assert.equal(stepFighter(a, b, 0).started, "SWEEP");
  const [c, d] = mk(); press(c, "heavy", 0, -1, 0); assert.equal(stepFighter(c, d, 0).started, "UP");
  assert.equal(c.invuln, 6);
  const [e, g] = mk(); press(e, "special", 1, 0, 0); assert.equal(stepFighter(e, g, 0).started, "RUSH");
});

test("double-flick forward dashes 1.5 m in 10 ticks; back-flick hops with invuln ticks 1–4", () => {
  const [a, b] = mk(-2, 2);
  stick(a, 1, 0, 0); stick(a, 0, 0, 1); stick(a, 1, 0, 3);
  stepFighter(a, b, 3); assert.equal(a.state, "dash"); stick(a, 0, 0, 4);
  const x0 = a.x; run(a, b, 4, 10);
  assert.ok(Math.abs(a.x - x0 - DASH.dist) < 1e-9); assert.equal(a.state, "idle");
  // back hop (facing +1, flick left twice)
  const [c, d] = mk(0, 2); const inv = [];
  stick(c, -1, 0, 0); stick(c, 0, 0, 1); stick(c, -1, 0, 2);
  stepFighter(c, d, 2); inv.push(c.invuln > 0); assert.equal(c.state, "hop");
  stick(c, 0, 0, 3); const cx = c.x; run(c, d, 3, 10, () => inv.push(c.invuln > 0));
  assert.deepEqual(inv.slice(0, 6), [true, true, true, true, false, false]);
  assert.ok(Math.abs(cx - c.x - HOP.dist) < 1e-9); assert.equal(c.state, "idle");
  // too slow: no dash
  const [e, g] = mk(-2, 2); stick(e, 1, 0, 0); stick(e, 0, 0, 1); stick(e, 1, 0, 20); stepFighter(e, g, 20); assert.equal(e.state, "walk");
});

test("jump: prejump 3, airborne 16, apex 1.2 m ±0.05, forward jump travels 1.6 m", () => {
  const [a, b] = mk(-2, 2);
  stick(a, 0.5, -1, 0); stepFighter(a, b, 0); stick(a, 0, 0, 1);
  const seq = [a.state]; let apex = 0;
  run(a, b, 1, 25, () => { seq.push(a.state); apex = Math.max(apex, a.y); });
  assert.equal(seq.filter((s) => s === "prejump").length, JUMP.pre);
  assert.equal(seq.filter((s) => s === "air").length, JUMP.air);
  assert.equal(seq.filter((s) => s === "land").length, JUMP.land);
  assert.ok(Math.abs(apex - JUMP.apex) <= 0.05);
  assert.ok(Math.abs(a.x - (-2 + JUMP.dist)) < 1e-9); assert.equal(a.y, 0);
  // straight up: no horizontal travel; stick must come back down before the next jump
  const [c, d] = mk(-2, 2); stick(c, 0, -1, 0); stepFighter(c, d, 0); stick(c, 0, 0, 1); run(c, d, 1, 25); assert.equal(c.x, -2);
});

test("air attacks land into land state; AIR_P in the air", () => {
  const [a, b] = mk(-2, 2); stick(a, 0, -1, 0);
  run(a, b, 0, 8); assert.equal(a.state, "air");
  press(a, "punch", 0, 0, 8); assert.equal(stepFighter(a, b, 8).started, "AIR_P"); assert.equal(a.state, "attack");
  run(a, b, 9, 20); assert.equal(a.y, 0); assert.ok(a.state === "idle");
});

test("pushboxes never overlap and walls clamp at ±4.5", () => {
  const [a, b] = mk(-0.2, 0.2); // starts overlapping
  stick(a, 1, 0, 0);
  run(a, b, 0, 60, () => assert.ok(Math.abs(a.x - b.x) >= PUSH_W - 1e-9));
  const [c, d] = mk(3, 4.4); stick(c, 1, 0, 0); stick(d, 1, 0, 0);
  run(c, d, 0, 120, () => assert.ok(Math.abs(c.x - d.x) >= PUSH_W - 1e-9 && Math.abs(d.x) <= STAGE_HALF));
  assert.equal(d.x, STAGE_HALF);
});

test("MAX_GAP stops walking apart at 5.0 m", () => {
  const [a, b] = mk(-2.5, 2.5); stick(a, -1, 0, 0); stick(b, 1, 0, 0);
  run(a, b, 0, 90); assert.ok(b.x - a.x <= MAX_GAP + 1e-9); assert.ok(b.x - a.x >= MAX_GAP - 1e-9);
});

test("cross-up switches facing only once grounded", () => {
  const [a, b] = mk(-0.6, 0.6); a.facing = 1;
  stick(a, 1, -1, 0);
  const faces = []; run(a, b, 0, 26, () => faces.push([a.state, a.facing, a.x > b.x]));
  const crossed = faces.findIndex((s) => s[2]);
  assert.ok(crossed >= 0, "jumped over"); 
  for (const [s, fc] of faces) if (s === "air") assert.equal(fc, 1);
  assert.equal(a.facing, -1); assert.ok(a.x > b.x);
});

test("stale block: 90 ticks after the last setBlock(true), block is false", () => {
  const [a, b] = mk(); setBlock(a, true, 10);
  stepFighter(a, b, 99); assert.equal(a.block, true);
  stepFighter(a, b, 10 + BLOCK_STALE_TICKS); assert.equal(a.block, false);
  setBlock(a, true, 100); setBlock(a, true, 150); stepFighter(a, b, 200); assert.equal(a.block, true);
  setBlock(a, false, 201); assert.equal(a.block, false);
});

test("no move starts in hitstun/blockstun/knockdown; knockdown lasts 20 then getup 6 with invuln", () => {
  const [a, b] = mk();
  hurt(a, { stun: 10 }); press(a, "punch", 0, 0, 0);
  for (let t = 0; t < 8; t++) { assert.equal(stepFighter(a, b, t).started, undefined); assert.equal(a.state, "hitstun"); }
  blockHit(a, 5); assert.equal(a.state, "blockstun"); assert.equal(stepFighter(a, b, 8).started, undefined);
  const [c, d] = mk(); hurt(c, { knockdown: true });
  const st = [c.state], inv = [];
  for (let t = 0; t < 30; t++) { stepFighter(c, d, t); st.push(c.state); inv.push(c.invuln > 0); }
  assert.equal(st.filter((s) => s === "knockdown").length, KD_TICKS);
  assert.equal(st.filter((s) => s === "getup").length, GETUP_TICKS);
  assert.equal(st.indexOf("idle"), KD_TICKS + GETUP_TICKS);
  const gi = st.indexOf("getup"); assert.ok(inv.slice(gi - 1, gi - 1 + GETUP_TICKS).every(Boolean));
  assert.equal(inv[gi - 1 + GETUP_TICKS], false);
});

test("hurt: launch is airborne hitstun that lands into knockdown; knockback reports the wall", () => {
  const [a, b] = mk(0, 1);
  hurt(a, { launch: true }); assert.ok(a.y > 0);
  let t = 0; while (a.state === "hitstun" && t < 60) { stepFighter(a, b, t++); }
  assert.equal(a.state, "knockdown"); assert.equal(a.y, 0); assert.ok(t > 8 && t < 25);
  const [c] = mk(3.9, 1); c.facing = 1; // pushed back = -x... knockback away from opp (opp at +x -> push -x)
  const r1 = hurt(c, { stun: 5, knockback: 0.9 }); assert.equal(r1.wall, false); assert.ok(Math.abs(c.x - 3.0) < 1e-9);
  const [e] = mk(-4.2, 1); const r2 = hurt(e, { stun: 5, knockback: 0.9 }); assert.equal(r2.wall, true); assert.equal(e.x, -STAGE_HALF);
  const [f] = mk(0, 1); hurt(f, { stun: 3, knockback: 0.5, dir: 1 }); assert.equal(f.x, 0.5);
});

test("shove edge: BLOCK held, in blockstun, stick moves to toward", () => {
  const [a] = mk(); setBlock(a, true, 0); blockHit(a, 8);
  stick(a, 0, 0, 1); assert.equal(a.shoveReq, false);
  stick(a, 1, 0, 2); assert.equal(a.shoveReq, true);
  const [c] = mk(); blockHit(c, 8); stick(c, 1, 0, 1); assert.equal(c.shoveReq, false); // no block held
  const [d] = mk(); setBlock(d, true, 0); stick(d, 1, 0, 1); assert.equal(d.shoveReq, false); // not in blockstun
});

test("walk: toward faster than back, scaled by animal; rush travels 1.8 m", () => {
  const [a, b] = mk(-2, 2, "riot"); stick(a, 1, 0, 0); stepFighter(a, b, 0);
  assert.ok(Math.abs(a.x - (-2 + 1.4 * 0.9 / 30)) < 1e-9);
  const [c, d] = mk(-2, 2, "ringo"); stick(c, -1, 0, 0); stepFighter(c, d, 0);
  assert.ok(Math.abs(c.x - (-2 - 1.1 / 30)) < 1e-9);
  const [e, g] = mk(-3, 3); startMove(e, "RUSH"); run(e, g, 1, 13); assert.ok(Math.abs(e.x - (-3 + 1.8)) < 1e-9);
});

test("tables are untouched by the machine", () => { assert.equal(MOVES.L1.startup, 3); });

test("up flick then HEAVY within prejump → UP, never airborne", () => {
  const [a, b] = mk(-2, 2); let air = false;
  stick(a, 0, -1, 0); stepFighter(a, b, 0); assert.equal(a.state, "prejump");
  press(a, "heavy", 0, -1, 1); assert.equal(stepFighter(a, b, 1).started, "UP");
  run(a, b, 2, 30, () => { if (a.y > 0 || a.state === "air") air = true; });
  assert.equal(air, false); assert.equal(a.state, "idle");
});

test("up flick then SPECIAL within prejump → RISING", () => {
  const [a, b] = mk(-2, 2); stick(a, 0, -1, 0); stepFighter(a, b, 0);
  press(a, "special", 0, 0, 1); assert.equal(stepFighter(a, b, 1).started, "RISING");
});

test("up flick then PUNCH within prejump → jump, then AIR_P when pressed again in the air", () => {
  const [a, b] = mk(-2, 2); stick(a, 0, -1, 0); stepFighter(a, b, 0); stick(a, 0, 0, 1);
  press(a, "punch", 0, 0, 1); assert.equal(stepFighter(a, b, 1).started, undefined); assert.equal(a.state, "prejump");
  const seen = []; run(a, b, 2, 6, (r) => { if (r.started) seen.push(r.started); });
  assert.ok(a.y > 0 || seen.length); assert.ok(a.state === "air" || a.state === "attack");
  press(a, "punch", 0, 0, 8); const r = stepFighter(a, b, 8);
  assert.ok(seen.includes("AIR_P") || r.started === "AIR_P");
});

test("same-tick buffered press beats the up flick: grounded move, no jump", () => {
  const [a, b] = mk(-2, 2); press(a, "heavy", 0, -1, 0); stick(a, 0, -1, 0);
  assert.equal(stepFighter(a, b, 0).started, "UP"); assert.equal(a.jumpReq, null);
  run(a, b, 1, 30, () => assert.equal(a.y, 0));
});

test("prototype-key buttons buffer nothing", () => {
  const [a] = mk(); press(a, "toString", 0, 0, 0); press(a, "constructor", 0, 0, 0); assert.equal(a.buf, null);
});

test("NaN / Infinity stick and press leave the fighter idle", () => {
  const [a, b] = mk(); stick(a, NaN, Infinity, 0); stick(a, NaN, Infinity, 1);
  assert.equal(a.dashReq, null); assert.equal(a.jumpReq, null);
  stepFighter(a, b, 1); assert.equal(a.state, "idle"); assert.equal(a.y, 0);
  press(a, "punch", NaN, NaN, 2); assert.equal(a.buf.dir, "n"); assert.equal(stepFighter(a, b, 2).started, "L1");
});

// ---- R36: strings and cancels start at once inside the window (true combos) ----
import { resolve } from "../hit.js";
/** a mashes `buttons` (one press per tick, in order, then PUNCH), b stands idle (or blocks); the hits as { tick, move, combo, bState } */
function brawl(buttons, { block = false, gap = 0.9 } = {}) {
  const [a, b] = mk(0, gap, "ringo", "ringo"); b.block = block; b.blockAt = 1e9;
  const hits = [], blocks = [], starts = [], bFree = [];
  for (let t = 0; t < 70; t++) {
    const btn = buttons[t] ?? (t < 40 ? "punch" : null);
    if (btn) press(a, btn, 0, 0, t);
    const r = stepFighter(a, b, t); stepFighter(b, a, t);
    if (r.started) starts.push([t, r.started]);
    for (const e of resolve(a, b, t)) { if (e.type === "hit") hits.push({ t, move: e.move, combo: b.combo, bState: b.state }); if (e.type === "block") blocks.push({ t, move: e.move, bState: b.state }); }
    bFree.push(actionable(b));
  }
  return { a, b, hits, blocks, starts, bFree };
}

test("R36: mashing PUNCH into an idle dummy is a true combo: L1, L2, L3 with combo 1, 2, 3 and the dummy never actionable between the hits", () => {
  const r = brawl([]);
  assert.deepEqual(r.hits.slice(0, 3).map((h) => [h.move, h.combo]), [["L1", 1], ["L2", 2], ["L3", 3]]);
  assert.ok(r.hits.slice(0, 3).every((h) => h.bState === "hitstun"));
  const [t1, , t3] = r.hits.map((h) => h.t);
  assert.ok(r.bFree.slice(t1, t3 + 1).every((x) => !x), "stunned from the first hit to the third");
  assert.equal(r.starts[1][1], "L2"); assert.ok(r.starts[1][0] - r.starts[0][0] <= 5, `L2 starts at once: ${JSON.stringify(r.starts)}`);
  assert.ok(r.hits[1].t - r.hits[0].t <= 6, "each next hit lands well inside the previous hitstun (9)");
});

test("R36: L, L then HEAVY is a true combo too (and L, L then SPECIAL cancels the same way)", () => {
  const press2 = (btn, ch = "ringo") => { const [a, b] = mk(0, 0.9, ch, "ringo"); const ids = []; let hits = [], t = 0;
    press(a, "punch", 0, 0, 0);
    for (; t < 40; t++) {
      if (t === 0) press(a, "punch", 0, 0, 0);
      else if (a.move === "L1" && a.connected && ids.length === 1) press(a, "punch", 0, 0, t);
      else if (a.move === "L2" && a.connected && ids.length === 2) press(a, btn, 0, 0, t);
      const r = stepFighter(a, b, t); stepFighter(b, a, t); if (r.started) ids.push(r.started);
      for (const e of resolve(a, b, t)) if (e.type === "hit") hits.push([e.move, b.combo, b.state]);
    }
    return { ids, hits }; };
  const h = press2("heavy"); assert.deepEqual(h.ids.slice(0, 3), ["L1", "L2", "H"]); assert.deepEqual(h.hits.slice(0, 3).map((x) => [x[0], x[1], x[2]]), [["L1", 1, "hitstun"], ["L2", 2, "hitstun"], ["H", 3, "hitstun"]]);
  const s = press2("special", "snaps"); assert.deepEqual(s.ids.slice(0, 3), ["L1", "L2", "SIG_SPIN"]); assert.ok(s.hits.length >= 3 && s.hits[2][1] >= 3, JSON.stringify(s));
});

test("R36: a whiffed L1 does not chain: PUNCH after it restarts at L1", () => {
  const [a, b] = mk(0, 3); // far out of reach
  const ids = []; for (let t = 0; t < 30; t++) { if (t === 0 || t === 5) press(a, "punch", 0, 0, t); const r = stepFighter(a, b, t); stepFighter(b, a, t); if (r.started) ids.push(r.started); resolve(a, b, t); }
  assert.deepEqual(ids, ["L1", "L1"]);
});

test("R36 / R37: a blocked string: the defender stays in blockstun between the hits, and the ender is -11 on block", () => {
  const r = brawl([], { block: true });
  assert.deepEqual(r.blocks.slice(0, 3).map((x) => x.move), ["L1", "L2", "L3"]);
  assert.ok(r.blocks.slice(0, 3).every((x) => x.bState === "blockstun"));
  const t1 = r.blocks[0].t, t3 = r.blocks[2].t;
  assert.ok(r.bFree.slice(t1, t3 + 1).every((x) => !x), "no gap between the blocked hits");
  // after the L3 block the defender is free 11 ticks before the attacker (L3 recovery 10 -> 16, R37; recovery 10 measured -5 here)
  const [a, b] = mk(0, 0.9, "ringo", "ringo"); b.block = true; b.blockAt = 1e9;
  let tFreeB = -1, tFreeA = -1, ender = false;
  for (let t = 0; t < 70; t++) { ender ||= a.move === "L3"; if (!ender) press(a, "punch", 0, 0, t); stepFighter(a, b, t); stepFighter(b, a, t); resolve(a, b, t); if (a.move === "L3" && a.connected) { if (tFreeB < 0 && actionable(b)) tFreeB = t; } if (tFreeB >= 0 && tFreeA < 0 && actionable(a)) tFreeA = t; }
  assert.equal(tFreeA - tFreeB, 11, `defender free ${tFreeA - tFreeB} ticks before the attacker`);
});

test("R37: a blocked L3 is punished: a HEAVY pressed in blockstun fires on the first free tick and hits the attacker in its recovery (a grab does too in reach)", () => {
  for (const [btn, gap, want] of [["heavy", 0.9, "H"], ["punch", 0.5, "GRAB"]]) {
    const [a, b] = mk(0, gap, "ringo", "ringo"); b.block = true; b.blockAt = 1e9;
    let l3 = false, got = null;
    for (let t = 0; t < 80 && !got; t++) {
      if (t < 40 && !l3) press(a, "punch", 0, 0, t);
      if (l3 && b.state === "blockstun") press(b, /** @type {any} */ (btn), 0, 0, t); // BLOCK held + PUNCH = grab
      stepFighter(a, b, t); stepFighter(b, a, t);
      for (const e of resolve(a, b, t)) {
        if (e.type === "block" && e.move === "L3") l3 = true;
        if ((e.type === "hit" || e.type === "grab") && e.by === "b") got = { move: e.move, aMove: a.move, aState: a.state };
        if (e.by === "b" && e.type === "grab") got.aMove = "L3";
      }
    }
    assert.ok(got, `${btn}: the punish landed`);
    assert.equal(got.move, want);
  }
});

test("a cancel into UP / RISING keeps the move's invulnerable window: no extra invulnerable ticks past it", () => {
  /** last mt with invuln > 0 (on the state after the tick) for `btn` + dir "u": fresh, or cancelled out of a connected L1 */
  const lastInv = (btn, cancel) => {
    const [a, b] = mk(0, 0.9, "ringo", "ringo");
    let id = null, last = -1;
    if (!cancel) press(a, btn, 0, -1, 0); else press(a, "punch", 0, 0, 0);
    for (let t = 0; t < 40; t++) {
      if (cancel && !id && a.move === "L1" && a.connected) press(a, btn, 0, -1, t);
      const r = stepFighter(a, b, t); stepFighter(b, a, t); resolve(a, b, t);
      if (r.started && r.started !== "L1") id = r.started;
      if (id && a.move === id && a.invuln > 0) last = a.mt;
    }
    return { id, last };
  };
  for (const [btn, want] of [["heavy", "UP"], ["special", "RISING"]]) {
    const fresh = lastInv(btn, false), cut = lastInv(btn, true);
    assert.equal(fresh.id, want); assert.equal(cut.id, want, `${btn}: cancelled into ${want}`);
    assert.equal(fresh.last, MOVES[want].invuln[1] - 1, `${want}: invulnerable through mt ${MOVES[want].invuln[1] - 1}`);
    assert.equal(cut.last, fresh.last, `${want} out of a cancel: same last invulnerable mt (was CANCEL_HEAD ticks later)`);
  }
});

test("BLOCK + PUNCH in the air is AIR_P (the press is not lost)", () => {
  const [a, b] = mk(-1, 2);
  stick(a, 0, -1, 0);
  let t = run(a, b, 0, 6);
  assert.equal(a.state, "air");
  setBlock(a, true, t); press(a, "punch", 0, 0, t);
  assert.equal(a.buf?.button, "grab");
  assert.equal(stepFighter(a, b, t).started, "AIR_P");
  assert.equal(a.move, "AIR_P");
});
