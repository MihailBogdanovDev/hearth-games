# 09 — Adding a New Game (the repeatable recipe)

This is the step-by-step an AI (or a person) follows to add a game to Hearth. It is deliberately
**mechanical and identical every time** — that's the promise of the contract in
[07](07-architecture-and-game-module-contract.md). The *only* creative part is the game logic inside
the hooks; everything around it is copy-fill-verify.

> **Golden rule:** adding a game touches **only** `games/<your-id>/`. If you find yourself editing
> `platform/`, `shared/`, or another game — stop; that's a separate, owner-reviewed ticket
> ([08](08-ai-driven-development.md) §Concurrency).

## Step 0 — Decide the shape (before writing code)

Answer these; they map 1:1 onto the manifest + hooks:

- **Id + name** (`racer`, "Neon Racer").
- **Player count** (`minPlayers`/`maxPlayers`).
- **Genre / camera** — real-time sim? board? does the big screen split? (screen renderer's job).
- **Controls** — does `stick + N buttons` cover it (99% of games)? If yes, declarative scheme. If not
  (drawing/typing/tilt), you'll need a custom controller (LATER, FR-4.7) — flag it in the ticket.
- **End condition** — what makes `isOver()` true, and what's the win/lose/score screen?
- **Content label** — `family` / `teen` / `party`.

## Step 1 — Scaffold from the template

```bash
npm run new-game -- --id racer --name "Neon Racer"
# → copies games/_template/ to games/racer/, fills id/name in game.json + CLAUDE.md
```

You now have a **working, contract-valid, empty game**:

```
games/racer/
├─ game.json          # manifest (id, name, min/max, tickRate, thumbnail, content, entry paths)
├─ server.js          # createGame(ctx) with all hooks stubbed → a game that does nothing, legally
├─ controls.js        # a default stick + one button scheme
├─ screen/index.js    # mount(root) → renders "waiting" text from state
├─ assets/            # thumb.png placeholder + your art/audio (licensed!)
├─ CLAUDE.md          # per-game context for AI sessions
└─ README.md          # what this game is, its params, its DoD
```

Run it immediately to confirm it plugs in:

```bash
npm start                 # open the big screen, join a phone, pick "Neon Racer", start
npm test -- racer         # conformance + smoke for just this game
```

The empty game should load into the lobby, start, show its placeholder screen, and accept a stick —
**before you write a line of logic.** If that works, the plumbing is done forever; now you only fill
in the game.

## Step 2 — Fill the manifest (`game.json`)

```json
{
  "id": "racer", "name": "Neon Racer",
  "minPlayers": 2, "maxPlayers": 4,
  "tickRate": 30,
  "thumbnail": "assets/thumb.png",
  "content": "family",
  "server": "server.js", "screen": "screen/index.js", "controls": "controls.js"
}
```

**Not ready yet (optional):** add `"comingSoon": true` and the game stays on the shelf with a COMING SOON label, but the
server refuses to start it. While you work on it, run with `HEARTH_ALL_GAMES=1 npm start`. Take the line out to release it.

**Bots (optional):** add `"bots": true` if your game can play lobby bots. Then players with
`bot: true` join through the normal hooks and your `tick()` must drive them — they never send input.
Leave it out and bots simply sit out your game. See docs/07 §Bots and docs/16.

## Step 3 — Declare controls (`controls.js`)

```js
export const controls = {
  stick: true,
  buttons: [
    { id: "boost", label: "Boost", mode: "tap",  color: "#6aa6c4" },
    { id: "drift", label: "Drift", mode: "hold", color: "#e8663a" },
  ],
  readout: ["place", "lap"],   // optional: fields from state shown on the phone
};
```

You now get a working phone controller for free. `stick` → `input {dx,dy}`; each button →
`action {id}`. (Custom controller only if this can't express your game.)

Want a landscape pad (stick under the left thumb, face buttons under the right)? Add
`layout: "gamepad"` and give buttons a `slot` (`south` / `east` / `west` / `north`, shoulders `l1` /
`r1`; max 6, no duplicates). Put the most-pressed action on `south`. A twin-stick game adds
`aimStick: true`: the right thumb gets an aim stick (`ax`/`ay` in `onInput`) and only `l1`/`r1` are
left for buttons. Check it headlessly with
`node scripts/controller-e2e.js <id>` (needs `npm i --no-save playwright-core`). See docs/07
§"The controls contract".

## Step 4 — Write the game logic (`server.js`) — the only creative part

Implement the hooks. Everything you need arrives via `ctx`; you never import the platform.

```js
export function createGame(ctx) {
  const cars = new Map();  // your game state, keyed by player id
  let status = "racing";

  function place(p) { cars.set(p.id, { x: 0, y: p.slot * 60, v: 0, boost: 0, lap: 0 }); }

  return {
    onPlayerJoin(p) { place(p); },
    onPlayerLeave(p) { cars.delete(p.id); },

    onInput(p, { dx, dy }) { const c = cars.get(p.id); if (c) c.steer = dx; },  // already clamped
    onAction(p, action) {
      const c = cars.get(p.id); if (!c) return;
      if (action === "boost") { c.boost = 1.0; ctx.broadcastEvent({ t: "boost", x: c.x, y: c.y }); }
      if (action === "drift") { c.drifting = true; }
    },

    tick(dt) {
      for (const c of cars.values()) { /* integrate physics off dt, check laps, set status */ }
      // if someone finishes: status = "done";
    },

    getState() {
      return { status, cars: [...cars.entries()].map(([id, c]) => ({ id, x: c.x, y: c.y, lap: c.lap })) };
    },

    isOver() { return status === "done"; },
    end() { cars.clear(); },
  };
}
```

**Checklist while writing (from doc 03 + 07):**
- [ ] All state lives in *your* closure/objects, keyed by player id — you don't mutate the platform's
      player record.
- [ ] `getState()` is plain JSON (no functions/DOM/cycles).
- [ ] Sim advances off `dt`, not your own `setInterval`.
- [ ] `onAction` **validates** any `data` from the phone (never trust it).
- [ ] No `import` from `platform/`, `shared/` internals, or another game.

## Step 5 — Render the big screen (`screen/index.js`)

```js
export function mount(root) {
  const canvas = document.createElement("canvas"); root.appendChild(canvas);
  const g = canvas.getContext("2d");
  return {
    render(state) { /* draw the track + cars from state; single camera or split — your call */ },
    onEvent(e)   { if (e.t === "boost") { /* spawn a particle burst */ } },
    resize(w, h) { canvas.width = w; canvas.height = h; },
    unmount()    { root.removeChild(canvas); },
  };
}
```

The shell owns the socket and the lobby; you only draw. Reuse patterns from `games/football/screen/`
(camera helpers, particles, screen shake) — copy them into your game, don't reach across.

## Step 6 — Verify against the contract

```bash
npm test -- racer     # conformance (contract satisfied) + smoke (loads + ticks, no throw)
npm run lint
npm start             # real play test: 2+ phones, start from lobby, reach the end screen, return to lobby
```

Game unit tests live in `games/<id>/test/*.test.js` and run as part of `npm test` (and so in CI).

**Definition of Done for any new game:**
- [ ] Scaffolded from `_template`; lives only in `games/<id>/`.
- [ ] Manifest complete + valid; content label set; thumbnail present.
- [ ] Starts from the lobby with a valid player count; ends and returns to the lobby.
- [ ] Controls declared (or custom controller justified in the ticket).
- [ ] Server-authoritative; input validated; no external network calls; assets in CREDITS.md.
- [ ] Passes conformance + smoke + lint in CI; scope-guard green (touches only its folder).
- [ ] `README.md` documents the game, its params, and this DoD.

## Step 7 — Ship it (per doc 08)

- Branch `game/racer/<slug>` in your own worktree → PR `Closes #NN`, scope = single game folder.
- Light review (game PRs) → squash-merge → it's on the shelf. Pull `main` before the next ticket.

## What you should almost never do

- **Edit `platform/` or `shared/protocol.js`** to make your game work. If the contract can't express
  your game, that's a real finding → file a *platform* ticket (owner-reviewed), don't hack around it.
- **Import another game** or read its files. Copy shared *rendering* helpers into your folder instead.
- **Open your own socket / fetch()** from the screen or controller. The shell provides the pipe.
- **Run your own sim timer.** Tick off `dt`.

If the recipe ever feels different from last time, the contract or the template drifted — fix *that*
(a platform ticket), so adding game N+1 is once again identical to adding game N.
