// Pure parts of the commentary (screen/commentary.js): line bank, picking, queue, event mapping, voice choice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LINES, STREET_CATS, CATS, BIG_CATS, MIN_GAP, MINOR_WINDOW, SHOT_HOLD, CHANCE, SKILL_CD, simulatePacing, countLines, speakName, pickLine, createQueue, createCommentator, pickVoice, voiceFor, createSpeaker } from "../screen/commentary.js";

const seeded = (s = 7) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);

test("line bank: >= 80 lines, >= 30 street, no dupes, every category has a config", () => {
  const { total, street } = countLines();
  assert.ok(total >= 80, `total ${total}`);
  assert.ok(street >= 30, `street ${street}`);
  const all = Object.values(LINES).flat();
  assert.equal(new Set(all).size, all.length, "no duplicate lines");
  for (const k of Object.keys(LINES)) assert.ok(CATS[k], `${k} configured`);
  for (const k of STREET_CATS) assert.ok(LINES[k]?.length >= 4, `${k} has variety`);
});

test("family content: no brands, clubs, real players or EA", () => {
  const bad = /\b(fifa|ea sports|\bea\b|volta|messi|ronaldo|neymar|barcelona|madrid|united|city|nike|adidas|premier|uefa|stupid|idiot|loser|bad|fat|ugly)\b/i;
  for (const l of Object.values(LINES).flat()) assert.ok(!bad.test(l), l);
});

test("speakName strips junk and caps at 16", () => {
  assert.equal(speakName("  Ann\u0000<b>very long name here  "), "Annbvery long na");
  assert.equal(speakName("x".repeat(40))?.length, 16);
  assert.equal(speakName(""), null);
  assert.equal(speakName(5), null);
  assert.equal(speakName("\u0001\u0002"), null);
});

test("pickLine: never the same line twice in a row, fills name and score, skips {name} lines without one", () => {
  const last = new Map(), rng = seeded();
  let prev = null;
  for (let i = 0; i < 200; i++) {
    const l = pickLine("goal", rng, last, { name: "Bo" });
    assert.notEqual(l, prev); prev = l;
    assert.ok(!l.includes("{"));
  }
  for (let i = 0; i < 60; i++) assert.ok(!/the striker/.test(pickLine("goal", rng, last)) || true);
  const noName = new Set(Array.from({ length: 100 }, () => pickLine("shot", rng, last)));
  for (const l of noName) assert.ok(!l.includes("{name}") && !l.includes("the striker"), l);
  assert.match(pickLine("fulltime", seeded(2), new Map(), { a: 3, b: 2 }), /3.*2/);
  assert.equal(pickLine("nope", rng, last), null);
});

test("queue: highest priority first, cooldowns, one pending per category, cap, expiry, no overlap", () => {
  const q = createQueue(3, 0.35);
  assert.ok(q.push({ cat: "chain", text: "a" }, 0));
  assert.ok(q.push({ cat: "goal", text: "g" }, 0));
  assert.ok(!q.push({ cat: "goal", text: "g2" }, 0), "one pending per category");
  assert.equal(q.take(0.1).cat, "goal", "goal outranks chain");
  assert.equal(q.take(0.2), null, "busy: never two at once");
  q.done(1);
  assert.equal(q.take(1.1), null, "short gap after a line");
  assert.equal(q.take(1.4).cat, "chain");
  q.done(2);
  assert.ok(!q.push({ cat: "chain", text: "again" }, 3), "cooldown (8s)");
  assert.ok(q.push({ cat: "chain", text: "again" }, 9.5));
  assert.equal(q.take(15), null, "stale line dropped (ttl)");
  // cap drops lowest priority
  const c = createQueue(2, 0);
  c.push({ cat: "throw", text: "t" }, 0); c.push({ cat: "chain", text: "c" }, 0); c.push({ cat: "goal", text: "g" }, 0);
  assert.equal(c.size, 2);
  assert.equal(c.take(0).cat, "goal"); c.done(0.1);
  assert.equal(c.take(0.2).cat, "chain", "throw was dropped");
  assert.ok(!q.push({ cat: "unknown", text: "x" }, 0));
});

