// replay.js (docs/34 §7): the KO replay: freeze 6 ticks, then 0.25x slow-mo for 1.5 s out of the 4 s ring buffer, with a zoom-punch; reduced motion: one plain pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createReplay, WINDOW, BUFFER_SECONDS } from "../screen/replay.js";
import { KO } from "../screen/cam3d.js";

const fill = (r, n = 60) => { for (let i = 0; i <= n; i++) r.push(i / 30, { n: i }); };

test("the KO replay: freeze 6 ticks, then one 0.25x pass of the last moment lasting 1.5 s, then live again", () => {
  const r = createReplay();
  fill(r); r.event({ t: "ko" });
  assert.equal(r.step(1 / 60), null, "nothing runs before start()");
  r.start();
  const first = r.step(1 / 60);
  assert.equal(first.ko.stage, "freeze"); assert.equal(first.animDt, 0); assert.equal(first.state.n, 60);
  let t = 1 / 60, minState = 1e9, maxAnim = 0, zoomMax = 0, snaps = 0, stages = new Set();
  for (let n = 0; n < 2000; n++) {
    const s = r.step(1 / 60); t += 1 / 60;
    if (!s) break;
    stages.add(s.ko.stage); zoomMax = Math.max(zoomMax, s.zoom);
    if (s.ko.stage === "replay") { minState = Math.min(minState, s.state.n); maxAnim = Math.max(maxAnim, s.animDt); if (s.snap) snaps++; }
  }
  assert.deepEqual([...stages], ["freeze", "replay"]);
  assert.ok(Math.abs(t - (KO.freezeTicks / 30 + KO.seconds)) < 0.05, `took ${t.toFixed(2)} s`);
  assert.ok(Math.abs(WINDOW.before + WINDOW.after - KO.seconds * KO.slowmo) < 1e-9, "the window is 1.5 s at 0.25x");
  assert.ok(maxAnim <= (1 / 60) * KO.slowmo + 1e-9, "animation at 0.25x");
  assert.equal(snaps, 1, "the cut back into the window snaps the actors once");
  assert.ok(minState >= 60 - 30 * (WINDOW.before + 0.1) - 1 && minState < 60, "replays the last moment");
  assert.ok(zoomMax > 0.9, "the zoom-punch builds up");
  assert.equal(r.active, false);
  assert.ok(r.length <= BUFFER_SECONDS * 30 + 2, "the buffer holds about 4 s");
});

test("the ring buffer is frozen while a replay runs: live frames pushed meanwhile never enter the replayed window", () => {
  const r = createReplay();
  fill(r);
  r.start();
  const before = r.length;
  let t = 2, maxN = 0, minN = 1e9;
  for (let k = 0; k < 4000; k++) {
    t += 1 / 60;
    r.push(t, { n: 1000 + k }); r.event({ t: "hit" });
    const s = r.step(1 / 60);
    if (!s) break;
    maxN = Math.max(maxN, s.state.n); minN = Math.min(minN, s.state.n);
  }
  assert.equal(r.length, before, "nothing was added or evicted during the replay");
  assert.ok(maxN <= 60 && minN >= 60 - 30 * (WINDOW.before + 0.1) - 1, `replayed frames stay inside the frozen window (${minN}..${maxN})`);
  assert.equal(r.active, false);
  r.push(t + 1, { n: 5000 });
  r.start();
  assert.equal(r.step(1 / 60).state.n, 5000, "recording resumes once the replay is over");
});

test("events recorded with the replayed frames fire as the replay passes them; cancel() drops the replay", () => {
  const r = createReplay();
  for (let i = 0; i <= 60; i++) { if (i === 55) r.event({ t: "hit", at: 55 }); r.push(i / 30, { n: i }); }
  r.start();
  const got = [];
  for (let k = 0; k < 2000; k++) { const s = r.step(1 / 60); if (!s) break; got.push(...s.events); }
  assert.ok(got.some((e) => e.at === 55), "the hit inside the window fires once");
  assert.equal(got.filter((e) => e.at === 55).length, 1);
  r.start(); r.step(1 / 60); r.cancel(); assert.equal(r.active, false); assert.equal(r.step(1 / 60), null);
});

