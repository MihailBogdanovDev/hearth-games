import { test } from "node:test";
import assert from "node:assert/strict";
import { createFighter, press, setBlock, stick, stepFighter, glide, actionable, part, hurt, blockHit, startMove, startPush, PUSH_CURVE, BLOCK_CURVE,
  STAGE_HALF, MAX_GAP, PUSH_W, SEPARATE, DASH, HOP, JUMP, AIR_UP_TICKS, BLOCK_STALE_TICKS, KD_TICKS, GETUP_TICKS } from "../fighter.js";
import { MOVES, movesOf } from "../moves.js";
import { resolve } from "../hit.js";

const mk = (ax = -1, bx = 1, ca = "ringo", cb = "ringo") => [
  createFighter({ id: "a", char: ca, side: "a", x: ax }), createFighter({ id: "b", char: cb, side: "b", x: bx })];
const near = (got, want, msg) => assert.ok(Math.abs(got - want) < 1e-9, `${msg ?? ""} got ${got}, want ${want}`);
/** step `n` ticks from tick t0 (opp idle); returns the next tick */
function run(a, b, t0, n, each) { let t = t0; for (let i = 0; i < n; i++, t++) { glide(a, b); const r = stepFighter(a, b, t); stepFighter(b, a, t); part(a, b); each?.(r, t); } return t; }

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
  const [a, b] = mk(); press(a, "special", 0, 0, 5); press(a, "heavy", 0, 0, 5); assert.equal(stepFighter(a, b, 5).started, "S_OWN");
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
  const [e, g] = mk(); press(e, "special", 1, 0, 0); assert.equal(stepFighter(e, g, 0).started, "S_FWD");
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
  const [a, b] = mk(-0.4, 0.4); // starts overlapping
  stick(a, 1, 0, 0);
  run(a, b, 0, 60, () => assert.ok(Math.abs(a.x - b.x) >= PUSH_W - 1e-9));
  const [c, d] = mk(3, 4.4); stick(c, 1, 0, 0); stick(d, 1, 0, 0);
  run(c, d, 0, 120, () => assert.ok(Math.abs(c.x - d.x) >= PUSH_W - 1e-9 && Math.abs(d.x) <= STAGE_HALF));
  assert.equal(d.x, STAGE_HALF);
});

/** `a` on the last tick of a jump, coming down at `ax` on `b` standing at `bx`; `m` = -1 the mirror picture; `swap` the lander is side b and is stepped second. */
function landing(ax, bx, m = 1, swap = false) {
  const [p, q] = mk(m * ax, m * bx), f = swap ? q : p, o = swap ? p : q;
  Object.assign(f, { x: m * ax, from: m * (ax - 1), facing: m, state: "air", airT: JUMP.air - 1, y: 0.3, vx: 0 }); Object.assign(o, { x: m * bx, facing: -m });
  const trail = [];
  for (let t = 0; t < 8; t++) {
    const was = [f.x, o.x];
    glide(p, q); stepFighter(p, q, t); stepFighter(q, p, t); part(p, q);
    assert.ok(Math.abs(f.x - was[0]) <= SEPARATE + 1e-9 && Math.abs(o.x - was[1]) <= SEPARATE + 1e-9, `one tick moved ${f.x - was[0]}, ${o.x - was[1]}`);
    assert.ok(Math.abs(f.x) <= STAGE_HALF && Math.abs(o.x) <= STAGE_HALF);
    trail.push([f.x * m, o.x * m]);
  }
  return trail;
}

