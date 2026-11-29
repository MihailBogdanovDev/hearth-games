# 29 — Sofa Speedway v2: Neon Night Kart (spec)

> **Cast note (2026-11-01):** otis/nox/hush below are now the six animals of docs/25 §1b; the rest of this spec still applies.

> **Status: APPROVED by owner (2026-10-29).** Direction A (kart party racing) with items in v1, 2–4 humans in split
> screen with bots filling up to 8 karts, night *and* daylight tracks, name stays **Sofa Speedway** (id `racer`). Art
> direction = the ★ options on the concept boards: neon night + bright
> day, open street karts, pick your driver, the street item set, side-by-side 2-player split, "punchy" effects.
> Karts and track surfaces come from **our own Blender generator** (owner: "option 1"); props, buildings and scenery
> from CC0 Kenney packs. Supersedes docs/15 where they conflict; docs/15's spline track, laps, checkpoints, respawn and
> seats carry over. Everything stays inside `games/racer/` (+ CREDITS rows); the game-module contract (docs/07) does
> not change.

## Why

Sofa Speedway is a flat Canvas 2D projection with two cars and no AI — the weakest game on the shelf next to Couch Cup
Neon 3D. v2 turns it into the party racer: drift boosts, items, jumps, our Night Crew at the wheel, real 3D tracks.

## 1. Look

- **Night tracks:** the Arcade Night palette (navy `#0A1738`, aqua `#46E3E8`, pink `#FF3D8B`, amber `#FFB43B`), wet
  asphalt sheen, emissive neon (signs, kerb edges, underglow), bloom-like glow sprites on neon only.
- **Day tracks:** the same low-poly style with a sunny palette (sky `#8FD3FF`, grass `#7BC950`, sun `#FFD23F`).
- **Baked lighting:** every track's static lighting (AO, soft shadows, neon spill at night) is baked in Blender into a
  lightmap; at runtime only a hemisphere + one key light + the karts' own lights are live. Cheap with 4 viewports.
- **Effects ("punchy"):** speed lines and light camera shake on boost, drift sparks by tier, item hit flashes, confetti
  at the finish. `prefers-reduced-motion`: no shake, no flashes, stingers become plain banners.

## 2. Tracks

v2.0 ships **two complete tracks**, then four more on the same pipeline (v2.1):

