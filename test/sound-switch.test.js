// The big screen's sound button (platform/client/screen/sound.js): on, off, remembered, and Off for every game.
import test from "node:test";
import assert from "node:assert/strict";
import { createSoundSwitch } from "../platform/client/screen/sound.js";
import { fakeAudio } from "./fixtures/fake-audio.js";

function setup({ stored = /** @type {string | null} */ (null), muted = /** @type {boolean | undefined} */ (undefined), blocked = false, noAudio = false } = {}) {
  const a = fakeAudio(), saved = new Map(stored ? [["hearth_sound", stored]] : []);
  let click = () => {}, made = 0, cancelled = 0, changes = 0;
  const button = { textContent: "🔊 Sound", addEventListener: (_, fn) => { click = fn; } };
  const win = /** @type {any} */ ({
    __hearthMuted: muted,
    speechSynthesis: { cancel: () => { cancelled++; } },
    localStorage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) },
  });
  if (!noAudio) win.AudioContext = function () { made++; return a.ac; };
  if (blocked) Object.defineProperty(win, "localStorage", { get: () => { throw new Error("blocked"); } });
  const s = createSoundSwitch({ button, win, doc: a.doc, onChange: () => { changes++; } });
  // the page's capture listeners see the click before the button does
  const press = () => { a.doc.fire("click", { target: button }); click(); };
  return { s, win, saved, button, press, doc: a.doc, ac: a.ac, made: () => made, cancelled: () => cancelled, changes: () => changes };
}

test("Sound, then On, Off, On: the context follows, Off mutes every game and cuts speech", () => {
  const t = setup();
  assert.deepEqual([t.button.textContent, t.made()], ["🔊 Sound", 0]);
  t.press();
  assert.deepEqual([t.button.textContent, t.made(), t.saved.get("hearth_sound")], ["🔊 On", 1, "on"]);
  t.press();
  assert.deepEqual([t.button.textContent, t.ac.state, t.win.__hearthMuted, t.cancelled(), t.saved.get("hearth_sound")], ["🔇 Off", "suspended", true, 1, "off"]);
  t.s.start(); // the website's start button must not undo it
  assert.deepEqual([t.button.textContent, t.ac.state], ["🔇 Off", "suspended"]);
  t.press();
  assert.deepEqual([t.button.textContent, t.ac.state, t.win.__hearthMuted, t.made()], ["🔊 On", "running", false, 1]);
});

test("a remembered Off: muted from the start, one press turns it on", () => {
  const t = setup({ stored: "off" });
  assert.deepEqual([t.button.textContent, t.win.__hearthMuted, t.made()], ["🔇 Off", true, 0]);
  t.doc.fire("click", { target: {} });
  t.s.start();
  assert.equal(t.made(), 0);
  t.press();
  assert.deepEqual([t.button.textContent, t.win.__hearthMuted, t.made()], ["🔊 On", false, 1]);
});

test("a remembered On waits for any click on the page", () => {
  const t = setup({ stored: "on" });
  assert.deepEqual([t.button.textContent, t.made()], ["🔊 Sound", 0]);
  t.doc.fire("click", { target: {} });
  t.doc.fire("click", { target: {} });
  assert.deepEqual([t.button.textContent, t.made(), t.changes()], ["🔊 On", 1, 1]);
});

test("a remembered On and the first click lands on the button: on, not off", () => {
  const t = setup({ stored: "on" });
  t.press();
  assert.equal(t.button.textContent, "🔊 On");
});

test("no choice yet: a click elsewhere turns nothing on", () => {
  const t = setup();
  t.doc.fire("click", { target: {} });
  assert.equal(t.made(), 0);
});

test("a test's own __hearthMuted stays through off and on", () => {
  const t = setup({ muted: true });
  t.press(); t.press(); t.press();
  assert.equal(t.win.__hearthMuted, true);
});

test("blocked storage: no error", () => {
  const t = setup({ blocked: true });
  t.press(); t.press();
  assert.equal(t.button.textContent, "🔇 Off");
});

test("no AudioContext: the label, the stored choice and the mute flag agree after every press", () => {
  const t = setup({ noAudio: true, stored: "off" });
  const now = () => [t.button.textContent, t.saved.get("hearth_sound"), !!t.win.__hearthMuted];
  assert.deepEqual(now(), ["🔇 Off", "off", true]);
  t.press(); assert.deepEqual(now(), ["🔊 On", "on", false]);
  t.press(); assert.deepEqual(now(), ["🔇 Off", "off", true]);
  t.press(); assert.deepEqual(now(), ["🔊 On", "on", false]);
});

test("the website's start button is remembered, so a reloaded tab comes back with the first click", () => {
  const t = setup();
  t.s.start();
  assert.equal(t.saved.get("hearth_sound"), "on");
});

test("the system suspended the context: a click or coming back to the tab wakes it; the button still turns off", () => {
  const t = setup();
  t.press();
  t.ac.suspend(); t.doc.fire("click", { target: {} });
  assert.equal(t.ac.state, "running");
  t.ac.suspend(); t.doc.hidden = true; t.doc.fire("visibilitychange");
  assert.equal(t.ac.state, "suspended");
  t.doc.hidden = false; t.doc.fire("visibilitychange");
  assert.equal(t.ac.state, "running");
  t.ac.suspend(); t.press();
  assert.deepEqual([t.button.textContent, t.ac.state], ["🔇 Off", "suspended"]);
  t.doc.fire("click", { target: {} }); t.doc.fire("visibilitychange");
  assert.equal(t.ac.state, "suspended");
});
