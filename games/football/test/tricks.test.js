// Unit tests for the pure street tricks (docs/24 §3): which trick a stick picks, the panna rule, the numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chooseTrick, pannaWorks, pannaBall, pannaFail, rainbowShot, motion, botStick, canTrick,
  DUR, COOLDOWN, CHAIN_WINDOW, STEP_DIST, DRAG_DIST, PANNA_RANGE, STEP_WINDOW,
} from "../tricks.js";

const F = { x: 1, y: 0 }; // facing +x
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("spec numbers: 0.3–0.45 s tricks, 0.6 s cooldown, 0.5 s chain, 60 u step-over, 40 u drag-back, panna ≤ 70 u", () => {
  for (const d of Object.values(DUR)) assert.ok(d >= 0.3 && d <= 0.45, `${d}`);
  assert.deepEqual([COOLDOWN, CHAIN_WINDOW, STEP_DIST, DRAG_DIST, PANNA_RANGE, STEP_WINDOW], [0.6, 0.5, 60, 40, 70, 0.35]);
});

test("neutral stick = juggle", () => {
  assert.equal(chooseTrick({ x: 0, y: 0 }, F, null).kind, "juggle");
  assert.equal(chooseTrick({ x: 0.1, y: -0.1 }, F, null).kind, "juggle");
});

test("left / right of the facing = step-over, with the side", () => {
  const l = chooseTrick({ x: 0, y: -1 }, F, null), r = chooseTrick({ x: 0, y: 1 }, F, null);
  assert.equal(l.kind, "stepover"); assert.equal(r.kind, "stepover");
  assert.notEqual(l.side, r.side);
  assert.equal(chooseTrick({ x: 1, y: 1 }, F, null).kind, "stepover", "a 45° diagonal is a step-over");
});

test("forward = rainbow, back = drag-back", () => {
  assert.equal(chooseTrick({ x: 1, y: 0 }, F, null).kind, "rainbow");
  assert.equal(chooseTrick({ x: 1, y: 0.3 }, F, null).kind, "rainbow");
  assert.equal(chooseTrick({ x: -1, y: 0 }, F, null).kind, "dragback");
});

test("facing is any direction: back is relative", () => {
  assert.equal(chooseTrick({ x: 0, y: 1 }, { x: 0, y: -1 }, null).kind, "dragback");
  assert.equal(chooseTrick({ x: 0, y: -1 }, { x: 0, y: -1 }, null).kind, "rainbow");
});

test("toward a defender ≤ 70 u in front = panna, else the plain move", () => {
  const def = { dx: 60, dy: 0 };
  assert.equal(chooseTrick({ x: 1, y: 0 }, F, def).kind, "panna");
  assert.equal(chooseTrick({ x: 1, y: 0 }, F, { dx: 75, dy: 0 }).kind, "rainbow", "too far");
  assert.equal(chooseTrick({ x: 0, y: 1 }, F, def).kind, "stepover", "stick away from the defender");
  assert.equal(chooseTrick({ x: 1, y: 0 }, F, { dx: -60, dy: 0 }).kind, "rainbow", "a defender behind isn't a panna");
  assert.equal(chooseTrick({ x: 0, y: 0 }, F, def).kind, "juggle", "neutral stick never pannas");
});

test("panna: succeeds on a still or square-on defender within 70 u, shins otherwise", () => {
  assert.ok(pannaWorks({ dx: 60, dy: 0, vx: 0, vy: 0 }), "standing still");
  assert.ok(pannaWorks({ dx: 60, dy: 0, vx: -250, vy: 0, fx: -1, fy: 0 }), "running at you, facing you");
  assert.ok(!pannaWorks({ dx: 60, dy: 0, vx: 0, vy: 250, fx: 0, fy: 1 }), "moving across, side-on");
  assert.ok(!pannaWorks({ dx: 60, dy: 0, vx: 250, vy: 0, fx: 1, fy: 0 }), "running away, back turned");
  assert.ok(!pannaWorks({ dx: 80, dy: 0, vx: 0, vy: 0 }), "too far");
  assert.ok(pannaWorks({ dx: 70, dy: 0, vx: 0, vy: 0 }), "exactly 70 counts");
});

test("pannaBall goes at the defender; pannaFail rebounds back off the shins, scattered by the roll", () => {
  const b = pannaBall({ dx: 0, dy: 50 });
  near(b.vx, 0); assert.ok(b.vy > 300);
  const a = pannaFail({ dx: 60, dy: 0 }, () => 0.5), c = pannaFail({ dx: 60, dy: 0 }, () => 0.99);
  assert.ok(a.vx < 0, "back toward the carrier"); assert.ok(c.vx < 0);
  assert.notEqual(Math.sign(a.vy) || 1, Math.sign(c.vy) || -1);
});

test("rainbowShot: forward, and clears head height (> 80) where the defender stands", () => {
  const s = rainbowShot(F, 60);
  assert.ok(s.vx > 250 && s.vy === 0);
  const t = 60 / s.vx, z = s.vz * t - 0.5 * 1400 * t * t;
  assert.ok(z >= 85, `z at the defender ${z}`);
  assert.ok(rainbowShot(F, null).vz >= 500);
  assert.ok(rainbowShot(F, 1).vz <= 700);
});

test("motion: step-over sidesteps exactly 60 u; drag-back retreats 40 u and turns 180°; panna runs through", () => {
  const so = motion("stepover", F, 1, 0, null), dur = DUR.stepover;
  near(so.vx, 0); near(Math.abs(so.vy) * dur, STEP_DIST); // sideways 60 u, nothing forward from a standstill
  assert.equal(motion("stepover", F, 1, 0, null).vy, -motion("stepover", F, -1, 0, null).vy, "the two sides mirror");
  const db = motion("dragback", F, 0, 100, null);
  near(db.vx * DUR.dragback, -DRAG_DIST); near(db.turn * DUR.dragback, Math.PI);
  const pa = motion("panna", F, 1, 0, { dx: 60, dy: 0 });
  assert.ok(pa.vx * DUR.panna > 60, "ends past the defender");
});

test("canTrick: cooldown and an active trick block it", () => {
  assert.ok(canTrick({ trickCd: 0, trickT: 0 }));
  assert.ok(!canTrick({ trickCd: 0.2, trickT: 0 }));
  assert.ok(!canTrick({ trickCd: 0, trickT: 0.1 }));
});

test("botStick: never neutral; a pure function of the rng", () => {
  const seq = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
  for (const v of [0, 0.3, 0.5, 0.7, 0.99]) {
    const s = botStick(seq([v, v]), F, { dx: 50, dy: 0 });
    assert.ok(Math.hypot(s.x, s.y) > 0.9);
  }
  assert.deepEqual(botStick(seq([0.1, 0.1]), F, { dx: 50, dy: 0 }), botStick(seq([0.1, 0.1]), F, { dx: 50, dy: 0 }));
});
