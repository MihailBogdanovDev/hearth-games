# 07 — Architecture & the Game-Module Contract

This is the doc the whole project hinges on. It defines the **seam between the platform (shared,
built once) and a game (a module, built many times)** so that — as the user put it — *"adding a new
game is always the same programmatically, but the logic inside the game can always be different."*

## The core idea

There are two kinds of code in this repo:

- **Platform** — everything that is the *same for every game*: HTTP + sockets, rooms, room codes +
  QR, the player registry, the authoritative tick loop, state broadcast, and the two client
  **shells** (big-screen + controller) that render a lobby and then hand off to a game.
- **Game module** — everything *specific to one game*: its rules, its state, its screen renderer,
  its controls. A module is a folder under `games/<id>/` and touches **nothing outside itself**.

The platform talks to a game **only through one contract**. A game talks to the platform **only
through an injected `ctx`**. Neither reaches into the other's internals, and **no game ever imports
another game.** That boundary is what makes games (a) uniform to add and (b) safe to build in
parallel (see [08](08-ai-driven-development.md)).

```
        PLATFORM (built once)                         GAME MODULE (built per game)
  ┌───────────────────────────────┐            ┌──────────────────────────────────┐
  │ http + socket.io              │            │ games/<id>/game.json   (manifest) │
  │ room + code + QR              │  loads →   │ games/<id>/server.js   createGame │
  │ player registry (slot/color)  │◄──ctx────► │ games/<id>/screen/     renderer   │
  │ tick loop @ tickRate          │  calls →   │ games/<id>/controls.js scheme     │
  │ state broadcast + events chan │            │ games/<id>/assets/     art/audio  │
  │ big-screen shell + lobby      │            └──────────────────────────────────┘
  │ controller shell + schemes    │
  │ game registry (auto-discovery)│            contract = the only thing crossing
  └───────────────────────────────┘            this line
```

## Monorepo layout

```
hearth/
├─ package.json               # root; npm workspaces; scripts: start / test / lint / new-game
├─ CLAUDE.md                  # conventions for every AI session (root)
├─ CREDITS.md                 # third-party asset licenses (see doc 03)
├─ docs/                      # THIS spec (01–09) — source of truth
├─ platform/
│  ├─ server/
│  │  ├─ index.js             # boot: express + socket.io + LAN IP + QR
│  │  ├─ rooms.js             # Room lifecycle, codes, join/leave, remove/block, reconnect
│  │  ├─ players.js           # player registry: slots, colors, names
│  │  ├─ loop.js              # authoritative tick loop; drives active game; broadcast
│  │  ├─ registry.js          # discover games/*, validate manifests, expose the shelf
│  │  └─ net.js               # socket message routing (lobby vs active game)
│  └─ client/
│     ├─ screen/index.html    # big-screen SHELL: connect→lobby→load game screen→gameover
│     ├─ controller/index.html# controller SHELL: join→name→render active control scheme
│     └─ vendor/              # socket.io client, nipplejs, etc. (offline-safe)
├─ shared/
│  └─ protocol.js             # message names + shapes shared by client & server
├─ games/
│  ├─ _template/              # copy-me skeleton (doc 09)
│  │  ├─ game.json
│  │  ├─ server.js
│  │  ├─ controls.js
│  │  ├─ screen/index.js
│  │  ├─ assets/
│  │  ├─ CLAUDE.md            # per-game context for AI sessions
│  │  └─ README.md
│  ├─ campfire/               # the migrated reference game (doc 06)
│  └─ <your-game>/            # every new game, same shape
└─ test/
   ├─ conformance.test.js     # every game must satisfy the contract
   └─ smoke.test.js           # every game loads + ticks without throwing
```

**Why workspaces:** each game can declare its own deps in its own `package.json` if it needs them,
without polluting the platform or other games.

## The server-side contract

Each game exports a **manifest** and a **factory**.

### `games/<id>/game.json` — manifest (static metadata the registry reads)

```json
{
  "id": "campfire",
  "name": "Round the Campfire",
  "minPlayers": 1,
  "maxPlayers": 4,
  "tickRate": 30,
  "thumbnail": "assets/thumb.png",
  "content": "family",
  "screen": "screen/index.js",
  "controls": "controls.js",
  "server": "server.js"
}
```

### `games/<id>/server.js` — the factory + lifecycle

