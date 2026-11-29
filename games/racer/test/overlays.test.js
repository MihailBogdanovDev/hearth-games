// 2D overlays: hit flashes follow events (docs/29 §1: no flashes under reduced motion).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFlashes } from "../screen/overlays.js";

test("hit flashes: an unblocked hit flashes that kart's viewport briefly, a blocked one does not, reduced motion never", () => {
  const f = createFlashes();
  f.push({ t: "hit", id: "a", kind: "drone", by: "b" }, 10, false);
  f.push({ t: "hit", id: "c", kind: "drone", by: "b", blocked: true }, 10, false);
  f.push({ t: "hit", id: "d", kind: "oil", by: "b" }, 10, true);
  assert.ok(f.alpha("a", 10.05) > 0.2);
  assert.ok(f.alpha("a", 10.05) > f.alpha("a", 10.3), "fades");
  assert.equal(f.alpha("a", 11), 0);
  assert.equal(f.alpha("c", 10.05), 0);
  assert.equal(f.alpha("d", 10.05), 0);
  f.push(null, 10, false); f.push({ t: "hit" }, 10, false);
});
