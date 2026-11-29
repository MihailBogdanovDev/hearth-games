// Street Events scheduler + event state (events.js): timing, no stacking, no late event, determinism, meteors, big goals.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../events.js";

function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const WORLD = { clock: 200, diff: 3, ball: { x: 550, y: 350 }, bodies: [{ x: 300, y: 300 }, { x: 800, y: 400 }] };
const DT = 1 / 30;

/** Run `secs` of live play; returns the {t, kind, stage, at} log. */
function run(ev, secs, world = () => WORLD) {
  const log = []; let t = 0;
  for (let i = 0; i < Math.round(secs / DT); i++) {
    t += DT;
    const r = ev.step(DT, world(t));
    for (const o of r.out) log.push({ ...o, at: t });
  }
  return log;
}

test("first event is announced 3 s ahead and starts ~30 s in", () => {
  const ev = E.createEvents(mulberry(1));
  const log = run(ev, 40);
  const warn = log.find((o) => o.stage === "warn"), start = log.find((o) => o.stage === "start");
  assert.ok(Math.abs(warn.at - 27) < 0.1, `warn at ${warn.at}`);
  assert.ok(Math.abs(start.at - 30) < 0.1, `start at ${start.at}`);
  assert.equal(warn.kind, start.kind);
});

test("events last their length, never stack, and repeat about every 45 s", () => {
  const ev = E.createEvents(mulberry(2));
  const log = run(ev, 400, () => ({ ...WORLD, clock: 999 }));
  const starts = log.filter((o) => o.stage === "start"), ends = log.filter((o) => o.stage === "end");
  assert.ok(starts.length >= 7, `${starts.length} events in 400 s`);
  for (let i = 0; i < starts.length; i++) {
    const len = E.LEN[starts[i].kind];
    if (ends[i]) assert.ok(Math.abs(ends[i].at - starts[i].at - len) < 0.1, "lasts LEN");
    if (i) {
      assert.ok(starts[i].at > ends[i - 1].at, "next starts after the last ended (no stacking)");
      const gap = starts[i].at - starts[i - 1].at;
      assert.ok(gap >= 30 && gap <= 60, `gap ${gap}`);
    }
  }
  // one event at a time: stage is never "live" and "warn" together by construction; assert via view
  const v = E.createEvents(mulberry(3));
  for (let i = 0; i < 400 * 30; i++) { v.step(DT, WORLD); const s = v.view(); assert.ok(!s || ["warn", "live"].includes(s.stage)); }
});

test("round-robin: a short match shows all three kinds, no immediate repeat", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const ev = E.createEvents(mulberry(seed));
    const kinds = run(ev, 200).filter((o) => o.stage === "start").map((o) => o.kind);
    assert.ok(kinds.length >= 3);
    assert.equal(new Set(kinds.slice(0, 3)).size, 3, `seed ${seed}: ${kinds}`);
    for (let i = 1; i < kinds.length; i++) assert.notEqual(kinds[i], kinds[i - 1]);
  }
});

test("no event starts in the last 30 s of a close match, but a lead of 2+ allows one", () => {
  const close = E.createEvents(mulberry(4), { first: 5 });
  const log = run(close, 20, () => ({ ...WORLD, clock: 25, diff: 1 }));
  assert.equal(log.length, 0, "close and late: nothing");
  assert.equal(close.view(), null);
  const lopsided = E.createEvents(mulberry(4), { first: 5 });
  assert.ok(run(lopsided, 20, () => ({ ...WORLD, clock: 25, diff: 3 })).some((o) => o.stage === "start"));
  const golden = E.createEvents(mulberry(4), { first: 5 });
  assert.equal(run(golden, 20, () => ({ ...WORLD, clock: 0, diff: 0 })).length, 0, "golden goal: none");
  // an event already running at 30 s is left alone
  const ev = E.createEvents(mulberry(5), { first: 5 });
  let t = 0, started = false, ended = false;
  for (let i = 0; i < 1200 && !ended; i++) { t += DT; const r = ev.step(DT, { ...WORLD, clock: t < 8 ? 100 : 20, diff: 0 }); for (const o of r.out) { if (o.stage === "start") started = true; if (o.stage === "end") ended = true; } }
  assert.ok(started && ended);
});

test("pausing: not stepping freezes everything; cancel clears and rests before the next", () => {
  const ev = E.createEvents(mulberry(6), { first: 4 });
  run(ev, 5);
  const a = JSON.stringify(ev.view());
  assert.ok(ev.view());
  assert.equal(JSON.stringify(ev.view()), a);
  ev.cancel();
  assert.equal(ev.view(), null);
  assert.equal(ev.goal().w, 1);
  const log = run(ev, E.REST - 1);
  assert.equal(log.filter((o) => o.stage === "warn").length, 0, "rests REST s after a cancel");
  assert.ok(run(ev, 60).some((o) => o.stage === "warn"));
});

test("deterministic: same seed, same events, spotlights and meteors", () => {
  const go = (seed) => {
    const ev = E.createEvents(mulberry(seed), { first: 3, kinds: ["blackout", "meteor"] });
    const out = [];
    for (let i = 0; i < 60 * 30; i++) { const r = ev.step(DT, WORLD); out.push(r.out, r.impacts, ev.view()); }
    return JSON.stringify(out);
  };
  assert.equal(go(9), go(9));
  assert.notEqual(go(9), go(10));
});

/** Step until an event of `kind` is live. */
function until(kind, seed = 1, o = {}) {
  const ev = E.createEvents(mulberry(seed), { first: 2, kinds: [kind], ...o });
  for (let i = 0; i < 30 * 10 && !(ev.view() && ev.view().stage === "live"); i++) ev.step(DT, WORLD);
  assert.equal(ev.view().kind, kind);
  return ev;
}

