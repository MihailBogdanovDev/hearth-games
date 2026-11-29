# Template

The copy-me skeleton for a Hearth game. A working "move your dot + Ping" sandbox that implements the
full contract, so a freshly scaffolded game **runs in the lobby before you write any logic**.

Copy this folder (or run `npm run new-game -- --id <id> --name "<Name>"`) and fill in:

| File | What to edit |
|------|--------------|
| `game.json` | id, name, `minPlayers`/`maxPlayers`, `tickRate`, `content`, `thumbnail` |
| `controls.js` | the phone control scheme (stick + buttons) |
| `server.js` | `createGame(ctx)` — your game logic (the only creative part) |
| `screen/index.js` | `mount(root)` — how the big screen draws your game |
| `assets/` | your art/audio (licensed — record it in the repo `CREDITS.md`) |

Then: `npm test` (conformance + smoke) → `npm start` and play-test from the lobby.
Unit tests for your game logic go in `games/<id>/test/*.test.js` — `npm test` runs them too.

Rules (docs/03 + docs/07): server-authoritative (validate all controller input), use only `ctx`
(no importing the platform or another game), `getState()` returns plain JSON, advance the sim off
`dt`. Full recipe: `docs/09-adding-a-new-game.md`.