test("landing on a standing body: the lander leaves over a few ticks, on the same side as before, the other stays", () => {
  assert.equal(SEPARATE, 0.35);
  // [lander, standing, where the lander ends]: on top, either side of the middle, both walls (also from the wall side of a body near it)
  for (const [ax, bx, end] of [[0, 0, -1.1], [0.1, 0, 1.1], [-0.1, 0, -1.1], [4.5, 4.5, 3.4], [4.45, 4.4, 3.3], [4.4, 4.5, 3.4], [4.5, 4.0, 2.9], [-4.5, -4.5, -3.4], [-4.5, -4.0, -2.9]]) {
    const at = `${ax} on ${bx}`, trail = landing(ax, bx);
    for (const [i, [a, b]] of trail.entries()) {
      assert.ok(Math.abs(b - bx) < 1e-9, `${at}: the standing body moved to ${b}`);
      if (i >= Math.ceil(Math.abs(end - ax) / SEPARATE - 1e-9) - 1) assert.ok(Math.abs(a - end) < 1e-9, `${at}: tick ${i + 1} at ${a}, wanted ${end}`);
    }
    assert.ok(Math.ceil(Math.abs(end - ax) / SEPARATE - 1e-9) <= (Math.abs(end - ax) > PUSH_W + 0.1 ? 6 : 4), at); // 4 ticks; 6 when the lander came down between the other and the wall and crosses over
    const dir = Math.sign(end - ax);
    for (let i = 1; i < trail.length; i++) assert.ok((trail[i][0] - trail[i - 1][0]) * dir >= -1e-9, `${at}: turned back`);
    for (const [m, swap] of [[-1, false], [1, true], [-1, true]]) {
      const other = landing(ax, bx, m, swap);
      trail.forEach(([a, b], i) => assert.ok(Math.abs(other[i][0] - a) < 1e-9 && Math.abs(other[i][1] - b) < 1e-9, `${at}: mirror ${m}, swapped ${swap}, tick ${i + 1}`));
    }
  }
});

test("bodies in each other with nobody landing (a launched body came down) each take half; a wall's share goes to the other", () => {
  const [a, b] = mk(-0.1, 0.1);
  part(a, b); assert.ok(Math.abs(a.x - -0.275) < 1e-9 && Math.abs(b.x - 0.275) < 1e-9, `${a.x} ${b.x}`);
  run(a, b, 0, 3); assert.ok(Math.abs(b.x - a.x - PUSH_W) < 1e-9);
  const [c, d] = mk(4.3, 4.5); run(c, d, 0, 4); assert.equal(d.x, STAGE_HALF); assert.ok(Math.abs(c.x - 3.4) < 1e-9);
  const [e, f] = mk(0, 0); run(e, f, 0, 4); assert.ok(Math.abs(e.x + PUSH_W / 2) < 1e-9 && Math.abs(f.x - PUSH_W / 2) < 1e-9);
});

test("while coming apart a fighter cannot walk closer, and can still press", () => {
  const [a, b] = mk(-0.05, 0.05); stick(a, 1, 0, 0); stick(b, -1, 0, 0);
  press(a, "punch", 0, 0, 0);
  glide(a, b); assert.equal(stepFighter(a, b, 0).started, "L1");
  const gap = b.x - a.x; stepFighter(b, a, 0);
  assert.ok(b.x - a.x >= gap - 1e-9, "walking in does not close the gap");
});

/** Both jump on the same tick: P from `px`, Q from `qx`, `pj` / `qj` the stick's sideways part; `seat` = which seat P has. Returns [P.x, Q.x] once they are apart. */
function bothJump(px, qx, pj, qj, seat) {
  const [a, b] = seat === "a" ? mk(px, qx) : mk(qx, px), p = seat === "a" ? a : b, q = seat === "a" ? b : a;
  stick(p, pj, -1, 0); stick(q, qj, -1, 0);
  let t = run(a, b, 0, 1); stick(p, 0, 0, t); stick(q, 0, 0, t);
  let was = [p.x, q.x], landedAt = 0;
  for (; t < 40; t++) {
    run(a, b, t, 1);
    if (!landedAt && p.state === "land") { landedAt = t; assert.equal(q.state, "land", "the same tick"); }
    if (landedAt) assert.ok(Math.abs(p.x - was[0]) <= SEPARATE + 1e-9 && Math.abs(q.x - was[1]) <= SEPARATE + 1e-9, `one tick moved ${p.x - was[0]}, ${q.x - was[1]}`);
    was = [p.x, q.x];
  }
  assert.ok(landedAt && Math.abs(p.x - q.x) >= PUSH_W - 1e-9);
  return [p.x, q.x];
}

