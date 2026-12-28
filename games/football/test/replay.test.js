// Replay + celebration maths (screen/replay.js): the ring buffer, freezing a clip, the two-pass timeline with
// slow-mo, the low angle's framing and the team celebration.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ANGLE_LABEL, createBuffer, replayPlan, replayAt, clipAt, celebration, nearestCorner, slim,
  BUFFER_CAP, PASS_LEN, SLOW, SLOW_SPAN, LEAD } from "../screen/replay.js";
import { REPLAY_LEN } from "../match.js";

const PITCH = { w: 1100, h: 700, goal: 180, depth: 50 };
const st = (bx, extra = {}) => ({
  phase: "play", pitch: PITCH, golden: false, score: { red: 0, blue: 0 }, style: { big: "junk" },
  ball: { x: bx, y: 350, z: 0, vx: 600, vy: 0, owner: null },
  players: [
    { id: "a", name: "Ann", side: "red", x: 800, y: 300, fx: 1, fy: 0, ai: false, number: 7, color: "#ff0" },
    { id: "ai:red:def", name: "", side: "red", x: 300, y: 400, fx: 1, fy: 0, ai: true, number: 9 },
    { id: "b", name: "Bo", side: "blue", x: 900, y: 360, fx: -1, fy: 0, ai: false, number: 5 },
  ],
  keepers: [{ team: "red", x: 20, y: 350 }, { team: "blue", x: 1080, y: 350, holding: false }],
  ...extra,
});
/** A buffer fed `n` states 1/30 s apart, the ball running right from x0 at 600 u/s. */
function fed(n, x0 = 400) {
  const b = createBuffer();
  for (let i = 0; i < n; i++) b.push(st(x0 + i * 20), i / 30);
  return b;
}

test("buffer keeps ~6 s, is hard-capped, and stores slim copies", () => {
  const b = fed(400);
  assert.ok(b.size <= BUFFER_CAP && b.size >= 180 && b.size <= 182, `size ${b.size}`);
  const clip = b.freeze("red");
  assert.ok(clip.dur >= 5.9 && clip.dur <= 6.1, `dur ${clip.dur}`);
  assert.equal(clip.frames[0].t, 0);
  assert.equal(clip.frames[0].s.style, undefined, "no unrelated state kept");
  assert.equal(slim(st(1)).players[0].name, "Ann");
  const flood = createBuffer(6, 50);
  for (let i = 0; i < 500; i++) flood.push(st(100), i / 1000);
  assert.equal(flood.size, 50, "cap holds even with a fast clock");
});

test("a replay frame keeps each body's look, so the replay shows the same character", () => {
  const s = st(1); Object.assign(s.players[0], { look: "silk" });
  assert.equal(slim(s).players[0].look, "silk");
});

test("buffer ignores junk, restarts on a backwards clock, freeze needs 2 frames", () => {
  const b = createBuffer();
  b.push(null, 0); b.push({}, 1); b.push(st(1), NaN);
  assert.equal(b.size, 0);
  assert.equal(b.freeze("red"), null);
  b.push(st(1), 5); assert.equal(b.freeze("red"), null);
  b.push(st(1), 5.1); b.push(st(1), 1);
  assert.equal(b.size, 1, "restarted");
  b.clear(); assert.equal(b.size, 0);
});

test("goalTime: the frame the ball first passes the scoring team's goal line", () => {
  const b = createBuffer();
  for (let i = 0; i < 30; i++) b.push(st(900 + i * 10), i / 30); // crosses 1100 at i = 21
  const clip = b.freeze("red");
  assert.ok(Math.abs(clip.goalT - 21 / 30) < 1e-9, String(clip.goalT));
  const blue = createBuffer();
  for (let i = 0; i < 20; i++) blue.push(st(200 - i * 20), i / 30); // below 0 at i = 11
  assert.ok(Math.abs(blue.freeze("blue").goalT - 11 / 30) < 1e-9);
  assert.equal(b.freeze("blue").goalT, b.freeze("blue").dur, "never crossed that line: the clip end");
});

test("clipAt interpolates between buffered frames and clamps at the ends", () => {
  const clip = fed(10).freeze("red");
  const mid = clipAt(clip, 1.5 / 30);
  assert.ok(Math.abs(mid.ball.x - (400 + 1.5 * 20)) < 1e-6, String(mid.ball.x));
  assert.equal(clipAt(clip, -5).ball.x, 400);
  assert.equal(clipAt(clip, 99).ball.x, 400 + 9 * 20);
  assert.equal(clipAt({ frames: [], dur: 0, goalT: 0, team: "red" }, 1), null);
});

test("timeline: two 3.5 s passes fill the 7 s replay phase; broadcast then low", () => {
  assert.equal(2 * PASS_LEN, REPLAY_LEN);
  assert.ok(Math.abs(LEAD + SLOW_SPAN / SLOW - PASS_LEN) < 1e-9);
  const clip = { frames: [], dur: 6, goalT: 5.8, team: "red" };
  const plan = replayPlan(clip);
  assert.equal(plan.total, 7);
  assert.deepEqual(plan.passes.map((p) => p.angle), ["broadcast", "low"]);
  assert.equal(replayAt(plan, 0.1).angle, "broadcast");
  assert.equal(replayAt(plan, 3.6).angle, "low");
  assert.equal(replayAt(plan, 3.6).pass, 1);
  assert.equal(replayAt(plan, 7.5).done, true);
});