test("blackout: spotlights snap on for 1-2 s inside the court, at most 2, deterministic picks in state", () => {
  const ev = until("blackout");
  let seen = 0, maxN = 0; const lives = new Set();
  for (let i = 0; i < 30 * 18; i++) {
    ev.step(DT, WORLD);
    const v = ev.view(); if (!v) break;
    maxN = Math.max(maxN, v.sp.length);
    for (const s of v.sp) {
      assert.ok(s.x >= 0 && s.x <= 1100 && s.y >= 0 && s.y <= 700);
      assert.ok(s.d >= E.SPOT_LIFE[0] && s.d <= E.SPOT_LIFE[1], `life ${s.d}`);
      assert.ok(s.t > 0 && s.t <= s.d);
      lives.add(`${s.x},${s.y},${s.d}`);
    }
    if (v.sp.length) seen++;
  }
  assert.ok(seen > 30 * 5, "spotlights are on a good part of the time");
  assert.ok(maxN <= E.SPOT_MAX);
  assert.ok(lives.size >= 4, "several distinct spots");
});

test("blackout: a following spot tracks the ball", () => {
  let found = false;
  for (let seed = 1; seed < 30 && !found; seed++) {
    const ev = until("blackout", seed);
    let b = 100;
    for (let i = 0; i < 30 * 18; i++) {
      b += 3; ev.step(DT, { ...WORLD, ball: { x: b, y: 350 } });
      const f = (ev.view()?.sp || []).find((s) => s.f);
      if (f) { assert.ok(Math.abs(f.x - Math.round(b)) <= 1, "follows the ball"); found = true; break; }
    }
  }
  assert.ok(found);
});

test("meteors: warning is 1.2 s, then one impact at the same spot; never in a goal mouth", () => {
  const ev = until("meteor");
  const seen = new Map(); let impacts = 0;
  for (let i = 0; i < 30 * 14; i++) {
    const r = ev.step(DT, WORLD);
    for (const m of ev.view()?.m || []) {
      assert.ok(m.t <= E.METEOR_WARN + 1e-6 && m.t >= 0);
      const key = `${m.x},${m.y}`; if (!seen.has(key)) seen.set(key, m.t);
      assert.ok(!E.inKeepOut(m.x, m.y), `meteor in a keep-out zone ${key}`);
      const d = Math.min(Math.hypot(m.x, m.y - 350), Math.hypot(m.x - 1100, m.y - 350));
      assert.ok(d > 100, "far from the goal mouths");
    }
    for (const im of r.impacts) { impacts++; assert.ok(seen.has(`${im.x},${im.y}`), "impacts where it warned"); }
    if (!ev.view()) break;
  }
  assert.ok(impacts >= 6, `${impacts} impacts in a shower`);
  for (const t of seen.values()) assert.ok(t > E.METEOR_WARN - 0.1, "first seen at full warning");
});

test("meteor impact: radius 1.5 m, hits bodies in it, kicks the ball out", () => {
  assert.ok(Math.abs(E.IMPACT_R - 1.5 * 39.2) < 0.5);
  const bodies = [{ id: "a", x: 500, y: 300 }, { id: "b", x: 540, y: 300 }, { id: "c", x: 700, y: 300 }];
  assert.deepEqual(E.hitBodies({ x: 500, y: 300 }, bodies).sort(), ["a", "b"]);
  const k = E.blast({ x: 500, y: 300 }, { x: 520, y: 300, z: 0 }, () => 0.5);
  assert.ok(k && k.vx > 0 && Math.abs(k.vy) < 1 && k.vz > 0, "pushed away from the centre");
  assert.equal(E.blast({ x: 500, y: 300 }, { x: 700, y: 300, z: 0 }, () => 0.5), null);
});

test("bots dodge: a body in or heading into a warning circle is steered out", () => {
  const m = [{ x: 500, y: 300, t: 0.8 }];
  const out = E.dodge({ x: 510, y: 300 }, { tx: 510, ty: 300 }, m);
  assert.ok(Math.hypot(out.tx - 500, out.ty - 300) > E.IMPACT_R, "flees past the rim");
  const into = E.dodge({ x: 300, y: 300 }, { tx: 505, ty: 300 }, m);
  assert.ok(Math.hypot(into.tx - 500, into.ty - 300) > E.IMPACT_R, "target held outside");
  assert.deepEqual(E.dodge({ x: 100, y: 100 }, { tx: 150, ty: 120 }, m), { tx: 150, ty: 120 });
});

test("big goals: x1.6 wide and x1.3 high, eased in and out, restored", () => {
  const ev = until("biggoal");
  assert.equal(ev.goal().w, 1, "starts at 1");
  let max = 0;
  const seq = [];
  for (let i = 0; i < 30 * 25; i++) { ev.step(DT, WORLD); const g = ev.goal(); max = Math.max(max, g.w); seq.push(g.w); if (!ev.view()) break; }
  assert.ok(Math.abs(max - E.BIG_W) < 1e-9);
  assert.ok(Math.abs(E.BIG_H - 1.3) < 1e-9);
  assert.ok(seq.some((w) => w > 1.05 && w < 1.55), "animated, not a snap");
  assert.equal(ev.view(), null);
  assert.equal(ev.goal().w, 1);
  assert.equal(ev.goal().h, 1);
});

test("view stays small", () => {
  const ev = E.createEvents(mulberry(7), { first: 2, kinds: ["meteor"] });
  let max = 0;
  for (let i = 0; i < 30 * 20; i++) { ev.step(DT, WORLD); max = Math.max(max, JSON.stringify(ev.view()).length); }
  assert.ok(max < 600, `ev view ${max} bytes`);
});
