import { test } from "node:test";
import assert from "node:assert/strict";
import { NAMES, moveName } from "../names.js";
import { CHARS } from "../cast.js";

test("every character has all four names: short, plain, and each fits its phone line", () => {
  assert.deepEqual(Object.keys(NAMES).sort(), [...CHARS].sort());
  for (const c of CHARS) {
    assert.deepEqual(Object.keys(NAMES[c]).sort(), ["S_FWD", "S_OWN", "S_UP", "ULT"], c);
    for (const [id, n] of Object.entries(NAMES[c])) {
      assert.ok(n.length <= 14 && /^[A-Z -]+$/.test(n), `${c} ${id}: ${n}`);
      for (const line of [`SPECIAL = ${n}`, `UP+SPEC = ${n}`]) assert.ok(line.length <= 24, line);
      assert.equal(moveName(c, id), n);
    }
  }
});

test("moveName: null for a move without a name and for an unknown animal", () => {
  assert.equal(moveName("snaps", "L1"), null); assert.equal(moveName("snaps", "RUSH"), null);
  assert.equal(moveName("nobody", "ULT"), null); assert.equal(moveName("snaps", "constructor"), null);
});

test("Snaps and Silk have their own names", () => {
  assert.deepEqual(NAMES.snaps, { S_OWN: "TAIL WHIP", S_FWD: "DEATH ROLL", S_UP: "GATOR CHOMP", ULT: "SWAMP SPIN" });
  assert.deepEqual(NAMES.silk, { S_OWN: "CANE COUNTER", S_FWD: "CANE LUNGE", S_UP: "BACKFLIP KICK", ULT: "CURTAIN CALL" });
});
