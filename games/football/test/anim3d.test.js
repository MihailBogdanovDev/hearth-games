// Neon 3D (docs/26 §2): the pure state → clip mapping.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CEL, CLIPS, CLIPS_NEEDED, SHOTS, GAIT, NATURAL, RATE, CONTACTS, LADDERS, matchPhase, leanOf, DIVE_REACH, isLoop, gaitRate, createMachine, trigger, stepMachine, createMotion, stepMotion, heading, faceYaw, turnToward,
  cuesFromEvent, cuesFromStates, cuesInClip, diveSideOf, moodFor, startTurn, pickTurn, TURNS, TURN, LUNGE, STUMBLE_LEN, RECOVER_LEN, SLIDE,
} from "../screen/anim3d.js";

/** Run a machine for `secs` in 1/30 s steps and collect the clip names it plays, in order. */
function run(m, inp, secs, dt = 1 / 30) {
  const seen = [];
  for (let t = 0; t < secs; t += dt) { const p = stepMachine(m, inp, dt); if (!seen.length || seen[seen.length - 1] !== p.clip) seen.push(p.clip); }
  return seen;
}

test("every clip the machine can ask for is in the list the build keeps", () => {
  for (const name of Object.values(CLIPS)) assert.ok(CLIPS_NEEDED.includes(name), name);
  for (const [kind, def] of Object.entries(SHOTS)) for (const side of [-1, 1]) for (const st of def.steps(side)) assert.ok(st.clip === CEL || CLIPS_NEEDED.includes(st.clip), `${kind}: ${st.clip}`);
  assert.equal(new Set(CLIPS_NEEDED).size, CLIPS_NEEDED.length);
  for (const name of ["Idle_Loop", "Jog_Fwd_Loop", "Sprint_Loop"]) assert.ok(CLIPS_NEEDED.includes(name));
});

/** The clip a fresh machine settles on at a steady ground speed (after a few frames so hysteresis has settled). */
function settle(mps, carrying = false, m = createMachine()) { let p; for (let i = 0; i < 4; i++) p = stepMachine(m, { mps, carrying }, 1 / 30); return p; }

test("locomotion bands without the ball: idle, walk, trot, jog, sprint (docs/27 §4.2)", () => {
  assert.equal(settle(0).clip, CLIPS.idle);
  assert.equal(settle(GAIT.idleOn - 0.1).clip, CLIPS.idle);
  assert.equal(settle(GAIT.idleOn + 0.1).clip, CLIPS.walk);
  assert.equal(settle(2.4).clip, CLIPS.trot);
  assert.equal(settle(5).clip, CLIPS.jog);
  assert.equal(settle(7.6).clip, CLIPS.sprint);
  assert.equal(settle(NaN).clip, CLIPS.idle);
  assert.equal(settle(-3).clip, CLIPS.idle);
});

test("locomotion bands with the ball: walk, MX_Dribble below 3 m/s, jog, sprint", () => {
  assert.equal(settle(0, true).clip, CLIPS.idle);
  assert.equal(settle(1.3, true).clip, CLIPS.walk);
  assert.equal(settle(2.4, true).clip, CLIPS.dribble);
  assert.equal(settle(2.9, true).clip, CLIPS.dribble);
  assert.equal(settle(4.5, true).clip, CLIPS.jog);
  assert.equal(settle(6.5, true).clip, CLIPS.sprint, "a human carrier at full pace sprints");
  assert.equal(settle(5.9, true).clip, CLIPS.jog, "an AI carrier at 5.9 m/s jogs: the sprint clip would skate at that pace");
});

test("hysteresis: a body sitting on a threshold does not flicker between clips", () => {
  for (const carrying of [false, true]) for (const lad of LADDERS[carrying ? "carry" : "free"].slice(1)) {
    const m = createMachine(); settle(lad.up + 0.3, carrying, m);
    const seen = new Set();
    for (let i = 0; i < 40; i++) seen.add(stepMachine(m, { mps: (lad.up + lad.down) / 2 + Math.sin(i) * 0.04, carrying }, 1 / 30).clip);
    assert.equal(seen.size, 1, `${lad.clip} (${carrying ? "carry" : "free"}) holds between its thresholds`);
    assert.equal(stepMachine(m, { mps: lad.down - 0.1, carrying }, 1 / 30).clip === lad.clip, false, "and lets go below the lower one");
  }
  const m = createMachine(), at = (mps) => stepMachine(m, { mps }, 1 / 30);
  at(GAIT.idleOn + 0.1);
  assert.equal(at(GAIT.idleOff + 0.1).clip, CLIPS.walk, "already moving: stays moving above the off threshold");
  assert.equal(at(GAIT.idleOff - 0.1).clip, CLIPS.idle);
});

