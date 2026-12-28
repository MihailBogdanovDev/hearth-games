// anim3d.js: sim state -> clip choice (docs/34 §7.1). The drawn impact frame lands on the sim's first active tick; jumps hand over to the fall; the ult cinematic holds the hit pose.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { poseFor, strikeTiming, SPEED, LIE_S, CLIP_OF, CLIPS_NEEDED, reactionFor, pairFor, hitFor, FIST_CLIP, MAX_SPEED, clipOfMove, PAIR, GETUP, CINE_T, ENTRY_TICKS } from "../screen/anim3d.js";
import { MOVES, movesOf } from "../moves.js";
import { CANE_IMPACT } from "../screen/cane.js";
import { CAST } from "../cast.js";

const meta = JSON.parse(readFileSync(fileURLToPath(new URL("../assets/clips.json", import.meta.url)), "utf8"));
import { STATES } from "../fighter.js";
const fighter = (o = {}) => ({ state: "idle", move: null, mt: 0, char: "snaps", since: 0, y: 0, ...o });

test("every MoveId and state has a clip present in clips.json (no exemptions)", () => {
  for (const id of Object.keys(MOVES)) assert.ok(CLIP_OF[id], `${id} has a clip`);
  for (const s of STATES) assert.ok(CLIP_OF[s], `${s} has a clip`);
  for (const [k, c] of Object.entries(CLIP_OF)) assert.ok(meta[c], `${k} -> ${c} is in clips.json`);
  for (const c of CLIPS_NEEDED) assert.ok(meta[c], `${c} is in clips.json`);
  for (const [id, a] of Object.entries(CAST)) assert.ok(meta[a.ultClip], `${id} ult ${a.ultClip}`);
  assert.ok(meta[FIST_CLIP] && CLIPS_NEEDED.includes(FIST_CLIP));
  assert.ok(!CLIPS_NEEDED.some((c) => /TD_|GNP|GRD_|LOCK_|CLN_|SPR_|SLIP_|Idle_MMA|Liver_/.test(c)), "no Cage Night clips");
});

test("idle, footwork from the velocity along the facing, dash and back-hop", () => {
  assert.equal(poseFor(fighter(), meta).clip, "FT_Idle");
  assert.equal(poseFor(fighter({ state: "walk", mv: { fwd: 1.4 } }), meta).clip, "FT_Step_Fwd");
  assert.equal(poseFor(fighter({ state: "walk", mv: { fwd: -1.1 } }), meta).clip, "FT_Step_Back");
  const s = poseFor(fighter({ state: "walk", mv: { fwd: 2.2 } }), meta);
  assert.ok(s.loop && s.speed >= 0.75 && s.speed <= 1.5);
  assert.equal(poseFor(fighter({ state: "walk", mv: { fwd: 0 } }), meta).clip, "FT_Idle", "pushing against the wall: idle");
  assert.deepEqual([poseFor(fighter({ state: "dash" }), meta).clip, poseFor(fighter({ state: "dash" }), meta).loop], ["FT_Run", true]);
  assert.equal(poseFor(fighter({ state: "hop", since: 3 }), meta).clip, "FT_Dodge_Back");
});

test("jumps: FT_Jump_Up (0.4 s) and FT_Jump_InPlace (0.73 s) hand over to FT_Fall_Idle (loop) for the rest of the air time", () => {
  assert.equal(poseFor(fighter({ state: "prejump", since: 1, jt: 1 }), meta).clip, "FT_Jump_Up");
  const up = (jt) => poseFor(fighter({ state: "air", jt, since: jt - 3 }), meta);
  assert.equal(up(3).clip, "FT_Jump_Up");
  assert.equal(up(0.4 * 30 - 0.5).clip, "FT_Jump_Up");
  for (const jt of [13, 15, 19]) { const p = up(jt); assert.deepEqual([p.clip, p.loop], ["FT_Fall_Idle", true], `neutral jump at tick ${jt}`); }
  const fwd = (jt) => poseFor(fighter({ state: "air", jt, since: jt - 3, jumpFwd: true }), meta);
  assert.equal(fwd(3).clip, "FT_Jump_InPlace");
  const lastIn = meta.FT_Jump_InPlace.dur / 1.3 * 30;
  assert.equal(fwd(lastIn - 1).clip, "FT_Jump_InPlace");
  assert.equal(fwd(lastIn + 1).clip, "FT_Fall_Idle");
  assert.equal(fwd(19).clip, "FT_Fall_Idle", "the rest of the 19 ticks is the fall");
  assert.ok(poseFor(fighter({ state: "air", jt: 8, since: 5 }), meta).t > 0, "clip time follows the jump timer");
  assert.equal(poseFor(fighter({ state: "land" }), meta).clip, "FT_Land");
});

