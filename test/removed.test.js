// The phone after REMOVE or BLOCK (2026-12-26): controller/removed.js and how the page uses it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRemoval, REMOVED_TEXT, BLOCKED_TEXT, UNREACHED_TEXT, AGAIN_MS } from "../platform/client/controller/removed.js";

function phone(joined = /** @type {any} */ ({ joined: { code: "ABCD", name: "Ana" } })) {
  const did = /** @type {string[]} */ ([]);
  const screen = { hidden: true }, text = { textContent: "" }, again = /** @type {any} */ ({ hidden: false, disabled: false, textContent: "" });
  let room = joined;
  const removal = createRemoval({
    screen, text, again,
    socket: { close: () => did.push("close"), rejoin: () => did.push(`rejoin in ${room?.joined.code}`) },
    leave: () => { const was = room; room = null; return was; },
    back: (was) => { room = was; },
  });
  return { removal, did, screen, text, again };
}

test("removed: the line is closed, the text and one button; the button joins with what it had, once", () => {
  const p = phone();
  p.removal.show(false);
  assert.deepEqual([p.screen.hidden, p.text.textContent, p.again.hidden, p.again.textContent, p.removal.out], [false, REMOVED_TEXT, false, "Join again", true]);
  assert.deepEqual(p.did, ["close"], "nothing comes back by itself");
  p.again.onclick(); p.again.onclick();
  assert.deepEqual(p.did, ["close", "rejoin in ABCD"]);
  assert.equal(p.again.disabled, true);
  p.removal.hide(); // joined
  assert.equal(p.removal.out, false);
});

test("removed a second time: the button works again", () => {
  const p = phone();
  p.removal.show(false); p.again.onclick(); p.removal.hide();
  p.removal.show(false);
  assert.equal(p.again.disabled, false);
  p.again.onclick();
  assert.equal(p.did.filter((d) => d.startsWith("rejoin")).length, 2);
});

test("removed twice without a press (the message and then the relay's refusal): still the same way back", () => {
  const p = phone();
  p.removal.show(false); p.removal.show(false);
  assert.equal(p.again.hidden, false);
  p.again.onclick();
  assert.equal(p.did.at(-1), "rejoin in ABCD");
});

test("blocked: the text and no button, also when a removal was said first", () => {
  const p = phone();
  p.removal.show(false); p.removal.show(true);
  assert.deepEqual([p.text.textContent, p.again.hidden], [BLOCKED_TEXT, true]);
});

test("the page: the message, the blocked refusal and the relay's 'removed' all come to this screen", () => {
  const html = readFileSync(new URL("../platform/client/controller/index.html", import.meta.url), "utf8");
    assert.match(html, /if \(blocked\) return removal\.show\(true\);/);
  assert.match(html, /if \(reason === "removed" && \(joined \|\| removal\.out\)\) return removal\.show\(false\);/);
  assert.match(html, /<div id="removed" hidden>[\s\S]*?<button id="again"/);
  assert.match(html, /#removed\[hidden\] \{ display:none; \}/);
});

test("the page: JOIN AGAIN brings back the character they stood there with, not only the name", () => {
  const html = readFileSync(new URL("../platform/client/controller/index.html", import.meta.url), "utf8");
  assert.match(html, /const was = joined && \{ joined, char: stood \}; leaveRoom\(\);/);
  assert.match(html, /if \(now\) \{ lastTime = remembered; stood = now; \}/); // not read at leave time: the roster without this phone may be in first
  assert.match(html, /joined = was\.joined; picked = was\.char \? \{ id: was\.char, was: null \} : null;/); // JOINED sends `picked`
});

test("the code that came with the removal is the one joined with; anything that is no code is left aside", () => {
  for (const [sent, code] of [["WXYZ23", "WXYZ23"], ["wx", "ABCD"], [undefined, "ABCD"], [{}, "ABCD"], ["<b>XX</b>", "ABCD"], ["ABCDEFG", "ABCD"]]) {
    const p = phone({ joined: { code: "ABCD", name: "Ana" } });
    p.removal.show(false, sent);
    p.again.onclick();
    assert.equal(p.did.at(-1), `rejoin in ${code}`, String(sent));
  }
});

test("the Mac does not answer: after 10 s the button is back and says so, and works; an answer in time stops the clock", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const p = phone();
  p.removal.show(false); p.again.onclick();
  t.mock.timers.tick(AGAIN_MS - 1);
  assert.equal(p.again.disabled, true);
  t.mock.timers.tick(1);
  assert.deepEqual([p.again.disabled, p.again.textContent, p.text.textContent], [false, "Join again", UNREACHED_TEXT]);
  p.again.onclick();
  assert.equal(p.did.filter((d) => d.startsWith("rejoin")).length, 2);
  p.removal.hide();
  t.mock.timers.tick(AGAIN_MS);
  assert.equal(p.text.textContent, UNREACHED_TEXT, "nothing more is written");
  p.removal.show(false); p.again.onclick(); p.removal.show(true);
  t.mock.timers.tick(AGAIN_MS);
  assert.deepEqual([p.text.textContent, p.again.hidden], [BLOCKED_TEXT, true]);
});

test("the page hands the code over", () => {
  const html = readFileSync(new URL("../platform/client/controller/index.html", import.meta.url), "utf8");
  assert.match(html, /socket\.on\(MSG\.REMOVED, \(\{ blocked, code \}\) => removal\.show\(!!blocked, code\)\);/);
});