test("gait playback rate follows ground speed within 0.7-1.3 (docs/27 §4.2)", () => {
  for (const clip of [CLIPS.walk, CLIPS.dribble, CLIPS.trot, CLIPS.jog, CLIPS.sprint]) {
    assert.equal(gaitRate(clip, NATURAL[clip]), 1, clip);
    assert.equal(gaitRate(clip, NATURAL[clip] * 9), RATE.hi, clip);
    assert.equal(gaitRate(clip, 0), RATE.lo, clip);
    assert.equal(gaitRate(clip, NaN), RATE.lo, clip);
    assert.ok(gaitRate(clip, NATURAL[clip] * 0.9) < gaitRate(clip, NATURAL[clip] * 1.1));
  }
  assert.equal(gaitRate(CLIPS.idle, 5), 1);
  for (const carrying of [false, true]) for (let v = 1.3; v <= 7.6; v += 0.1) {
    const p = settle(v, carrying), r = p.speed;
    assert.ok(r >= RATE.lo - 1e-9 && r <= RATE.hi + 1e-9, `${v.toFixed(1)} m/s ${p.clip} rate ${r}`);
  }
  const p = settle(NATURAL[CLIPS.sprint]);
  assert.equal(p.clip, CLIPS.sprint); assert.equal(p.speed, 1); assert.equal(p.loop, true);
  // the feet match the ground: where the clip's rate is inside the clamp, rate × natural = ground speed
  for (const [v, c] of [[2.5, false], [5.0, false], [6.5, false], [2.4, true], [4.5, true], [6.5, true]]) { const q = settle(v, c); assert.ok(Math.abs(q.speed * NATURAL[q.clip] - v) < 1e-6, `${v} ${q.clip}`); }
});

test("a band change is phase matched: the new loop starts where the old one's foot is", () => {
  const m = createMachine(); settle(5.0, false, m);
  const p = stepMachine(m, { mps: 7.5 }, 1 / 30);
  assert.equal(p.clip, CLIPS.sprint); assert.equal(p.from, CLIPS.jog, "tells the actor which loop it came from");
  assert.equal(stepMachine(m, { mps: 7.5 }, 1 / 30).from, undefined, "only on the frame of the switch");
  assert.equal(settle(0).from, undefined, "idle has no feet to match");
  // just after the left foot lands in the jog, the sprint is just after its left foot lands
  const L = CONTACTS[CLIPS.jog].L[0], Ls = CONTACTS[CLIPS.sprint].L[0];
  assert.ok(Math.abs(matchPhase(CLIPS.jog, L, CLIPS.sprint) - Ls) < 1e-9);
  const R = CONTACTS[CLIPS.jog].R[0], Rs = CONTACTS[CLIPS.sprint].R[0];
  assert.ok(Math.abs(matchPhase(CLIPS.jog, R, CLIPS.sprint) - Rs) < 1e-9);
  const mid = matchPhase(CLIPS.jog, L + 0.1, CLIPS.sprint);
  assert.ok(mid > Ls && mid < Rs, "a step later, still the same step");
  for (const a of Object.keys(CONTACTS)) for (const b of Object.keys(CONTACTS)) for (let u = 0; u < 1; u += 0.07) { const r = matchPhase(a, u, b); assert.ok(r >= 0 && r < 1, `${a}→${b} ${u}`); }
  assert.equal(matchPhase("Idle_Loop", 0.3, CLIPS.jog), 0, "a clip without contacts starts from the top");
});

test("lean: forward with acceleration, into turns with yaw rate, both clamped", () => {
  assert.deepEqual(leanOf(0, 0), { pitch: 0, roll: 0 });
  assert.ok(Math.abs(leanOf(2, 0).pitch - 0.08) < 1e-9);
  assert.equal(leanOf(50, 0).pitch, 0.12); assert.equal(leanOf(-50, 0).pitch, -0.12);
  assert.ok(Math.abs(leanOf(0, 2).roll + 0.06) < 1e-9, "a left turn (yaw rate > 0) leans left");
  assert.equal(leanOf(0, 100).roll, -0.15); assert.equal(leanOf(0, -100).roll, 0.15);
  assert.deepEqual(leanOf(NaN, NaN), { pitch: 0, roll: 0 });
});

test("one-shots play, then hand back to locomotion", () => {
  const m = createMachine();
  assert.equal(trigger(m, "kick"), true);
  const p = stepMachine(m, { mps: 4 }, 1 / 30);
  assert.equal(p.clip, CLIPS.kick); assert.equal(p.loop, false); assert.ok(p.start > 0);
  const seen = run(m, { mps: 4 }, 1.2);
  assert.deepEqual(seen, [CLIPS.kick, CLIPS.jog], "the kick ends and the run resumes");
  for (const [kind, clip] of [["pass", CLIPS.pass], ["loft", CLIPS.loft], ["header", CLIPS.header], ["tackle", CLIPS.tackle], ["trick", CLIPS.trick], ["receive", CLIPS.receive]]) {
    const mm = createMachine(); assert.ok(trigger(mm, /** @type {any} */ (kind)));
    assert.equal(stepMachine(mm, { mps: 0 }, 0.01).clip, clip, kind);
  }
  assert.equal(trigger(createMachine(), /** @type {any} */ ("nonsense")), false);
});

test("a new key whenever a clip (or a repeat of it) should start", () => {
  const m = createMachine();
  const idle = stepMachine(m, { mps: 0 }, 0.03), idle2 = stepMachine(m, { mps: 0 }, 0.03);
  assert.equal(idle.key, idle2.key);
  trigger(m, "kick"); const k1 = stepMachine(m, { mps: 0 }, 0.01).key;
  run(m, { mps: 0 }, 1);
  trigger(m, "kick"); const k2 = stepMachine(m, { mps: 0 }, 0.01).key;
  assert.notEqual(k1, k2, "a second kick restarts the clip");
});

