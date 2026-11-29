// Co-Driver Rally, pure part (rally.js): pairing, swap rule, turret aim / hitscan, pace notes on all three tracks, voice queue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTrack } from "../track.js";
import { TRACKS_V2, trackById } from "../tracks/index.js";
import {
  pairTeams, roleOf, trySwap, SWAP_WINDOW, stickAim, slewAim, traceShot, botAim, TURRET_ARC, TURRET_RANGE, AIM_RATE,
  severity, paceNotes, noteText, noteSay, upcoming, callLine, modeLine, createVoice, nextCall, callDue, VOICE_GAP,
} from "../rally.js";

test("pairing: even humans pair in join order, odd gets a bot partner, solo takes the chosen seat", () => {
  assert.deepEqual(pairTeams(["a", "b", "c", "d"]), [{ id: "a", driver: "a", co: "b" }, { id: "c", driver: "c", co: "d" }]);
  assert.deepEqual(pairTeams(["a", "b", "c"]), [{ id: "a", driver: "a", co: "b" }, { id: "c", driver: "c", co: null }]);
  assert.deepEqual(pairTeams(["a", "b"]), [{ id: "a", driver: "a", co: "b" }]);
  assert.deepEqual(pairTeams(["a"], "drive"), [{ id: "a", driver: "a", co: null }]);
  assert.deepEqual(pairTeams(["a"], "codrive"), [{ id: "a", driver: null, co: "a" }]);
  assert.deepEqual(pairTeams([]), []);
  assert.equal(roleOf({ driver: "a", co: "b" }, "b"), "co");
  assert.equal(roleOf({ driver: "a", co: null }, "z"), null);
});

test("swap: both humans press CAM within 1 s; one press alone or too late does nothing; a bot partner always agrees", () => {
  const t = { driver: "a", co: "b" };
  assert.equal(trySwap(t, "a", 10), false);
  assert.equal(trySwap(t, "b", 10 + SWAP_WINDOW + 0.01), false, "too late");
  assert.deepEqual([t.driver, t.co], ["a", "b"]);
  assert.equal(trySwap(t, "a", 20), false);
  assert.equal(trySwap(t, "b", 20.9), true);
  assert.deepEqual([t.driver, t.co], ["b", "a"]);
  assert.equal(trySwap(t, "a", 21), false, "the presses were consumed");
  const solo = { driver: "a", co: null };
  assert.equal(trySwap(solo, "a", 5), true);
  assert.deepEqual([solo.driver, solo.co], [null, "a"]);
  assert.equal(trySwap(solo, "a", 6), true);
  assert.deepEqual([solo.driver, solo.co], ["a", null]);
  assert.equal(trySwap(solo, "stranger", 7), false);
});

test("stick aim: relative angle, up = ahead, deadzone, clamped to the arc, junk ignored", () => {
  assert.equal(stickAim(0, -1), 0);
  assert.ok(Math.abs(stickAim(1, 0) - Math.PI / 2) < 1e-9, "right");
  assert.ok(Math.abs(stickAim(-1, 0) + Math.PI / 2) < 1e-9, "left");
  assert.equal(stickAim(0.1, -0.1), 0, "deadzone");
  assert.equal(stickAim(0, 1), TURRET_ARC, "straight back clamps to the arc");
  assert.equal(stickAim(-0.01, 1), -TURRET_ARC);
  assert.equal(stickAim(NaN, NaN), 0);
  assert.equal(stickAim("x", undefined), 0);
  assert.ok(Math.abs(stickAim(100, -100) - Math.PI / 4) < 1e-9, "magnitudes are clamped first");
});

test("turret slews at AIM_RATE and never leaves the arc", () => {
  assert.ok(Math.abs(slewAim(0, 1, 0.1) - AIM_RATE * 0.1) < 1e-9);
  assert.equal(slewAim(0.9, 1, 1), 1);
  assert.equal(slewAim(0, 99, 10), TURRET_ARC);
  assert.equal(slewAim(0, -99, 10), -TURRET_ARC);
  assert.equal(slewAim(0.3, 0.1, 0), 0.3);
});

