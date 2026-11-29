// Broadcast stingers (HyperFrames clips): which phase change cues which clip, and the alpha gate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { STINGERS, phaseCue, alphaWebmOk } from "../screen/stingers.js";

const st = (phase, extra = {}) => ({ phase, golden: false, score: { red: 0, blue: 0 }, ...extra });

test("kick-off intro only on the opening kick-off", () => {
  assert.equal(phaseCue(st("pick"), st("kickoff")), "kickoff");
  assert.equal(phaseCue(null, st("kickoff")), "kickoff"); // teams set before the screen mounted
  assert.equal(phaseCue(st("goal"), st("kickoff", { score: { red: 1, blue: 0 } })), null);
  assert.equal(phaseCue(st("play"), st("kickoff", { golden: true })), null); // golden restart keeps the canvas banner
  assert.equal(phaseCue(null, st("kickoff", { golden: true })), null);
  assert.equal(phaseCue(null, st("kickoff", { score: { red: 1, blue: 1 } })), null); // mounted mid-match
  assert.equal(phaseCue(null, st("play")), null);
});

test("full time from play, goal or golden; never repeated", () => {
  for (const from of ["play", "golden", "goal", "kickoff"]) assert.equal(phaseCue(st(from), st("fulltime")), "fulltime");
  assert.equal(phaseCue(st("fulltime"), st("fulltime")), null);
  assert.equal(phaseCue(st("kickoff"), st("play")), null);
});

test("alpha WebM: Chromium/Firefox yes, Safari/WKWebView falls back to canvas", () => {
  assert.equal(alphaWebmOk("Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"), true);
  assert.equal(alphaWebmOk("Mozilla/5.0 (Macintosh; rv:131.0) Gecko/20100101 Firefox/131.0"), true);
  assert.equal(alphaWebmOk("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"), false);
  assert.equal(alphaWebmOk("Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko)"), false); // Tauri WKWebView
});

test("every stinger has a render under 1 MB", () => {
  for (const name of STINGERS) {
    const f = new URL(`../assets/fx/${name}.webm`, import.meta.url);
    assert.ok(existsSync(f), name);
    assert.ok(statSync(f).size < 1024 * 1024, `${name} too big`);
  }
});

test("gamebreaker has a stinger, and no phase cues it", () => {
  assert.ok(STINGERS.includes("gamebreaker"));
  for (const to of ["pick", "kickoff", "play", "goal", "fulltime"]) assert.notEqual(phaseCue(st("play"), st(to)), "gamebreaker");
});
