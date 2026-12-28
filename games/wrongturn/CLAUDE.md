# CLAUDE.md — Wrong Turn (per-game context)

You are working on a single Hearth game module. **Stay inside this folder.** Do not edit `platform/`, `shared/`,
another game, or the contract/tests — that's a separate, owner-reviewed ticket. Games never import each other: what
came from `games/racer/` (road, kart, bot) is this game's own copy and may differ.

- Spec: `docs/41-wrong-turn.md` (§8 is the rough grey version). A race with forks; last place secretly traps one road.
- Implement the contract only via `ctx` (docs/07). **Server-authoritative**: phones send intent, validate every action.
  `getState()` is plain JSON and never holds the secret side of a trap. Advance off `tick(dt)`, randomness from `ctx.rng()`.
- Every road is its own short **open** road (`road.js`): nothing wraps, both ends clamp. A kart is handed from one road to
  the next, so kart physics (`kart.js`) never knows about forks.
- Numbers live in `tuning.js`. `// @ts-check` on every file; tests in `test/` first.
- **No sound code in this version.** Test pages stub `SpeechSynthesis.prototype.speak` and set `window.__hearthMuted = true`.
- The phone's trap line is the shell's readout (11 px, one line). `controls.tilt` stays off: the button it adds lies over
  that line, and moving it is a platform change.
- Robots cannot see the screen or the phone: after a change to either, look at both in a silent browser, a quarter view
  and a 667 × 375 phone included.

Verify: `npm test -- wrongturn`, then `npm test`, `npm run typecheck`, `npm run lint`. Never use port 5252 for test servers.
Fairness numbers (docs/41 §8): `node games/wrongturn/tools/fair.js` (`--all` for the information rows), after any change to tuning, road, kart or bot code.
