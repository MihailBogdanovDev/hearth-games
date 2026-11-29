// cam3d.js: the side-on camera (docs/34 §7): frames both fighters from gap 0.6 to 5.0, follows jumps a little, never leaves CAM_BOUNDS; the scripted ult shot; the KO numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sideCam, ultCam, ndc, FRAME_EDGE, KO, CAM_BOUNDS, DIST, FOV_MIN, FOV_MAX, JUMP_FOLLOW, LOOK_Y, STAGE_HALF, ULT_CAM } from "../screen/cam3d.js";

const inFrame = (shot, aspect, x, y = 0) => [0, 1.0, 2.1].every((h) => {
  const n = ndc(shot, aspect, { x, y: y + h, z: 0 });
  return n.d > 0 && Math.abs(n.x) <= 0.98 && Math.abs(n.y) <= 0.98;
});
const ellipse = (p) => (p.x / CAM_BOUNDS.x) ** 2 + (p.z / CAM_BOUNDS.z) ** 2;

test("sideCam frames both fighters at gap 0.6 and 5.0 (standing and at the top of a jump), anywhere between the walls, across aspects", () => {
  for (const aspect of [16 / 9, 16 / 10, 4 / 3]) for (const gap of [0.6, 1.5, 3, 5.0]) for (const cx of [-(STAGE_HALF - gap / 2), -1, 0, 1.3, STAGE_HALF - gap / 2]) for (const jump of [0, 1.2]) {
    const a = { x: cx - gap / 2, y: jump }, b = { x: cx + gap / 2, y: 0 };
    const s = sideCam(a, b, { aspect });
    assert.ok(inFrame(s, aspect, a.x, a.y), `a: gap ${gap} cx ${cx} jump ${jump} aspect ${aspect.toFixed(2)}`);
    assert.ok(inFrame(s, aspect, b.x, b.y), `b: gap ${gap} cx ${cx} jump ${jump} aspect ${aspect.toFixed(2)}`);
  }
});

test("sideCam: target = midpoint + 0.3 x the higher jump; fixed 7.5 m distance; FOV fits gap + 2 m and is clamped to 28..50 degrees", () => {
  const flat = sideCam({ x: -1, y: 0 }, { x: 1, y: 0 }, {});
  assert.equal(flat.target.x, 0); assert.equal(flat.target.y, LOOK_Y); assert.equal(flat.target.z, 0);
  const up = sideCam({ x: -1, y: 1.2 }, { x: 1, y: 0.4 }, {});
  assert.ok(Math.abs(up.target.y - (LOOK_Y + JUMP_FOLLOW * 1.2)) < 1e-9, "follows the higher jump by 0.3");
  assert.ok(Math.abs(Math.hypot(up.pos.z, up.pos.y - up.target.y) - DIST) < 1e-9, "7.5 m from the target");
  assert.equal(sideCam({ x: -0.3, y: 0 }, { x: 0.3, y: 0 }, {}).fov, FOV_MIN, "a close gap clamps to 28");
  const wide = sideCam({ x: -2.5, y: 0 }, { x: 2.5, y: 0 }, { aspect: 16 / 9 });
  const want = 2 * Math.atan((7 / (16 / 9) / 2) / DIST) * 180 / Math.PI; // gap 5 + 2 m across the frame at 7.5 m
  assert.ok(Math.abs(wide.fov - want) < 0.05 && wide.fov > FOV_MIN && wide.fov <= FOV_MAX, `fov ${wide.fov.toFixed(2)} vs ${want.toFixed(2)}`);
  for (const g of [0.1, 1, 2, 3, 4, 5, 8]) { const f = sideCam({ x: -g / 2, y: 0 }, { x: g / 2, y: 0 }, { aspect: 4 / 3 }).fov; assert.ok(f >= FOV_MIN && f <= FOV_MAX); }
  assert.ok(sideCam({ x: -2.5, y: 0 }, { x: 2.5, y: 0 }, {}).fov > flat.fov, "a wider gap widens the lens (the camera never dollies)");
});