test("AIR_Hit and WALL_Splat hold their last frame while the state lasts", () => {
  const air = poseFor(fighter({ state: "hitstun", y: 0.5, air: true, since: 40 }), meta);
  assert.deepEqual([air.clip, air.hold, air.loop], ["AIR_Hit", true, false]);
  const wall = poseFor(fighter({ state: "hitstun", wall: true, since: 40 }), meta);
  assert.deepEqual([wall.clip, wall.hold, wall.loop], ["WALL_Splat", true, false]);
  const launched = poseFor(fighter({ state: "hitstun", y: 0.3, since: 3 }), meta);
  assert.equal(launched.clip, "FT_Launched"); assert.ok(launched.hold);
});

test("hit reactions: a light flinches (alternating sides), a heavy and a special flinch big, a sweep falls its own way", () => {
  const hit = (kind, combo, move) => poseFor(fighter({ state: "hitstun", since: 2, hit: { kind, combo, move } }), meta).clip;
  assert.equal(hit("light", 1, "L1"), "FT_Hit_Head_F");
  assert.notEqual(hit("light", 2, "L2"), hit("light", 3, "L1"));
  assert.ok(/^FT_Hit_Head_[LR]$/.test(hit("light", 3, "L1")));
  assert.equal(hit("heavy", 1, "H"), "FT_Hit_Head_Big_F");
  assert.equal(hit("special", 1, "S_FWD"), "FT_Hit_Body_Big");
  assert.equal(poseFor(fighter({ state: "knockdown", since: 4 }), meta).clip, "FT_Knockdown");
  assert.equal(poseFor(fighter({ state: "knockdown", since: 4, hit: { kind: "heavy", combo: 1, move: "SWEEP" } }), meta).clip, "FT_Sweep_Fall");
  assert.equal(poseFor(fighter({ state: "ko", since: 2 }), meta).clip, "FT_KO_Back");
  const g = poseFor(fighter({ state: "getup", since: 3 }), meta);
  assert.equal(g.clip, "FT_Get_Up"); assert.ok(g.t >= GETUP.start && g.start === GETUP.start);
  const bs = poseFor(fighter({ state: "blockstun", since: 30 }), meta);
  assert.deepEqual([bs.clip, bs.hold], ["FT_Block_High", true]); assert.ok(bs.cap !== undefined && bs.t <= bs.cap);
  assert.equal(poseFor(fighter({ state: "crushed" }), meta).clip, "FT_Dazed_Loop");
  assert.equal(poseFor(fighter({ state: "tech", since: 1 }), meta).clip, "FT_Dodge_Back");
});

test("the falls reach the mat inside the sim's 20-tick knockdown (the get-up is the next state)", () => {
  for (const [clip, speed] of [["FT_Knockdown", SPEED.fall], ["FT_Sweep_Fall", SPEED.sweep]]) assert.ok(LIE_S[clip] / speed <= 20 / 30 + 1e-9, `${clip} flat after ${(LIE_S[clip] / speed).toFixed(2)} s`);
  assert.ok(LIE_S.FT_Sweep_Fall <= meta.FT_Sweep_Fall.dur && LIE_S.FT_Knockdown <= meta.FT_Knockdown.dur);
});

test("R28: under the ult cinematic a KO / knockdown / hit fighter holds the hit pose; the fall plays once the flag drops", () => {
  for (const state of ["ko", "knockdown", "hitstun", "crushed"]) {
    const held = poseFor(fighter({ state, since: 0, cine: true }), meta);
    assert.deepEqual([held.clip, held.hold, held.t], ["AIR_Hit", true, CINE_T], state);
  }
  assert.equal(poseFor(fighter({ state: "ko", since: 0, cine: false }), meta).clip, "FT_KO_Back");
  assert.equal(poseFor(fighter({ state: "ult", move: "ULT", mt: 6, cine: true }), meta).clip, "SNP_Jaws", "the attacker keeps its ult clip");
  assert.equal(poseFor(fighter({ state: "idle", cine: true }), meta).clip, "FT_Idle");
});