test("priority: a tackle beats a kick, a kick never cuts a tackle, a fall beats everything but a dive", () => {
  const m = createMachine();
  trigger(m, "kick"); assert.equal(trigger(m, "tackle"), true);
  assert.equal(stepMachine(m, { mps: 0 }, 0.01).clip, CLIPS.tackle);
  assert.equal(trigger(m, "kick"), false);
  assert.equal(trigger(m, "receive"), false);
  assert.equal(stepMachine(m, { mps: 0 }, 0.01).clip, CLIPS.tackle);
  assert.equal(trigger(m, "tackled"), true, "got tackled mid-lunge: down you go");
  assert.equal(stepMachine(m, { mps: 0 }, 0.01).clip, CLIPS.tackled);
  assert.equal(trigger(m, "tackle"), false); assert.equal(trigger(m, "receive"), false);
  assert.equal(trigger(m, "tackled"), true, "an equal-priority fall restarts");
  assert.equal(trigger(m, "kick"), true, "but a kick by the body means the sim has it on its feet (docs/27 §5.1)");
});

test("a fall is down, lie, stand up, then back to moving", () => {
  for (const [kind, down] of [["tackled", CLIPS.tackled], ["trip", CLIPS.trip]]) {
    const m = createMachine();
    trigger(m, /** @type {any} */ (kind));
    const seen = run(m, { mps: 0 }, 3);
    assert.deepEqual(seen, [down, CLIPS.fallen, CLIPS.standUp, CLIPS.idle], kind);
  }
  assert.equal(isLoop(CLIPS.fallen), true); assert.equal(isLoop(CLIPS.standUp), false);
});

// docs/27 §5: the sim decides a duel in one tick and has the bodies free almost at once, so a pose may never outlive that.
test("a body the sim has running or carrying never keeps playing a fall, a tackle or a reaction", () => {
  const fade = 0.12;
  for (const kind of ["tackled", "trip", "tackle", "stagger", "flinch", "whiff"]) {
    const m = createMachine(); trigger(m, kind);
    stepMachine(m, { mps: 0 }, 0.2); // past the start-up guard
    const p = stepMachine(m, { mps: 7, carrying: true }, 1 / 30);
    assert.equal(m.shot, null, `${kind}: carrying ends it in one step`);
    assert.ok([CLIPS.sprint, CLIPS.jog].includes(p.clip), `${kind}: ${p.clip}`);
    assert.equal(p.fade, fade, `${kind}: a cut fades fast`);
    assert.equal(stepMachine(m, { mps: 7, carrying: true }, 1 / 30).fade, 0.2, "and only the first pose");
  }
  const r = createMachine(); trigger(r, "recover");
  stepMachine(r, { mps: 0 }, 0.2);
  assert.ok([CLIPS.tackle, CLIPS.slideUp].includes(stepMachine(r, { mps: 1, carrying: true }, 0.05).clip), "a slide that won the ball still gets up: carrying does not cut it");
  trigger(r, "carry"); assert.ok(r.shot, "nor does the carry cue");
  stepMachine(r, { mps: 1, carrying: true }, RECOVER_LEN); assert.equal(r.shot, null, "the get-up ends with the sim's RECOVERY");
  const m = createMachine(); trigger(m, "tackled");
  assert.equal(stepMachine(m, { mps: 7 }, 0.01).clip, CLIPS.tackled, "a stale frame at the very start does not cut a fresh fall");
  const v = createMachine(); trigger(v, "stagger");
  assert.equal(stepMachine(v, { mps: 6, carrying: true }, 0.03).clip, CLIPS.stagger, "the victim's state still says carrying for a tick after the event");
});

test("speed cut: after the sim's lock a reaction ends once the body runs", () => {
  const m = createMachine(); trigger(m, "stagger");
  const lock = SHOTS.stagger.lock;
  assert.equal(stepMachine(m, { mps: 7 }, lock - 0.05).clip, CLIPS.stagger, "inside the lock it plays whatever the speed");
  assert.equal(stepMachine(m, { mps: 2.4 }, 0.06).clip, CLIPS.stagger, "slow after the lock: plays on");
  const p = stepMachine(m, { mps: 2.6 }, 0.02);
  assert.notEqual(p.clip, CLIPS.stagger); assert.equal(p.fade, 0.12); assert.equal(m.shot, null);
});

test("cap: no shot outlasts its lock + 0.25 s while the body moves; a still body finishes a fall", () => {
  for (const [kind, def] of Object.entries(SHOTS)) {
    if (!def.cut) continue;
    const m = createMachine(); trigger(m, /** @type {any} */ (kind));
    let t = 0; while (m.shot && t < 5) { stepMachine(m, { mps: 1 }, 1 / 30); t += 1 / 30; }
    assert.ok(t <= def.lock + 0.25 + 0.05, `${kind}: ${t.toFixed(2)} s`);
  }
  const m = createMachine(); trigger(m, "tackled");
  assert.deepEqual(run(m, { mps: 0 }, 3), [CLIPS.tackled, CLIPS.fallen, CLIPS.standUp, CLIPS.idle], "a floored body lies as long as the sim holds it");
});