test("slow-mo: normal run-up, then 0.4x over the last 1.2 s before the line, same on both passes", () => {
  const clip = { frames: [], dur: 6, goalT: 5.8, team: "red" };
  const plan = replayPlan(clip);
  const a = replayAt(plan, 0.2), b = replayAt(plan, 0.4);
  assert.ok(Math.abs((b.tc - a.tc) - 0.2) < 1e-9 && !a.slow, "1x run-up");
  assert.ok(Math.abs(a.tc - (5.8 - SLOW_SPAN - LEAD + 0.2)) < 1e-9);
  const c = replayAt(plan, 1.5), d = replayAt(plan, 2.5);
  assert.ok(Math.abs((d.tc - c.tc) - SLOW) < 1e-9, "0.4 clip seconds per wall second");
  assert.ok(c.slow && d.slow);
  const end = replayAt(plan, PASS_LEN - 1e-6);
  assert.ok(Math.abs(end.tc - 5.8) < 1e-3, "ends on the ball crossing the line");
  const second = replayAt(plan, PASS_LEN + 0.2);
  assert.ok(Math.abs(second.tc - a.tc) < 1e-9, "pass 2 replays the same moment");
  for (let w = 0; w < 7; w += 0.05) { // clip time never runs backwards inside a pass, never past the goal
    const r = replayAt(plan, w);
    assert.ok(r.tc <= 5.8 + 1e-9 && r.tc >= 0);
  }
});

test("a short clip (goal right after kickoff) trims the run-up instead of going negative", () => {
  const plan = replayPlan({ frames: [], dur: 0.9, goalT: 0.8, team: "red" });
  assert.equal(plan.start, 0);
  assert.ok(plan.lead >= 0 && plan.lead < LEAD);
  for (let w = 0; w <= 7.2; w += 0.1) { const r = replayAt(plan, w); assert.ok(r.tc >= 0 && r.tc <= 0.8 + 1e-9); }
  assert.equal(replayAt(plan, NaN).tc, plan.start);
});

test("reduced motion: one plain pass at normal speed, broadcast angle only", () => {
  const plan = replayPlan({ frames: [], dur: 6, goalT: 5.8, team: "red" }, true);
  assert.equal(plan.passes.length, 1);
  assert.equal(plan.passes[0].angle, "broadcast");
  const a = replayAt(plan, 0.5), b = replayAt(plan, 1.5);
  assert.ok(Math.abs((b.tc - a.tc) - 1) < 1e-9 && !a.slow && !b.slow);
  assert.ok(plan.total < REPLAY_LEN);
  assert.equal(replayAt(plan, plan.total + 1).done, true);
});

test("celebration: the scorer reaches the nearest corner, mates pile on, then they jump; others stay", () => {
  const s = st(1110);
  assert.deepEqual(nearestCorner(800, 300, 1100, 700), { x: 1030, y: 70 });
  const t0 = celebration(s, "a", "red", 0);
  assert.equal(t0.players.find((p) => p.id === "a").x, 800, "starts where he scored");
  assert.deepEqual(t0.jump, {});
  const mid = celebration(s, "a", "red", 0.9);
  const am = mid.players.find((p) => p.id === "a");
  assert.ok(am.x > 800 && am.x < 1030 && am.y < 300 && am.y > 70, "running");
  const end = celebration(s, "a", "red", 3);
  const a = end.players.find((p) => p.id === "a"), m = end.players.find((p) => p.id === "ai:red:def");
  assert.ok(Math.hypot(a.x - 1030, a.y - 70) < 1e-6, "in the corner");
  assert.ok(Math.hypot(m.x - a.x, m.y - a.y) < 60, "mate on the pile");
  assert.equal(end.jump.a, true); assert.equal(end.jump["ai:red:def"], true);
  const b = end.players.find((p) => p.id === "b");
  assert.deepEqual([b.x, b.y], [900, 360], "the conceding team stands still");
  assert.equal(end.jump.b, undefined);
  assert.equal(s.players[0].x, 800, "input untouched");
  for (let t = 0; t <= 3; t += 0.1) for (const p of celebration(s, "a", "red", t).players) assert.ok(p.x >= 0 && p.x <= 1100 && p.y >= 0 && p.y <= 700);
  assert.deepEqual(celebration(s, "a", "red", 3).players, end.players, "deterministic");
});

test("celebration: no phone scorer (keeper / AI / own goal) uses the nearest scoring-team player; nobody: null", () => {
  const s = st(1110);
  assert.equal(celebration(s, null, "red", 3).scorerId, "a");
  assert.equal(celebration(s, "b", "red", 3).scorerId, "a", "an opponent who touched it last is not the celebrator");
  assert.equal(celebration(s, "ghost", "red", 3).scorerId, "a");
  assert.equal(celebration({ ...s, players: [] }, "a", "red", 1), null);
  assert.equal(celebration(s, "a", "red", -2).players.find((p) => p.id === "a").x, 800, "negative time = start");
});

// ---------- replay angles ----------

test("replayPlan: pass 1 broadcast, pass 2 the low cam; reduced motion keeps one plain broadcast pass", () => {
  const clip = { frames: [], dur: 6, goalT: 5.8, team: "red" };
  assert.deepEqual(replayPlan(clip).passes.map((p) => p.angle), ["broadcast", "low"]);
  assert.deepEqual(replayPlan(clip, true).passes.map((p) => p.angle), ["broadcast"]);
  assert.equal(replayPlan(clip).total, 7);
  for (const x of ["broadcast", "low"]) assert.ok(ANGLE_LABEL[x]);
});
