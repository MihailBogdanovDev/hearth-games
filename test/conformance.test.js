// Conformance: every game module must satisfy the contract (docs/07) before it can merge.
// This is the automated "does it plug in?" gate referenced in docs/08 + docs/09.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { join } from "path";
import { loadGames } from "../platform/server/registry.js";
import { assignSlots, sanitizePanel } from "../shared/protocol.js";
import { schemeProblems } from "./scheme.js";

const LIFECYCLE = ["onPlayerJoin", "onPlayerLeave", "onInput", "onAction", "tick", "getState", "isOver", "end"];

function fakeCtx() {
  const players = [
    { id: "p1", name: "Ada", slot: 0, color: "#e8663a" },
    { id: "p2", name: "Bo", slot: 1, color: "#7fa25c" },
  ];
  return {
    _players: players,
    roomCode: "TEST",
    players: () => players,
    broadcastEvent: () => {},
    rng: () => 0.5,
    now: () => Date.now(),
    _flush: () => [],
  };
}

const games = await loadGames();
assert.ok(games.size > 0, "registry discovered at least one game");

for (const [id, def] of games) {
  test(`[${id}] manifest is valid`, () => {
    const m = def.manifest;
    assert.equal(m.id, id, "manifest id matches folder");
    assert.equal(typeof m.name, "string");
    assert.ok(m.minPlayers >= 1, "minPlayers >= 1");
    assert.ok(m.maxPlayers >= m.minPlayers, "maxPlayers >= minPlayers");
    assert.ok(m.bots === undefined || typeof m.bots === "boolean", "bots is optional and boolean (docs/16)");
  });

  test(`[${id}] exports createGame + full lifecycle`, () => {
    assert.equal(typeof def.createGame, "function", "createGame is a function");
    const game = def.createGame(fakeCtx());
    for (const fn of LIFECYCLE) assert.equal(typeof game[fn], "function", `implements ${fn}()`);
    assert.equal(typeof game.isOver(), "boolean", "isOver() returns a boolean");
  });

  test(`[${id}] getState() is serializable and survives a tick with players`, () => {
    const ctx = fakeCtx();
    const game = def.createGame(ctx);
    for (const p of ctx.players()) game.onPlayerJoin(p);
    game.onInput(ctx.players()[0], { dx: 1, dy: -1, ax: 0, ay: 0 });
    game.onAction(ctx.players()[0], (def.controls.buttons[0] || {}).id || "noop", true);
    for (let i = 0; i < 5; i++) game.tick(1 / 30);
    const state = game.getState();
    assert.doesNotThrow(() => JSON.parse(JSON.stringify(state)), "state is plain JSON (no functions/DOM/cycles)");
    game.end();
  });

  test(`[${id}] controls scheme is well-formed`, () => {
    assert.deepEqual(schemeProblems(def.controls || {}), []);
  });

  if (def.controls.panel) test(`[${id}] panel game: getPanel() returns null or a sanitizable Panel for each player`, () => {
    const ctx = fakeCtx();
    const game = def.createGame(ctx);
    assert.equal(typeof game.getPanel, "function", "controls.panel: true needs getPanel(player)");
    for (const p of ctx.players()) game.onPlayerJoin(p);
    for (let i = 0; i < 5; i++) game.tick(1 / 30);
    for (const p of ctx.players()) {
      const panel = game.getPanel(p);
      if (panel === null) continue;
      assert.equal(typeof panel.key, "string", "panel.key is a string");
      assert.doesNotThrow(() => JSON.parse(JSON.stringify(panel)), "panel is plain JSON");
      assert.ok(sanitizePanel(panel), "panel survives sanitizePanel");
    }
    game.end();
  });

  test(`[${id}] does not import platform internals or another game`, () => {
    const src = readFileSync(join(def.dir, def.manifest.server || "server.js"), "utf8");
    assert.ok(!/from\s+['"].*platform\//.test(src), "no import from platform/");
    assert.ok(!/from\s+['"]\.\.\/(?!\.\.\/shared)(?!\.\.\/_template)[a-z0-9_-]+\//i.test(src),
      "no import from a sibling game folder");
  });
}

test("assignSlots: explicit slots win, the rest fill free slots in order", () => {
  const got = assignSlots([{ id: "a" }, { id: "b", slot: "south" }, { id: "c" }, { id: "d", slot: "r1" }]);
  assert.deepEqual(got.map((x) => [x.button.id, x.slot]), [["a", "east"], ["b", "south"], ["c", "west"], ["d", "r1"]]);
});

test("assignSlots: bad or duplicate slots fall back; overflow past 6 is dropped", () => {
  // @ts-expect-error — deliberately invalid slot
  const got = assignSlots([{ id: "a", slot: "x" }, { id: "b", slot: "south" }, { id: "c", slot: "south" }, ...["d", "e", "f", "g"].map((id) => ({ id }))]);
  assert.deepEqual(got.map((x) => [x.button.id, x.slot]),
    [["a", "east"], ["b", "south"], ["c", "west"], ["d", "north"], ["e", "l1"], ["f", "r1"]]);
});
