// Unit tests for FIFA-style control switching (docs/14 §3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SWITCH_MARGIN, SWITCH_COOLDOWN, nearestFree, shouldSwitch, receiverTakeover, nearestHuman } from "../control.js";

const b = (id, x, y, controlledBy = null) => ({ id, x, y, controlledBy });

test("constants match doc 14", () => {
  assert.deepEqual([SWITCH_MARGIN, SWITCH_COOLDOWN], [80, 0.4]);
});

test("nearestFree picks the closest body nobody else controls", () => {
  const bodies = [b("a", 100, 100, "p2"), b("c", 400, 400), b("d", 150, 120)];
  assert.equal(nearestFree(bodies, { x: 100, y: 100 }, new Set(["a"]))?.id, "d");
  assert.equal(nearestFree([b("a", 0, 0, "p2")], { x: 0, y: 0 }, new Set(["a"])), null);
});

test("shouldSwitch: only when clearly closer, off cooldown, and not mid-action", () => {
  assert.equal(shouldSwitch(300, 200, 1, false), true);
  assert.equal(shouldSwitch(300, 221, 1, false), false, "not 80 closer");
  assert.equal(shouldSwitch(300, 200, 0.3, false), false, "cooldown");
  assert.equal(shouldSwitch(300, 200, 1, true), false, "charging / holding / tackling");
});

test("receiverTakeover: a human who passes takes the receiver", () => {
  const humans = new Set(["p1", "p2"]);
  assert.equal(receiverTakeover("p1", b("ai:red:mid", 0, 0), humans), "p1");
  assert.equal(receiverTakeover("ai:red:fwd", b("ai:red:mid", 0, 0), humans), null, "an AI's pass");
  assert.equal(receiverTakeover("p1", b("ai:red:mid", 0, 0, "p2"), humans), null, "never another human's player");
});

test("nearestHuman: the human whose player is nearest takes an AI teammate's ball", () => {
  const humans = [{ id: "p1", x: 500, y: 500 }, { id: "p3", x: 120, y: 100 }];
  assert.equal(nearestHuman({ x: 100, y: 100 }, humans), "p3");
  assert.equal(nearestHuman({ x: 100, y: 100 }, []), null);
});