test("a fighter pinned at a wall: the frame does not look out past the wall by more than 1 m, both fighters stay framed; mid-stage the target is the midpoint", () => {
  for (const aspect of [16 / 9, 4 / 3]) for (const gap of [0.6, 1.5, 3]) for (const side of [-1, 1]) {
    const x1 = side * STAGE_HALF, x2 = side * (STAGE_HALF - gap), a = { x: Math.min(x1, x2), y: 0 }, b = { x: Math.max(x1, x2), y: 0 };
    const s = sideCam(a, b, { aspect });
    const n = ndc(s, aspect, { x: side * (STAGE_HALF + FRAME_EDGE), y: 1, z: 0 });
    assert.ok(side * n.x <= 1 + 1e-6, `the wall + ${FRAME_EDGE} m is at the frame edge or beyond (${n.x.toFixed(2)})`);
    assert.ok(inFrame(s, aspect, a.x) && inFrame(s, aspect, b.x), `gap ${gap} side ${side}`);
  }
  assert.ok(Math.abs(sideCam({ x: -0.5, y: 0 }, { x: 0.7, y: 0 }, {}).target.x - 0.1) < 1e-9);
});

test("a zoom-punch narrows the lens toward the loser and the shot still frames him", () => {
  const a = { x: -0.6, y: 0 }, b = { x: 0.6, y: 0 }, base = sideCam(a, b, {}), z = sideCam(a, b, { zoom: 1, at: b });
  assert.ok(z.fov < base.fov && z.target.x > base.target.x);
  assert.ok(sideCam(a, b, { zoom: 0.5, at: b }).fov < base.fov && sideCam(a, b, { zoom: 0.5, at: b }).fov > z.fov, "eased");
  assert.ok(inFrame(z, 16 / 9, b.x));
});

test("camera never leaves CAM_BOUNDS: whole stage grid, jumps, zoom, every aspect, and the ult shot", () => {
  let n = 0;
  for (const aspect of [16 / 9, 4 / 3, 21 / 9]) for (const ax of [-4.5, -3, 0, 2, 4]) for (const bx of [-4, -1, 0.6, 3, 4.5]) for (const jump of [0, 1.2]) for (const zoom of [0, 1]) {
    if (bx - ax < 0.6 - 1e-9 || bx - ax > 5 + 1e-9) continue;
    const s = sideCam({ x: ax, y: jump }, { x: bx, y: 0 }, { aspect, zoom, at: { x: bx, y: 0 } });
    n++;
    assert.ok(ellipse(s.pos) <= 1 + 1e-9, `cam (${s.pos.x.toFixed(2)}, ${s.pos.z.toFixed(2)}) outside`);
    assert.ok(s.pos.y > 0.5 && s.fov >= 18 && s.fov <= FOV_MAX && Number.isFinite(s.fov));
  }
  assert.ok(n > 50, `${n} cases`);
  for (const [att, def] of [[{ x: -4.5 }, { x: -3.9 }], [{ x: 4.5 }, { x: 3.9 }], [{ x: -1 }, { x: 1 }], [{ x: 0 }, { x: -0.6 }]]) for (let t = 0; t <= 2.5; t += 0.05) {
    assert.ok(ellipse(ultCam(t, att, def).pos) <= 1 + 1e-9, `ult cam outside at ${t.toFixed(2)} for ${JSON.stringify([att, def])}`);
  }
});

