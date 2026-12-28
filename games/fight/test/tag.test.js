// Tag (docs/34 §5.5): tag.js pure rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFighter, startPush, press, stepFighter, STAGE_HALF } from "../fighter.js";
import { resetTeam, TAG_CD, RED_SHARE, RED_REGEN, AUTO_IN_TICKS, HOP_OUT_TICKS, createTeam, canTag, requestTag, stepTeam, onKo, formTeams, activeOf, benchOf, teamOut, teamPct } from "../tag.js";
import { partnerTags } from "../ai.js";

const mk = (side = "a") => createTeam([createFighter({ id: `${side}1`, char: "snaps", side, x: side === "a" ? -1.5 : 1.5 }), createFighter({ id: `${side}2`, char: "dart", side, x: 0 })]);

test("tag blocked during hitstun/blockstun/knockdown/ult and within 4 s", () => {
  for (const st of ["hitstun", "blockstun", "knockdown", "ult", "ko", "crushed"]) {
    const t = mk(); activeOf(t).state = st;
    assert.equal(canTag(t, 1000), false, st);
    assert.equal(requestTag(t, 1000), null, st);
  }
  const t = mk();
  assert.equal(canTag(t, 0), true, "the first tag of a round is free");
  assert.ok(requestTag(t, 500)); for (let i = 0; i < 12; i++) stepTeam(t, 1 / 30);
  assert.equal(canTag(t, 500 + TAG_CD - 1), false);
  assert.equal(canTag(t, 500 + TAG_CD), true, "after 4 s");
  const u = mk(); assert.ok(requestTag(u, 10)); for (let i = 0; i < 12; i++) stepTeam(u, 1 / 30);
  assert.equal(canTag(u, 10 + TAG_CD), true);
});

test("tag-in enters with RUSH from own edge, outgoing invuln 10 t", () => {
  const t = mk("b"), a = activeOf(t), b = benchOf(t);
  assert.equal(b.x, STAGE_HALF + 1, "benched: parked off stage at the team edge");
  const opp = createFighter({ id: "o", char: "riot", side: "a", x: 0 });
  const ev = requestTag(t, 100, opp);
  assert.deepEqual(ev, { type: "tag", team: "b", in: "b2", out: "b1" });
  assert.equal(activeOf(t), b);
  assert.equal(b.x, STAGE_HALF);
  assert.equal(b.state, "attack"); assert.equal(b.move, "RUSH"); assert.equal(b.facing, -1);
  assert.equal(a.state, "hop"); assert.equal(a.invuln, HOP_OUT_TICKS);
  for (let i = 0; i < HOP_OUT_TICKS; i++) { assert.equal(t.leaving?.f, a); stepTeam(t, 1 / 30); }
  assert.equal(t.leaving, null);
  assert.equal(a.x, STAGE_HALF + 1, "then on the bench");
  const t2 = mk("a"); const far = createFighter({ id: "o", char: "riot", side: "b", x: 4 });
  requestTag(t2, 100, far);
  assert.ok(Math.abs(activeOf(t2).x - far.x) <= 5 + 1e-9, "never beyond MAX_GAP of the opponent");
});

test("50 % of damage is red, bench regens 10/s up to red (R43: was 20)", () => {
  assert.equal(RED_REGEN, 10);
  const t = mk(), a = activeOf(t);
  a.hpNow -= 200; stepTeam(t, 1 / 30);
  assert.equal(a.red, 200 * RED_SHARE);
  requestTag(t, 0); for (let i = 0; i < HOP_OUT_TICKS; i++) stepTeam(t, 1 / 30);
  const hp0 = a.hpNow;
  for (let i = 0; i < 30; i++) stepTeam(t, 1 / 30);
  assert.ok(Math.abs(a.hpNow - (hp0 + RED_REGEN)) < 1e-6, "10 HP in one second");
  assert.ok(Math.abs(a.red - (100 - (a.hpNow - (a.hpMax - 200)))) < 1e-6, "regen spends red");
  for (let i = 0; i < 300; i++) stepTeam(t, 1 / 30);
  assert.ok(Math.abs(a.hpNow - (a.hpMax - 100)) < 1e-6, "capped at the red amount");
  assert.equal(a.red, 0);
  const b = activeOf(t); b.hpNow -= 100; for (let i = 0; i < 60; i++) stepTeam(t, 1 / 30);
  assert.equal(b.hpNow, b.hpMax - 100, "the active never regenerates");
});