test("both land on the same tick: each takes half, the one at the wall stays there, and the seat makes no difference", () => {
  const same = (got, want, at) => assert.ok(Math.abs(got[0] - want[0]) < 1e-9 && Math.abs(got[1] - want[1]) < 1e-9, `${at}: ${got}, wanted ${want}`);
  for (const seat of ["a", "b"]) for (const m of [1, -1]) {
    same(bothJump(m * 4.5, m * 2.4, 0, m, seat), [m * 4.5, m * 3.4], `cornered, seat ${seat}, mirror ${m}`);
    same(bothJump(m * -2.1, m * 2.1, m, -m, seat), [m * -0.55, m * 0.55], `both forward, seat ${seat}, mirror ${m}`);
  }
});

test("a gap one rounding step short of PUSH_W at a wall is no reason to pass through the other", () => {
  const x = 3.4000000000000017;
  const trail = landing(4.5, x);
  assert.ok(trail.every(([a, b]) => a === 4.5 && b === x), `${trail.at(-1)}`);
  const [a, b] = mk(x, 4.5); stick(b, -1, 0, 0); run(a, b, 0, 1);
  assert.ok(b.x > 4.5 - 1e-9, `walking in: ${b.x}`);
  const [c, d] = mk(-x, -4.5); stick(d, 1, 0, 0); run(c, d, 0, 1);
  assert.ok(d.x < -4.5 + 1e-9, `mirrored: ${d.x}`);
});

test("a lander hit on the wall side while crossing out keeps its knockback", () => {
  const [a, b] = mk(4.5, 4.0);
  Object.assign(a, { state: "air", airT: JUMP.air - 1, y: 0.3, facing: -1 });
  run(a, b, 0, 1); assert.ok(Math.abs(a.x - 4.15) < 1e-9, `crossing: ${a.x}`);
  hurt(a, { stun: 20, knockback: 0.5 }); run(a, b, 1, 1);
  assert.ok(a.x > 4.15 + 1e-9, `pushed back: ${a.x}`);
});

