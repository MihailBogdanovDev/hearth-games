// Neon 3D (docs/26 §2): scene scale and camera framing maths.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COURT_M, FOV, sceneScale, toScene, fromScene, ndc, groundAt, broadcastRig, broadcastShot, pickShot, celebrateShot, behindGoalShot, createRig, stepRig, shotKind,
} from "../screen/cam3d.js";

const dims = { w: 1100, h: 700, goal: 180, depth: 50 };
const AR = 16 / 9;
const inFrame = (n, m = 1) => Math.abs(n.x) <= m && Math.abs(n.y) <= m && n.d > 0;

test("the court is 28 m long whatever the sim's units; the rest follows", () => {
  const s = sceneScale(dims);
  assert.ok(Math.abs(s.L - COURT_M) < 1e-9);
  assert.ok(Math.abs(s.D - 17.8) < 0.05, String(s.D));
  assert.ok(Math.abs(s.goalW - 4.58) < 0.02);
  const big = sceneScale({ w: 1600, h: 1000, goal: 200, depth: 50 });
  assert.ok(Math.abs(big.L - COURT_M) < 1e-9 && big.k < s.k);
});

test("sim points land on the scene: centre at the origin, +x along the court, sim y across it, height up", () => {
  assert.deepEqual(toScene(dims, 550, 350, 0), { x: 0, y: 0, z: 0 });
  const r = toScene(dims, 1100, 700, 90);
  assert.ok(Math.abs(r.x - 14) < 1e-9 && Math.abs(r.z - 8.9) < 0.01 && Math.abs(r.y - 90 * (28 / 1100)) < 1e-9);
  const back = fromScene(dims, r.x, r.z);
  assert.ok(Math.abs(back.x - 1100) < 1e-6 && Math.abs(back.y - 700) < 1e-6);
});

test("projection: the view target is the centre of the frame; points on the right are right", () => {
  const shot = { pos: { x: 0, y: 5, z: 15 }, tgt: { x: 0, y: 1, z: 0 }, fov: 37 };
  const c = ndc(shot, AR, shot.tgt);
  assert.ok(Math.abs(c.x) < 1e-9 && Math.abs(c.y) < 1e-9 && c.d > 0);
  assert.ok(ndc(shot, AR, { x: 3, y: 1, z: 0 }).x > 0);
  assert.ok(ndc(shot, AR, { x: 0, y: 3, z: 0 }).y > 0);
  assert.ok(ndc(shot, AR, { x: 0, y: 1, z: 40 }).d < 0, "behind the camera");
});

test("ground rays invert the projection", () => {
  const shot = broadcastShot(dims, { x: 3, z: 1, vx: 0 });
  for (const p of [{ x: 3, y: 0, z: 2 }, { x: -6, y: 0, z: -4 }, { x: 8, y: 0, z: 5 }]) {
    const n = ndc(shot, AR, p), g = groundAt(shot, AR, n.x, n.y);
    assert.ok(g && Math.abs(g.x - p.x) < 1e-6 && Math.abs(g.z - p.z) < 1e-6);
  }
  assert.equal(groundAt(shot, AR, 0, 1), null, "the top of the frame looks at the sky");
});

test("broadcast: both touchlines at the ball's x are in the frame, the near one just inside, the ball centred", () => {
  const { D } = sceneScale(dims);
  for (const bx of [-9, 0, 9]) {
    const shot = broadcastShot(dims, { x: bx, z: 0, vx: 0 });
    const near = ndc(shot, AR, { x: bx, y: 0, z: D / 2 }), far = ndc(shot, AR, { x: bx, y: 0, z: -D / 2 });
    assert.ok(near.y >= -1 && near.y < -0.8, `near touchline ${near.y}`);
    assert.ok(far.y > -0.2 && far.y < 0.6, `far touchline ${far.y}`);
    assert.ok(Math.abs(ndc(shot, AR, { x: bx, y: 0.2, z: 0 }).x) < 0.2, "the ball is near the middle of the frame");
    assert.equal(shot.fov, FOV);
  }
});

