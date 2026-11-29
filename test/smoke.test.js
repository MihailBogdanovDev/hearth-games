// Smoke: every game must load and run a burst of ticks with players joining/leaving/acting
// without throwing and while keeping getState() serializable. See docs/08 CI.

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGames } from "../platform/server/registry.js";

function ctxWith(events) {
  const players = [
    { id: "p1", name: "Ada", slot: 0, color: "#e8663a" },
    { id: "p2", name: "Bo", slot: 1, color: "#7fa25c" },
    { id: "p3", name: "Cy", slot: 2, color: "#6aa6c4" },
  ];
  return {
    roomCode: "SMOKE",
    players: () => players,
    broadcastEvent: (e) => events.push(e),
    rng: Math.random,
    now: () => Date.now(),
    _flush: () => events.splice(0),
    _roster: players,
  };
}

const games = await loadGames();

for (const [id, def] of games) {
  test(`[${id}] runs 200 ticks with churn, no throw, serializable each tick`, () => {
    const events = [];
    const ctx = ctxWith(events);
    const game = def.createGame(ctx);
    const roster = ctx._roster.slice(0, def.manifest.maxPlayers); // respect the game's cap
    const buttonIds = (def.controls.buttons || []).map((b) => b.id);

    for (const p of roster) game.onPlayerJoin(p);

    assert.doesNotThrow(() => {
      for (let i = 0; i < 200; i++) {
        const p = roster[i % roster.length];
        game.onInput(p, { dx: Math.sin(i), dy: Math.cos(i), ax: 0, ay: 0 });
        if (buttonIds.length) game.onAction(p, buttonIds[i % buttonIds.length], i % 2 === 0);
        game.tick(1 / 30);
        // a bad frame must never produce unserializable state
        JSON.stringify(game.getState());
        assert.equal(typeof game.isOver(), "boolean");
        if (i === 100 && roster.length > 1) game.onPlayerLeave(roster[roster.length - 1]); // churn
      }
    });

    game.end();
  });

  test(`[${id}] tolerates zero players`, () => {
    const events = [];
    const game = def.createGame(ctxWith(events));
    assert.doesNotThrow(() => { for (let i = 0; i < 30; i++) { game.tick(1 / 30); game.getState(); } });
    game.end();
  });
}
