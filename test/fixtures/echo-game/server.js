// @ts-check
// Test-only fixture game: stores each player's last input, broadcasts a "ping" action. Platform tests
// use it so they depend on no shipped game (see test/fixtures/echo-game.js).

/** @typedef {import('../../../shared/contract.js').GameContext} GameContext */
/** @typedef {import('../../../shared/contract.js').GameInstance} GameInstance */

/** @param {GameContext} ctx @returns {GameInstance} */
export function createGame(ctx) {
  /** @type {Map<string, { id: string, name: string, dx: number, dy: number }>} */
  const players = new Map();
  return {
    onPlayerJoin(p) { players.set(p.id, { id: p.id, name: p.name, dx: 0, dy: 0 }); },
    onPlayerLeave(p) { players.delete(p.id); },
    onInput(p, { dx, dy }) { const e = players.get(p.id); if (e) { e.dx = dx; e.dy = dy; } },
    onAction(p, action) { if (action === "ping") ctx.broadcastEvent({ t: "ping", id: p.id }); },
    tick() {},
    getState() { return { players: [...players.values()].map((e) => ({ ...e })) }; },
    isOver() { return false; },
    end() { players.clear(); },
  };
}