```js
// The platform calls createGame(ctx) once, when the host starts this game for a room.
// Return an object implementing the lifecycle. Optional hooks may be omitted (default no-op).
export function createGame(ctx) {
  // ctx (injected by the platform — the ONLY way a game touches the outside world):
  //   ctx.players()            → live array of { id, name, slot, color, bot?, char? } in this room
  //                              (lobby bots only for games with "bots": true — see §Bots)
  //   ctx.broadcastEvent(e)    → queue a one-shot fx event for this tick's broadcast
  //   ctx.rng()                → seeded random in [0,1)
  //   ctx.now()                → ms clock
  //   ctx.roomCode             → string
  let state = createInitialState();

  return {
    onPlayerJoin(player) { /* place the player, e.g. at the fire */ },
    onPlayerLeave(player) { /* remove them from game state */ },

    // Controller intents, already routed to the right player & clamped by the platform:
    onInput(player, input) { /* input = { dx, dy, ax, ay } in [-1,1]; ax/ay = aim stick, else 0 */ },
    onAction(player, action, data) { /* action = a button id from controls; validate data */ },

    tick(dt) { /* advance the sim by dt seconds; push fx via ctx.broadcastEvent */ },

    getState() { return serialize(state); },  // plain JSON the screen renderer will draw

    isOver() { return state.status === "won" || state.status === "lost"; },
    end() { /* cleanup timers/refs; called on game-over or host abort */ },
  };
}
```

**Rules the factory must obey (enforced by conformance test + review):**
1. **Only use `ctx`.** No `import` from `platform/…`, no other game, no direct `io`/socket access.
2. **`getState()` returns plain serializable JSON** (no functions/DOM/circular refs) — it goes over
   the wire every tick.
3. **Own only game state.** The platform owns player identity (id/name/slot/color); attach
   game-specific fields to *your* state keyed by player id, not to the platform player record.
4. **No wall-clock timers of your own** for the sim — advance off the `dt` passed to `tick`. (You may
   read `ctx.now()`.) This keeps the loop authoritative and pausable.
5. **Never trust controller data.** `data` on an action is untrusted — range/type check it (doc 03).

`Player.char` is the character chosen in the lobby (an id from `shared/crew.js`, docs/40). It is optional; a
game that ignores it works as before.

### Bots (optional, docs/16)

The host can add **lobby bots** (`+ Add bot`). A bot is a `Player` with `bot: true` and no phone.
- **Opt in** with `"bots": true` in `game.json`. Without it, bots sit out: they never reach your
  `onPlayerJoin`/`onPlayerLeave`/`ctx.players()`, and the lobby counts only humans toward
  `minPlayers`/`maxPlayers`.
- **With it**, bots arrive through the normal hooks with `bot: true`, and **your game must make them
  act inside `tick()`** — no `onInput`/`onAction` ever arrives for a bot. Give a bot's
  `state.players[]` entry no `haptic` (nobody is holding that phone).

### How the platform drives it (the loop, in pseudocode)

```js
// platform/server/loop.js — the same for every game
const game = module.createGame(ctx);
for (const p of room.players.values()) game.onPlayerJoin(p);

everyTick(1000 / (manifest.tickRate || 30), (dt) => {
  try {
    game.tick(dt);
    const state = game.getState();
    io.to(room.code).emit("state", { state, events: ctx.flushEvents() });
    if (game.isOver()) { game.end(); room.toLobby(); }
  } catch (err) {
    log.error(err); game.end?.(); room.toLobby();   // NFR-4: one game can't crash the platform
  }
});
```

## The screen-side contract

Each game ships a **screen renderer** the big-screen shell mounts when the game starts. It gets the
broadcast state; it does **not** open its own socket.

```js
// games/<id>/screen/index.js
export function mount(root) {
  // root: a container element the shell gives you (owns a full-screen <canvas> if you want).
  // Return a renderer the shell will feed:
  return {
    render(state) { /* draw this frame from the broadcast state */ },
    onEvent(e)   { /* one-shot fx: particles, screen shake, sfx, from ctx.broadcastEvent */ },
    resize(w, h) { /* optional */ },
    unmount()    { /* tear down on game-over */ },
  };
}
```

- The **auto-split camera** the campfire game uses lives *here*, in that game's renderer — it's not a
  platform feature, just clever rendering off `state.players`. Another game can render however it
  likes (single camera, board, top-down, whatever).