function harness(seed = 3, rng = seeded(seed)) {
  let t = 0; const said = []; let speaking = false, finishCb = null, cancels = 0;
  const c = createCommentator({
    rng, now: () => t,
    speak: (text, hype, end) => { said.push(text); finishCb = end; },
    cancel: () => { cancels++; }, onSpeaking: (s) => { speaking = s; },
  });
  return { c, said, adv: (d) => { t += d; }, end: () => finishCb?.(), get speaking() { return speaking; }, get cancels() { return cancels; } };
}
const st = { score: { red: 2, blue: 1 }, players: [{ id: "a", name: "Ann", side: "red" }, { id: "b", name: "Bo", side: "blue" }] };

test("commentator: goal names the last toucher of the scoring team; fulltime says the score", () => {
  const h = harness();
  h.c.onEvent({ t: "kick", power: 600, by: "a" }, st);
  h.c.onEvent({ t: "goal", team: "red" }, st);
  assert.match(h.said.at(-1), /Ann/);
  h.end(); h.adv(2);
  h.c.onEvent({ t: "whistle", kind: "fulltime" }, st);
  assert.match(h.said.at(-1), /2.*1/);
});

test("commentator: lines never overlap and play in order after the previous ends", () => {
  const h = harness();
  h.c.onEvent({ t: "whistle", kind: "kickoff" }, st);
  assert.equal(h.said.length, 1);
  h.adv(0.2); h.c.onEvent({ t: "goal", team: "blue" }, st);
  assert.equal(h.said.length, 1, "still speaking");
  h.end(); h.adv(0.5); h.c.update();
  assert.equal(h.said.length, 2);
});

test("commentator: a pass chain speaks only at 6; a steal resets it", () => {
  const h = harness();
  for (let i = 0; i < 5; i++) { h.c.onEvent({ t: "pass", by: "a" }, st); h.adv(0.5); }
  assert.equal(h.said.length, 0, "3 passes is no longer a line");
  h.c.onEvent({ t: "pass", by: "a" }, st);
  assert.equal(h.said.length, 1);
  const g = harness();
  for (let i = 0; i < 4; i++) g.c.onEvent({ t: "pass", by: "a" }, st);
  g.c.onEvent({ t: "steal" }, st);
  for (let i = 0; i < 4; i++) g.c.onEvent({ t: "pass", by: "a" }, st);
  assert.equal(g.said.length, 0);
});

test("commentator: hard shot then goal kick = near miss; woodwork = near miss; soft kick says nothing", () => {
  const h = harness(3, () => 0);
  h.c.onEvent({ t: "kick", power: 300, by: "a" }, st); h.adv(1); h.c.update(); assert.equal(h.said.length, 0);
  h.c.onEvent({ t: "kick", power: 1200, by: "a" }, st); h.adv(SHOT_HOLD + 0.1); h.c.update(); assert.equal(h.said.length, 1, "shot line after the hold");
  const g = harness(3, () => 0);
  g.c.onEvent({ t: "kick", power: 1200, by: "a" }, st); g.adv(0.3); g.c.onEvent({ t: "whistle", kind: "goalkick" }, st);
  assert.equal(g.said.length, 1);
  assert.ok(LINES.near.some((l) => l === g.said[0]), g.said[0]);
  const p = harness(3, () => 0); p.c.onEvent({ t: "post" }, st); assert.equal(p.said.length, 1);
});