test("strikes: the retime rule puts the drawn impact on the sim's first active tick; never faster than 1.6x", () => {
  let checked = 0;
  for (const c of Object.keys(CAST)) for (const [id, mv] of Object.entries(movesOf(c))) {
    const label = `${c} ${id}`, state = id === "ULT" ? "ult" : "attack";
    const clip = poseFor(fighter({ state, move: id, mt: 0, char: c }), meta).clip;
    assert.equal(clip, clipOfMove(id, c), label);
    const timing = strikeTiming(id, meta, c);
    assert.ok(timing && timing.speed >= 1 && timing.speed <= MAX_SPEED + 1e-9, label);
    const impact = (c === "silk" ? CANE_IMPACT[id] : undefined) ?? meta[clip].impact;
    if (impact === undefined) { assert.deepEqual(timing, { start: 0, speed: 1 }, `${label}: no impact frame plays from 0`); continue; }
    // a start-up longer than the clip's wind-up: Snaps' DEATH ROLL on the old flying kick, played from 0 at 1x, the drawn impact comes early. Task 7 (his own clips) deletes this exemption.
    const speed = Math.min(MAX_SPEED, Math.max(1, impact / mv.startup)), start = Math.max(0, impact - mv.startup * speed) / 30;
    assert.ok(Math.abs(timing.speed - speed) < 1e-9 && Math.abs(timing.start - start) < 1e-9, label);
    const at = poseFor(fighter({ state, move: id, mt: mv.startup, char: c }), meta);
    const drawn = Math.min(meta[clip].dur, timing.start + (mv.startup * timing.speed) / 30);
    assert.ok(Math.abs(at.t - drawn) < 1e-9, label);
    if (start > 0) assert.ok(Math.abs(drawn - impact / 30) < 1e-6, `${label}: impact frame lands on the first active tick`); else assert.ok(drawn <= impact / 30 + 1e-6, `${label}: starts at 0, impact no earlier than the tick allows`);
    checked++;
  }
  assert.ok(checked >= 60);
  // the same move twice: mt goes back, the actor restarts on that; the pose carries the key
  assert.equal(poseFor(fighter({ state: "attack", move: "L1", mt: 0 }), meta).key, poseFor(fighter({ state: "attack", move: "L1", mt: 5 }), meta).key);
});

test("each animal's ult plays its own finisher clip (cast.js ultClip); Silk's own special holds the counter stance", () => {
  for (const [id, a] of Object.entries(CAST)) assert.equal(poseFor(fighter({ state: "ult", move: "ULT", mt: 3, char: id }), meta).clip, a.ultClip, id);
  const c = poseFor(fighter({ state: "attack", move: "S_OWN", mt: 5, char: "silk" }), meta);
  assert.deepEqual([c.clip, c.loop], ["CTR_Stance", true]);
  const snaps = (move) => poseFor(fighter({ state: "attack", move, mt: 12, char: "snaps" }), meta).clip;
  assert.deepEqual([snaps("S_OWN"), snaps("S_FWD"), snaps("RUSH"), snaps("S_UP")], ["SNP_Tail_Whip", "SNP_Dive", "FT_Flying_Kick", "SNP_Chomp"], "Snaps has bodies of his own (docs/42 §8)");
  // everybody else's slot draws what the animal's old move drew
  const want = { christy: "FT_Kick_Spin", dart: "FT_Throw_Obj", ringo: "FT_Throw_Obj", riot: "FT_Palm_Push", silk: "CTR_Stance" };
  for (const [char, clip] of Object.entries(want)) {
    const at = (move) => poseFor(fighter({ state: "attack", move, mt: 12, char }), meta).clip;
    assert.deepEqual([at("S_OWN"), at("S_FWD"), at("RUSH"), at("S_UP")], [clip, ...(char === "silk" ? ["FT_Body_Jab", "FT_Body_Jab"] : ["FT_Flying_Kick", "FT_Flying_Kick"]), "FT_Backflip_Upper"], char);
  }
});

test("tag: the incoming fighter runs in (FT_Run), the outgoing back-hops; a hit still wins", () => {
  const inn = poseFor(fighter({ state: "idle", entry: 2 }), meta), out = poseFor(fighter({ state: "idle", exit: 2 }), meta);
  assert.deepEqual([inn.clip, inn.loop, out.clip], ["FT_Run", true, "FT_Dodge_Back"]);
  assert.equal(poseFor(fighter({ state: "idle", entry: ENTRY_TICKS + 1 }), meta).clip, "FT_Idle");
  assert.equal(poseFor(fighter({ state: "hitstun", entry: 2, since: 1 }), meta).clip.startsWith("FT_Hit"), true);
});

test("match end: the winner celebrates, the loser loses", () => {
  assert.equal(poseFor(fighter({ won: "win" }), meta).clip, "FT_Win");
  assert.equal(poseFor(fighter({ won: "lose" }), meta).clip, "FT_Lose");
  assert.equal(poseFor(fighter({ show: "FT_Flex" }), meta).clip, "FT_Flex");
});