| Id | Name | Time | Character | Release |
|---|---|---|---|---|
| `downtown` | Downtown Neon | night | city blocks, tunnel, ramp over a crossroads | v2.0 |
| `boardwalk` | Sunset Boardwalk | day | beach pier, palms, a jump off the pier ramp | v2.0 |
| `harbour` | Harbour Night | night | containers, cranes, jump over the water | v2.1 |
| `rooftop` | Rooftop Loop | night | figure-8 over rooftops, building-to-building ramps | v2.1 |
| `canyon` | Canyon Rally | day | red-rock desert, big jumps, canyon shortcut | v2.1 |
| `alpine` | Alpine Pass | day | snow, pines, ice patches, a tunnel (today's Snowline, remade) | v2.1 |

Today's three tracks (Meadow, Harbour, Snowline) are retired with v2.0.

### 2.1 Track definition v2 (`tracks/<id>.js`, pure data)

```js
{ id, name, time: "night" | "day", laps: 3, width: 12,
  points: [[x, y, z, bank?], …],      // closed Catmull-Rom control points; z = height (m), bank = roll (deg)
  ramps: [{ s, len, lift }],          // launch ramp at arc length s: lifts karts into the air
  boosts: [{ s, lateral, len }],      // boost pads
  itemRows: [{ s }],                  // a row of item boxes across the road
  shortcuts: [],                      // v2.1
  dressing: "downtown" }              // which prop rule set the track generator uses
```

`bakeTrack` gains height and banking per sample; `locate` stays 2D (the sim is 2D + height). Checkpoints (8), laps,
wrong-way and respawn work as in docs/15 §1/§3.

## 3. Driving (server, pure modules, tested)

Units are metres and seconds. All numbers are starting values for play-test tuning.

| Thing | Rule |
|---|---|
| Top speed | 30 m/s base (108 km/h shown ×1.3 for feel); off-road ×0.55 |
| Steering | `dx` smoothed 0.08 s; yaw rate eases from 2.6 rad/s (slow) to 1.6 rad/s (top speed) |
| **Drift** | DRIFT held while steering (|dx| > 0.3) above 10 m/s: the kart slides at a 25–40° angle to its velocity, turns tighter, and charges a mini-turbo: **tier 1 at 0.6 s, tier 2 at 1.2 s, tier 3 at 2.0 s**. Releasing DRIFT fires a boost of 0.5 / 0.9 / 1.4 s. Hitting a wall cancels the charge |
| DRIFT without steering | brake (and reverse at standstill), as BRAKE did |
| **Boost** | raises the speed cap to ×1.35 and adds 12 m/s² for its duration (pads 1.0 s, Nitro 1.5 s, rocket start 0.8 s) |
| **Air** | a ramp sets `vz = lift·speed`; gravity 22 m/s²; no steering grip in the air; tapping DRIFT in the air = a **trick**, landing then gives a 0.6 s boost; karts at different heights (> 1 m) don't collide |
| Slipstream | within 12 m behind another kart and inside ±10° for 1.2 s → 0.8 s boost |
| Rocket start | GAS pressed in the 0.3 s window around "GO" |
| Walls | as docs/15 (scrub 40 %, slide along) |
| Kart ↔ kart | push apart, trade 50 % closing speed; a boosting kart shoves harder |

## 4. Items (street set)

One item held at a time. Rows of glowing boxes respawn 3 s after pickup. ITEM taps use it; holding ITEM with Oil or
Paint Bomb drops it behind instead of throwing.

| Item | Effect |
|---|---|
| Nitro Can | 1.5 s boost |
| Oil Slick | dropped puddle; a kart that drives in spins out for 1.0 s (speed ×0.4) |
| Boombox | 8 m pulse around the user: other karts wobble, speed ×0.6 for 0.8 s |
| Paint Bomb | lobbed 25 m ahead; a kart within 3 m of the landing gets its viewport splatted for 2 s (screen effect only) and ×0.8 for 0.5 s |
| Drone | homes on the kart one place ahead; hit = spin-out 0.8 s; 6 s max flight |
| Hoodie Shield | blocks one hit for 6 s |

**Catch-up odds** by race position (of N karts, `q = (pos-1)/(N-1)` ∈ [0,1]):
q < 0.25 → Nitro 30 / Oil 35 / Shield 25 / Boombox 10; 0.25–0.6 → even across all six; q > 0.6 → Nitro 25 / Drone 30 /
Boombox 20 / Paint 15 / Shield 10. Items can be switched off in the pick screen. No item stops a kart dead; worst case is
about one second lost. Family content: no weapons, no damage.

## 5. Field, bots, seats

- **Up to 8 karts:** 1–4 human drivers (phones 5+ spectate, as today) plus lobby bots and **AI fillers** to 8
  (setting in pick: 4 / 6 / 8 karts). The manifest stays `bots: true`.
- Bots drive the same physics through a phone-shaped intent (`{dx, gas, drift, item}`), never a shortcut: racing line
  with drifting in corners, item use rules (Nitro on straights, Oil when someone is close behind, Drone when ≤ 40 m to
  the next kart, Shield when a Drone is incoming). A fairness test pins bot pace within 95–105 % of a scripted good human.
- **Pick your driver:** in pick, stick ↑/↓ cycles otis / nox / hush (stick ←/→ still cycles tracks, GAS = ready).
  Kart colour = the phone's platform colour; bots get grey kits and a random crew member.

## 6. Controls (`controls.js`)

Landscape pad: stick = steer · **GAS** south (hold) · **DRIFT** east (hold; brake/reverse when not steering) · **ITEM**
west (tap; hold = drop behind) · **CAM** north (tap: chase ↔ bumper). Tilt steering in the iOS app stays (`tilt: true`).
Readout: `pos`, `lap`, `item`. Haptics: drift tier up 15 ms, boost 30 ms, item hit `[60, 40, 90]`, lap `[40, 60, 40]`,
finish `[80, 60, 80, 60, 160]`.

## 7. Big screen (`screen/`, three.js)

- **Renderer:** the game's own vendored three.js bundle (`vendor/three.bundle.min.js`, recipe copied from
  `games/football/vendor/README.md`; never imported from another game). One `WebGLRenderer`, one scene, one camera per
  viewport rendered with scissor/viewport rects: 1 driver = full; 2 = **side by side**; 3–4 = 2×2 (3 drivers: the 4th
  quarter shows the minimap + standings). HUD on a transparent 2D canvas on top. WebGL/asset failure → "3D not
  available on this device" (as Couch Cup).