test("own action: a kick, pass, loft, header or trick by the body ends any reaction at once", () => {
  for (const react of ["stagger", "flinch", "whiff", "recover", "tackled", "trip"]) for (const act of ["kick", "pass", "loft", "header", "trick"]) {
    const m = createMachine(); trigger(m, react);
    assert.equal(trigger(m, act), true, `${react} -> ${act}`);
    assert.equal(stepMachine(m, { mps: 0 }, 0.01).clip, SHOTS[act].steps(1)[0].clip);
  }
  const m = createMachine(); trigger(m, "tackle");
  assert.equal(trigger(m, "kick"), false, "a lunge in progress is not an own-action cut");
});

test("duel outcomes (docs/27 §5.2): the winning slider gets up with the ball, victim staggers upright, a whiffing slider stays down and gets up", () => {
  const won = cuesFromEvent({ t: "duel", result: "won", by: "bot2", on: "a" }, st);
  assert.deepEqual(won, [{ body: "bot2", kind: "recover", side: 0 }, { body: "b1", kind: "stagger", side: 0 }]);
  assert.deepEqual(cuesFromEvent({ t: "duel", result: "poked", by: "bot2", on: "a" }, st), [{ body: "bot2", kind: "recover", side: 0 }, { body: "b1", kind: "flinch", side: 0 }]);
  assert.deepEqual(cuesFromEvent({ t: "duel", result: "missed", by: "bot2", on: "a" }, st), [{ body: "bot2", kind: "whiff", side: 0 }]);
  const held = { ...st, ball: { ...st.ball, owner: "a" } };
  assert.deepEqual(cuesFromEvent({ t: "steal", x: 1, y: 1 }, held), [{ body: "b1", kind: "flinch", side: 0 }], "a bump steal: the old owner flinches");
  assert.deepEqual(cuesFromEvent({ t: "steal", x: 1, y: 1 }, st), [], "a loose ball: nobody");
  // the whole sequence on the machines
  const w = createMachine(); trigger(w, "tackle"); stepMachine(w, { mps: 12 }, 0.1);
  trigger(w, "recover");
  assert.equal(stepMachine(w, { mps: 3, carrying: true }, 0.01).clip, CLIPS.tackle, "the winner of a slide finishes the drop, then gets up");
  assert.ok(w.shot && w.shot.steps[0].start >= 0 && w.shot.steps[0].start <= SLIDE.drop, "carrying on from where the slide had got to");
  const v = createMachine(); trigger(v, "stagger");
  assert.deepEqual(run(v, { mps: 7 }, 1), [CLIPS.stagger, CLIPS.sprint], "the victim never lies down while the sim has him running");
  const x = createMachine(); trigger(x, "whiff");
  assert.deepEqual(run(x, { mps: 0 }, 1.2), [CLIPS.tackle, CLIPS.slideUp, CLIPS.idle]);
  const f = createMachine(); trigger(f, "flinch"); trigger(f, "carry");
  assert.equal(f.shot, null, "carry cuts a reaction too");
  const g = createMachine(); assert.equal(trigger(g, "carry"), true); assert.equal(g.shot, null);
});

test("a replay infers the duel from consecutive frames: winner takes the ball, poke, whiff", () => {
  const mk = (over, owner, ts = [false, false]) => ({ ...st, players: [{ ...players[0], ...over[0], tackling: ts[0] }, { ...players[1], ...over[1], tackling: ts[1] }], ball: { ...st.ball, owner } });
  const near = [{ x: 100, y: 100 }, { x: 130, y: 100 }];
  const won = cuesFromStates(mk(near, "a", [false, true]), mk(near, "bot2"), { duels: true });
  assert.deepEqual(won.filter((c) => c.kind !== "receive"), [{ body: "bot2", kind: "recover" }, { body: "b1", kind: "stagger" }]);
  const poke = cuesFromStates(mk(near, "a", [false, true]), mk(near, null), { duels: true });
  assert.deepEqual(poke, [{ body: "bot2", kind: "recover" }, { body: "b1", kind: "flinch" }]);
  const whiff = cuesFromStates(mk(near, "a", [false, true]), mk(near, "a"), { duels: true });
  assert.deepEqual(whiff, [{ body: "bot2", kind: "whiff" }]);
  const expired = [{ x: 100, y: 100 }, { x: 300, y: 100 }];
  assert.deepEqual(cuesFromStates(mk(expired, "a", [false, true]), mk(expired, "a"), { duels: true }), [], "a lunge that ran out far away is no whiff");
  assert.deepEqual(cuesFromStates(mk(near, "a", [false, true]), mk(near, "a")), [], "live states leave duels to the events");
  assert.deepEqual(cuesInClip([{ t: 0, s: mk(near, "a", [false, true]) }, { t: 0.03, s: mk(near, "bot2") }], -1, 1).map((c) => c.kind), ["recover", "stagger"], "clips opt in");
});

