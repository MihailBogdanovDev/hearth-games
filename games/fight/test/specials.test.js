// Snaps' own specials in the sim (docs/42 §5): what each one catches, the protection after a stun, what his bot reads and lands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFighter, press, setBlock, stepFighter, glide, part, startMove, GRAB_SAFE } from "../fighter.js";
import { resolve } from "../hit.js";
import { movesOf } from "../moves.js";
import { useOf } from "../ai.js";
import { simMatch } from "../server.js";
import { mulberry, CHARS } from "./sim-harness.js";

const mk = (gap = 0.9, ca = "snaps", cb = "ringo") => [createFighter({ id: "a", char: ca, side: "a", x: 0 }), createFighter({ id: "b", char: cb, side: "b", x: gap })];
/** one sim tick of both, as the server orders it */
function step(a, b, t) { glide(a, b); stepFighter(a, b, t); stepFighter(b, a, t); part(a, b); return resolve(a, b, t); }
/** `a` stands in `move` on its first active tick */
function active(a, move) { startMove(a, move); a.mt = movesOf(a.char)[move].startup; }
const caught = (ev) => ev.some((e) => e.type === "grab");

/** punch, punch, then SPECIAL with the stick (dx, dy) as soon as L2 lands; the defender blocks or does nothing once it is free. Did the special hit? */
function afterTwo(dx, dy, move, block) {
  const [a, b] = mk();
  const starts = [], hits = [];
  for (let t = 0; t < 70; t++) {
    if (t === 0 || (a.move === "L1" && a.connected && starts.length === 1)) press(a, "punch", 0, 0, t);
    else if (a.move === "L2" && a.connected && starts.length === 2) press(a, "special", dx, dy, t);
    if (block && hits.length === 2 && b.state === "idle") setBlock(b, true, t);
    const n = a.moveSeq;
    for (const e of step(a, b, t)) if (e.by === "a" && (e.type === "hit" || e.type === "grab")) hits.push(e.move);
    if (a.moveSeq !== n) starts.push(a.move);
  }
  assert.deepEqual(starts, ["L1", "L2", move]);
  assert.deepEqual(hits.slice(0, 2), ["L1", "L2"]);
  return hits.includes(move);
}

test("punch, punch, SPECIAL: TAIL WHIP and GATOR CHOMP hit, DEATH ROLL misses, whether the defender blocks or does nothing when free", () => {
  for (const block of [false, true]) {
    assert.equal(afterTwo(0, 0, "S_OWN", block), true, `own, block ${block}`);
    assert.equal(afterTwo(0, -1, "S_UP", block), true, `up, block ${block}`);
    assert.equal(afterTwo(1, 0, "S_FWD", block), false, `toward, block ${block}`);
  }
});

test("a special that cannot be blocked catches nobody for GRAB_SAFE ticks after a hitstun; the normal grab does", () => {
  assert.equal(GRAB_SAFE, 6);
  /** b is `k` ticks into being free after a hitstun (1 = the tick the stun ends) */
  const freed = (ca, k) => {
    const [a, b] = mk(0.9, ca);
    b.state = "hitstun"; b.stun = 1;
    for (let t = 0; t < k; t++) stepFighter(b, a, t);
    assert.equal(b.state, "idle");
    return [a, b];
  };
  for (const [ca, move] of [["snaps", "S_FWD"], ["riot", "S_OWN"]]) {
    for (let k = 1; k <= GRAB_SAFE + 1; k++) {
      const [a, b] = freed(ca, k); active(a, move);
      assert.equal(caught(resolve(a, b, k)), k > GRAB_SAFE, `${ca}, free tick ${k}`);
    }
    const [a, b] = freed(ca, 1); setBlock(b, true, 1); active(a, move); assert.equal(caught(resolve(a, b, 1)), false, `${ca}: a blocker too`);
  }
  const [a, b] = freed("snaps", 1); a.x = 0.2; setBlock(b, true, 1); active(a, "GRAB");
  assert.equal(caught(resolve(a, b, 1)), true, "BLOCK + PUNCH has no such rule");
});

