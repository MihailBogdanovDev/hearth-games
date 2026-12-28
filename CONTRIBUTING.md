# Contributing to Back Alley Arcade

**I'm not accepting pull requests for now.** Fork it and do whatever you want with your copy: change the
games, add your own, break things. Bugs and ideas are very welcome as
[issues](https://github.com/MihailBogdanovDev/hearth-games/issues).

The rest of this file is how the project is set up, so your fork is easy to work on. Back Alley Arcade is built
mostly with AI coding agents (Claude Code), and these rules keep the games from stepping on each other.

## Setup

```bash
git clone https://github.com/MihailBogdanovDev/hearth-games.git
cd hearth-games
npm ci
npm start        # http://localhost:5252 on the big screen, join from phones on the same Wi-Fi
npm test         # the full suite. `npm test -- <game-id>` runs one game
npm run ci       # everything CI runs: scope guard, lint, asset check, typecheck, tests
```

Node 22+. Works on macOS, Windows and Linux. On macOS, keep the folder out of `~/Desktop`, `~/Documents`
and `~/Downloads`: macOS can revoke file access there while the server runs.

## The one rule that matters most

**Stay in your game's folder.** A game is a folder (`games/<id>/`) that touches nothing else. If your
change stays inside `games/<id>/`, it can't break the other games. Changes to `platform/`, `shared/`,
the game contract or the tests affect every game, so send them as a separate PR. CI checks this
(scope guard) on `game/<id>/...` branches.

## Add a new game

```bash
npm run new-game -- --id my-game --name "My Game"
```

This copies `games/_template/` to `games/my-game/`. Fill in the four parts: `game.json` (manifest),
`server.js` (the sim), `controls.js` (the phone buttons) and `screen/index.js` (the big-screen
renderer). Step by step: [`docs/09-adding-a-new-game.md`](docs/09-adding-a-new-game.md). The contract
it implements: [`docs/07-architecture-and-game-module-contract.md`](docs/07-architecture-and-game-module-contract.md).

## Rules

- **Server-authoritative.** Phones send intent only. The server owns all state and checks every
  controller input; a phone can only move its own player. ([docs/03](docs/03-platform-and-safety-guidelines.md))
- **Games use only the injected `ctx`.** No importing platform internals or another game.
  `getState()` returns plain JSON. Advance the sim from `dt`, not your own timer.
- **Offline-safe.** Client libraries are vendored in `vendor/`. No CDN, no external fetch, no analytics.
- **No personal data.** Players are a name only, kept in memory, never written to disk.
- **Licensed assets only.** Record every asset you add in [`CREDITS.md`](CREDITS.md).
- **Add tests for new logic.** Match the surrounding style.

## Branches

Branch names: `game/<id>/<slug>`, `platform/<slug>`, `docs/<slug>`, `fix/<slug>`. The scope guard uses
the `game/<id>/` prefix to check that a game branch only touches its own folder.

This repo is published from a private development repo as snapshots.