- The shell handles: the socket, the lobby, loading/unloading this module, and the SFX unlock
  gesture. The renderer handles: pixels.

## The controls contract

Most games don't need a bespoke controller. They **declare** a scheme; the controller shell builds
the phone UI from it.

```js
// games/<id>/controls.js
export const controls = {
  stick: true,                        // show a nipplejs joystick → emits `input {dx,dy}`
  buttons: [                          // each emits `action <id>` (+ optional data)
    { id: "gather", label: "Gather", mode: "hold", color: "#e8663a" },
    { id: "build",  label: "Build",  mode: "tap",  color: "#6aa6c4" },
    { id: "eat",    label: "Eat",    mode: "tap",  color: "#7fa25c" },
  ],
  readout: ["hp"],                    // optional fields from state to display on the phone
};
```

- `mode: "hold"` streams down/up (like Gather); `mode: "tap"` fires once (like Build/Eat).
- **Server haptics (optional):** a game may put `haptic: { n, ms }` on a player in `getState()`. The
  phone vibrates for `ms` (a number or a pattern; clamped to ≤ 6 steps of ≤ 200 ms) each time `n`
  changes — so a buzz lands when the game says something happened (a shot, a tackle), not on press.
  Inside the iOS app (docs/18) the page hands the same clamped pattern to Core Haptics via the
  `hearth` message handler instead (iOS Safari has no `navigator.vibrate`).
- The shell wires pointer events + `stopPropagation` so buttons in the joystick zone don't spawn a
  stick (the exact bug the campfire controller already solved) — solved **once**, for all games.