test("DEATH ROLL catches a standing and a blocking opponent, not one in the air, and loses to a jab", () => {
  for (const block of [false, true]) {
    const [a, b] = mk(0.9); if (block) setBlock(b, true, 0); active(a, "S_FWD");
    assert.equal(caught(resolve(a, b, 0)), true, `block ${block}`);
    assert.equal(b.hpNow, 1000 - 130); assert.equal(b.state, "knockdown"); assert.equal(b.push, null);
  }
  const [c, d] = mk(0.9); d.y = 0.5; d.state = "air"; active(c, "S_FWD"); assert.deepEqual(resolve(c, d, 0), []);
  const [e, f] = mk(0.9); active(e, "S_FWD"); active(f, "L1");
  assert.deepEqual(resolve(e, f, 0).map((x) => [x.type, x.by]), [["hit", "b"]]);
});

test("DEATH ROLL stops where it catches: the rest of the dive is not travelled", () => {
  const [a, b] = mk(1.9); startMove(a, "S_FWD");
  let at = null;
  for (let t = 1; t < 50; t++) {
    const ev = step(a, b, t);
    if (at === null && caught(ev)) { at = a.x; assert.ok(at > 0 && at < 1.4 - 1e-9, `caught on the way, at ${at}`); }
    else if (at !== null) assert.equal(a.x, at, `tick ${t}`);
  }
  assert.ok(at !== null, "it caught");
});

test("TAIL WHIP reaches 1.8 m middle to middle, and only in front", () => {
  for (const [gap, want] of [[1.79, true], [1.81, false]]) {
    const [a, b] = mk(gap); active(a, "S_OWN");
    assert.equal(resolve(a, b, 0).some((e) => e.type === "hit"), want, `${gap}`);
  }
  const [a, b] = mk(-1.2); a.facing = 1; active(a, "S_OWN"); assert.deepEqual(resolve(a, b, 0), []);
});

test("useOf: how far Snaps' specials reach, which are sure after two punches, which cannot be blocked", () => {
  const mv = movesOf("snaps"), use = ["S_OWN", "S_FWD", "S_UP"].map((id) => useOf(mv[id]));
  [1.2, 2.1, 0.8].forEach((v, i) => assert.ok(Math.abs(use[i].max - v) < 1e-9, `${use[i].max}`));
  assert.deepEqual(use.map((u) => u.sure), [true, false, true]);
  assert.deepEqual(use.map((u) => u.grab), [false, true, false]);
  assert.deepEqual(use.map((u) => u.risky), [true, false, true], "what cannot be blocked is never behind on block");
  assert.equal(useOf(mv.L1).risky, false);
});

/** Percent of the hits `char`'s Normal bot lands, by move, over `n` one-round matches against everybody in turn, both seats. */
function shares(char, n) {
  /** @type {Record<string, number>} */ const by = {};
  let total = 0;
  for (let i = 0; i < n; i++) {
    const me = i % 2 ? "B" : "A", other = CHARS[(i >> 1) % CHARS.length];
    const seat = (id) => ({ id, char: id === me ? char : other });
    simMatch(seat("A"), seat("B"), mulberry(i * 7919 + 13), 1, { onEvent: (e) => { if (e.by === me && (e.t === "hit" || e.t === "grab" || e.t === "counter")) { by[e.move] = (by[e.move] || 0) + 1; total++; } } });
  }
  return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, 100 * v / total]));
}

test("Snaps' bot lands his three specials: each at least 4 % of its hits, together at least 25 %", () => {
  const s = shares("snaps", 120), own = ["S_OWN", "S_FWD", "S_UP"].map((id) => s[id] ?? 0);
  assert.ok(own.every((v) => v >= 4) && own[0] + own[1] + own[2] >= 25, JSON.stringify(s));
});
