# CLAUDE.md — Template (per-game context)

You are working on a single Hearth game module. **Stay inside this folder.** Do not edit `platform/`,
`shared/`, another game, or the contract/tests — that's a separate, owner-reviewed ticket.

- Implement the contract only via `ctx` (docs/07): `ctx.players()`, `ctx.broadcastEvent(e)`,
  `ctx.rng()`, `ctx.now()`. No importing platform internals or another game.
- **Server-authoritative.** Controller input is already clamped by the platform; still validate any
  `data` on an action. A phone may only affect its own player.
- `getState()` returns plain serializable JSON. Advance the sim off the `dt` passed to `tick(dt)`,
  never your own timer.
- Keep juice (particles/shake/sfx) in the screen renderer, driven by `ctx.broadcastEvent` one-shots.
- Verify with `npm test` (conformance + smoke) and a real play-test via `npm start`.

See the repo root `CLAUDE.md` for global rules and `docs/09-adding-a-new-game.md` for the full recipe.