test("keeper: its own idle and step, dives by side, catch, hold and throw", () => {
  const m = createMachine(), k = (mps) => stepMachine(m, { mps, keeper: true }, 1 / 30);
  assert.equal(k(0).clip, CLIPS.keeperIdle);
  assert.equal(k(GAIT.idleOn + 0.2).clip, CLIPS.keeperStep);
  assert.equal(k(0).clip, CLIPS.keeperIdle);
  trigger(m, "dive", -1); assert.equal(k(0).clip, CLIPS.diveA);
  const dive = stepMachine(m, { mps: 0, keeper: true }, 0.5);
  assert.ok(dive.slide < 0 && Math.abs(dive.slide) <= DIVE_REACH + 1e-9, "carried sideways to the left");
  const m2 = createMachine(); trigger(m2, "dive", 1);
  assert.equal(stepMachine(m2, { mps: 0, keeper: true }, 0.01).clip, CLIPS.diveB);
  assert.ok(stepMachine(m2, { mps: 0, keeper: true }, 0.5).slide > 0);
  assert.equal(trigger(m2, "kick"), false, "a dive is not interrupted by a kick");
  const m3 = createMachine(); trigger(m3, "catch"); assert.equal(stepMachine(m3, { mps: 0, keeper: true }, 0.01).clip, CLIPS.catch);
  const m4 = createMachine(); trigger(m4, "throw"); assert.equal(stepMachine(m4, { mps: 0, keeper: true }, 0.01).clip, CLIPS.throw);
  assert.deepEqual(run(m4, { mps: 0, keeper: true }, 2), [CLIPS.throw, CLIPS.keeperIdle]);
});

test("celebrate: the scorer wins, their team cheers, the others are defeated; moving still runs", () => {
  const m = createMachine();
  assert.equal(stepMachine(m, { mps: 0, mood: "win" }, 0.03).clip, CEL, "the scorer plays the personal sentinel (the actor resolves it)");
  assert.equal(isLoop(CEL), true);
  assert.equal(stepMachine(createMachine(), { mps: 0, mood: "cheer" }, 0.03).clip, CLIPS.cheer);
  const lose = stepMachine(createMachine(), { mps: 0, mood: "lose" }, 0.03);
  assert.equal(lose.clip, CLIPS.defeated); assert.ok(lose.start > 0);
  assert.equal(stepMachine(createMachine(), { mps: 7, mood: "win" }, 0.03).clip, CLIPS.sprint, "running to the corner is not interrupted");
  const st = { phase: "celebrate", celebrate: { by: "a", team: "red" }, lastGoal: { team: "red", scorer: "a" } };
  assert.equal(moodFor(st, { id: "a", side: "red" }), "win");
  assert.equal(moodFor(st, { id: "c", side: "red" }), "cheer");
  assert.equal(moodFor(st, { id: "b", side: "blue" }), "lose");
  assert.equal(moodFor(st, { keeper: "red" }), "cheer");
  assert.equal(moodFor(st, { keeper: "blue" }), "lose");
  assert.equal(moodFor({ phase: "celebrate", lastGoal: { team: "blue", scorer: "ai" } }, { id: "x", side: "blue" }), "cheer", "no celebrate block: the last goal decides");
  assert.equal(moodFor({ phase: "play" }, { id: "a", side: "red" }), null);
  assert.equal(moodFor({ phase: "fulltime", result: { winner: "blue" } }, { id: "a", side: "blue" }), "cheer");
  assert.equal(moodFor({ phase: "fulltime", result: { winner: "blue" } }, { keeper: "red" }), "lose");
  assert.equal(moodFor({ phase: "fulltime", result: { winner: "draw" } }, { id: "a", side: "red" }), null);
});

test("motion: speed comes from position changes; a teleport is a reset", () => {
  const mo = createMotion();
  stepMotion(mo, 0, 0, 1 / 30);
  assert.equal(mo.speed, 0);
  for (let i = 1; i <= 30; i++) stepMotion(mo, i * 10, 0, 1 / 30); // 300 u/s
  assert.ok(Math.abs(mo.speed - 300) < 8, String(mo.speed));
  stepMotion(mo, 5000, 0, 1 / 30);
  assert.ok(mo.speed < 300, "a jump slows the estimate instead of spiking it");
  stepMotion(mo, 5000, 0, 0); // a paused replay (dt 0) doesn't divide by zero
  assert.ok(Number.isFinite(mo.speed));
});

test("facing: velocity when running, else the aim, else toward the ball; turns the short way", () => {
  assert.deepEqual(heading({ vx: 200, vy: 0, speed: 200 }, { fx: 0, fy: 1 }, { dx: -1, dy: 0 }), { dx: 200, dy: 0 });
  assert.deepEqual(heading({ vx: 0, vy: 0, speed: 0 }, { fx: 0, fy: 1 }, { dx: -1, dy: 0 }), { dx: 0, dy: 1 });
  assert.deepEqual(heading({ vx: 0, vy: 0, speed: 0 }, { fx: 0, fy: 0 }, { dx: -3, dy: 4 }), { dx: -3, dy: 4 });
  assert.ok(Math.abs(faceYaw(1, 0) - Math.PI / 2) < 1e-9 && faceYaw(0, 1) === 0, "models face +z; sim y is scene z");
  assert.ok(turnToward(3.0, -3.0, 0.1) > 3.0, "from just under π to just over −π goes through π, not back round");
  assert.ok(Math.abs(turnToward(0, 1, 10) - 1) < 1e-9, "never overshoots");
});