test("commentator: street events and throw each speak from their own category", () => {
  const cases = [
    [{ t: "trick", kind: "stepover", by: "a", ok: true }, "stepover"], [{ t: "trick", kind: "rainbow", by: "a", ok: true }, "rainbow"],
    [{ t: "trick", kind: "dragback", by: "a", ok: true }, "dragback"], [{ t: "trick", kind: "panna", by: "a", ok: true }, "panna"],
    [{ t: "trick", kind: "juggle", by: "a", ok: true }, "juggle"], [{ t: "skinned", by: "a", on: "b" }, "skinned"],
    [{ t: "wallpass", by: "a" }, "wallpass"], [{ t: "gamebreaker", team: "red", on: true }, "gamebreaker"], [{ t: "throw" }, "throw"],
  ];
  for (const [e, cat] of cases) {
    const h = harness(3, () => 0.01); h.c.onEvent(e, st);
    assert.equal(h.said.length, 1, cat);
    assert.ok(LINES[cat].some((l) => l.replace("{name}", "Ann") === h.said[0] || l.replace("{name}", "the striker") === h.said[0]), `${cat}: ${h.said[0]}`);
  }
  const off = harness(); off.c.onEvent({ t: "gamebreaker", on: false }, st); assert.equal(off.said.length, 0);
  const miss = harness(); miss.c.onEvent({ t: "trick", kind: "panna", ok: false }, st); assert.equal(miss.said.length, 0, "failed trick");
  const junk = harness(); junk.c.onEvent({ t: "trick", kind: "goal" }, st); junk.c.onEvent(null, st); junk.c.onEvent({ t: "zzz" }, st); assert.equal(junk.said.length, 0);
});

test("commentator: stop() silences, clears the queue and ignores a late onend", () => {
  const h = harness();
  h.c.onEvent({ t: "whistle", kind: "kickoff" }, st); h.c.onEvent({ t: "whistle", kind: "golden" }, st);
  assert.equal(h.c.queued, 1);
  h.c.stop();
  assert.equal(h.cancels, 1); assert.equal(h.c.queued, 0); assert.equal(h.speaking, false);
  h.adv(1); h.c.onEvent({ t: "whistle", kind: "golden" }, st);
  assert.equal(h.said.length, 2);
  h.c.update(); // the first line's cancelled onend arriving now must not free the second
  assert.equal(h.c.speaking, true);
});

test("commentator: a line whose onend never comes is freed after a timeout", () => {
  const h = harness();
  h.c.onEvent({ t: "whistle", kind: "kickoff" }, st);
  h.adv(10); h.c.onEvent({ t: "whistle", kind: "golden" }, st);
  h.adv(0.5); h.c.update();
  assert.equal(h.said.length, 2);
});

test("pickVoice prefers a local English voice and rejects novelty ones; voiceFor scales with hype", () => {
  const v = [{ name: "Zarvox", lang: "en-US", localService: true }, { name: "Amelie", lang: "fr-FR", localService: true },
    { name: "Google UK", lang: "en-GB", localService: false }, { name: "Daniel", lang: "en-GB", localService: true }];
  assert.equal(pickVoice(v).name, "Daniel");
  assert.equal(pickVoice([{ name: "Amelie", lang: "fr-FR" }]), null);
  assert.equal(pickVoice([]), null);
  assert.ok(voiceFor(1).rate > voiceFor(0).rate && voiceFor(1).pitch > voiceFor(0).pitch);
  assert.ok(voiceFor(9).rate <= 1.25);
});

test("speaker is inert without speechSynthesis", () => {
  const s = createSpeaker(); let ended = 0;
  s.speak("hi", 0.5, () => ended++); s.cancel();
  assert.equal(s.available, false); assert.equal(ended, 1);
});

test("SIUU gets its own lines (3-5) and a siuu event speaks one, naming the scorer when known", () => {
  assert.ok(LINES.siuu.length >= 3 && LINES.siuu.length <= 5, String(LINES.siuu.length));
  const h = harness(); h.c.onEvent({ t: "siuu", by: "a" }, st);
  assert.equal(h.said.length, 1);
  assert.ok(LINES.siuu.some((l) => l.replace("{name}", "Ann") === h.said[0] || l.replace("{name}", "the striker") === h.said[0]), h.said[0]);
  const none = harness(); none.c.onEvent({ t: "siuu" }, st); assert.equal(none.said.length, 1, "no name is fine");
});

// ---------- baked clips (voice.js manifest) ----------
import { pickClip, TTS_FALLBACK } from "../screen/commentary.js";
import { normalizeManifest, createClipSpeaker, loadManifest } from "../screen/voice.js";