test("walking into a standing body stops at the pushbox, as before", () => {
  const [a, b] = mk(-1.2, 0); stick(a, 1, 0, 0); run(a, b, 0, 30);
  assert.equal(b.x, 0); assert.ok(Math.abs(a.x - -PUSH_W) < 1e-9);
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

test("hurt: launch is airborne hitstun that lands into knockdown; knockback glides and stops at the stage edge", () => {
  const [a, b] = mk(0, 1);
  hurt(a, { launch: true }); assert.ok(a.y > 0);
  let t = 0; while (a.state === "hitstun" && t < 60) { glide(a, b); stepFighter(a, b, t++); }
  assert.equal(a.state, "knockdown"); assert.equal(a.y, 0); assert.ok(t > 8 && t < 25);
  const [c] = mk(3.9, 1); c.facing = 1; // pushed back = -x... knockback away from opp (opp at +x -> push -x)
  hurt(c, { stun: 20, knockback: 0.9 }); assert.equal(c.x, 3.9, "nothing moves on the hit");
  run(c, d0(c), 0, 6); assert.ok(Math.abs(c.x - 3.0) < 1e-9);
  const [e] = mk(-4.2, 0); hurt(e, { stun: 20, knockback: 0.9 }); run(e, d0(e), 0, 6); assert.equal(e.x, -STAGE_HALF);
  const [f] = mk(0, 1); hurt(f, { stun: 8, knockback: 0.5, dir: -1 }); run(f, d0(f), 0, 6); assert.ok(Math.abs(f.x + 0.5) < 1e-9);
});

/** a far-off opponent that never gets in the way of `f`'s glide */
const d0 = (f) => createFighter({ id: "far", char: "ringo", side: "b", x: f.x > 0 ? f.x - 3 : f.x + 3 });

test("a push glides over six ticks, fast first, then stops", () => {
  assert.deepEqual(PUSH_CURVE, [0.30, 0.24, 0.18, 0.13, 0.09, 0.06]);
  assert.deepEqual(BLOCK_CURVE, [0.5, 0.3, 0.2]);
  const [a, b] = mk(0, -3);
  startPush(a, 1);
  const xs = []; run(a, b, 0, 7, () => xs.push(Math.round(a.x * 1000) / 1000));
  assert.deepEqual(xs, [0.3, 0.54, 0.72, 0.85, 0.94, 1, 1]);
  assert.equal(a.push, null);
});

test("a glide stops at the pushbox and at MAX_GAP, like walking", () => {
  const [a, b] = mk(-1.5, 0); startPush(a, 1); run(a, b, 0, 6); assert.ok(Math.abs(a.x - -PUSH_W) < 1e-9);
  const [c, d] = mk(-2.5, 2.3); startPush(c, -1); run(c, d, 0, 6); assert.ok(Math.abs(d.x - c.x - MAX_GAP) < 1e-9);
});

test("atWall comes from where the body ended: held back by MAX_GAP short of the edge is no wall", () => {
  const [a, b] = mk(4.3, -0.562); startPush(a, 1); glide(a, b);
  assert.ok(Math.abs(a.x - 4.438) < 1e-9, `${a.x}`); assert.equal(a.atWall, false);
});

test("two glides on one tick do not depend on the order: swapped and mirrored, same result", () => {
  // [x of a, push of a, x of b, push of b]: apart at MAX_GAP, into each other, one following the other, at a wall
  for (const [ax, ad, bx, bd] of [[-2.4, -1, 2.4, 1], [-0.7, 1, 0.7, -1], [-0.8, 1.5, 0.8, 0.15], [3.2, 1, 4.4, 1], [-2.5, -1, 2.3, 0.15]]) {
    const [a, b] = mk(ax, bx), [c, d] = mk(ax, bx), [e, f] = mk(-ax, -bx);
    for (const [p, q] of [[a, ad], [b, bd], [c, ad], [d, bd]]) startPush(p, q);
    startPush(e, -ad); startPush(f, -bd);
    for (let i = 0; i < 6; i++) {
      glide(a, b); glide(d, c); glide(e, f);
      const at = `${[ax, ad, bx, bd]} tick ${i + 1}`;
      assert.deepEqual([c.x, d.x, c.atWall, d.atWall], [a.x, b.x, a.atWall, b.atWall], `swapped, ${at}`);
      assert.ok(Math.abs(e.x + a.x) < 1e-9 && Math.abs(f.x + b.x) < 1e-9, `mirrored, ${at}`);
      assert.ok(b.x - a.x >= PUSH_W - 1e-9 && b.x - a.x <= MAX_GAP + 1e-9, `gap ${b.x - a.x}, ${at}`);
      assert.ok(Math.abs(a.x) <= STAGE_HALF && Math.abs(b.x) <= STAGE_HALF, at);
    }
  }
});

test("a launched body that lands stops gliding", () => {
  const [a, b] = mk(0, 2); hurt(a, { stun: 5, knockback: 1 }); a.y = 0.02;
  run(a, b, 0, 1); assert.equal(a.state, "knockdown"); assert.equal(a.push, null);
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
  const [e, g] = mk(-3, 3); startMove(e, "S_FWD"); run(e, g, 1, 13); assert.ok(Math.abs(e.x - (-3 + 1.8)) < 1e-9);
});

test("tables are untouched by the machine", () => { assert.equal(MOVES.L1.startup, 3); });

test("up flick then HEAVY within prejump → UP, never airborne", () => {
  const [a, b] = mk(-2, 2); let air = false;
  stick(a, 0, -1, 0); stepFighter(a, b, 0); assert.equal(a.state, "prejump");
  press(a, "heavy", 0, -1, 1); assert.equal(stepFighter(a, b, 1).started, "UP");
  run(a, b, 2, 30, () => { if (a.y > 0 || a.state === "air") air = true; });
  assert.equal(air, false); assert.equal(a.state, "idle");
});

test("up flick then SPECIAL within prejump → S_UP", () => {
  const [a, b] = mk(-2, 2); stick(a, 0, -1, 0); stepFighter(a, b, 0);
  press(a, "special", 0, 0, 1); assert.equal(stepFighter(a, b, 1).started, "S_UP");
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
  const s = press2("special", "snaps"); assert.deepEqual(s.ids.slice(0, 3), ["L1", "L2", "S_OWN"]); assert.ok(s.hits.length >= 3 && s.hits[2][1] >= 3, JSON.stringify(s));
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

test("a cancel into UP / S_UP keeps the move's invulnerable window: no extra invulnerable ticks past it", () => {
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
  for (const [btn, want] of [["heavy", "UP"], ["special", "S_UP"]]) {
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

/** a jumps (stick up at tick 0: three ticks of prejump, then the air); steps 1..n-1 done. A press before step 4 is one on the first air tick. */
function jumpTo(n, ax = -2, bx = 2, ca = "ringo") {
  const [a, b] = mk(ax, bx, ca); stick(a, 0, -1, 0); run(a, b, 0, 1); stick(a, 0, 0, 1); run(a, b, 1, n - 1);
  return [a, b];
}

test("SPECIAL in prejump or on air ticks 1, 2, 3 starts S_UP; on air tick 4 nothing starts", () => {
  assert.equal(AIR_UP_TICKS, 3);
  for (let n = 1; n <= 7; n++) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1]]) {
    const [a, b] = jumpTo(n);
    assert.equal(a.state, n <= 3 ? "prejump" : "air", `before step ${n}`);
    press(a, "special", dx, dy, n);
    assert.equal(stepFighter(a, b, n).started, n <= 6 ? "S_UP" : undefined, `step ${n}`);
    if (n === 7) assert.equal(a.state, "air");
  }
});

test("HEAVY on air tick 1 is still the air kick", () => {
  const [a, b] = jumpTo(4); press(a, "heavy", 0, 0, 4);
  assert.equal(stepFighter(a, b, 4).started, "AIR_K");
});

test("S_UP from the air in a corner or beside the opponent: falls evenly to the floor by the first active tick, stays on stage, ends idle", () => {
  for (const c of ["ringo", "silk", "snaps"]) for (const [ax, gap] of [[4.4, 0.61], [-4.4, -0.61], [3.89, -0.61], [0, 0.61], [4.4, 0.3], [-4.4, -0.3], [4.45, -0.02]]) {
    const [a, b] = jumpTo(6, -2, 2, c), label = `${c} x ${ax}, gap ${gap}`;
    a.x = ax; b.x = ax - gap; a.vx = gap > 0 ? -0.1 : 0.1;
    press(a, "special", 0, 0, 6);
    const y0 = a.y; assert.ok(y0 > 0.3, `${label}: he is up, ${y0}`);
    const ys = [], m = movesOf(c).S_UP; let firstActive = -1, k = 0;
    const each = (r) => {
      k++; if (r.active && firstActive < 0) firstActive = k;
      if (k <= m.startup + 1) ys.push(a.y);
      assert.ok(Math.abs(a.x) <= STAGE_HALF + 1e-9 && Math.abs(b.x) <= STAGE_HALF + 1e-9, `${label}: on stage, ${a.x} ${b.x}`);
    };
    run(a, b, 6, m.startup + m.active + m.recovery + 1, each);
    assert.equal(firstActive, m.startup + 1, `${label}: the step of the first active tick`);
    ys.forEach((y, i) => assert.ok(Math.abs(y - y0 * (1 - i / m.startup)) < 1e-9, `${label}: height ${y} on tick ${i}`));
    assert.equal(a.y, 0, label); assert.equal(a.state, "idle", label);
    assert.ok(Math.abs(a.x - b.x) >= PUSH_W - 1e-9, `${label}: apart, ${a.x} ${b.x}`);
    if (Math.abs(gap) > PUSH_W) near(a.x, ax, `${label}: straight down`);
  }
});

test("a hit on the way down ends the drop: he falls like anyone hit in the air", () => {
  const [a, b] = jumpTo(6); press(a, "special", 0, 0, 6); run(a, b, 6, 2);
  hurt(a, { knockdown: true, knockback: 0.5 }); const y = a.y; assert.ok(y > 0);
  run(a, b, 8, 1); assert.ok(a.y > y - 0.2 && a.state === "hitstun");
  run(a, b, 9, 30); assert.equal(a.y, 0); assert.notEqual(a.state, "hitstun");
});

test("landing on a body at a wall: both face the side he will end on, so an attack buffered right after landing does not miss", () => {
  for (const wall of [1, -1]) for (const seat of ["a", "b"]) for (const [button, block] of [["punch", false], ["heavy", false], ["punch", true]]) for (const late of [1, 2]) {
    const [p, q] = mk();
    const [lander, body] = seat === "a" ? [p, q] : [q, p], label = `${seat} ${block ? "grab" : button} at ${late}, wall ${wall}`;
    body.x = 4.0 * wall; lander.x = 4.5 * wall; lander.state = "air"; lander.airT = JUMP.air - 1; lander.y = 0.3; lander.facing = wall;
    const events = [];
    const step = (t) => { glide(p, q); stepFighter(p, q, t); stepFighter(q, p, t); part(p, q); events.push(...resolve(p, q, t)); };
    step(0);
    assert.equal(lander.state, "land", label); assert.equal(lander.aside, -wall, `${label}: he leaves to the open side`);
    if (block) { setBlock(lander, true, 1); setBlock(body, true, 1); } // BLOCK + PUNCH is the grab; a blocker is grabbed
    for (let t = 1; t <= 20; t++) {
      if (t === late) press(lander, button, 0, 0, t);
      step(t);
      if (t === 2) assert.deepEqual([lander.facing, body.facing], [wall, -wall], label);
    }
    const mine = events.filter((e) => e.by === lander.id).map((e) => e.type);
    assert.ok(mine.includes(block ? "grab" : "hit"), `${label}: ${JSON.stringify(mine)}`);
  }
});

test("landing on a body at a wall: the one on the ground hits the lander too", () => {
  for (const wall of [1, -1]) for (const button of ["punch", "heavy"]) {
    const [a, b] = mk(4.5 * wall, 4.0 * wall);
    a.state = "air"; a.airT = JUMP.air - 1; a.y = 0.3;
    const events = [];
    for (let t = 0; t <= 20; t++) { if (t === 1) press(b, button, 0, 0, t); glide(a, b); stepFighter(a, b, t); stepFighter(b, a, t); part(a, b); events.push(...resolve(a, b, t)); }
    assert.ok(events.some((e) => e.by === "b" && e.type === "hit"), `${button}, wall ${wall}: ${JSON.stringify(events)}`);
  }
});

/** both fighters stepped and resolved for `n` ticks from t0; the events */
function fight(a, b, t0, n) { const out = []; run(a, b, t0, n, (_r, t) => out.push(...resolve(a, b, t))); return out; }

test("S_UP started from the air hits the opponent", () => {
  for (const c of ["ringo", "snaps"]) {
    const [a, b] = jumpTo(6, -0.5, 0.5, c);
    press(a, "special", 0, 0, 6);
    const ev = fight(a, b, 6, 20);
    assert.deepEqual(ev.filter((e) => e.type === "hit").map((e) => [e.by, e.on, e.move]), [["a", "b", "S_UP"]], c);
  }
});

test("S_UP pressed by both at once: the same outcome for both", () => {
  for (const c of ["ringo", "snaps"]) {
    const [a, b] = mk(-0.5, 0.5, c, c);
    press(a, "special", 0, -1, 0); press(b, "special", 0, -1, 0);
    const ev = fight(a, b, 0, 60);
    assert.equal(a.hpNow - b.hpNow, 0, c); assert.equal(a.state, b.state, c); near(a.x, -b.x, c);
    for (const by of ["a", "b"]) assert.equal(ev.filter((e) => e.type === "hit" && e.by === by).length, 1, `${c} ${by}`);
  }
});