test("hitscan: nearest in range along the aim; own kart, out of range, behind and across a bridge never hit", () => {
  const me = { id: "me", x: 0, y: 0, z: 0, h: 0 }; // facing +x
  const ahead = { id: "a", x: 20, y: 0.5, z: 0 }, far = { id: "f", x: 60, y: 0, z: 0 };
  assert.deepEqual(traceShot(me, 0, [far, ahead]), { id: "a", d: 20 });
  assert.equal(traceShot(me, 0, [far]), null, "out of range");
  assert.equal(traceShot(me, 0, [{ id: "me", x: 5, y: 0, z: 0 }]), null, "can't hit its own kart");
  assert.equal(traceShot(me, 0, [{ id: "b", x: -10, y: 0, z: 0 }]), null, "behind");
  assert.equal(traceShot(me, 0, [{ id: "up", x: 10, y: 0, z: 5 }]), null, "other height");
  assert.equal(traceShot(me, 0, [{ id: "side", x: 20, y: 9, z: 0 }]), null, "off the line");
  // aim right (+) = clockwise: a target at y < 0 (right of +x)
  const right = { id: "r", x: 0, y: -20, z: 0 };
  assert.deepEqual(traceShot(me, Math.PI / 2, [right]), { id: "r", d: 20 });
  assert.equal(traceShot(me, -Math.PI / 2, [right]), null);
  assert.equal(traceShot(me, 0, [{ id: "edge", x: TURRET_RANGE - 0.1, y: 0, z: 0 }])?.id, "edge");
});

test("bot aim: nearest rival in range and arc, relative angle matches the stick convention", () => {
  const me = { x: 0, y: 0, h: 0 };
  const b = botAim(me, [{ id: "x", x: 30, y: 0 }, { id: "y", x: 10, y: -10 }]);
  assert.equal(b?.id, "y");
  assert.ok(Math.abs((b?.aim ?? 0) - Math.PI / 4) < 1e-9, "right-front is +");
  assert.equal(botAim(me, [{ id: "x", x: 80, y: 0 }]), null);
  assert.equal(botAim(me, [{ id: "x", x: -20, y: 0.1 }]), null, "dead behind is outside the arc");
  assert.equal(botAim(me, []), null);
  // the aim it picks actually hits
  assert.equal(traceShot({ id: "me", ...me, z: 0 }, b.aim, [{ id: "y", x: 10, y: -10, z: 0 }])?.id, "y");
});

test("severity: 1 hairpin .. 6 flat-out kink", () => {
  assert.equal(severity(20), 1); assert.equal(severity(30), 2); assert.equal(severity(40), 3);
  assert.equal(severity(60), 4); assert.equal(severity(90), 5); assert.equal(severity(150), 6);
});

for (const def of TRACKS_V2) {
  test(`pace notes on ${def.id}: sorted, direction + severity 1-6, a sensible number per lap`, () => {
    const track = bakeTrack(def), notes = paceNotes(track);
    assert.ok(notes.length >= 6 && notes.length <= 40, `${notes.length} notes`);
    assert.deepEqual(notes.map((n) => n.s), [...notes.map((n) => n.s)].sort((a, b) => a - b));
    notes.forEach((n, i) => assert.equal(n.id, i));
    for (const n of notes) {
      assert.ok(n.s >= 0 && n.s < track.length);
      if (n.kind === "corner") { assert.ok(n.sev >= 1 && n.sev <= 6 && Number.isInteger(n.sev)); assert.ok(n.dir === "left" || n.dir === "right"); }
      assert.ok(noteText(n).length > 0 && noteSay(n).length > 0);
    }
    assert.ok(notes.some((n) => n.kind === "corner" && n.sev <= 2), "has a tight one");
    assert.equal(paceNotes(track).length, notes.length, "pure: same answer twice");
  });
}