- **Camera:** chase cam 6.5 m behind / 2.6 m up, swings out on drift, FOV +8° and pull-back on boost, dip on landing;
  CAM toggles a bumper cam.
- **Karts:** generated `karts.glb` (§9); paint/trim recoloured per player; underglow + light trail in the player colour
  at night; wheels spin and steer, suspension bounces on landing.
- **Drivers:** the Night Crew (otis/nox/hush) seated: rest pose rotated to a seated pose in code, hands pinned to the
  wheel, body leans with steering and drift, head turns to the nearest kart behind. One-shots from the crew animation
  file: item throw, spin-out, trick, finish cheer/defeat, podium dance. Crew assets copied into
  `games/racer/assets/crew3d/` by `tools/build-crew3d.js` (same recipe as Couch Cup, own copy; no cross-game import).
- **Race beats:** grid sweep + countdown (crew rev), FINAL LAP stinger, FINISH stinger, photo-finish replay (3 s, only
  when the gap < 0.3 s), **podium** scene with the top 3 crew and cup points.
- **Stingers:** HyperFrames clips in `hf/` rendered to WebM in `assets/fx/` (`countdown`, `finallap`, `finish`,
  `podium`), each < 1 MB, Arcade Night look; canvas banners as fallback (Safari can't decode WebM alpha).
- **Sound:** synthesized (engine pitch by speed, drift screech, boost whoosh, item sounds, crowd at start/finish); no
  audio files.

## 8. Phone

The pad above; readout shows place, lap and held item; the pick screen shows track, driver and READY.

## 9. Asset pipeline (Blender)

- **Art workspace (outside the repo):** `D:\Projects\hearth-art\racer\` on Windows (`~/hearth-art/racer` on the
  Mac): downloaded packs (`packs/`), renders. Nothing licensed is fetched at build time.
- **Tools in the repo:** `games/racer/tools/blender/` — Python run headless by Blender 4.2+ (owner has 5.0):
  - `kart_gen.py` → `assets/karts/karts.glb`: the street kart (style A) built from parameters (chassis, side pods,
    nose, seat, engine, steering wheel, wheels); material slots named `paint`, `trim`, `glow`, `tyre`, `rim` so the
    renderer recolours them; a `seat` empty and `wheel_FL/FR/RL/RR` empties for the driver and wheels. ≤ 3k tris.
  - `track_gen.py` → `assets/tracks/<id>.glb`: reads `tools/out/<id>.track.json` (exported from the JS track def by
    `tools/export-track.js`, so the visual road IS the driven road): road ribbon with UVs, banking and height, kerbs,
    walls/barriers, ramps, boost pads (emissive), item-box anchors (empties), start gantry; places Kenney props by the
    track's `dressing` rules (lamps every 25 m, barriers on outer edges, buildings/trees in bands outside); **bakes
    lighting** (Cycles, low samples) into one lightmap atlas per track; exports GLB with Draco off (three.js loader
    stays dependency-free). Budget ≤ 8 MB per track.
  - `kit.py` → `assets/kit/` copies only the Kenney models a track uses.
  - `tools/blender.js` (node): finds Blender (`HEARTH_BLENDER` env, else `D:\Blender\blender.exe`, else `blender` on
    PATH) and runs a script with arguments; `npm run racer:assets` rebuilds everything.
- Generated GLBs are committed (players never need Blender). CREDITS rows: Kenney packs (CC0) by file + folder;
  generated karts/tracks "original, generated by tools/blender".

## 10. Tests

Pure: track v2 bake (height, bank, ramps), drift tiers, boost caps, air/landing, slipstream, items (each effect,
catch-up odds by position, never a full stop), bots (fairness band, item rules), seats (1–4 humans + fillers to 8),
controls conformance. Screen: module smoke with a stubbed THREE (as Couch Cup), viewport rects for 1–4, HUD layout.
Tools: `export-track.js` output shape; Blender scripts are run by hand (`npm run racer:assets`), not in CI.

## 11. Safety (docs/03)

Server-authoritative (every intent clamped; `item`/`drift` booleans only from seated phones); no network from the
screen; assets CC0 or original with CREDITS rows; family content (no weapons, nothing hurts a driver); reduced motion
honoured; no player data stored.
