// Neon 3D (docs/27 §3, §7.1): the drawn ball at the carrier's feet — touches, turns, hand-offs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDribble, stepDribble, bandOf, BANDS, TUNE } from "../screen/dribble3d.js";
import { CLIPS, CONTACTS, gaitRate } from "../screen/anim3d.js";

const DUR = { [CLIPS.walk]: 1.33, [CLIPS.dribble]: 1.75, [CLIPS.trot]: 0.83, [CLIPS.jog]: 0.933, [CLIPS.sprint]: 0.667 };
const M_PER_U = 28 / 1100;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** A carrier running straight down +z at `speed` in `clip`, the sim ball towed 34..59 u ahead like ball.js does. Calls `each(i, car, ball, out, d)` per frame. */
function run(clip, speed, secs, { dt = 1 / 60, yawAt = () => 0, owner = () => "a", trick = () => false, each = () => {}, d = createDribble(), z0 = 0 } = {}) {
  const rate = gaitRate(clip, speed), period = DUR[clip] / rate;
  let u = 0, z = z0, t = 0;
  for (let i = 0; t < secs; i++, t += dt) {
    u = (u + dt / period) % 1; z += speed * dt;
    const yaw = yawAt(t), t34 = (34 + Math.max(0, Math.min(1, (speed / M_PER_U - 100) / 140)) * 25) * M_PER_U;
    const sim = { x: Math.sin(yaw) * t34, y: 0.18, z: z + Math.cos(yaw) * t34 };
    const car = { x: 0, z, yaw, speed };
    const out = stepDribble(d, { owner: owner(t), x: car.x, z: car.z, yaw, speed, clip, u, period, sim, trick: trick(t) }, dt);
    each(i, car, sim, out, d, t);
  }
  return d;
}
const ahead = (car, p) => (p.x - car.x) * Math.sin(car.yaw) + (p.z - car.z) * Math.cos(car.yaw);

test("touches fire at the band's contacts: every step close, every 2nd at a jog, every 3rd at a sprint", () => {
  for (const [clip, speed, perCycle] of [[CLIPS.dribble, 2.4, 5], [CLIPS.walk, 1.3, 2], [CLIPS.jog, 5, 1], [CLIPS.sprint, 6.5, 2 / 3]]) {
    const cycles = 12, d = run(clip, speed, cycles * DUR[clip] / gaitRate(clip, speed));
    const n = d.touches / cycles;
    assert.ok(Math.abs(n - perCycle) < 0.35, `${clip}: ${n.toFixed(2)} touches per cycle, want ${perCycle.toFixed(2)}`);
  }
  assert.equal(bandOf(CLIPS.dribble), "close"); assert.equal(bandOf(CLIPS.walk), "close");
  assert.equal(bandOf(CLIPS.jog), "jog"); assert.equal(bandOf(CLIPS.sprint), "sprint");
});

test("the ball stays between R0 and R0 + A ahead of the pelvis, never further than the band's knock from the toe", () => {
  for (const [clip, speed, band] of [[CLIPS.dribble, 2.4, "close"], [CLIPS.jog, 5, "jog"], [CLIPS.sprint, 6.5, "sprint"]]) {
    const cfg = BANDS[band]; let lo = Infinity, hi = -Infinity;
    run(clip, speed, 8, { each: (i, car, sim, out, d, t) => { if (t < 2) return; const r = ahead(car, out); lo = Math.min(lo, r); hi = Math.max(hi, r); } });
    assert.ok(lo > cfg.r0 - 0.06, `${band} lowest ${lo.toFixed(2)}`);
    assert.ok(hi < cfg.r0 + cfg.a + 0.06, `${band} highest ${hi.toFixed(2)}`);
    assert.ok(cfg.a <= { close: 0.15, jog: 0.35, sprint: 0.55 }[band] + 1e-9, "the knock is the max gap from the toe");
    assert.ok(hi > 0.3 && hi < 1.0, "the ball is at the feet, not towed 1.5 m ahead");
  }
});

test("drawn and sim ball are never more than 1.2 m apart while carried", () => {
  for (const [clip, speed] of [[CLIPS.walk, 1.3], [CLIPS.dribble, 2.8], [CLIPS.jog, 4.5], [CLIPS.sprint, 6.5]]) {
    let worst = 0;
    run(clip, speed, 6, { each: (i, car, sim, out) => { worst = Math.max(worst, dist(out, sim)); } });
    assert.ok(worst <= TUNE.maxGap + 1e-9, `${clip}: ${worst.toFixed(2)} m`);
  }
  // even if the sim ball is somewhere odd (a sweep along a wall), the bound holds
  const d = createDribble(), inp = { owner: "a", x: 0, z: 0, yaw: 0, speed: 3, clip: CLIPS.dribble, u: 0.1, period: 1, sim: { x: 5, y: 0.18, z: 5 } };
  for (let i = 0; i < 30; i++) stepDribble(d, inp, 1 / 60);
  const o = stepDribble(d, inp, 1 / 60); assert.ok(dist(o, inp.sim) <= TUNE.maxGap + 1e-9);
});

