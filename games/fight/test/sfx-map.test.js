// sfx.js (docs/34 §7, §8): synthesized effects and the recorded bell's strikes (music.test.js); every event of docs/34 §8's list is mapped to a sound or listed as silent, and the map holds exactly that list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { soundsFor, SILENT, crowdBed, cheerLevel, MAX_VOL } from "../screen/sfx.js";

const read = (/** @type {string} */ f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), "utf8");
/** The §8 event list as docs/34 prints it. */
function docEvents() {
  const doc = readFileSync(fileURLToPath(new URL("../../../docs/34-bonk-brawl.md", import.meta.url)), "utf8");
  const m = /\*\*Events\*\*[^:]*:([\s\S]*?)\n\n/.exec(doc);
  assert.ok(m, "docs/34 §8 has an Events paragraph");
  return new Set(m[1].replace(/\s+/g, " ").replace(/\.\s*$/, "").split(",").map((x) => x.trim()).filter(Boolean));
}
/** Every event `t` the game can broadcast: ctx.broadcastEvent / emit("x") in server.js, plus the hit.js event types it forwards. */
function serverEvents() {
  const src = read("server.js"), set = new Set();
  for (const m of src.matchAll(/emit\("(\w+)"/g)) set.add(m[1]);
  for (const m of src.matchAll(/broadcastEvent\(\{\s*t:\s*"(\w+)"/g)) set.add(m[1]);
  for (const m of read("hit.js").matchAll(/"(hit|block|grab|tech|trade|counter|launch|wall|knockdown|guardCrush)"/g)) set.add(m[1]);
  return set;
}
const SAMPLE = { by: "p1", on: "p2", id: "p1", move: "H", n: 4, dmg: 100, x: 0, y: 1, round: 1, winner: "p1" };

test("the sfx map covers the docs/34 §8 event list exactly: each event is mapped or in SILENT, and nothing else is", () => {
  const events = docEvents();
  assert.equal(events.size, 26, [...events].join(","));
  for (const t of events) assert.ok(SILENT.has(t) || soundsFor({ t, ...SAMPLE, on: true }).length > 0 || soundsFor({ t, ...SAMPLE }).length > 0, `${t} is neither mapped nor silent`);
  for (const t of SILENT) assert.ok(events.has(t), `SILENT lists ${t}, which is not a §8 event`);
  for (const t of serverEvents()) assert.ok(events.has(t), `server.js sends ${t}, which docs/34 §8 does not list`);
  for (const t of events) assert.ok(serverEvents().has(t), `docs/34 §8 lists ${t}, which the server never sends`);
  for (const t of SILENT) assert.deepEqual(soundsFor({ t }), [], `${t} is silent`);
});

test("gloves: light vs heavy; the ult has its own sounds; blocks, bells and roars; nothing for a bad event", () => {
  const total = (v) => v.reduce((n, x) => n + x.vol * x.dur, 0);
  const light = soundsFor({ t: "hit", move: "L1" }), heavy = soundsFor({ t: "hit", move: "H" });
  assert.ok(total(heavy) > total(light) && light.length > 0, "heavier sounds bigger");
  assert.deepEqual(soundsFor({ t: "hit", move: "ULT" }), [], "the ult's hit is heard as ultHit (riser, then the impact)");
  const riser = soundsFor({ t: "ultHit" }), boom = soundsFor({ t: "ultHit", impact: true });
  assert.ok(riser.length > 0 && boom.length > 0 && riser.some((v) => v.dur > 1.5 && v.freqEnd > v.freq), "a rising sweep over the shot");
  assert.ok(total(boom) > total(heavy), "the impact is the biggest sound");
  assert.ok(soundsFor({ t: "block" }).length > 0 && soundsFor({ t: "ultStart" }).length > 0);
  const strikes = (e) => soundsFor(e).filter((v) => v.kind === "bell").map((v) => v.at);
  assert.deepEqual(strikes({ t: "fight" }), [0], "one strike with FIGHT!"); assert.deepEqual(strikes({ t: "round", round: 1 }), [], "none with ROUND n");
  assert.deepEqual(strikes({ t: "timeup" }), [0]); assert.deepEqual(strikes({ t: "finish" }), [0, 0.28, 0.56], "three quick ones when the match is over");
  assert.deepEqual(strikes({ t: "sudden" }), [], "time up has struck already");
  const roar = (e) => soundsFor(e).filter((v) => v.kind === "noise" && v.dur >= 1.5);
  assert.ok(roar({ t: "ko", on: "p2" }).length > 0 && roar({ t: "finish", winner: "p1" }).length > 0);
  assert.equal(soundsFor({ t: "combo", n: 2 }).length, 0, "a 2-hit is no combo"); assert.ok(soundsFor({ t: "combo", n: 5 }).length > 0);
  assert.ok(soundsFor({ t: "lastStand", on: true }).length > 0);
  assert.deepEqual(soundsFor(null), []); assert.deepEqual(soundsFor({ t: "nonsense" }), []); assert.deepEqual(soundsFor({ t: "walkout" }), []);
});

test("every voice is synthesized (or the bell) and quiet enough (no speech), and the crowd bed follows the meters", () => {
  for (const t of docEvents()) for (const e of [{ t, ...SAMPLE }, { t, ...SAMPLE, on: true, impact: true }]) for (const v of soundsFor(e)) {
    assert.ok(v.kind === "tone" || v.kind === "noise" || v.kind === "bell"); assert.ok(v.vol > 0 && v.vol <= MAX_VOL && v.dur > 0 && v.dur < 8, t);
  }
  assert.ok(crowdBed(1).gain > crowdBed(0).gain && crowdBed(0).gain > 0 && crowdBed(1).freq >= crowdBed(0).freq);
  assert.equal(cheerLevel({ a: 0, b: 0 }), 0); assert.equal(cheerLevel({ a: 100, b: 100 }), 1); assert.ok(cheerLevel({ a: 100, b: 0 }) > 0.3 && cheerLevel({ a: 100, b: 0 }) < 0.7);
  assert.equal(cheerLevel(null), 0);
  const src = read("screen/sfx.js");
  assert.ok(!/speechSynthesis|new Audio\(|\.(mp3|wav|ogg)["\x27`)]|fetch\(/.test(src), "no recordings, no voice");
});
