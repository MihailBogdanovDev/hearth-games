// The × at a name on the big screen (2026-12-26): REMOVE and BLOCK for a person, at once for a bot; the same in both lobbies.
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { El, installDom } from "./fixtures/fake-dom.js";
import { mountPlain } from "../platform/client/screen/lobby/plain.js";
import { createTags } from "../platform/client/screen/alley/tags.js";
import { CHOOSE_MS } from "../platform/client/screen/lobby/choose.js";

installDom();
const doc = /** @type {any} */ (globalThis.document);
/** @type {[string, Function][]} */ let heard = [];
doc.addEventListener = (/** @type {string} */ ev, /** @type {Function} */ fn) => heard.push([ev, fn]);
doc.removeEventListener = (/** @type {string} */ ev, /** @type {Function} */ fn) => { heard = heard.filter(([e, f]) => e !== ev || f !== fn); };
const emit = (/** @type {string} */ ev, /** @type {any} */ e) => { for (const [n, fn] of [...heard]) if (n === ev) fn(e); };
/** @type {any} */ let focused = null;
/** @type {any} */ (El.prototype).focus = function () { focused = this; };

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => { mock.timers.reset(); heard = []; focused = null; });

const player = (/** @type {number} */ n, o = {}) => ({ id: `p${n}`, name: `N${n}`, color: "#FF3D8B", char: null, connected: true, bot: false, host: false, ...o });

/** @typedef {{ got: [string, boolean][], update: (players: any[]) => void, tag: (id: string) => any }} Lobby */
/** @type {Record<string, () => Lobby>} */
const LOBBIES = {
  alley() {
    const got = /** @type {[string, boolean][]} */ ([]), t = createTags({ viewer: false, onKick: (id, block) => got.push([id, block]) });
    return { got, update: (p) => t.update(p), tag: (id) => t.root.children.find((/** @type {any} */ e) => e.dataset.player === id) };
  },
  plain() {
    const got = /** @type {[string, boolean][]} */ ([]), root = new El("div"), picture = mountPlain(/** @type {any} */ (root));
    picture.on("kick", /** @type {any} */ ((/** @type {string} */ id, /** @type {boolean} */ block) => got.push([id, block])));
    const view = { code: "ABCD", viewer: false, players: [], games: [], qr: null, wifi: null };
    return { got, update: (players) => picture.update(/** @type {any} */ ({ ...view, players })), tag: (id) => root.all().find((e) => e.dataset.player === id) };
  },
};