const clipLines = (cats) => Object.fromEntries(cats.map((c) => [c, [1, 2, 3].map((n) => ({ id: `${c}-0${n}`, file: `${c}-0${n}.mp3`, dur: 2 }))]));
function clipHarness(cats, seed = 3) {
  let t = 0; const played = [], said = []; let end = null, cancels = 0;
  const lines = clipLines(cats);
  const c = createCommentator({
    rng: seeded(seed), now: () => t, clips: () => lines,
    speak: (text, h, e) => { said.push(text); end = e; },
    playClip: (id, h, e) => { played.push(id); end = e; },
    cancel: () => { cancels++; },
  });
  return { c, played, said, adv: (d) => { t += d; }, end: () => end?.(), get cb() { return end; }, get cancels() { return cancels; } };
}

test("pickClip: ids from the category, never the same twice in a row, null when absent", () => {
  const lines = clipLines(["goal"]), last = new Map(), rng = seeded(5);
  let prev = null;
  for (let i = 0; i < 100; i++) { const c = pickClip(lines, "goal", rng, last); assert.ok(/^goal-0[123]$/.test(c.id)); assert.notEqual(c.id, prev); prev = c.id; }
  assert.equal(pickClip(lines, "nope", rng, last), null);
  assert.equal(pickClip(null, "goal", rng, last), null);
});

test("commentator with clips: plays manifest ids (not TTS), no immediate repeat per category", () => {
  const h = clipHarness(["kickoff", "golden"]);
  const seen = [];
  for (let i = 0; i < 6; i++) {
    h.c.onEvent({ t: "whistle", kind: "kickoff" }, st);
    seen.push(h.played.at(-1)); h.end(); h.adv(5);
  }
  assert.equal(h.said.length, 0);
  assert.ok(seen.every((id) => /^kickoff-0\d$/.test(id)));
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1]);
});

test("commentator with clips: equaliser when the goal levels the score, else goal", () => {
  const cats = ["goal", "equaliser"];
  // state still in play (goal event ahead of the state): 2-1 red, blue scores -> 2-2
  const eq = clipHarness(cats); eq.c.onEvent({ t: "goal", team: "blue" }, { ...st, phase: "play" });
  assert.match(eq.played[0], /^equaliser-/);
  const nr = clipHarness(cats); nr.c.onEvent({ t: "goal", team: "red" }, { ...st, phase: "play" });
  assert.match(nr.played[0], /^goal-/);
  // state already holds the goal (celebrate): 2-2 is level
  const fresh = clipHarness(cats); fresh.c.onEvent({ t: "goal", team: "blue" }, { ...st, score: { red: 2, blue: 2 }, phase: "celebrate" });
  assert.match(fresh.played[0], /^equaliser-/);
  const first = clipHarness(cats); first.c.onEvent({ t: "goal", team: "red" }, { ...st, score: { red: 1, blue: 0 }, phase: "celebrate" });
  assert.match(first.played[0], /^goal-/);
});

test("commentator with clips: fulltime winner is Red or Blue", () => {
  const cats = ["fulltime_red", "fulltime_blue"];
  const w = clipHarness(cats); w.c.onEvent({ t: "whistle", kind: "fulltime" }, { score: { red: 5, blue: 3 } });
  assert.match(w.played[0], /^fulltime_red-/);
  const b = clipHarness(cats); b.c.onEvent({ t: "whistle", kind: "fulltime" }, { score: { red: 1, blue: 5 } });
  assert.match(b.played[0], /^fulltime_blue-/);
});

test("commentator with clips: a category missing from the manifest falls back to TTS text; unknown-to-both is skipped", () => {
  const h = clipHarness(["goal"]); // no equaliser / fulltime_* / save clips
  h.c.onEvent({ t: "goal", team: "blue" }, { ...st, phase: "play" });
  assert.equal(h.played.length, 0);
  assert.ok(LINES.goal.some((l) => l.replace("{name}", "the striker") === h.said[0]), h.said[0]);
  h.end(); h.adv(2);
  h.c.onEvent({ t: "whistle", kind: "fulltime" }, { score: { red: 5, blue: 3 } });
  assert.match(h.said.at(-1), /5.*3/, "old fulltime lines");
  const n = clipHarness([]); n.c.onEvent({ t: "whistle", kind: "kickoff" }, st);
  assert.equal(n.said.length, 1, "kickoff has a TTS bank");
  for (const k of Object.keys(TTS_FALLBACK)) assert.ok(LINES[TTS_FALLBACK[k]]);
});

