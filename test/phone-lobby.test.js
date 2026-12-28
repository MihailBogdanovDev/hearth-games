// @ts-check
// The phone's lobby: what to show (docs/40 §5). The pure half of platform/client/controller/lobby.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { phoneLobby } from "../platform/client/controller/lobby.js";
import { CREW_IDS } from "../shared/crew.js";

const p = (/** @type {string} */ id, /** @type {string} */ name, /** @type {string} */ color, /** @type {string | null} */ char) => ({ id, name, color, char });
const room = (/** @type {any[]} */ players, over = {}) => ({ status: "lobby", admin: players[0]?.id ?? null, players, ...over });
const view = (/** @type {any} */ lobby, over = {}) => phoneLobby({ lobby, me: "me", remembered: null, changing: false, ...over });

test("no character: choose, six cards in the crew's order", () => {
  const m = view(room([p("me", "Ana", "#111111", null)]));
  assert.equal(m.view, "choose");
  assert.deepEqual(m.cards.map((c) => c.id), CREW_IDS);
  assert.equal(m.cards[0].name, "Snaps");
  assert.deepEqual(m.cards.filter((c) => c.marked), []);
  assert.equal(m.char, null);
});

test("the remembered one is marked; an unknown value marks none", () => {
  const lobby = room([p("me", "Ana", "#111111", null)]);
  assert.deepEqual(view(lobby, { remembered: "silk" }).cards.filter((c) => c.marked).map((c) => c.id), ["silk"]);
  assert.deepEqual(view(lobby, { remembered: "<img>" }).cards.filter((c) => c.marked), []);
});

test("dots: the colours of the others holding that character, never mine", () => {
  const m = view(room([p("me", "Ana", "#111111", "dart"), p("b", "Bo", "#222222", "dart"), p("c", "Cy", "#333333", "dart"),
    p("d", "Di", "url(//x)", "silk"), p("e", "Ed", "#555555", null)]), { changing: true });
  const dots = Object.fromEntries(m.cards.map((c) => [c.id, c.dots]));
  assert.deepEqual(dots.dart, ["#222222", "#333333"]);
  assert.deepEqual(dots.silk, []); // not a plain colour: no dot
  assert.deepEqual(dots.snaps, []);
});

test("with a character: wait; changing goes back to choose", () => {
  const lobby = room([p("me", "Ana", "#111111", "riot")]);
  assert.deepEqual([view(lobby).view, view(lobby).char], ["wait", "riot"]);
  assert.equal(view(lobby, { changing: true }).view, "choose");
});

test("none: while playing, before the first roster, and for a roster without characters (an older app)", () => {
  assert.equal(view(room([p("me", "Ana", "#111111", null)], { status: "playing" })).view, "none");
  assert.equal(view(room([p("me", "Ana", "#111111", "riot")], { status: "playing" }), { changing: true }).view, "none");
  assert.equal(view(null).view, "none");
  assert.equal(phoneLobby({ lobby: room([p("b", "Bo", "#222222", "dart")]), me: null, remembered: null, changing: false }).view, "none");
  assert.equal(view(room([p("b", "Bo", "#222222", "dart")])).view, "none"); // not in it yet
  assert.equal(view(room([{ id: "me", name: "Ana", color: "#111111" }])).view, "none");
});

test("what we wait for, and who is the host", () => {
  const players = [p("h", "Misho", "#111111", "snaps"), p("me", "Ana", "#222222", "dart")];
  const guest = view(room(players));
  assert.deepEqual([guest.host, guest.waitingFor], [false, "Waiting for Misho to pick a game…"]);
  const none = view(room(players, { admin: null }));
  assert.deepEqual([none.host, none.waitingFor], [false, "waiting for the host to pick a game…"]);
  assert.equal(view(null).waitingFor, "waiting for the host to pick a game…");
  const host = view(room(players, { admin: "me" }));
  assert.deepEqual([host.host, host.waitingFor], [true, ""]);
});

test("the tag: \"last time\" before a pick, \"you\" on the one held, which wins over what was remembered", () => {
  const tags = (/** @type {string | null} */ char) => view(room([p("me", "Ana", "#111111", char)]), { remembered: "silk", changing: true })
    .cards.filter((c) => c.marked || c.tag).map((c) => [c.id, c.marked, c.tag]);
  assert.deepEqual(tags(null), [["silk", true, "last time"]]);
  assert.deepEqual(tags("riot"), [["riot", true, "you"]]);
});
