import test from "node:test";
import assert from "node:assert/strict";
import { badName, normalizeName } from "../platform/server/names.js";

test("leetspeak and repeats are normalised", () => {
  assert.equal(normalizeName("Sh1t"), "shit");
  assert.equal(normalizeName("f@@@ck"), "fack");
  assert.equal(normalizeName("$h!7"), "shit");
  assert.equal(normalizeName("N 1 3 e"), "nie");
});

test("slurs and profanity are refused however they are dressed up", () => {
  for (const n of ["fuck", "FUCK", "fuuuck", "fvck".replace("v", "u"), "sh1t", "$hit", "b1tch", "xx_f.u.c.k_xx", "n1gg3r", "Hitler", "c0cksucker", "a$$hole", "ass", "D1CK", "assss", "b.o.o.b", "c u n t"])
    assert.equal(badName(n), true, n);
});

test("ordinary names pass, including ones that contain short blocklist letters", () => {
  for (const n of ["Ann", "Bob", "As", "Mia", "Cassie", "Dickens", "Grape", "Raccoon", "Pakistan", "Torpedo", "Spicy", "Assad", "Scunthorpe", "Tito", "Pass", "Analyst", "Sussex", "P1", "Ёлка", "😀", ""])
    assert.equal(badName(n), false, n);
});

test("a whole bad word in a longer name is caught", () => {
  assert.equal(badName("big dick"), true);
  assert.equal(badName("cum_laude"), true);
});
