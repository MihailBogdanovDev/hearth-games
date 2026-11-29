// Podium scene (docs/29 §7): who stands where, the camera arc, the caption.
import { test } from "node:test";
import assert from "node:assert/strict";
import { podiumPlan, podiumShot, STEP_H, podiumCaption } from "../screen/podium3d.js";

const results = [
  { id: "a", pos: 2, name: "AMY", color: "#f00", driver: "dart" }, { id: "b", pos: 1, name: "BEN", color: "#0f0", driver: "snaps" },
  { id: "c", pos: 3, name: "CAT", color: "#00f", driver: "riot" }, { id: "d", pos: 4, name: "DAN", color: "#fff", driver: "snaps" },
];

test("top three by position: 1st in the middle and highest, 2nd left, 3rd right", () => {
  const plan = podiumPlan(results);
  assert.deepEqual(plan.map((p) => p.id), ["b", "a", "c"]);
  const [first, second, third] = plan;
  assert.equal(first.x, 0); assert.ok(second.x < 0 && third.x > 0);
  assert.ok(first.h > second.h && second.h > third.h);
  assert.deepEqual([first.place, second.place, third.place], [1, 2, 3]);
  assert.equal(first.h, STEP_H[0]);
});

test("fewer than three results, bad input and unplaced entries", () => {
  assert.deepEqual(podiumPlan([]), []);
  assert.deepEqual(podiumPlan(/** @type {any} */ (null)), []);
  assert.deepEqual(podiumPlan([results[1]]).map((p) => p.id), ["b"]);
  assert.equal(podiumPlan([{ id: "x", pos: 0 }, ...results]).length, 3, "pos 0 (no place) is skipped");
});

test("camera arcs in front of the podium, never behind it, looking at the steps", () => {
  for (let t = 0; t < 60; t += 0.7) {
    const s = podiumShot(t);
    assert.ok(s.pos.z > 5, `in front at t=${t}: ${s.pos.z}`);
    assert.ok(s.pos.y > 1 && s.fov > 20);
    assert.ok(s.tgt.y > 0 && s.tgt.y < s.pos.y);
  }
  assert.notDeepEqual(podiumShot(0).pos, podiumShot(3).pos, "it moves");
});

test("caption lines: place, name and driver, with the cup tally", () => {
  const c = podiumCaption({ results, tally: { b: 2 } });
  assert.equal(c.length, 3);
  assert.deepEqual([c[0].place, c[0].name, c[0].wins], [1, "BEN", 2]);
  assert.equal(c[1].wins, 0);
});