const players = [
  { id: "a", body: "b1", side: "red", x: 100, y: 100, tackling: false },
  { id: "bot2", body: "bot2", side: "blue", x: 300, y: 100, tackling: false },
];
const st = { players, keepers: [{ team: "red", x: 20, y: 350, holding: false }, { team: "blue", x: 1080, y: 350, holding: false }], ball: { x: 110, y: 100, z: 0, vx: 0, vy: 0, owner: null } };

test("events become cues: kicks, passes, headers, tricks, duels, saves, throws", () => {
  assert.deepEqual(cuesFromEvent({ t: "kick", by: "a" }, st), [{ body: "b1", kind: "kick", side: 0 }], "a phone id maps to its body");
  assert.equal(cuesFromEvent({ t: "pass", by: "bot2" }, st)[0].kind, "pass");
  assert.equal(cuesFromEvent({ t: "loft", by: "a" }, st)[0].kind, "loft");
  assert.equal(cuesFromEvent({ t: "header", by: "a" }, st)[0].kind, "header");
  assert.equal(cuesFromEvent({ t: "trick", by: "a", kind: "panna", ok: true }, st)[0].kind, "trick");
  assert.equal(cuesFromEvent({ t: "duel", result: "won", by: "bot2", on: "a" }, st).length, 2, "see the duel test below");
  assert.equal(cuesFromEvent({ t: "duel", result: "nonsense", by: "bot2", on: "a" }, st).length, 0);
  assert.deepEqual(cuesFromEvent({ t: "save", team: "red", caught: true, x: 30, y: 350 }, st), [{ body: "keeper:red", kind: "catch", side: 0 }]);
  const dive = cuesFromEvent({ t: "save", team: "red", caught: false, x: 30, y: 420 }, st)[0];
  assert.equal(dive.kind, "dive"); assert.equal(dive.body, "keeper:red");
  assert.deepEqual(cuesFromEvent({ t: "throw", team: "blue" }, st), [{ body: "keeper:blue", kind: "throw", side: 0 }]);
  for (const junk of [null, undefined, 3, "x", {}, { t: "kick" }, { t: "kick", by: "ghost" }, { t: "save", team: "green" }]) assert.deepEqual(cuesFromEvent(/** @type {any} */ (junk), st), []);
  assert.deepEqual(cuesFromEvent({ t: "kick", by: "a" }, null), []);
});

test("dive side is in the keeper's own frame: red faces +x, blue faces −x", () => {
  assert.equal(diveSideOf({ team: "red", y: 350 }, { y: 400 }), 1);
  assert.equal(diveSideOf({ team: "red", y: 350 }, { y: 300 }), -1);
  assert.equal(diveSideOf({ team: "blue", y: 350 }, { y: 400 }), -1, "the same ball is on the other hand");
  assert.equal(diveSideOf({ team: "blue", y: 350 }, null), -1);
});

test("with no events (a replay) cues come from comparing frames", () => {
  const frame = (over = {}, ball = {}, ps = players, ks = st.keepers) => ({ ...st, players: ps, keepers: ks, ball: { ...st.ball, ...ball }, ...over });
  const lunge = cuesFromStates(frame(), frame({}, {}, [{ ...players[0], tackling: true }, players[1]]));
  assert.deepEqual(lunge, [{ body: "b1", kind: "tackle" }]);
  const kick = cuesFromStates(frame(), frame({}, { vx: 700, vy: 0 }));
  assert.deepEqual(kick, [{ body: "b1", kind: "kick" }], "a ball that suddenly leaves a body is its kick");
  assert.equal(cuesFromStates(frame(), frame({}, { vx: 700, vz: 500, z: 30 }))[0].kind, "loft");
  assert.deepEqual(cuesFromStates(frame({}, { x: 900, y: 600 }), frame({}, { x: 900, y: 600, vx: 700 })), [], "nobody near the ball: no kick");
  const rolling = frame({}, { vx: 400, vy: 0 });
  assert.deepEqual(cuesFromStates(rolling, frame({}, { vx: 400, vy: 0, owner: "bot2" })), [{ body: "bot2", kind: "receive" }]);
  assert.deepEqual(cuesFromStates(frame(), frame({}, { owner: "bot2" })), [], "a still ball picked up is not a receive");
  const hold = cuesFromStates(frame(), frame({}, {}, players, [{ ...st.keepers[0], holding: true }, st.keepers[1]]));
  assert.deepEqual(hold, [{ body: "keeper:red", kind: "catch" }]);
  const held = frame({}, {}, players, [{ ...st.keepers[0], holding: true }, st.keepers[1]]);
  assert.deepEqual(cuesFromStates(held, frame()), [{ body: "keeper:red", kind: "throw" }]);
  for (const junk of [[null, null], [frame(), null], [{}, {}]]) assert.deepEqual(cuesFromStates(/** @type {any} */ (junk[0]), /** @type {any} */ (junk[1])), []);
});

