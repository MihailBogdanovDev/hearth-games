# CLAUDE.md — Back Alley Arcade

Conventions every AI (and human) session starts with. The short operational contract; the longer
docs are in `docs/`.

## What this is

**Back Alley Arcade** is a local-first set of **couch party games**. The big screen (a computer) is the shared
world; every phone is a controller (scan a QR or type a room code, no install). It's a **platform +
game modules**, not a single game.

- The platform owns: HTTP + Socket.IO, rooms + codes + QR, the player registry, the authoritative tick
  loop, state broadcast, and the big-screen + controller shells.
- Each **game** is a self-contained module in `games/<id>/` that implements one **contract**:
  `football` (Couch Cup), `racer` (Sofa Speedway), `fight` (Bonk Brawl), `wrongturn` (Wrong Turn, rough). `games/_template/` is the
  copy-me skeleton.
- Each game folder has its own `CLAUDE.md` with that game's rules.

## Docs that matter

- `docs/07-architecture-and-game-module-contract.md`: the platform/game seam and the contract.
- `docs/09-adding-a-new-game.md`: the recipe to add a game.
- `docs/03-platform-and-safety-guidelines.md`: safety and privacy rules every change follows.
- `docs/08-ai-driven-development.md`: how the project is built with agents.

## Stack

Node (ES modules) · Express · Socket.IO (authoritative sim, 30 Hz) · three.js on the big screen ·
nipplejs touch controller · `qrcode` for LAN join. No game engine. Port **5252** (`PORT=… npm start`).

## Commands

```bash
npm ci          # first time
npm start       # platform on http://localhost:5252
npm run dev     # watch mode
npm test        # conformance + smoke + every game's tests
npm run ci      # scope guard, lint, asset check, typecheck, tests
npm run new-game -- --id racer --name "Neon Racer"
```

## Rules (non-negotiable)

1. **Stay in your game's folder.** A game change touches only `games/<id>/`. Editing `platform/`,
   `shared/`, the contract or the tests is a separate PR, never folded into a game PR.
2. **Server-authoritative, always.** Clients send intent only; the server owns all state and
   clamps/validates every controller input (a phone can only affect its own player). Never trust a
   magnitude, index or target from a controller.
3. **Games use only the injected `ctx`.** No importing platform internals or another game.
   `getState()` returns plain serializable JSON. Advance the sim off `dt`, not your own timer.
4. **Client pages are self-contained and offline-safe.** All libs vendored (`vendor/`); no runtime
   CDN, no external fetch, no analytics.
5. **No PII.** Player data is name-only, in memory, never written to disk. Escape and length-cap
   player text on render.
6. **Match surrounding style.** Terse, no ceremony. Add tests for new logic.
7. **Don't commit or push unless asked.** Branch names: `game/<id>/<slug>`, `platform/<slug>`,
   `docs/<slug>`, `fix/<slug>`.

## Gotchas

- **macOS:** keep the project out of `~/Desktop`, `~/Documents`, `~/Downloads`. TCC can revoke file
  access there mid-session.
- **nipplejs:** the vendored build fires manager `move` events with ONE argument; the joystick vector
  is on `evt.data`, not a second callback argument.
- **Headless testing:** nipplejs binds pointer events; drive it with `page.mouse`, not puppeteer
  `touchscreen`.
