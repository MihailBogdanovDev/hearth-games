// The lobby shelf exposes description + tags (default []) for the "Great online" badge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shelf, loadGames } from "../platform/server/registry.js";
import { Hub, MsgConn } from "../platform/server/hub.js";
import { Room } from "../platform/server/rooms.js";
import { wire } from "../platform/server/net.js";
import { MSG } from "../shared/protocol.js";
import { loadEchoGame } from "./fixtures/echo-game.js";

const g = (m) => ({ manifest: { minPlayers: 1, maxPlayers: 4, ...m } });

test("shelf passes tags + description through and defaults them", () => {
  const games = new Map([
    ["a", g({ id: "a", name: "A", tags: ["party", "online"], description: "hi" })],
    ["b", g({ id: "b", name: "B" })],
  ]);
  const [a, b] = shelf(/** @type {any} */ (games));
  assert.deepEqual(a.tags, ["party", "online"]);
  assert.equal(a.description, "hi");
  assert.deepEqual(b.tags, []);
  assert.equal(b.description, "");
});

test("the shelf is Couch Cup and Sofa Speedway; the five removed games are gone", async () => {
  const ids = new Set(shelf(await loadGames()).map((g) => g.id));
  for (const id of ["campfire", "tug", "oddone", "readroom", "splat"]) assert.ok(!ids.has(id), `${id} is removed`);
  for (const id of ["football", "racer"]) assert.ok(ids.has(id), `${id} is on the shelf`);
});

test("a game that is coming soon is on the shelf, and only HEARTH_ALL_GAMES lifts it", () => {
  const games = /** @type {any} */ (new Map([["a", g({ id: "a", name: "A", comingSoon: true })], ["b", g({ id: "b", name: "B" })]]));
  assert.deepEqual(shelf(games).map((x) => x.comingSoon), [true, false]);
  process.env.HEARTH_ALL_GAMES = "1";
  try { assert.deepEqual(shelf(games).map((x) => x.comingSoon), [false, false]); } finally { delete process.env.HEARTH_ALL_GAMES; }
});

test("the server refuses to start one, for the big screen and the host's phone alike", async () => {
  const hub = new Hub(), room = new Room(hub);
  const echo = await loadEchoGame(), soon = { ...echo, manifest: { ...echo.manifest, id: "soon", name: "Soon", comingSoon: true } };
  wire({ hub, room, games: new Map([["soon", soon], ["echo-game", echo]]), roomInfo: async () => ({ code: room.code }), canHost: () => true });
  const said = [], conn = new MsgConn({ id: "h", kind: "lan", send: (f) => said.push(f) });
  hub.attach(conn);
  conn.receive({ ev: MSG.HELLO });
  await new Promise((r) => setTimeout(r, 5));
  conn.receive({ ev: MSG.START, data: { id: "soon" } });
  assert.equal(room.status, "lobby");
  assert.ok(said.some((f) => f.ev === MSG.JOIN_ERR && f.data.reason === "Soon is coming soon"), JSON.stringify(said.at(-1)));
});
