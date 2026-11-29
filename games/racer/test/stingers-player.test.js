// @ts-check
// Stinger player: a stale clip never leaks into the next phase (stopAll, play hides others even on failure).
import { test } from "node:test";
import assert from "node:assert/strict";

/** @type {any[]} */ const vids = [];
function makeVideo() {
  const v = { style: { display: "none" }, readyState: 4, currentTime: 0, ended: false, paused: true, src: "", setAttribute() {},
    addEventListener() {}, canPlayType: () => "maybe", pause() { v.paused = true; }, load() {}, removeAttribute() {}, remove() {},
    play() { v.paused = false; return Promise.resolve(); } };
  vids.push(v);
  return v;
}
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Chrome" }, configurable: true });
/** @type {any} */ (globalThis).document = { createElement: () => makeVideo() };
const { createStingers } = await import("../screen/stingers.js");
const root = /** @type {any} */ ({ appendChild() {} });
const byName = (/** @type {string} */ n) => vids.find((v) => v.src.includes(`/${n}.webm`));

test("play() hides stale clips even when the new clip can't play; stopAll hides everything", () => {
  const s = createStingers(root);
  assert.equal(s.play("finish"), true);
  assert.equal(s.playing("finish"), true);
  byName("countdown").readyState = 0; // not decoded yet
  assert.equal(s.play("countdown"), false);
  assert.equal(s.playing("finish"), false, "stale finish clip is hidden");
  assert.equal(byName("finish").paused, true);
  assert.equal(s.playing("countdown"), false, "so the HUD digit fallback draws");
  s.play("podium");
  assert.equal(s.playing("podium"), true);
  s.stopAll();
  for (const n of ["countdown", "finallap", "finish", "podium"]) assert.equal(s.playing(n), false, n);
  s.destroy();
});
