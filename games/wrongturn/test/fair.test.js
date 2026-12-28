// @ts-check
// A small run of tools/fair.js: a few seeded races of four, and the three checks on single karts. The full table, with the
// hanging-back and Snaps v Dart shares, needs `node games/wrongturn/tools/fair.js`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { race, equal, hanging, duel, solo, soloChecks } from "../tools/fair.js";
import { TRAP_BOOST } from "../tuning.js";

test("four karts, 12 seeded races with and without one hanging back: all finish, none leaves its road", () => {
  const specs = [equal, (/** @type {number} */ n) => hanging(n), duel].flatMap((make) => [0, 1, 2, 3].map(make));
  for (const spec of specs) {
    const r = race(spec);
    assert.ok(r.finished, `race ${spec.n}, ${spec.chars}, hanger ${spec.hanger}: not everyone finished`);
    assert.ok(r.off <= 0.05, `race ${spec.n}, ${spec.chars}, hanger ${spec.hanger}: ${r.off} m off its road`);
  }
});

test("the two roads are even, a home road saves 0.5 to 0.9 s and being caught costs 1.7 to 2.3 s", () => {
  for (const c of soloChecks(solo())) assert.ok(c.pass, `${c.name}: ${c.value}`);
});

test("the trapper's boost stays in the range the fairness run may tune it in", () => {
  assert.ok(TRAP_BOOST >= 1.5 && TRAP_BOOST <= 3, `TRAP_BOOST ${TRAP_BOOST}`);
});
