// Race stingers (HyperFrames clips): cue mapping, once-per-race rules, reduced motion, assets (docs/29 §7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { STINGERS, newSeen, phaseCue, eventCue, alphaWebmOk } from "../screen/stingers.js";

const st = (phase) => ({ phase });
const LAPS = 3;

test("countdown start and podium cue their clips; other phases don't", () => {
  const seen = newSeen();
  assert.equal(phaseCue(st("pick"), st("countdown"), seen), "countdown");
  assert.equal(phaseCue(null, st("countdown"), seen), "countdown"); // screen mounted mid-countdown
  assert.equal(phaseCue(st("countdown"), st("countdown"), seen), null); // not repeated
  assert.equal(phaseCue(st("countdown"), st("race"), seen), null);
  assert.equal(phaseCue(st("race"), st("results"), seen), null);
  assert.equal(phaseCue(st("results"), st("podium"), seen), "podium");
  assert.equal(phaseCue(st("podium"), st("podium"), seen), null);
});

test("final lap fires once per race, on the leader's entry into the last lap", () => {
  const seen = newSeen();
  assert.equal(eventCue({ t: "lap", lap: 1, time: 20 }, LAPS, seen), null);
  assert.equal(eventCue({ t: "cp", cp: 2 }, LAPS, seen), null);
  assert.equal(eventCue({ t: "lap", lap: 2, time: 20 }, LAPS, seen), "finallap"); // race.js: laps completed
  assert.equal(eventCue({ t: "lap", lap: 2, time: 22 }, LAPS, seen), null); // a second car, same lap
  assert.equal(eventCue({ t: "lap", lap: 3, time: 22 }, LAPS, seen), null);
  const alt = newSeen();
  assert.equal(eventCue({ t: "lap", lap: 3, time: 20 }, LAPS, alt), "finallap"); // 1-based current lap also counts
});

test("first finish cues the finish clip, later finishes don't", () => {
  const seen = newSeen();
  assert.equal(eventCue({ t: "finish", lap: 3, time: 60 }, LAPS, seen), "finish");
  assert.equal(eventCue({ t: "finish", lap: 3, time: 61 }, LAPS, seen), null);
  assert.equal(eventCue(null, LAPS, seen), null);
});

test("a new countdown re-arms the once-per-race cues", () => {
  const seen = newSeen();
  eventCue({ t: "lap", lap: 2, time: 20 }, LAPS, seen);
  eventCue({ t: "finish", lap: 3, time: 60 }, LAPS, seen);
  assert.equal(phaseCue(st("podium"), st("pick"), seen), null);
  assert.equal(phaseCue(st("pick"), st("countdown"), seen), "countdown");
  assert.equal(eventCue({ t: "lap", lap: 2, time: 20 }, LAPS, seen), "finallap");
  assert.equal(eventCue({ t: "finish", lap: 3, time: 60 }, LAPS, seen), "finish");
});

test("reduced motion: no clips at all (the screen draws canvas banners)", () => {
  const seen = newSeen();
  assert.equal(phaseCue(st("pick"), st("countdown"), seen, true), null);
  assert.equal(phaseCue(st("results"), st("podium"), seen, true), null);
  assert.equal(eventCue({ t: "lap", lap: 2, time: 20 }, LAPS, seen, true), null);
  assert.equal(eventCue({ t: "finish", lap: 3, time: 60 }, LAPS, seen, true), null);
});

test("finish cues only while the latest phase is race", () => {
  const seen = newSeen();
  assert.equal(eventCue({ t: "finish", lap: 3, time: 60 }, LAPS, seen, false, "countdown"), null);
  assert.equal(eventCue({ t: "finish", lap: 3, time: 60 }, LAPS, seen, false, "results"), null);
  assert.equal(eventCue({ t: "finish", lap: 3, time: 60 }, LAPS, seen, false, "race"), "finish");
  assert.equal(eventCue({ t: "finish", lap: 3, time: 60 }, LAPS, newSeen()), "finish"); // phase unknown: unchanged
});

test("alpha WebM: Chromium/Firefox yes, Safari/WKWebView falls back to canvas", () => {
  assert.equal(alphaWebmOk("Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"), true);
  assert.equal(alphaWebmOk("Mozilla/5.0 (Macintosh; rv:131.0) Gecko/20100101 Firefox/131.0"), true);
  assert.equal(alphaWebmOk("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"), false);
});

test("every stinger has a render of at most 1 MB", () => {
  assert.deepEqual(STINGERS, ["countdown", "finallap", "finish", "podium"]);
  for (const name of STINGERS) {
    const f = new URL(`../assets/fx/${name}.webm`, import.meta.url);
    assert.ok(existsSync(f), name);
    assert.ok(statSync(f).size <= 1024 * 1024, `${name} too big`);
  }
});