test("ultCam keyframes: close-up 0-0.6 s on the attacker, orbit 0.6-2.0 s round the pair, impact push 2.0-2.5 s onto the defender; continuous throughout", () => {
  assert.deepEqual([ULT_CAM.close, ULT_CAM.orbit, ULT_CAM.end], [0.6, 2.0, 2.5]);
  const att = { x: -1, y: 0 }, def = { x: 0.2, y: 0 }, at = (t) => ultCam(t, att, def);
  const c0 = at(0), c1 = at(0.6);
  assert.ok(Math.hypot(c0.pos.x - att.x, c0.pos.z) < 3.2 && Math.abs(c0.target.x - att.x) < 0.6, "t = 0: close on the attacker");
  assert.ok(c0.fov >= 34 && c0.pos.z > 2 && c0.pos.z < 3.2);
  // the orbit: the azimuth round the pair's midpoint sweeps more than 60 degrees, one way, while the target stays near the pair
  const mid = (att.x + def.x) / 2, az = (t) => Math.atan2(at(t).pos.x - mid, at(t).pos.z);
  let prev = az(0.6), total = 0;
  for (let t = 0.65; t <= 2.0 + 1e-9; t += 0.05) { const a = az(t), d = a - prev; assert.ok(d > -1e-9, `orbit turns one way at ${t.toFixed(2)}`); total += d; prev = a; }
  assert.ok(total > 1.05, `orbit sweeps ${(total * 57.3).toFixed(0)} degrees`);
  assert.ok(Math.abs(at(1.3).target.x - mid) < 0.6);
  // the push: the target settles on the defender, the lens narrows
  const e = at(2.5);
  assert.ok(Math.abs(e.target.x - def.x) < 1e-9 && e.fov < c1.fov && e.fov <= 26 + 1e-9, "t = 2.5: onto the defender, tighter");
  assert.ok(Math.hypot(e.pos.x - def.x, e.pos.z) < Math.hypot(at(2.0).pos.x - def.x, at(2.0).pos.z), "the push moves in");
  // continuous: no jump bigger than a smooth move at each boundary, and clamped outside 0..2.5
  for (const t of [0.6, 2.0]) { const p = ultCam(t - 1e-4, att, def), q = ultCam(t + 1e-4, att, def); assert.ok(Math.hypot(p.pos.x - q.pos.x, p.pos.y - q.pos.y, p.pos.z - q.pos.z) < 0.01 && Math.abs(p.fov - q.fov) < 0.05, `continuous at ${t}`); }
  assert.deepEqual(ultCam(-1, att, def), ultCam(0, att, def)); assert.deepEqual(ultCam(9, att, def), ultCam(2.5, att, def));
  // mirrored: the attacker on the right
  const m = ultCam(0, { x: 1, y: 0 }, { x: -0.2, y: 0 });
  assert.ok(Math.abs(m.target.x - 1) < 0.6);
});

test("sideCam tolerates junk inputs", () => {
  const s = sideCam({ x: NaN, y: NaN }, { x: Infinity, y: undefined }, { aspect: NaN });
  assert.ok([s.pos.x, s.pos.y, s.pos.z, s.target.x, s.fov].every(Number.isFinite));
});

test("KO = freeze 6 ticks, 0.25x slow-mo, 1.5 s", () => {
  assert.deepEqual(KO, { freezeTicks: 6, slowmo: 0.25, seconds: 1.5 });
});

test("ultCam respects the fighters' height: the shot rides up with a juggled pair and ends aimed at the defender's own height", () => {
  const flat = ultCam(1.2, { x: -1, y: 0 }, { x: 0.2, y: 0 }), up = ultCam(1.2, { x: -1, y: 0 }, { x: 0.2, y: 1.2 });
  assert.ok(up.target.y > flat.target.y + 0.3 && up.pos.y > flat.pos.y + 0.3);
  assert.deepEqual(ultCam(1.2, { x: -1 }, { x: 0.2 }), flat, "no y = on the ground");
  const end = ultCam(2.5, { x: -1, y: 0 }, { x: 0.2, y: 1.2 });
  assert.ok(Math.abs(end.target.y - (1.2 + 1.2)) < 0.05, `aimed at the body in the air: ${end.target.y}`);
  const p = ultCam(2.0 - 1e-4, { x: -1, y: 0 }, { x: 0.2, y: 1.2 }), q = ultCam(2.0 + 1e-4, { x: -1, y: 0 }, { x: 0.2, y: 1.2 });
  assert.ok(Math.abs(p.target.y - q.target.y) < 0.01, "still continuous");
});
