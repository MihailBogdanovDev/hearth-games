// Street Events on the screen side: sounds, the knock-down animation cue, and the court / renderer driven from a state with a stubbed three.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { soundsFor, MAX_VOL } from "../screen/sfx.js";
import { cuesFromStates, SHOTS } from "../screen/anim3d.js";

test("event, meteor and mode events have sounds, all within the volume cap", () => {
  for (const e of [{ t: "event", kind: "blackout", stage: "warn" }, { t: "event", kind: "blackout", stage: "start" }, { t: "event", kind: "meteor", stage: "start" },
    { t: "event", kind: "biggoal", stage: "start" }, { t: "event", kind: "biggoal", stage: "end" }, { t: "meteor", x: 1, y: 1 }, { t: "meteorfall" }, { t: "mode", mode: "street" }]) {
    const v = soundsFor(e);
    assert.ok(v.length > 0, JSON.stringify(e));
    for (const o of v) assert.ok(o.vol <= MAX_VOL && o.dur > 0);
  }
  assert.deepEqual(soundsFor({ t: "event", kind: "meteor", stage: "unknown" }), []);
});

test("a body that goes down plays the blast fall once; the clip sequence fits the sim's 1 s", () => {
  const p = (down) => ({ id: "a", side: "red", x: 100, y: 100, down });
  const st = (down) => ({ ball: { x: 0, y: 0, vx: 0, vy: 0 }, players: [p(down)], keepers: [] });
  assert.deepEqual(cuesFromStates(st(false), st(true)), [{ body: "a", kind: "blast" }]);
  assert.deepEqual(cuesFromStates(st(true), st(true)), []);
  assert.deepEqual(cuesFromStates(st(false), st(false)), []);
  const total = SHOTS.blast.steps(0, 0).reduce((a, s) => a + s.dur, 0);
  assert.ok(total > 0.9 && total < 1.15, `blast lasts ${total} s`);
});
