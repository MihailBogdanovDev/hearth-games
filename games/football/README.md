# Couch Cup

**Street 3v3 in a walled cage** for **2–4 players**, Red vs Blue (red `#E5512F`, blue `#5A78EE` as rendered: clear of the
neon stadium and of each other, `test/kits.test.js`). Each side is 1 AI keeper + 2 outfield: humans fill outfield first (max 2 a side, 4 in
all, extra phones wait), AI and bots fill the rest. The court is **1100 × 700** with **180**-wide goals,
walls all round (open only at the goal mouths; the ball bounces, there is no out of play). Every phone is
a stick + buttons. Specs: `docs/13-football-game-spec.md`, `docs/23-couch-cup-v3.md`, `docs/24-couch-cup-street.md`.

> **Status (#60):** feature-complete — team pick, kickoff, clock, golden goal, full time, ball
> physics, dribbling, charged shots, passes, tackles, goals, AI keepers, and the final big-screen
> renderer (live 3D Neon court with the six-animal cast, shake, puffs, confetti) and synthesized sound (#63). Real-phone sign-off is #61.

## How a match goes

1. **Pick (20 s):** push the stick ◀ for Red or ▶ for Blue, tap any button to ready up. Starts when
   everyone is ready (both teams need a player) or the timer ends; lopsided teams are auto-balanced.
2. **Kick off** from formation; the conceding team kicks off after a goal.
3. **First to 5 goals, or 4:00** (`GOALS_TO_WIN`, `CLOCK` in `match.js`). Most goals wins; a draw goes
   to **sudden death** (golden goal) — next goal wins.
4. **Full time** result screen, then everyone returns to the lobby.

**Who you see** (docs/40 §7): your footballers wear the character you chose in the lobby. Alone on your side you switch between the two,
so both wear it; with two phones on a side each wears their own. Keepers and sides without a phone (a lobby bot counts as none) keep
the court's own mix. State: each body's `look` (a character id or `null`).

Joining mid-match puts you on the smaller team. If a team empties, the other team's latest joiner
switches over; if only one player is left, the match ends.

## Controls

| Control | Mode | In play | In pick |
|---|---|---|---|
| Stick | — | run | ◀ Red · Blue ▶ |
| SHOOT | hold | charge (0.8 s to full power), release to shoot | toggle ready |
| PASS | tap | pass to the teammate nearest your stick direction (±60°) | toggle ready |
| TACKLE | tap | without the ball: a committed SLIDE tackle at the ball: 0.4 s on the floor easing to half speed, a miss leaves you down 0.8 s (1.2 s between presses). With the ball: SHIELD, 0.6 s, front tackles miss | toggle ready |
| SWITCH (L1 shoulder) | tap | hop to the teammate nearest the ball (not while carrying; auto-switch waits 1.6 s) | toggle ready |
| TRICK (north) | tap | accepted but does nothing yet (#224) | nothing |

Each goal has an **AI keeper** that slides along its line tracking the ball: it catches slower
shots (and any ball dribbled into it), parries hard ones, then throws to its nearest teammate
after a second. Beat it with a hard shot into a corner from close range.

Run into a loose ball to pick it up (dribble); the carrier runs a little slower. Shoot and pass
aim with the stick, or straight ahead if it's centred. The phone shows your `team`, the `score`
and the `clock`.

## Street Events (prototype mode)

A second mode next to **Classic** (the default, untouched). In team pick press **TRICK** on any phone to flip the mode; the TV shows
**CLASSIC | STREET EVENTS** and a one-line explainer. In Street Events an **event** hits the arena about every 45 s of live play (first at
~30 s), announced on the TV 3 s ahead (banner, 3-2-1, stinger), never stacked, shuffled so a short match shows all three, and none starts in
the last 30 s of a close match (lead <= 1) or in sudden death. Goals, replays and kickoffs pause them (a goal freezes the clock and clears
meteors / spotlights; the kickoff after it ends the event).

| Event | Length | What happens |
|---|---|---|
| BLACKOUT | 20 s | Lights go out; only the ball glows (its own light and a faint trail). Bodies are silhouettes with a faint kit-colour glow and a thin team ring. Ceiling spotlights snap on for 1-2 s at spots the server picks (`ev.sp`, so every screen matches); some ride the ball. |
| METEOR SHOWER | 12 s | A meteor about every second: a growing target circle and a falling fireball for 1.2 s, then a 1.5 m blast. Anyone inside is **down for 1 s** (drops the ball), the ball is kicked away, flash / sparks / shake / boom. Bots dodge the circles. Nothing lands within 110 u of a goal mouth, so keepers and the goal are safe. |
| BIG GOALS | 20 s | Both goals grow x1.6 wide and x1.3 high (eased over 1 s each way; the frames glow). The goal test, bar, keepers and bot shooting all use the current size (`physics.js` `goalGeo`). |

State: `mode` ("classic" | "street") and `ev` (null, or `{ kind, stage: "warn" | "live", left, dur, sp | m | gw, gh }`); a body has `down`.
Events: `event {kind, stage}`, `meteor {x, y, hit, ball}`, `mode`. Code: `events.js` (pure scheduler + event state), wired in `server.js`.
Live checks (never reachable from a phone): env `COUCH_MODE=street`, `COUCH_EVENT_FIRST=<s>`, `COUCH_EVENT_KINDS=blackout,meteor,biggoal`.

## Performance overlay (`?perf=1`)

`screen/perf.js` (docs/30 §5 Phase 0), off unless the big-screen URL has `?perf=1`: `screen/index.js` imports it lazily, so a normal page loads and runs none of it. Open `http://localhost:5252/?perf=1`, start a match. Top-left, under the HUD: fps, frame time median / 95th / 99th, worst of the last 5 s, frames over 25 and 50 ms; CPU time in the renderer call vs the whole frame; GPU time (`EXT_disjoint_timer_query_webgl2`, polled without waiting; `n/a` if the browser lacks it); `renderer.info` summed over the frame's render calls (`autoReset` is switched off and reset once per frame); an **estimated** draw-call and triangle breakdown (court, characters, ball, fx), walked at most once a second (visible meshes x material groups, no frustum culling); an **estimated** video memory (geometry buffers + texture pixels, also of scenes kept but not shown). `globalThis.__perf` holds the same numbers; `await __perf.record(30)` returns a summary of the next 30 s. **P** on the big-screen keyboard logs a one-line JSON summary to the console and shows it for copying (nothing is downloaded). `?fpscap=60` limits the render loop (a drift-free rAF limiter; on a 144 Hz screen frames alternate 3 and 2 refreshes) to test whether a cap helps when two games share the GPU. Logic is pure and tested in `test/perf.test.js`.

## Tuning (env)

`MATCH_LEN` (match seconds, default 240) · `PICK_LEN` (pick seconds, 20) · `END_LINGER` (result
screen ms, 6000). Gameplay constants live at the top of `physics.js`, `ball.js`, `keeper.js` and `server.js`.

## Code map

| File | Job |
|---|---|
| `teams.js` | pure team rules: 3v3 fill (`SIDE_MAX` 2), provisional team, stick pick, ready check, auto-balance, leave rebalance |
| `match.js` | pure phase / clock / score state machine: first to 5 or 4:00, sudden death |
| `physics.js` | pure: player acceleration, ball friction, walls, posts, sub-stepped goal line |
| `ball.js` | pure: capture, carry, kick power, pass targeting, tackle hits |
| `keeper.js` | pure: keeper tracking, catch vs deflect, hold, throw target |
| `events.js` | pure: Street Events scheduler + blackout / meteor / big-goal state, meteor hit and blast maths, the bots' dodge |
| `server.js` | `createGame(ctx)`: wires it together, input validation, `getState()` |
| `screen/index.js` | big-screen renderer: the 2D HUD canvas (scoreboard, minimap, team pick, banners, popups, replay chrome) over the 3D canvas; "3D not available" when WebGL fails |
| `screen/neon3d.js` + `court3d.js` + `actors3d.js` + `anim3d.js` + `cam3d.js` + `dribble3d.js` | Neon 3D (docs/26, docs/27): the three.js world, the cast bodies and their animation, camera shots, the dribble model |
| `screen/sfx.js` | sound: pure event → recipe mapping + Web Audio synth (kick, pass, tackle, post, save, crowd, whistles); silent until the host taps 🔊 |
| `screen/music.js` | the recorded music and crowd, two looping buffers; the music ducks under the voice, the synthesized crowd bed stands in while the recording is not there |
| `screen/voice.js` | the baked commentary clips and the SIUU recording |
| `screen/fx.js` | pure render helpers: 30 Hz → display-rate interpolation, particles, shake, HUD scale, edge arrows |
| `screen/street.js` | pure HUD helpers: team kits (RED / BLUE), pop-ups, meters, crowd intensity |
| `assets/` | `crew3d/` (the six-animal cast's models and the shared clips), `fx/` (HyperFrames stinger clips, SIUU), `voice/` (baked commentary), `music/` (boxing ring music and audience), `thumb.png` (lobby thumbnail, our own render) |
| `tools/` | dev-only, never loaded by the game: `build-crew3d.js` (copies the six skins), `bake-voice.js` (commentary clips), `measure-gait.js` |
| `test/` | unit tests — run by `npm test` |

## Definition of Done (docs/09)

- [x] Scaffolded from `_template`; lives only in `games/football/`
- [x] Manifest complete (2–4, 30 Hz, `family`, thumbnail)
- [x] Starts from the lobby; ends and returns to the lobby
- [x] Controls declared (no custom controller)
- [x] Server-authoritative; action data validated; no network calls; assets CC0 + credited
- [x] Conformance + smoke + lint + typecheck green; scope-guard green
- [x] Ball physics, kicks, tackles, goals (#58)
- [x] AI keepers (#59)
- [x] Final big-screen renderer + juice (#60)
- [ ] Real-phone play-test sign-off (#61)
