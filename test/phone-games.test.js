// The host's list on the phone (docs/20 §2): platform/client/controller/games.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { El, installDom } from "./fixtures/fake-dom.js";
import { mountHostList } from "../platform/client/controller/games.js";

installDom();
const racer = { id: "racer", name: "Sofa Speedway", minPlayers: 2, maxPlayers: 8, bots: true, thumbnail: "/games/racer/thumb.jpg" };
const cup = { id: "football", name: "Couch Cup", minPlayers: 2, maxPlayers: 4, bots: true, tags: ["online"] };
const ana = { id: "a", name: "Ana", bot: false }, bot = { id: "b1", name: "Bot 1", bot: true };

function host() {
  const panel = new El("div"), did = /** @type {string[]} */ ([]);
  const list = mountHostList(/** @type {any} */ (panel), { onStart: (id) => did.push(`start ${id}`), onKick: (id) => did.push(`kick ${id}`), onAddBot: () => did.push("bot") });
  return { panel, did, list, buttons: () => /** @type {any[]} */ (panel.querySelectorAll(".game")), one: (s) => /** @type {any} */ (panel.querySelector(s)) };
}

test("an update between touch and release keeps the pressed button: the tap lands", () => {
  const h = host();
  h.list.render({ games: [racer, cup], players: [ana] });
  const [b] = h.buttons(), inside = b.all();
  let moved = 0;
  b.remove = () => { moved++; };
  assert.match(b.textContent, /need more/);
  h.list.render({ games: [racer, cup], players: [ana, bot] }); // lands under the finger
  assert.equal(h.buttons()[0], b);
  assert.deepEqual([moved, inside.every((el) => b.contains(el))], [0, true]);
  assert.doesNotMatch(b.textContent, /need more/);
  b.onclick();
  assert.deepEqual(h.did, ["start racer"]);
});

test("a refusal stays through an update, and the next START clears it", () => {
  const h = host();
  h.list.render({ games: [racer], players: [ana] });
  h.one("#aerr").textContent = "need at least 2 players";
  h.list.render({ games: [racer], players: [ana] });
  assert.equal(h.one("#aerr").textContent, "need at least 2 players");
  h.buttons()[0].onclick();
  assert.equal(h.one("#aerr").textContent, "");
});

test("a refusal goes with the next press on a bot or on + Add bot; a code mistyped before joining leaves none", () => {
  const h = host();
  h.list.render({ games: [racer], players: [ana, bot] });
  for (const b of [h.one(".chip"), h.one(".addbot")]) {
    h.one("#aerr").textContent = "the room is full";
    b.onclick();
    assert.equal(h.one("#aerr").textContent, "");
  }
  const page = readFileSync(new URL("../platform/client/controller/index.html", import.meta.url), "utf8");
  assert.match(page, /socket\.on\(MSG\.JOINED, [^\n]*\n\s*\$\("aerr"\)\.textContent = "";/);
});

test("games and bots come and go in the room's order, and each button does its own", () => {
  const h = host();
  h.list.render({ games: [racer], players: [ana, bot] });
  h.list.render({ games: [cup, racer], players: [ana, { ...bot, id: "b2", name: "Bot 2" }] });
  assert.deepEqual(h.buttons().map((b) => b.querySelector(".info").textContent.slice(0, 9)), ["Couch Cup", "Sofa Spee"]);
  assert.match(h.buttons()[0].textContent, /great online/);
  assert.deepEqual(h.one(".bots").children.map((c) => c.textContent), ["Bot 2 ✕", "+ Add bot"]);
  h.one(".chip").onclick(); h.one(".addbot").onclick();
  assert.deepEqual(h.did, ["kick b2", "bot"]);
});

test("the host's panel is out of sight for everybody else: it is built from the start", () => {
  const html = readFileSync(new URL("../platform/client/controller/index.html", import.meta.url), "utf8");
  assert.match(html, /#admin\[hidden\] \{ display:none; \}/); // #admin sets its own display, which beats the attribute
});