test("a turn: > 35° of facing in 0.25 s forces a touch on the outside foot, and the ball angle never snaps", () => {
  for (const [dir, deg] of [[1, 90], [-1, 90], [1, 180]]) {
    const d = createDribble(), kinds = []; let prevTheta = 0, worst = 0;
    const yawAt = (t) => (t < 1 ? 0 : t < 1.2 ? dir * (deg * Math.PI / 180) * ((t - 1) / 0.2) : dir * deg * Math.PI / 180);
    run(CLIPS.jog, 5, 2.5, { d, yawAt, each: (i, car, sim, out, dd, t) => {
      if (dd.lastTouch && dd.lastTouch.kind === "turn" && !kinds.length) kinds.push({ t, s: dd.ts, a: dd.ta, r0: dd.tr0 });
      else if (kinds.length && t < kinds[0].t + 0.4) kinds[0].r0 = Math.min(kinds[0].r0, dd.tr0);
      let dth = dd.theta - prevTheta; dth = Math.atan2(Math.sin(dth), Math.cos(dth));
      const diff = Math.abs(Math.atan2(Math.sin(yawAt(t) - prevTheta), Math.cos(yawAt(t) - prevTheta)));
      prevTheta = dd.theta;
      worst = Math.max(worst, Math.abs(dth) - diff * Math.min(1, TUNE.angle / 60) - 1e-6);
    } });
    assert.equal(kinds.length, 1, `${dir * deg}: a turn touch fired`);
    assert.ok(kinds[0].t >= 1 && kinds[0].t < 1.25);
    assert.ok(Math.sign(kinds[0].s) === dir, "the outside of the turn: a left turn (yaw up) puts the ball on the right");
    assert.equal(kinds[0].a, 0.10);
    if (deg > 120) assert.equal(kinds[0].r0, 0.25, "a reversal drags the ball back");
    assert.ok(worst <= 0, `the angle eased (${worst})`);
  }
  const d = run(CLIPS.jog, 5, 2, { yawAt: (t) => 0.2 * Math.sin(t * 3) });
  assert.equal(d.lastTouch && d.lastTouch.kind === "turn", false, "gentle weaving is not a turn touch");
});

test("capture blends into the model in 0.15 s; the frames never jump", () => {
  let prev = null, worst = 0;
  const d = createDribble();
  // the ball lies 1 m away, then the carrier gets it
  run(CLIPS.dribble, 2.4, 1.5, { d, owner: (t) => (t < 0.5 ? null : "a"), each: (i, car, sim, out, dd, t) => { if (prev) worst = Math.max(worst, dist(out, prev)); prev = out; if (t > 0.5 + TUNE.capture + 0.02) assert.ok(dist(out, car) < 1.0, "on the model by now"); } });
  assert.ok(worst < 0.3, `biggest frame jump ${worst.toFixed(3)} m`);
  assert.equal(d.owner, "a");
});

test("release: the offset to the sim ball is under 2 cm after 0.2 s", () => {
  const d = createDribble(); let o2 = null;
  run(CLIPS.jog, 5, 3, { d, owner: (t) => (t < 1.5 ? "a" : null), each: (i, car, sim, out, dd, t) => { if (t > 1.5 + 0.2) o2 = Math.max(o2 ?? 0, dist(out, sim)); } });
  assert.ok(o2 < 0.02, `${o2}`);
});

test("owner flips mid-cycle (a tackle won): the ball goes foot to foot with no jump over 0.3 m", () => {
  const d = createDribble(); let prev = null, worst = 0;
  const base = { x: 0, z: 0, yaw: 0, speed: 5, clip: CLIPS.jog, period: 0.9, sim: { x: 0, y: 0.18, z: 1.2 } };
  let u = 0;
  for (let i = 0; i < 240; i++) {
    u = (u + 1 / 54) % 1;
    const second = i >= 100; // from frame 100 the other body carries it, 0.8 m to the side
    const out = stepDribble(d, { ...base, owner: second ? "b" : "a", x: second ? 0.8 : 0, z: i * 0.08, u, sim: { x: second ? 0.8 : 0, y: 0.18, z: i * 0.08 + 1.2 } }, 1 / 60);
    if (prev) worst = Math.max(worst, dist(out, prev)); prev = out;
  }
  assert.ok(worst < 0.3, `${worst.toFixed(3)} m`);
});