test("clip cues: frames inside the stepped interval only, never going backwards", () => {
  const f = (t, vx) => ({ t, s: { ...st, ball: { ...st.ball, vx } } });
  const frames = [f(0, 0), f(0.033, 0), f(0.066, 800), f(0.1, 800)];
  assert.deepEqual(cuesInClip(frames, 0, 0.05), []);
  assert.deepEqual(cuesInClip(frames, 0.05, 0.07), [{ body: "b1", kind: "kick" }]);
  assert.deepEqual(cuesInClip(frames, 0.07, 0.2), []);
  assert.deepEqual(cuesInClip(frames, 0.2, 0.01), [], "the second pass starting over");
  assert.deepEqual(cuesInClip([], 0, 1), []);
});

// ---------- round 4: standing tackle, stumble, shove, turns ----------

test("the slide plays Slide_Start for exactly the sim's lunge, the drop lands on the floor as it ends, then the floor pose is held", () => {
  assert.equal(CLIPS.tackle, "Slide_Start"); assert.equal(CLIPS.slideUp, "Slide_Exit");
  assert.ok(CLIPS_NEEDED.includes("Slide_Start") && CLIPS_NEEDED.includes("Slide_Exit"));
  assert.ok(!CLIPS_NEEDED.includes("MX_Tackle_Stand") && !CLIPS_NEEDED.includes("MX_Tackle_Slide"), "neither the standing tackle nor the Mixamo flip");
  const m = createMachine(); trigger(m, "tackle");
  const a = stepMachine(m, { mps: 7 }, 0.01), b = stepMachine(m, { mps: 7 }, LUNGE + 0.02);
  assert.equal(a.clip, CLIPS.tackle); assert.equal(b.clip, CLIPS.tackle);
  const s = SHOTS.tackle.steps(1, 7);
  assert.equal(s[0].dur, LUNGE); assert.ok(Math.abs(s[0].start + s[0].speed * s[0].dur - SLIDE.drop) < 1e-9, "the drop lands on the floor as the sim's slide ends");
  assert.equal(s[1].start, SLIDE.drop, "then the floor pose is held");
  assert.notEqual(a.key, b.key, "the floor pose is its own step");
  trigger(m, "carry"); assert.equal(m.shot, null, "a lunge in progress is cut by a carry cue");
});

test("a slide that missed lies and gets up inside the sim's STUMBLE, carrying on from where the slide was; a won one gets up in RECOVERY", () => {
  assert.deepEqual([LUNGE, STUMBLE_LEN, RECOVER_LEN], [0.4, 0.8, 0.35], "the sim's windows (tackle.js)");
  const end = (/** @type {any[]} */ steps) => steps.reduce((t, st) => t + st.dur, 0);
  for (const from of [undefined, 0, 0.2, SLIDE.drop]) {
    const w = SHOTS.whiff.steps(1, 0, from), r = SHOTS.recover.steps(1, 0, from);
    assert.ok(Math.abs(end(w) - STUMBLE_LEN) < 1e-9, `whiff from ${from} fills STUMBLE`);
    assert.ok(Math.abs(end(r) - RECOVER_LEN) < 1e-9, `recover from ${from} fits RECOVERY`);
    for (const [name, steps] of [["whiff", w], ["recover", r]]) {
      const last = steps[steps.length - 1];
      assert.equal(last.clip, CLIPS.slideUp, `${name}: ends in the roll up`);
      assert.ok(last.start >= 0 && last.start + last.speed * last.dur >= SLIDE.up * 0.9, `${name} from ${from}: up to standing`);
      assert.ok(last.speed <= 3 + 1e-9, `${name}: the get-up is not a blur`);
    }
    assert.ok(w.some((st) => st.clip === CLIPS.tackle && st.start >= SLIDE.drop - 1e-9) || from === undefined || from < SLIDE.drop, "a whiff lies on the floor first");
  }
  const m = createMachine(); trigger(m, "tackle"); stepMachine(m, { mps: 6 }, LUNGE); // the whole slide, no contact: the stumble starts at the floor pose
  trigger(m, "whiff"); assert.equal(m.shot && m.shot.steps[0].start, SLIDE.drop, "from the floor pose");
  const x = createMachine(); trigger(x, "tackle"); stepMachine(x, { mps: 6 }, 0.1); trigger(x, "whiff");
  const c = /** @type {any} */ (x.shot).steps[0].start; assert.ok(c > 0 && c < SLIDE.drop, `contact mid-slide: the whiff goes on from ${c}`);
  assert.equal(stepMachine(x, { mps: 0.5 }, 0.01).clip, CLIPS.tackle);
  assert.equal(stepMachine(x, { mps: 0.5 }, STUMBLE_LEN - 0.1).clip, CLIPS.slideUp, "late in the stumble: getting up");
  assert.notEqual(stepMachine(x, { mps: 0.5 }, 0.2).clip, CLIPS.slideUp);
  assert.equal(trigger(x, "whiff"), true);
  const y = createMachine(); trigger(y, "whiff"); assert.equal(trigger(y, "whiff"), false, "the duel event and the state flag don't restart it");
  const p = { id: "a", x: 0, y: 0, side: "red" };
  const cues = cuesFromStates({ ball: { x: 0, y: 0 }, players: [{ ...p }] }, { ball: { x: 0, y: 0 }, players: [{ ...p, stumbling: true }] });
  assert.deepEqual(cues, [{ body: "a", kind: "whiff" }]);
});