test("broadcast: a deeper court pushes the camera back; a ball at the goal keeps the goal in view", () => {
  const a = broadcastRig({ w: 1100, h: 700, goal: 180, depth: 50 }), b = broadcastRig({ w: 1100, h: 1000, goal: 180, depth: 50 });
  assert.ok(b.back > a.back);
  const L = COURT_M, shot = broadcastShot(dims, { x: -L / 2, z: 0, vx: -8 });
  const gw = sceneScale(dims).goalW / 2;
  for (const z of [-gw, gw]) assert.ok(inFrame(ndc(shot, AR, { x: -L / 2, y: 1, z }), 0.98), "goal post in frame");
  assert.ok(shot.tgt.x >= -(L / 2 - 6) - 1e-9, "the camera does not chase the ball past the clamp");
  const lead = broadcastShot(dims, { x: 0, z: 0, vx: 8 });
  assert.ok(lead.tgt.x > 0 && lead.tgt.x <= 3 + 1e-9, "leads the ball a little, capped");
});

test("pick sways side to side; celebrate is low and close on the scorer; behind-goal sits beyond the line", () => {
  assert.notEqual(pickShot(dims, 0).tgt.x, pickShot(dims, 6).tgt.x);
  const sc = { x: -11, z: 3 }, c = celebrateShot(sc);
  assert.ok(Math.abs(celebrateShot({ x: -16, z: 0 }).tgt.x) <= 11.5, "a scorer in the net is framed from the court");
  assert.ok(c.pos.y < 2.5 && c.fov < FOV);
  assert.ok(Math.abs(ndc(c, AR, { x: sc.x, y: 1.15, z: sc.z }).x) < 0.05, "the scorer is centred");
  assert.ok(ndc(c, AR, { x: sc.x, y: 1.8, z: sc.z }).y < 0.6, "the raised arms fit in the frame");
  const L = COURT_M;
  for (const team of /** @type {const} */ (["red", "blue"])) {
    const dir = team === "red" ? 1 : -1, ball = { x: dir * 12, z: 1 };
    const shot = behindGoalShot(dims, ball, team);
    assert.ok(shot.pos.x * dir > L / 2, `${team}: camera is behind its goal`);
    assert.ok(shot.pos.y < 2);
    assert.ok(inFrame(ndc(shot, AR, { x: ball.x, y: 0.2, z: ball.z }), 0.95), `${team}: the ball is in frame`);
    assert.ok(inFrame(ndc(shot, AR, { x: dir * L / 2, y: 1, z: 0 }), 0.95), `${team}: so is the goal`);
  }
});

test("the rig eases to a shot and snaps on a cut", () => {
  const rig = createRig(), shot = broadcastShot(dims, { x: 5, z: 0, vx: 0 });
  stepRig(rig, shot, 0.1);
  assert.ok(rig.pos.x !== shot.pos.x && Math.abs(rig.tgt.x - shot.tgt.x) < Math.abs(shot.tgt.x - 0));
  for (let i = 0; i < 120; i++) stepRig(rig, shot, 1 / 30);
  assert.ok(Math.abs(rig.pos.z - shot.pos.z) < 0.01 && Math.abs(rig.tgt.x - shot.tgt.x) < 0.01);
  const cut = celebrateShot({ x: 2, z: 0 }); stepRig(rig, cut, 0.016, true);
  for (const a of ["x", "y", "z"]) assert.ok(Math.abs(rig.pos[a] - cut.pos[a]) < 1e-9, a);
  assert.ok(Math.abs(rig.fov - cut.fov) < 1e-9);
  const before = { ...rig.pos }; stepRig(rig, shot, 0); assert.deepEqual(rig.pos, before, "dt 0 doesn't move it");
});

test("which shot a phase gets", () => {
  assert.equal(shotKind("play", null), "broadcast");
  assert.equal(shotKind("golden", null), "broadcast");
  assert.equal(shotKind("pick", null), "pick");
  assert.equal(shotKind("celebrate", null), "celebrate");
  assert.equal(shotKind("replay", { pass: 0 }), "broadcast");
  assert.equal(shotKind("replay", { pass: 1 }), "behind");
});