test("a trick keeps the sim ball; standing still rests the ball at the feet; junk input stays finite", () => {
  const d = createDribble(); let last;
  run(CLIPS.dribble, 2.4, 2, { d, trick: (t) => t > 1, each: (i, car, sim, out, dd, t) => { last = { out, sim }; } });
  assert.ok(dist(last.out, last.sim) < 0.02, "the sim ball while a trick plays");
  const s = createDribble(); let o;
  for (let i = 0; i < 90; i++) o = stepDribble(s, { owner: "a", x: 1, z: 2, yaw: 0, speed: 0, clip: CLIPS.idle, u: 0, period: 1, sim: { x: 1, y: 0.18, z: 3 } }, 1 / 60);
  assert.ok(Math.abs(o.z - 2 - TUNE.idleR) < 0.03 && Math.abs(o.x - 1 + TUNE.idleS) < 0.03, "at the feet, a little to the right");
  for (const bad of [NaN, Infinity, -1, undefined]) {
    const r = stepDribble(createDribble(), { owner: "a", x: 0, z: 0, yaw: bad ?? 0, speed: bad ?? 0, clip: CLIPS.jog, u: bad ?? 0, period: bad ?? 1, sim: { x: 0, y: 0.18, z: 1 } }, bad ?? 0.016);
    assert.ok(Number.isFinite(r.x) && Number.isFinite(r.z), String(bad));
  }
});

// ---------- round 4: the ball follows the boots ----------

test("with the boots known the ball is knocked on by them: kisses the tip (median gap about its radius), never sinks into a boot, within 0.2 m most of the time", () => {
  const R = 0.18, d = createDribble(), gaps = [], mins = [];
  let z = 0;
  for (const speed of [1.4, 2.6, 4.5, 6.5]) {
    const period = 0.93 * 5.8 / Math.max(2, speed * 1.3), dt = 1 / 60;
    for (let t = 0; t < 5; t += dt) {
      z += speed * dt;
      const ph = (2 * Math.PI * t) / period, tip = (side) => { const a = ph + (side === "L" ? 0 : Math.PI); return { r: 0.45 + Math.min(0.6, speed * 0.1) * Math.sin(a), s: side === "L" ? -0.1 : 0.1, y: 0.03 + 0.2 * Math.max(0, Math.cos(a)) }; };
      const toes = { L: tip("L"), R: tip("R") };
      const sim = { x: 0, y: R, z: z + 1 };
      const out = stepDribble(d, { owner: "a", x: 0, z, yaw: 0, speed, clip: speed < 3 ? CLIPS.dribble : speed < 5.5 ? CLIPS.jog : CLIPS.sprint, u: (t / period) % 1, period, sim, R, toes }, dt);
      if (t < 1) continue;
      const g = Math.min(...["L", "R"].map((f) => Math.hypot(out.x - (-toes[f].s), out.y - toes[f].y, out.z - (z + toes[f].r))));
      gaps.push(g); mins.push(g - R);
    }
  }
  gaps.sort((a, b) => a - b); const med = gaps[gaps.length >> 1], within = gaps.filter((g) => g <= 0.2).length / gaps.length;
  assert.ok(med <= 0.2, `median tip gap ${med.toFixed(3)}`);
  assert.ok(within >= 0.6, `${(100 * within).toFixed(0)}% within 0.2 m`);
  assert.ok(Math.min(...mins) > -0.03, `deepest overlap with a boot tip ${Math.min(...mins).toFixed(3)} m`);
});

test("the boot-following ball only moves back with the body overtaking it, never jumps, and stays within the sim bound", () => {
  const R = 0.18, d = createDribble(); let prev = null, worst = 0, z = 0;
  for (let t = 0, dt = 1 / 60; t < 4; t += dt) {
    z += 4.5 * dt; const a = (2 * Math.PI * t) / 0.5;
    const toes = { L: { r: 0.45 + 0.5 * Math.sin(a), s: -0.1, y: 0.05 + 0.2 * Math.max(0, Math.cos(a)) }, R: { r: 0.45 - 0.5 * Math.sin(a), s: 0.1, y: 0.05 + 0.2 * Math.max(0, -Math.cos(a)) } };
    const out = stepDribble(d, { owner: "a", x: 0, z, yaw: 0, speed: 4.5, clip: CLIPS.jog, u: (t / 0.5) % 1, period: 0.5, sim: { x: 0, y: R, z: z + 1.2 }, R, toes }, dt);
    if (prev && t > 0.5) worst = Math.max(worst, Math.hypot(out.x - prev.x, out.z - prev.z));
    assert.ok(Math.hypot(out.x, out.z - (z + 1.2)) <= TUNE.maxGap + 1e-9);
    prev = out;
  }
  assert.ok(worst < 0.3, `largest one-frame move ${worst.toFixed(3)} m (60 fps)`);
});