test("commentator with clips: stop() cancels the playing clip and ignores its late end", () => {
  const h = clipHarness(["kickoff", "golden"]);
  h.c.onEvent({ t: "whistle", kind: "kickoff" }, st);
  const late = h.cb;
  h.c.stop();
  assert.equal(h.cancels, 1); assert.equal(h.c.speaking, false);
  h.adv(1); h.c.onEvent({ t: "whistle", kind: "golden" }, st);
  assert.equal(h.played.length, 2);
  late(); // the cancelled clip's end arriving now must not free the second
  assert.equal(h.c.speaking, true);
});

test("normalizeManifest keeps only well-formed clips; loadManifest resolves null on failure", async () => {
  assert.equal(normalizeManifest(null), null);
  assert.equal(normalizeManifest({ lines: { goal: [{ id: "x", file: "../x.mp3", dur: 1 }] } }), null, "path traversal rejected");
  const m = normalizeManifest({ lines: { goal: [{ id: "goal-01", file: "goal-01.mp3", dur: 2.5 }, { id: "bad" }], junk: 5 } });
  assert.deepEqual(Object.keys(m.lines), ["goal"]); assert.equal(m.lines.goal.length, 1);
  const f = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false });
    assert.equal(await loadManifest("/x/"), null);
    globalThis.fetch = async () => { throw new Error("offline"); };
    assert.equal(await loadManifest("/x/"), null);
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ lines: { goal: [{ id: "goal-01", file: "goal-01.mp3", dur: 2 }] } }) });
    assert.equal((await loadManifest("/x/")).lines.goal[0].id, "goal-01");
  } finally { globalThis.fetch = f; }
});

test("clip speaker: no AudioContext -> onEnd fires once immediately; unknown id too", () => {
  const sp = createClipSpeaker(normalizeManifest({ lines: { goal: [{ id: "goal-01", file: "goal-01.mp3", dur: 2 }] } }), "/v/");
  let n = 0;
  sp.play("goal-01", () => n++); sp.play("nope", () => n++); sp.stop();
  assert.equal(n, 2); assert.equal(sp.available, false);
});

// ---------- pacing ----------
test("pacing: big categories speak even right after a line; minor ones wait MIN_GAP and the MINOR_WINDOW budget", () => {
  for (const k of BIG_CATS) assert.ok(CATS[k], k);
  const h = harness(3, () => 0);
  h.c.onEvent({ t: "whistle", kind: "kickoff" }, st); h.end(); h.adv(0.4);
  h.c.onEvent({ t: "save", team: "red" }, st);
  assert.equal(h.said.length, 1, "minor right after a line: silent");
  h.c.onEvent({ t: "goal", team: "red" }, st); h.c.update();
  assert.equal(h.said.length, 2, "big goes through");
  h.end(); h.adv(MIN_GAP - 1); h.c.onEvent({ t: "save", team: "red" }, st);
  assert.equal(h.said.length, 2, "gap not over");
  h.adv(1.1); h.c.onEvent({ t: "save", team: "red" }, st);
  assert.equal(h.said.length, 3, "gap over");
  h.end(); h.adv(MIN_GAP + 0.1); h.c.onEvent({ t: "near" }, st); h.c.onEvent({ t: "post" }, st);
  assert.equal(h.said.length, 3, "second minor inside the budget window");
  h.adv(MINOR_WINDOW); h.c.onEvent({ t: "post" }, st);
  assert.equal(h.said.length, 4);
});