test("reduced motion: one plain pass (1x, no freeze, no zoom), then live again; `reduced` is read when the replay starts", () => {
  let reduced = true;
  const r = createReplay({ reduced: () => reduced });
  fill(r); r.start();
  let t = 0, maxAnim = 0, stages = new Set(), zoom = 0, n = 0;
  for (; n < 2000; n++) { const s = r.step(1 / 60); if (!s) break; t += 1 / 60; stages.add(s.ko.stage); maxAnim = Math.max(maxAnim, s.animDt); zoom = Math.max(zoom, s.zoom); }
  assert.deepEqual([...stages], ["replay"]); assert.ok(Math.abs(maxAnim - 1 / 60) < 1e-9, "real time"); assert.equal(zoom, 0);
  assert.ok(Math.abs(t - (WINDOW.before + WINDOW.after)) < 0.05, `took ${t.toFixed(2)} s`);
  assert.equal(r.active, false);
  reduced = false; fill(r); r.start();
  assert.equal(r.step(1 / 60).ko.stage, "freeze");
});

test("a bare createReplay() still works (no options), and an empty buffer never starts", () => {
  const r = createReplay(); r.start(); assert.equal(r.active, false);
  r.push(0, { n: 0 }); r.start(); assert.equal(r.step(1 / 60).ko.stage, "freeze");
});

test("at quarter speed the bodies move on every frame, not once a state", () => {
  const r = createReplay();
  for (let i = 0; i <= 60; i++) r.push(i / 30, { phase: "match", fighters: [{ id: "a", x: i * 0.05, y: 0, active: true, mt: i }], projectiles: [] });
  r.start();
  const xs = [];
  for (let k = 0; k < 2000; k++) { const s = r.step(1 / 60); if (!s) break; if (s.ko.stage === "replay") xs.push(s.state.fighters[0].x); }
  const moving = xs.filter((x) => x < 60 * 0.05 - 1e-9);
  assert.ok(moving.length > 30);
  for (let i = 1; i < moving.length; i++) assert.ok(moving[i] > moving[i - 1], `frame ${i} stands at ${moving[i]}`);
});

const at = (x, extra = {}) => ({ phase: "match", fighters: [{ id: "a", x, y: 0, active: true, ...extra }], projectiles: [] });

test("the KO freeze glides into the newest positions and stands there; poses are the newest state's", () => {
  const r = createReplay();
  for (let i = 0; i <= 30; i++) r.push(i / 30, at(i * 0.1, { mt: i }));
  r.start();
  const xs = [];
  for (let k = 0; k < 100; k++) { const s = r.step(1 / 60); if (s.ko.stage !== "freeze") break; xs.push(s.state.fighters[0].x); assert.equal(s.pose.fighters[0].mt, 30); assert.equal(s.state.fighters[0].mt, 30); }
  assert.ok(xs[0] < 3, `starts behind, at ${xs[0]}`);
  assert.ok(Math.abs(xs.at(-1) - 3) < 1e-9, `ends at ${xs.at(-1)}`);
  assert.ok(Math.abs(xs[3] - 3) < 1e-9, "there within a tick or two");
});

test("a jump over SNAP_M: the replayed body holds the old place until its pose changes too", () => {
  const r = createReplay();
  for (let i = 0; i <= 30; i++) r.push(i / 30, at(i < 27 ? 0 : 2, { mt: i }));
  r.start();
  for (let k = 0; k < 2000; k++) { const s = r.step(1 / 60); if (!s) break; if (s.ko.stage === "replay") assert.equal(s.state.fighters[0].x, s.state.fighters[0].mt < 27 ? 0 : 2); }
});

test("a wall event a few ticks after its hit is returned once, at its own moment", () => {
  const r = createReplay();
  for (let i = 0; i <= 60; i++) { if (i === 53) r.event({ t: "hit" }); if (i === 57) r.event({ t: "wall" }); r.push(i / 30, { n: i }); }
  r.start();
  const got = [];
  for (let k = 0; k < 2000; k++) { const s = r.step(1 / 60); if (!s) break; for (const e of s.events) got.push([e.t, s.state.n]); }
  assert.deepEqual(got, [["hit", 53], ["wall", 57]]);
});