- **`layout: "gamepad"` (optional, #71):** a landscape pad instead of the portrait column. The
  left half is a floating stick (same `input {dx,dy}`); buttons are placed by `slot`: a face
  diamond `"south" | "east" | "west" | "north"` under the right thumb plus shoulders `"l1" | "r1"`
  along the top edge. Unslotted buttons fill the free slots in that order (`assignSlots` in
  `shared/protocol.js`); max 6 buttons, no two on one slot (conformance checks both). The readout
  moves to a thin strip top-centre, a portrait page draws the pad turned ±90° with a ⟲ grip flip
  (docs/20 §1; never a "rotate your phone" overlay), and the first tap
  requests fullscreen + a landscape lock where the browser allows it. Stick and buttons work at the
  same time (multi-touch). Shapes and colours are generic — no console symbols or branding (docs/03).
  Without `layout`, the controller renders exactly as before.

  ```js
  export const controls = {
    stick: true,
    layout: "gamepad",
    buttons: [
      { id: "pass",   label: "PASS",   mode: "tap",  slot: "south" },
      { id: "shoot",  label: "SHOOT",  mode: "hold", slot: "east" },
      { id: "tackle", label: "TACKLE", mode: "tap",  slot: "west" },
    ],
  };
  ```
- **`aimStick: true` (optional, gamepad only, docs/17 §T0):** the right half becomes a second
  floating stick for aiming (twin-stick) and the face diamond goes away, so only the `l1`/`r1`
  shoulders remain (max 2 buttons; `assignSlots(buttons, AIM_SLOTS)`). The phone sends
  `input { dx, dy, ax, ay }`; the platform clamps `ax`/`ay` like `dx`/`dy`. Every game's
  `onInput` gets all four axes — `ax = ay = 0` for schemes without an aim stick.

  ```js
  export const controls = {
    stick: true,
    layout: "gamepad",
    aimStick: true,
    buttons: [
      { id: "use",    label: "USE",    mode: "hold", slot: "l1" },
      { id: "reload", label: "RELOAD", mode: "tap",  slot: "r1" },
    ],
  };
  ```
- **Phone panels (optional, docs/22 §3):** `controls = { panel: true }` swaps the gamepad for a full-screen,
  upright, private UI. The instance adds `getPanel(player) → Panel | null`; the platform polls it ~10×/s
  for each connected human and sends `MSG.PANEL` to **that player's socket only**, only when the JSON
  changed (resent on rejoin; `null` to everyone when the game ends). It is never broadcast, so a panel may
  hold that player's secret — `getState()` still must not.

  ```js
  // Panel = { key, title?, body?, big?, lines?[≤12], timer?, choices?[≤12]: {id,label,on?,off?}[],
  //           input?: {max≤200, placeholder?, submit?}, note? }
  getPanel(p) { return { key: "r1:clue", title: "Your word", big: secret(p), timer: left,
                         choices: [{ id: "a", label: "Ann" }], input: { max: 40, submit: "Send" } }; }
  ```
  `key` changes → the phone clears its text box (typed text otherwise survives re-renders). Phone → game:
  `onAction(p, "choose", choiceId)` and `onAction(p, "text", string)`. Every panel field is coerced and
  length-capped by `sanitizePanel` (shared/protocol.js) and drawn with `textContent`; the platform also
  strips control characters and caps any string action `data` at 200 chars for every game. A panel-only
  scheme needs no `stick`/`buttons`.
- **Escape hatch (LATER, FR-4.7):** a game may instead ship `controller/index.html` for full control
  (drawing, typing, tilt). It still only sends intents through the same socket protocol.

## The wire protocol (shared/protocol.js)

| Direction | Message | Payload | When |
|-----------|---------|---------|------|
| screen → server | `hello` | `{}` | big screen boots → server makes/【joins room, replies `room` |
| server → screen | `room` | `{ code, qr, games[] }` | show code/QR + the shelf |
| controller → server | `join` | `{ code, name, char? }` | phone joins a room |
| controller → server | `character` | `{ id }` | pick your character (lobby only; docs/40) |
| controller → server | `react` | `{ id }` | lobby reaction, one a second |
| server → screens | `reacted` | `{ playerId, id }` | show it (big screens and watchers, not phones) |
| server → controller | `joined` | `{ id, slot, color }` | join accepted |
| host → server | `pick-game` / `start` | `{ id }` | lobby selection + launch |
| server → all | `game-start` | `{ id }` | screen loads renderer; controllers load scheme |
| server → controller | `controls` | `{ scheme }` | build the phone UI |
| controller → server | `input` | `{ dx, dy, ax?, ay? }` | 30Hz while a stick is held (`ax/ay`: aim stick) |
| controller → server | `action` | `{ id, data? }` | button press |
| server → all | `state` | `{ state, events[] }` | every tick |
| server → all | `game-over` | `{ result }` | → back to lobby |
| both → server | `ping-rt` | ack | latency |
| host → server | `kick` | `{ playerId, block? }` | remove a player (a phone or a bot); `block`: keep that phone out |
| server → controller | `removed` | `{ blocked, code? }` | the big screen took you out; `code`: what to join again with |
| host → server | `add-bot` | `{}` | add a lobby bot (lobby only, free slot; docs/16) |

The platform validates/clamps everything on the way in (doc 03 §2, FR-7.1) before it ever reaches a
game's `onInput`/`onAction`.

## Migrating Round the Campfire onto the contract (the proof)

Concretely, the existing `server.js` (doc 06) splits into:

| Current code | Goes to |
|--------------|---------|
| `express`, `socket.io`, `lanIP`, `/join-qr`, `io.on("connection")` join/disconnect | **platform** (`server/index.js`, `rooms.js`, `net.js`) |
| `players` Map, slots, colors, add/remove | **platform** `players.js` (game keeps only game-specific per-player fields) |
| `setInterval(30Hz)` skeleton + `io.emit("state")` | **platform** `loop.js` (calls `game.tick` + broadcasts `game.getState`) |
| `WORLD/FIRE/SPEED/…` constants, `resetGame`, gather/fire/build/eat, monster waves, turrets, projectiles, win/lose, `events[]` | **`games/campfire/server.js`** behind `createGame(ctx)` — logic unchanged |
| `public/index.html` (world/entities/HP/particles/shake/**split camera**) | **`games/campfire/screen/index.js`** `mount()` renderer |
| controller joystick + Gather/Build/Eat + HP/haptics | a **`controls.js`** declaration (the shell renders it) |

Nothing about the *gameplay* changes; it just moves behind the seam. When campfire runs through the
lobby at parity, the contract is proven — then the template game and game #2 validate it holds for
something that isn't a survival sim.

## Contract versioning

- The contract lives in this doc + `shared/protocol.js` + `test/conformance.test.js`. Those three
  agree; a change to one is a change to all, via a PR the **owner reviews** (doc 08). Games declare
  nothing about the contract version in MVP; if it ever breaks compatibility we add a `contract`
  field to `game.json` and a shim. Keep the contract **small and stable** — every game depends on it.