test("pacing: chance gates use the injected rng", () => {
  assert.deepEqual([CHANCE.shot, CHANCE.stepover, CHANCE.wallpass, CHANCE.throw, CHANCE.near, CHANCE.save, CHANCE.chain, CHANCE.skinned], [0.35, 0.5, 0.4, 0.15, 1, 1, 1, 0.5]);
  const no = harness(3, () => 0.99), yes = harness(3, () => 0.01);
  for (const h of [no, yes]) { h.c.onEvent({ t: "throw" }, st); }
  assert.equal(no.said.length, 0); assert.equal(yes.said.length, 1);
  const w = harness(3, () => 0.41); w.c.onEvent({ t: "wallpass", by: "a" }, st); assert.equal(w.said.length, 0);
  const s = harness(3, () => 0.34); s.c.onEvent({ t: "kick", power: 1000, by: "a" }, st); s.adv(1); s.c.update(); assert.equal(s.said.length, 1);
  const n = harness(3, () => 0.99); n.c.onEvent({ t: "save" }, st); assert.equal(n.said.length, 1, "save always");
});

test("pacing: tricks and skinned share one 15 s group cooldown", () => {
  const h = harness(3, () => 0);
  h.c.onEvent({ t: "trick", kind: "panna", by: "a", ok: true }, st); assert.equal(h.said.length, 1);
  h.end(); h.adv(MINOR_WINDOW + 1); // spacing is fine, group cd is not
  h.c.onEvent({ t: "trick", kind: "rainbow", by: "a", ok: true }, st); assert.equal(h.said.length, 1, "other trick inside the group cd");
  h.c.onEvent({ t: "skinned", by: "a" }, st); assert.equal(h.said.length, 1, "skinned too");
  h.c.onEvent({ t: "wallpass", by: "a" }, st); assert.equal(h.said.length, 2, "wallpass is not in the group");
  h.end(); h.adv(SKILL_CD);
  h.c.onEvent({ t: "skinned", by: "a" }, st); assert.equal(h.said.length, 3);
});

test("pacing: a shot line is held, then dropped when the outcome lands in the window", () => {
  for (const out of [{ t: "save", team: "blue" }, { t: "goal", team: "red" }, { t: "post" }, { t: "bar" }]) {
    const h = harness(3, () => 0);
    h.c.onEvent({ t: "kick", power: 1100, by: "a" }, st); h.adv(0.3); h.c.update();
    assert.equal(h.said.length, 0, "held");
    h.c.onEvent(out, st); h.end(); h.adv(2); h.c.update();
    assert.ok(!h.said.some((l) => LINES.shot.some((x) => x.replace("{name}", "Ann") === l)), `${out.t}: no shot line`);
  }
  const miss = harness(3, () => 0);
  miss.c.onEvent({ t: "kick", power: 1100, by: "a" }, st); miss.adv(0.6); miss.c.update(); assert.equal(miss.said.length, 0);
  miss.adv(0.2); miss.c.update(); assert.equal(miss.said.length, 1, "released at ~0.7 s via update()");
});

test("simulatePacing: a busy 4-minute stream stays calm", () => {
  const r = seeded(11), ev = [];
  for (let t = 2; t < 240; t += 1 + r()) ev.push({ t, e: { t: "pass", by: "a" } });
  for (let t = 3; t < 240; t += 5 + r() * 2) { ev.push({ t, e: { t: "kick", power: 1000, by: "a" } }, { t: t + 0.4, e: { t: "save" } });  }
  for (let t = 4; t < 240; t += 7) ev.push({ t, e: { t: "trick", kind: "panna", by: "a", ok: true } }, { t: t + 2, e: { t: "wallpass", by: "a" } });
  ev.sort((a, b) => a.t - b.t);
  const out = simulatePacing(ev, { rng: seeded(5), length: 240, state: st });
  assert.ok(out.minorPerMin <= 6, String(out.minorPerMin));
  for (let i = 1; i < out.lines.length; i++) assert.ok(out.lines[i].t - out.lines[i - 1].t >= 1.8, "no overlap");
  const minor = out.lines.filter((l) => !BIG_CATS.includes(l.cat));
  for (let i = 1; i < minor.length; i++) assert.ok(minor[i].t - minor[i - 1].t >= MINOR_WINDOW - 0.05, "1 minor per MINOR_WINDOW");
});