test("a grab that connects pairs FT_Throw_Pair_A (attacker) and _B (victim) from the same stretch of the clips; nothing else pairs", () => {
  const p = pairFor({ t: "grab", by: "a1", on: "b1", move: "GRAB" }, meta);
  assert.ok(p); assert.deepEqual([p.att.id, p.att.clip, p.mate.id, p.mate.clip], ["a1", "FT_Throw_Pair_A", "b1", "FT_Throw_Pair_B"]);
  assert.equal(p.att.pose.t, p.mate.pose.t); assert.equal(p.att.pose.speed, p.mate.pose.speed);
  assert.ok(p.att.pose.t === PAIR.from && p.att.pose.speed > 1 && PAIR.to <= meta.FT_Throw_Pair_A.dur && PAIR.to <= meta.FT_Throw_Pair_B.dur);
  assert.ok(Math.abs(PAIR.seconds - (PAIR.to - PAIR.from) / PAIR.speed) < 1e-9);
  assert.deepEqual(p.offset, meta.FT_Throw_Pair_A.pair.fit, "the clips' recorded offset rides along");
  // a catch of an animal's own: Snaps' DEATH ROLL has two clips of its own, from their first frame; his throw, and anybody else's S_FWD grab, stay the throw
  const who = { a1: "snaps", b1: "riot" }, own = pairFor({ t: "grab", by: "a1", on: "b1", move: "S_FWD" }, meta, who);
  assert.deepEqual([own.att.clip, own.mate.clip, own.att.pose.t, own.mate.pose.t], ["SNP_Roll_A", "SNP_Roll_B", 0, 0]); assert.ok(own.apart > 0 && own.att.seconds > 0 && own.mate.seconds > 0);
  for (const [by, move] of [["a1", "GRAB"], ["b1", "S_FWD"]]) assert.equal(pairFor({ t: "grab", by, on: "x", move }, meta, who).att.clip, "FT_Throw_Pair_A", `${by} ${move}`);
  assert.equal(pairFor({ t: "tech", by: "a", on: "b" }, meta), null);
  assert.equal(pairFor({ t: "grab" }, meta), null);
  assert.equal(pairFor(null, meta), null);
});

test("blocks and shoves add a push on the defender; hits are tracked for the flinch; unknown events are none", () => {
  const blk = reactionFor({ t: "block", by: "a", on: "b", move: "L1" }, meta);
  assert.deepEqual([blk.id, blk.pose.clip, blk.pose.additive], ["b", "HIT_Block", true]);
  assert.equal(reactionFor({ t: "round", round: 1 }, meta), null); assert.equal(reactionFor(null, meta), null);
  assert.deepEqual(hitFor({ t: "hit", by: "a", on: "b", move: "H" }), { id: "b", hit: { kind: "heavy", combo: 0, move: "H" } });
  assert.equal(hitFor({ t: "hit", by: "a", on: "b", move: "NOPE" }), null); assert.equal(hitFor({ t: "block", on: "b", move: "H" }), null);
  assert.equal(hitFor({ t: "grab", by: "a", on: "b", move: "GRAB" }).hit.kind, "grab");
});

test("the ult cinematic: the attacker's finisher plays over the 2.5 s shot (cineT), its impact frame at 1.95 s; without cineT it stays on the sim's tick", () => {
  for (const char of Object.keys(CAST)) {
    const clip = CAST[char].ultClip, at = (t) => poseFor(fighter({ state: "ult", move: "ULT", mt: 6, char, cine: true, cineT: t }), meta);
    assert.equal(at(0).clip, clip); assert.equal(at(0).key, `${clip}:cine`); assert.equal(at(0).t, 0);
    assert.ok(Math.abs(at(1.95).t - meta[clip].impact / 30) < 1e-9, `${char}: the impact frame at 1.95 s`);
    assert.ok(at(0.5).t < at(1.0).t && at(2.5).t <= meta[clip].dur, "moving forward through the clip, within it");
  }
  assert.equal(poseFor(fighter({ state: "ult", move: "ULT", mt: 6, cine: true }), meta).key, `${CAST.snaps.ultClip}:ULT`, "no cineT: the sim-synced strike pose");
  assert.equal(poseFor(fighter({ state: "ult", move: "ULT", mt: 6, cine: false, cineT: 1 }), meta).key, `${CAST.snaps.ultClip}:ULT`, "and not once the cinematic is over");
});