test("a dispossessed carrier staggers with the shove clip, and with the leg-hit clip when he was at pace", () => {
  const slow = createMachine(); trigger(slow, "stagger", 0, 2);
  const fast = createMachine(); trigger(fast, "stagger", 0, 7);
  assert.equal(stepMachine(slow, { mps: 2 }, 0.01).clip, CLIPS.stagger);
  assert.equal(stepMachine(fast, { mps: 7 }, 0.01).clip, CLIPS.staggerHard);
  assert.deepEqual([CLIPS.stagger, CLIPS.staggerHard, CLIPS.flinch], ["MX_Shoved_Walk", "MX_Hit_Legs", "MX_Shoved_Stand"]);
});

test("turn choice: > 115 deg is a 180 (fast variants at pace), 70-115 deg the lighter turn, mirrored for the left; slow or gentle plays none", () => {
  const d = (x) => x * Math.PI / 180;
  assert.equal(pickTurn(d(150), 4.5), CLIPS.turn180L); assert.equal(pickTurn(d(-150), 4.5), CLIPS.turn180R);
  assert.equal(pickTurn(d(170), 6.5), CLIPS.turnFastL); assert.equal(pickTurn(d(-170), 6.5), CLIPS.turnFastR);
  assert.equal(pickTurn(d(90), 4.5), CLIPS.turnL); assert.equal(pickTurn(d(-90), 4.5), CLIPS.turnR);
  assert.equal(pickTurn(d(90), 6.5), CLIPS.turnSprintL); assert.equal(pickTurn(d(-90), 6.5), CLIPS.turnSprintR);
  assert.equal(pickTurn(d(150), 2), null); assert.equal(pickTurn(d(40), 6), null);
  for (const [clip, t] of Object.entries(TURNS)) { assert.ok(CLIPS_NEEDED.includes(clip), clip); assert.ok(t.speed > 1 && (t.end - t.start) / t.speed < 0.7, `${clip} takes about half a second`); }
  assert.ok(TURN.reverse > Math.PI / 2);
});

test("a turn clip spreads the heading change over its turning stretch, is interruptible, and hands the loop the planted foot", () => {
  const m = createMachine(); assert.equal(startTurn(m, CLIPS.turn180L), true);
  let last = -1, after = null;
  for (let i = 0; i < 60 && !after; i++) { const p = stepMachine(m, { mps: 5 }, 1 / 60); if (p.turn !== undefined) { assert.ok(p.turn >= last - 1e-9, "monotonic"); last = p.turn; } else after = p; }
  assert.ok(last > 0.95, `finished the turn: ${last}`);
  assert.ok(after);
  assert.equal(after.clip, CLIPS.jog); assert.ok(after.phase !== undefined, "the loop starts at the exit foot's contact");
  assert.ok(Math.abs(after.phase - (CONTACTS[CLIPS.jog].L[0] + 0.04)) < 1e-6, "left foot planted at the end of the left turn");
  const k = createMachine(); startTurn(k, CLIPS.turnR); assert.equal(trigger(k, "kick"), true, "a kick interrupts a turn");
  const s = createMachine(); startTurn(s, CLIPS.turnR); stepMachine(s, { mps: 5 }, 0.1); stepMachine(s, { mps: 0 }, 0.2); assert.equal(s.shot, null, "a body held still drops the turn");
  const w = createMachine(); trigger(w, "whiff"); assert.equal(startTurn(w, CLIPS.turnR), false, "a turn never cuts a stumble");
});

test("siuu: the event cues a celebrate one-shot on the scorer's body, which plays CEL for 2.4 s then returns to idle", () => {
  const st = { players: [{ id: "p1", body: "p1", side: "red" }], keepers: [], ball: { owner: null } };
  assert.deepEqual(cuesFromEvent({ t: "siuu", by: "p1" }, st), [{ body: "p1", kind: "celebrate", side: 0 }]);
  assert.deepEqual(cuesFromEvent({ t: "siuu", by: "nobody" }, st), []);
  const m = createMachine(); assert.equal(trigger(m, "celebrate"), true);
  assert.equal(stepMachine(m, { mps: 0 }, 0.05).clip, CEL);
  assert.deepEqual(run(m, { mps: 0 }, 3), [CEL, CLIPS.idle]);
});

test("siuu on the run waits: no celebrate shot while the body runs, it starts once the body is still", () => {
  const m = createMachine();
  assert.equal(trigger(m, "celebrate", 0, 7), false, "running at 7 m/s: not started");
  assert.equal(stepMachine(m, { mps: 7 }, 0.1).clip, CLIPS.sprint, "it keeps running, nothing glides");
  assert.equal(m.shot, null);
  const p = stepMachine(m, { mps: 0 }, 0.05);
  assert.equal(p.clip, CEL); assert.equal(m.shot && m.shot.kind, "celebrate");
  const late = createMachine(); trigger(late, "celebrate", 0, 7);
  for (let i = 0; i < 200; i++) stepMachine(late, { mps: 7 }, 0.05); // 10 s of running: the tap is stale
  assert.notEqual(stepMachine(late, { mps: 0 }, 0.05).clip, CEL);
});