for (const [name, lobby] of Object.entries(LOBBIES)) {
  const open = (/** @type {Lobby} */ l, /** @type {string} */ id) => l.tag(id).querySelector(".pick");
  const x = (/** @type {Lobby} */ l, /** @type {string} */ id) => l.tag(id).querySelector(".kick");

  test(`${name}: a person's × removes nobody: two buttons, REMOVE first and focused, each saying what it does`, () => {
    const l = lobby();
    l.update([player(1), player(2)]);
    x(l, "p2").dispatch("click");
    assert.deepEqual(l.got, []);
    const [rm, bl] = [open(l, "p2").querySelector(".rm"), open(l, "p2").querySelector(".bl")];
    assert.deepEqual([rm.textContent, bl.textContent], ["REMOVE", "BLOCK"]);
    assert.deepEqual([rm.getAttribute("aria-label"), bl.getAttribute("aria-label")], ["Remove N2, can join again", "Block N2 from this room"]);
    assert.equal(focused, rm);
    assert.equal(x(l, "p2").getAttribute("aria-expanded"), "true");
    rm.dispatch("click");
    assert.deepEqual(l.got, [["p2", false]]);
    assert.equal(open(l, "p2"), null);
    x(l, "p2").dispatch("click"); open(l, "p2").querySelector(".bl").dispatch("click");
    assert.deepEqual(l.got[1], ["p2", true]);
    assert.equal(heard.length, 0, "nothing left listening");
  });

  test(`${name}: the × says what it does before it is pressed, and whether it is open`, () => {
    const l = lobby();
    l.update([player(1), player(2, { bot: true, name: "Bot 1" })]);
    assert.deepEqual([x(l, "p1").getAttribute("aria-label"), x(l, "p1").getAttribute("aria-expanded")], ["Remove or block N1", "false"]);
    assert.deepEqual([x(l, "p2").getAttribute("aria-label"), x(l, "p2").getAttribute("aria-expanded")], ["Remove Bot 1", null]);
    x(l, "p1").dispatch("click");
    l.update([player(1, { host: true }), player(2, { bot: true })]);
    assert.equal(x(l, "p1").getAttribute("aria-expanded"), "true", "a change of the roster leaves it open");
  });

  test(`${name}: the open box says whose it is, as text`, () => {
    const l = lobby();
    l.update([player(1, { name: "<b>x</b>" })]);
    x(l, "p1").dispatch("click");
    const who = open(l, "p1").querySelector(".whose");
    assert.deepEqual([who.textContent, who.children.length], ["<b>x</b>", 0]);
    assert.equal(open(l, "p1").children[0], who, "above the buttons");
  });

  test(`${name}: a bot goes at once`, () => {
    const l = lobby();
    l.update([player(1, { bot: true })]);
    x(l, "p1").dispatch("click");
    assert.deepEqual(l.got, [["p1", false]]);
    assert.equal(open(l, "p1"), null);
  });

  test(`${name}: one at a time; the × again, Escape, a press elsewhere and 8 s close`, () => {
    const l = lobby();
    l.update([player(1), player(2)]);
    x(l, "p1").dispatch("click"); x(l, "p2").dispatch("click");
    assert.equal(open(l, "p1"), null); assert.ok(open(l, "p2"));
    x(l, "p2").dispatch("click"); assert.equal(open(l, "p2"), null, "the × again"); assert.equal(focused, x(l, "p2"));
    x(l, "p2").dispatch("click"); focused = null;
    emit("keydown", { key: "Escape" }); assert.equal(open(l, "p2"), null); assert.equal(focused, x(l, "p2"), "back to the ×");
    x(l, "p2").dispatch("click");
    emit("pointerdown", { target: open(l, "p2").querySelector(".rm") }); emit("pointerdown", { target: x(l, "p2") }); assert.ok(open(l, "p2"), "its own buttons and × are not elsewhere");
    emit("pointerdown", { target: x(l, "p1") }); assert.equal(open(l, "p2"), null);
    x(l, "p2").dispatch("click");
    mock.timers.tick(CHOOSE_MS - 1); assert.ok(open(l, "p2"));
    focused = null; doc.activeElement = open(l, "p2").querySelector(".rm");
    mock.timers.tick(1); assert.equal(open(l, "p2"), null);
    assert.equal(focused, null, "a time-out does not move the focus");
    assert.deepEqual(l.got, []);
  });

  test(`${name}: the buttons stay with their player as the list changes, and close when that one leaves or drops`, () => {
    const l = lobby();
    l.update([player(1), player(2), player(3)]);
    x(l, "p2").dispatch("click");
    l.update([player(2), player(3)]);
    open(l, "p2").querySelector(".rm").dispatch("click");
    assert.deepEqual(l.got, [["p2", false]], "seat 1 now, still p2");
    for (const after of [[player(3)], [player(2, { connected: false }), player(3)]]) {
      l.update([player(2), player(3)]);
      x(l, "p2").dispatch("click");
      const rm = open(l, "p2").querySelector(".rm");
      l.update(after);
      assert.equal(heard.length, 0, "closed");
      assert.equal(rm.parent?.parent ?? null, null);
    }
  });

  test(`${name}: someone already offline can still be chosen`, () => {
    const l = lobby();
    l.update([player(1, { connected: false })]);
    x(l, "p1").dispatch("click");
    l.update([player(1, { connected: false })]);
    open(l, "p1").querySelector(".bl").dispatch("click");
    assert.deepEqual(l.got, [["p1", true]]);
  });
}

test("alley: the open box moves aside of a sign it would lie on, and stays in the picture", () => {
  const t = createTags({ viewer: false, onKick() {} });
  t.update([/** @type {any} */ (player(1))]);
  const el = t.root.children[0], W = 1024, H = 768;
  let sign = { l: 40, r: 200, t: 300, b: 556 };
  const place = () => t.place(W, H, [[250, 620]], [0], () => /** @type {any} */ ({ kind: "spot", x: 250, y: 620, seat: 0 }), 0, () => [sign]);
  place();
  el.querySelector(".kick").dispatch("click");
  const box = el.querySelector(".pick");
  box.offsetWidth = 200; box.offsetHeight = 70;
  const left = () => { place(); return parseFloat(el.style.transform.slice(10)) + (parseFloat(el.style.width) || 0) / 2 - 100 + parseFloat(box.style["--dx"]); };
  assert.ok(left() >= 200, `${left()}: right of the sign`);
  sign = { l: 300, r: 460, t: 300, b: 700 };
  assert.ok(left() + 200 <= 300, `${left()}: left of the sign`);
  sign = { l: 40, r: 200, t: 0, b: 100 };
  assert.equal(parseFloat((place(), box.style["--dx"])), 0, "a sign well above is no matter");
});