test("active KO -> partner auto-in after 30 t; both KO -> round lost", () => {
  const t = mk(), a = activeOf(t), b = benchOf(t);
  a.hpNow = 0; a.state = "ko";
  assert.deepEqual(onKo(t, 5), { teamOut: false });
  assert.equal(canTag(t, 9999), false, "no manual tag while the swap is pending");
  let evs = [];
  for (let i = 0; i < AUTO_IN_TICKS - 1; i++) evs.push(...stepTeam(t, 1 / 30, null, 6 + i));
  assert.equal(evs.length, 0); assert.equal(activeOf(t), a);
  evs = stepTeam(t, 1 / 30, null, 40);
  assert.deepEqual(evs, [{ type: "tag", team: "a", in: "a2", out: "a1", auto: true }]);
  assert.equal(activeOf(t), b); assert.equal(b.state, "idle"); assert.equal(b.x, -STAGE_HALF); assert.equal(b.move, null, "no RUSH on an auto-in");
  assert.equal(t.out[0], true);
  b.hpNow = 0; b.state = "ko";
  assert.deepEqual(onKo(t, 100), { teamOut: true });
  assert.equal(teamOut(t), true);
  assert.equal(stepTeam(t, 1 / 30).length, 0);
});

test("team HP % sums both fighters", () => {
  const t = mk(); assert.equal(teamPct(t), 100);
  activeOf(t).hpNow = 0; assert.ok(teamPct(t) > 40 && teamPct(t) < 60);
});

test("out persists for the round; resetTeam brings everybody back", () => {
  const t = mk(), a = activeOf(t);
  a.hpNow = 0; a.state = "ko"; onKo(t, 1);
  for (let i = 0; i < 100; i++) stepTeam(t, 1 / 30, null, i);
  assert.equal(t.out[0], true, "still out 100 ticks later");
  a.hpNow = a.hpMax; a.state = "idle"; resetTeam(t);
  assert.deepEqual(t.out, [false, false]); assert.equal(activeOf(t), t.members[0]); assert.equal(benchOf(t).x, STAGE_HALF * -1 - 1);
  assert.equal(canTag(t, 0), true, "cooldown cleared");
});

test("KO of the incoming fighter during the outgoing's hop-out: the hopper walks back in after 30 t", () => {
  const t = mk(), a = activeOf(t), b = benchOf(t);
  requestTag(t, 100);
  stepTeam(t, 1 / 30); stepTeam(t, 1 / 30); // mid hop
  b.hpNow = 0; b.state = "ko";
  assert.deepEqual(onKo(t, 102), { teamOut: false });
  let ev = [];
  for (let i = 0; i < AUTO_IN_TICKS + 2 && !ev.length; i++) ev = stepTeam(t, 1 / 30, null, 103 + i);
  assert.equal(ev.length, 1); assert.equal(ev[0].in, a.id);
  assert.equal(activeOf(t), a); assert.equal(a.state, "idle"); assert.equal(a.x, -STAGE_HALF); assert.equal(t.leaving, null);
  assert.equal(t.out[1], true);
});

test("partnerTags: no tag into a worse state (no ping-pong)", () => {
  assert.equal(partnerTags(20, true, 15), false);
  assert.equal(partnerTags(20, true, 60), true);
});

test("formTeams pairs humans first; 3 humans -> 2 teams, one with a bot partner", () => {
  const r = formTeams([{ id: "h1", human: true }, { id: "h2", human: true }, { id: "h3", human: true }]);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0].members.map((m) => m.id), ["h1", "h2"]);
  assert.equal(r[1].members[0].id, "h3"); assert.equal(r[1].members[1].human, false);
  const q = formTeams([{ id: "b1", human: false }, { id: "h1", human: true }, { id: "h2", human: true }, { id: "b2", human: false }]);
  assert.deepEqual(q.map((x) => x.members.map((m) => m.id)), [["h1", "h2"], ["b1", "b2"]], "humans first, bots fill");
  assert.equal(formTeams([{ id: "h1", human: true }]).length, 1);
  const many = formTeams(Array.from({ length: 8 }, (_, i) => ({ id: `h${i}`, human: true })));
  assert.equal(many.length, 4);
  assert.equal(new Set(many.flatMap((x) => x.members.map((m) => m.id))).size, 8);
});

test("bot partner tags at < 30 % when allowed", () => {
  assert.equal(partnerTags(29.9, true), true);
  assert.equal(partnerTags(30, true), false);
  assert.equal(partnerTags(10, false), false);
});

test("a new round leaves no push behind: a new fighter has none, and resetTeam clears the benched one's", () => {
  assert.equal(createFighter({ id: "x", char: "snaps", side: "a", x: 0 }).push, null);
  const t = mk(), bench = benchOf(t);
  startPush(bench, 1); assert.ok(bench.push);
  resetTeam(t);
  assert.equal(bench.push, null);
});

test("a tag leaves no way out behind: a press buffered after sliding off a body does not turn the other one away", () => {
  const t = mk("b"), opp = createFighter({ id: "o", char: "riot", side: "a", x: 3.5 });
  const inn = benchOf(t);
  inn.aside = -1; inn.landed = true; opp.aside = 1;
  assert.ok(requestTag(t, 100, opp));
  assert.deepEqual([inn.aside, inn.landed, opp.aside], [0, false, 0]);
  inn.state = "idle"; inn.move = null; press(inn, "heavy", 0, 0, 101); stepFighter(inn, opp, 101);
  assert.equal(inn.facing, -1, "toward the opponent");
});