test("pace notes on sprint: Grandstand Bend is a right ~s120, the hairpin is a tight right with don't cut, the creek jump is called", () => {
  const track = bakeTrack(trackById("sprint")), notes = paceNotes(track);
  const t1 = notes.find((n) => n.kind === "corner" && n.s > 90 && n.s < 160);
  assert.equal(t1?.dir, "right"); assert.ok(t1.sev >= 3 && t1.sev <= 4, `T1 sev ${t1.sev}`);
  const hairpin = notes.find((n) => n.kind === "corner" && n.s > 620 && n.s < 700);
  assert.equal(hairpin?.dir, "right"); assert.ok(hairpin.sev <= 2); assert.ok(hairpin.tags.includes("don't cut"));
  assert.match(noteText(hairpin), /RIGHT [12] DON'T CUT/);
  assert.match(noteSay(hairpin), /^hairpin right, don't cut$|^right two, don't cut$/);
  const jump = notes.find((n) => n.kind === "jump");
  assert.ok(jump && Math.abs(jump.s - 375) < 1); assert.equal(noteText(jump), "JUMP");
  const carousel = notes.find((n) => n.kind === "corner" && n.s > 440 && n.s < 480);
  assert.equal(carousel?.dir, "left");
});

test("pace notes on downtown / boardwalk: left and right both appear; the ramps are jumps; a constant-width road is never 'narrow'", () => {
  const d = paceNotes(bakeTrack(trackById("downtown"))), b = paceNotes(bakeTrack(trackById("boardwalk")));
  for (const ns of [d, b]) { assert.ok(ns.some((n) => n.dir === "left")); assert.ok(ns.some((n) => n.dir === "right")); }
  assert.ok(d.some((n) => n.kind === "jump" && Math.abs(n.s - 90) < 1));
  assert.ok(b.some((n) => n.kind === "jump" && Math.abs(n.s - 432) < 1));
  assert.ok(![...d, ...b].some((n) => n.tags.includes("narrow")));
});

test("narrow is called where the road pinches below 12.5 m (a pinched copy of sprint)", () => {
  const def = trackById("sprint");
  const pts = def.points.map((p, i) => (i >= 17 && i <= 24 ? [p[0], p[1], p[2], p[3], 10] : p)); // T1 exit / Lake Bend: 10 m wide
  const notes = paceNotes(bakeTrack({ ...def, points: pts }));
  assert.ok(notes.some((n) => n.kind === "corner" && n.tags.includes("narrow")));
  assert.ok(!paceNotes(bakeTrack(def)).some((n) => n.tags.includes("narrow")), "sprint is 14 m or wider");
});

test("upcoming: next notes ahead with distance, wrapping the lap; call line and phone readout", () => {
  const track = bakeTrack(trackById("sprint")), notes = paceNotes(track), L = track.length;
  const up = upcoming(notes, L, 0, 2, 300);
  assert.equal(up.length, 2); assert.ok(up[0].d <= up[1].d);
  assert.ok(up[0].d >= 0 && up[1].d <= 300);
  const wrap = upcoming(notes, L, L - 10, 1, 400); // just before the line: the first bend is still ahead
  assert.ok(wrap[0].d < 400 && wrap[0].note.s < 200);
  assert.deepEqual(upcoming(notes, L, 0, 2, 1), []);
  assert.match(callLine({ ...notes.find((n) => n.kind === "corner"), dir: "left", sev: 3, tags: [] }, 84), /^left 3 · 80$/);
  assert.equal(modeLine("co", up), "CO-DRIVER · stick aims · DRIFT=fire · ITEM=item · CAM=swap", "before GO: the controls line");
  assert.match(modeLine("driver", up), /^DRIVER · stick steers · BRAKE brakes · CAM=swap$/);
  const co = modeLine("co", up, false), dr = modeLine("driver", up, false);
  assert.match(co, /^CO \w+ \d · \d+ → \w+ \d · \d+$/, co);
  assert.equal(modeLine("co", [], false), "CO straight");
  assert.equal(dr, "DRIVER · listen to your co-driver");
  assert.ok(co.length <= 40, "short enough for the phone strip");
});

test("voice queue: once per note per lap, due only when close, no faster than VOICE_GAP, nearest first", () => {
  const v = createVoice();
  const notes = [{ id: 1, d: 200, say: "later" }, { id: 2, d: 50, say: "left three" }, { id: 3, d: 30, say: "jump" }];
  assert.equal(callDue(50, 20), true); assert.equal(callDue(200, 20), false); assert.equal(callDue(200, 90), true);
  assert.equal(nextCall(v, notes, 0, 20, 100), "jump", "nearest due first");
  assert.equal(nextCall(v, notes, 0, 20, 100 + VOICE_GAP - 0.1), null, "rate limited");
  assert.equal(nextCall(v, notes, 0, 20, 100 + VOICE_GAP + 0.01), "left three");
  assert.equal(nextCall(v, notes, 0, 20, 110), null, "later is not due and the others were spoken");
  assert.equal(nextCall(v, notes, 1, 20, 120), "jump", "next lap: spoken again");
  for (let i = 0; i < 200; i++) nextCall(v, [{ id: 1000 + i, d: 1, say: "x" }], 0, 20, 1000 + i * 2); // the memory stays bounded
  assert.ok(v.spoken.size <= 64);
});

test("a summit is called as a crest (synthetic loop with 6 hills)", () => {
  const N = 72, pts = Array.from({ length: N }, (_, i) => [200 * Math.cos((2 * Math.PI * i) / N), 200 * Math.sin((2 * Math.PI * i) / N), 8 * (1 + Math.sin((12 * Math.PI * i) / N)), 0, 14]);
  const notes = paceNotes(bakeTrack({ id: "hill", name: "Hill", points: pts }));
  assert.equal(notes.filter((n) => n.kind === "crest").length, 6);
  assert.equal(noteText(notes.find((n) => n.kind === "crest")), "CREST");
  assert.equal(noteSay(notes.find((n) => n.kind === "crest")), "crest");
});
