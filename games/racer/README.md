# Sofa Speedway — Neon Night Kart (v2)

Party kart racer for 1–4 drivers, with lobby bots and AI fillers making up a field of 4, 6 or 8 karts. Drift for
mini-turbos, hit boost pads, fly off ramps and trick for a landing boost, grab item boxes (Nitro, Oil, Boombox, Paint
Bomb, Drone, Hoodie Shield). Real 3D on the big screen: one viewport per driver (1 = full, 2 = side by side,
3–4 = 2×2, the fourth quarter of a 3-driver game is the minimap and standings), the six-animal cast (Snaps, Dart, Riot, Ringo, Silk, Christy; docs/25 §1b)
seated at the wheel. Four tracks: **Sunny Sprint Park**, **Hilltop Fair** (first generated GLB: original barriers and gantry on a placeholder terrain, the world follows), **Downtown Neon** (night) and **Sunset Boardwalk** (day). 3-lap races repeat as a cup
with a session win tally and a podium. Phones 5+ spectate and take a seat when one frees up.

- Spec: [`docs/29-sofa-speedway-v2.md`](../../docs/29-sofa-speedway-v2.md) (supersedes docs/15 where they differ) ·
  plan `docs/superpowers/plans/2026-10-29-racer-v2.md`
- Name and id stay `racer` / Sofa Speedway; `game.json`: `minPlayers: 1` (filler karts fill the grid, so one phone can race), `maxPlayers: 8`, `bots: true`, family content.

## Controls (landscape pad, `controls.js`)

| Control | Race | Pick screen |
|---|---|---|
| Stick | steer (tilt steering in the iOS app) | left / right: track · up / down: your driver (the six, wrapping) |
| **DRIFT** (south, hold) | steer + hold above 10 m/s drifts and charges a mini-turbo (tier 1/2/3 at 0.6/1.2/2.0 s, release to fire). The drift must start within 150 ms of the press (steer, reach 10 m/s or land inside that window); DRIFT never brakes. A tap in the air = trick. A press right at GO is a rocket start | toggle READY |
| **ITEM** (east) | tap uses the held item; hold drops Oil / Paint behind (a press at GO also counts for the rocket start) | toggle items on / off |
| **BRAKE** (west, hold) | brake, then reverse at a standstill. **BRAKE + DRIFT** held below 3 m/s for 1.5 s = manual reset to the last checkpoint | cycle the game mode (Race / Co-Driver Rally, below) |
| **CAM** (north, tap) | chase ↔ bumper camera | cycle the field size 6 → 8 → 4 karts |

Acceleration is automatic: a phone's kart accelerates unless BRAKE is held (server-side; AI karts decide their own gas). There is no per-player
auto-gas toggle yet (platform assist-options ticket); the old `gas` action is still accepted (ready / rocket start only, no effect on speed).

Readout on the phone: place, lap, held item, mode (`RACE`, or the rally seat line). Haptics: drift tier up, boost, item hit, lap, finish.

## Co-Driver Rally (prototype mode)

Teams of two share one kart. On the pick screen **BRAKE** cycles the game mode: Race (the default, unchanged) → Co-Driver Rally → (with exactly one human) Rally, you co-drive → Race.
`rally.js` is the pure part (pairing, swap, turret, pace notes, the voice queue); `server.js` wires it (`mode === "rally"` branches: `fillSeatsRally`, `rallyInput`, `rallyAction`, `turrets`).

- **Teams**: humans pair in join order (1+2, 3+4; at most four humans, 5+ spectate). An odd human gets a BOT partner; a lone human picks a seat on the pick screen. Bot teams (lobby bots, fillers) fill the field; the field size counts karts. One viewport per team. The kart wears the character of the lead, who starts as the driver.
- **Driver**: stick steers, DRIFT drifts, BRAKE brakes (auto-gas). Cannot use items. **Co-driver**: the stick aims a turret (angle clamped to ±120° off the nose, slews at 7 rad/s), DRIFT fires (2 shots/s, 40 m hitscan with a forgiving radius; a hit = 0.5 s wobble + ×0.7 speed for 0.6 s, 1 s immunity after a hit; never its own kart), ITEM uses the team's item, BRAKE does nothing. **CAM** (not the bumper camera in this mode): both teammates within 1 s swap seats; with a bot teammate one press swaps.
- **Pace notes** (`paceNotes(track)`): direction + severity 1 (hairpin) to 6 (flat-out kink) from the centreline curvature, plus `JUMP`, `CREST`, `DON'T CUT` (a tight bend beside a dirt apron) and `NARROW`. The co-driver's phone shows the next two with distance (`CO left 3 · 80 → right 5 · 190`, readout field `mode`: the only private channel; the full controls line `CO-DRIVER · stick aims · DRIFT=fire · ITEM=item · CAM=swap` shows before GO and for 8 s); the driver's phone shows none (`DRIVER · listen to your co-driver`).
- **Dusk**: every team viewport is dark with ~50 m of fog and headlight pools, no minimap. A bot co-driver calls the notes out loud with the browser's `speechSynthesis` (one call per note per lap, ≥ 1.8 s apart, only for a human driver with a bot co-driver) and as big callout text in that viewport; a human co-driver's notes are on their phone only.
- **State** (all absent in Race, so the Race state is unchanged; the shared `docs/superpowers/racer-v2/state-contract.md` is outside this folder, so the additions live here): top level `mode: "rally"`; `pick.mode`, `pick.role` (`"drive" | "codrive" | null`), `pick.ready[kartId]` per team; `karts[].team` = `{ driver, co }` names (`"BOT"` for a bot), `driverBot`, `coBot`, `aim` (turret, rad, + = right) and, only for a bot co-driver with a human driver, `notes: [{ id, d, text, say }]` for the TV to print and speak; `players[].mode` (the phone line) and the kart's `seat` / `lap` / `pos` for both teammates, `item` for the co-driver only; events `shot {id, aim, d, hit}`, `swap {id}`, `hit {kind: "turret"}`.
- **Solo test**: join with one phone, start Sofa Speedway, press BRAKE until the pick screen reads `CO-DRIVER RALLY` (once = you drive, twice = you co-drive), DRIFT = READY. In a race CAM swaps seats with the bot at once.

## Phases

`pick → countdown → race → results → podium → pick …`, never ending on its own (the host returns to the lobby).
You start the pick screen as your alley character (`Player.char`, docs/40; lobby bots too; without one, by seat, and bots at random).
Up / down swaps for this game only.
In pick the room chooses track, drivers, items and field size, and everyone presses DRIFT to be READY; lobby bots ready
themselves 1.5 s after the humans. A human who leaves mid-race hands the kart to the AI.

## Files

| Path | What |
|---|---|
| `server.js` | `createGame(ctx)`: seats, phases, pick, sub-stepped sim (≤ 1/60 s), events, state. |
| `kart.js` | Kart physics (drift, boost, air, slipstream, rocket start), `collideWall`, `collideKarts`, `RADIUS`. Pure. |
| `track.js` / `tracks/` | Spline bake with height and banking, `locate`, surfaces, ramps, boosts, item rows; track data `sprint.js`, `fair.js` (Hilltop Fair, written as straights and arcs with `layout.js`, dressed by `tools/blender/world/`), `downtown.js`, `boardwalk.js`, list in `tracks/index.js`. |
| `race.js` | Laps, checkpoints, positions, wrong-way, respawn, grid. |
| `items.js` | Item boxes, catch-up odds by position, every item's effect. |
| `bot.js` | AI driver (racing line, drifting, item rules) used by lobby bots, fillers and takeovers. |
| `rally.js` | Co-Driver Rally (pure): team pairing, swap rule, turret aim / hitscan, pace notes, voice queue. |
| `controls.js`, `haptics.js` | Phone pad and vibration cues. |
| `screen/` | Big screen: `index.js` (shell glue, HUD, pick, results), `rally-hud.js` + `rally3d.js` (Co-Driver Rally: tags, callouts, bot voice; dusk, headlights, turrets), `renderer3d.js` + `three.js` (lazy vendored bundle), `karts3d.js`, `crew3d.js` + `crew-clips.js` (crew one-shots), `track3d.js` / `track-mesh.js`, `ambient3d.js` (windmill, balloons, water), `fx3d.js` + `fx-model.js` (particles, drift/boost effects), `items3d.js`, `podium3d.js`, `photofinish.js`, `overlays.js` (flashes, speed lines, splat), `hud3d.js`, `cam3d.js`, `layout3d.js`, `lerp.js`, `stingers.js` (HyperFrames clips), `sfx.js` + `sfx-map.js` (sound: synthesized events, recorded engine). |
| `assets/` | `karts/kart_street.glb`, `crew3d/*.glb`, `fx/*.webm` stingers, `thumb.png`. `assets/tracks/<id>.glb` arrives with the track generator. |
| `vendor/` | Own copy of three.js r186 (see `vendor/README.md`). |
| `hf/` | HyperFrames sources for the stingers (see `hf/README.md`). |
| `tools/` | Asset pipeline (below). |

## Sound

Event sounds are synthesized with Web Audio (`screen/sfx.js`); the engine is two recorded CC0 loops (`assets/sfx/engine-idle|load`,
Opus + AAC, decoded once, same-origin) crossfaded and pitched by speed with a lowpass that opens on the gas and a rev blip on boost
(synth oscillator engine if the loops aren't decoded; 4 engines at most, AI karts quiet), then: drift screech by tier, boost whoosh, item pickup / use / hit per item, landing
thud, wall clunk, countdown beeps and GO, finish fanfare, podium crowd. The pure event → sound mapping is
`screen/sfx-map.js`. `window.__hearthMuted === true` mutes it (the same convention as Couch Cup); the shell's SOUND button unlocks the audio context.

## Asset pipeline

Generated GLBs are committed; players never need Blender (docs/29 §9). To rebuild on a machine with Blender 4.2+
(the tool tries `HEARTH_BLENDER`, then `D:\Blender\blender.exe` (Windows, 5.0), then `/Applications/Blender.app` (the Mac), then `blender` on PATH):

```
npm run racer:assets                                         # kart + crew (below), from the repo root
node games/racer/tools/blender.js games/racer/tools/blender/kart_gen.py              # assets/karts/kart_street.glb + preview render
node games/racer/tools/blender.js games/racer/tools/blender/kart_gen.py -- --no-render
node games/racer/tools/build-crew.js all                      # the six skins (or one id, or `celebrate`) from tools/blender/crew/ (docs/32): assets/crew3d/<id>_skin.glb, celebrate.glb
node games/racer/tools/build-crew3d.js games/football/assets/crew3d   # trims anims.glb from <srcDir> (a folder holding anims.glb)
node games/racer/tools/blender.js games/racer/tools/blender/thumb_gen.py             # assets/thumb.png (lobby thumbnail, 640x400)
node games/racer/tools/export-track.js downtown              # tools/out/<id>.track.json: the driven road as data for Blender
node games/racer/tools/preview-track.js downtown [outDir]    # top-down SVG plan (default: outside the repo)
node games/racer/tools/build-tracks.js                       # assets/tracks/{downtown,boardwalk}.glb + 1600x900 previews (see below)
```

The Electron desktop app ships a staged copy of `games/` (`desktop/README.md`): after merging asset or game changes, rebuild it with `npm run desktop:dist`, or the desktop build keeps the old look.

Tracks: `tools/out/<id>.track.json` → `assets/tracks/<id>.glb` with baked lighting (one ≤ 2048 px Cycles lightmap atlas
per track, exported as the emissive texture of the `baked` / `baked_road` materials; neon, windows and the sea stay
emissive/unbaked). Needs the Kenney CC0 packs in `$HEARTH_ART/packs` (`HEARTH_ART` default
`D:\Projects\hearth-art\racer` on Windows, `~/hearth-art/racer` elsewhere; never committed) and a few minutes per track. `build-tracks.js [sprint|downtown|boardwalk|fair]
[--samples N] [--lamp K] [--views race,aerial,lap,overview,items] [--shots file.json] [--fast]` passes the flags to
`tools/blender/track_gen.py` (header documents the node names and the lightmap contract); `--fast` skips the bake.
Previews land in `$HEARTH_ART/renders/<id>-*.png`; `--shots` renders custom viewpoints (`[{name, from: [s, lat, up] | pos: [x, y, z],
to: [s, lat, up] | target: [x, y, z], lens}]`).

**Sunny Sprint Park** (`sprint`, dressing `park_dress` in `track_gen.py`, research §4): per-point road width and the hairpin's dirt
apron are honoured (barriers, kerbs, ground follow `w` / `al` / `ar`); rolling terrain with a lake, a creek under the jump (a
bridge dip in the ground), a windmill landmark and an orchard hill. Kenney props (Racing, Nature, Toy Car, Car, City Commercial) are
recoloured to the park palette; repeated props are shared-mesh `inst_<kind>_<n>` nodes. The run also writes
`tools/out/sprint.props.json`, the placement list `test/sprint-dress.test.js` checks (props outside the barrier, nothing within 10 m of
the jump landing, nothing tall on the inside of a corner, windmill sails >= 12 m from the road). Runtime motion lives in
`screen/ambient3d.js`: the `windmill_sails` node turns, `balloon_<n>` nodes bob and drift, the `scenery_water` mesh scrolls.

**Hilltop Fair** (`fair`, dressing `fair` in `track_gen.py`, docs/31 §3-4): original work only (`track_gen` raises if a Kenney template is used), day only. Everything outside the road comes from the `tools/blender/world/` package; there is no `props.json`, the dress record is the `world_meta` node.

```
node games/racer/tools/build-tracks.js fair           # full: terrain, kit, scatter, bake, Cycles road lightmap, export
node games/racer/tools/build-tracks.js fair --fast    # no Cycles road bake (the road lightmap is missing)
```

Run ONE Blender at a time (the GPU is shared with whatever else runs on the PC). Use absolute paths from `cd /d/`. Full build on a free GPU (Blender 5.0.1, 2026-11-06): 2 m 35 s in all; terrain field 19 s (erosion 8 s), terrain mesh 6 s, scatter 12 s, world bake 3 s, Cycles road lightmap (128 spp, CUDA) ~30 s, glTF export 2 s, the five preview renders ~75 s. With the GPU busy the same build has taken ~50 min.

`world/` modules (`track_gen` hands them a namespace `c.tg`; none imports `track_gen`; `terrain`, `mesh`, `scatter`, `common` are numpy-only):

| Module | Job |
|---|---|
| `common.py` | `Noise`, `blur`, `smoothstep`, `hexlin` (sRGB hex to linear), `catmull_open`, `seed_for` (every random draw: locally stable), `road_frame` |
| `terrain.py` | 1 m height field: road reference, layered noise, art hills, erosion, moulding, windmill mound, lake basin, river channel; `Field.base` is track_gen's `Ground` base |
| `mesh.py` | adaptive quadtree mesh (2 m near the road, up to 32 m far), cull under the asphalt, split into tiles + one far mesh |
| `kit.py` | the original prop kit (4 trees with far LODs, bushes, flowers, tufts, rocks, ...), the barrier pieces (`tyre_wall`, `board`, `hedge`), the landmarks |
| `scatter.py` | masks (band beyond the wall, slope, shore, sightline ceiling, corner insides, keep-outs), Poisson + cluster scatter, chevrons, `check` (gates the export) |
| `bake.py` | BVH of everything that stands; per-vertex sun visibility and AO, prop self-AO, wind weights, water bands |
| `clearance.py` | landmark clearance checks run by `fair.prepare` (sails, tower, boathouse, balloons) |
| `emit.py` | Blender objects with `Col` + `Bake`, world materials, GPU-instance groups, `world_meta`, `EXPORT_KW` |
| `fair.py` | the recipe: palette, terrain, landmarks, bands, sections, barriers; `prepare(c)`, `build(c)`, `adopt_struct(c, obj)` |
| `probe.py`, `kit_sheet.py` | pipeline probe (regenerates `test/fixtures/world-probe.glb`), kit contact sheet + `--check` |

Material contract (`prepareGlbMaterials`, `screen/world-glsl.js`; one shared instance per name per GLB): `world_vc` (terrain tiles, `scenery_far`, merged static props and landmarks, ramps) is flat-shaded `MeshStandardMaterial` with vertex colours, define `WORLD_VC`, key `world:vc`; `world_vc_foliage` (instanced trees, bushes, tufts, flowers) is smooth-shaded with `WORLD_WIND` too, key `world:foliage`; `world_sky` (`scenery_clouds`) is unlit. `water` is swapped by `ambient3d.js` as before. `fromGlb`'s `tick` feeds the wind clock (`uWvTime`).

`COLOR_1` (three.js `color_1`, `Bake` in Blender), per vertex, raw numbers never multiplied into `COLOR_0` (linear albedo): `x` sun visibility 0..1, `y` AO 0..1, `z` wind weight 0..1, `w` = 1. The comic band is min(live band, baked visibility); AO deepens the shadow band only. GPU-instanced props carry sun = 1 and a self-only AO; water carries colour only.

Tiles: terrain and near trees in 128 m tiles (`scenery_tile_<i>_<j>`), small instanced kinds (tufts, bushes, rocks) and far trees in 256 m tiles; tiles with no road within 96 m are merged into `scenery_far`. Origin on the 256 m grid. Props are `props_<kind>_<i>_<j>` holders (EXT_mesh_gpu_instancing, one InstancedMesh each).

`world_meta` (Empty, extras `{version, json}`): tile sizes and origin, asphalt colour, ramp lip / landing / river s, lake and river geometry, windmill, terrain triangle counts, gantry clearance, `kinds` (h, r, sink, hard, cover, foliage, inst) and `props` (every placement `[kind, x, y, z, yaw, s, sz]`, sim axes). The runtime does not read it; `test/fair-dress.test.js` and `test/world-glb.js` do (placement, band and clearance rules are measured from it).

Budget: `BUDGET.fair` in `test/track-budget.test.js` (GLB <= 8 MB, <= 120 draws, <= 400k triangles after make-ready). Measured 2026-11-06: GLB 5.55 MB, 109 draws, 11 materials, 54 geometries, 297,994 triangles after make-ready (1427 meshes before); `BUDGET.fair` is that +25 %, draws capped at 120.

Kart parameters (wheelbase, track, pods, nose, seat angle) are the `STYLES` dict at the top of `kart_gen.py`. Run
Blender from a short working directory (`cd /d/`): very long Windows paths break native programs. The art workspace
(downloaded CC0 Kenney packs, renders) lives outside the repo (`D:\Projects\hearth-art\racer`). Stingers are re-rendered
with HyperFrames from `hf/` (commands in `hf/README.md`).

## Performance overlay (`?perf=1`)

`screen/perf.js` (docs/30 §5 Phase 0), off unless the big-screen URL has `?perf=1`: `screen/index.js` imports it lazily, so a normal page loads and runs none of it. Open `http://localhost:5252/?perf=1`, start a race. Top-left, under the HUD: fps, frame time median / 95th / 99th, worst of the last 5 s, frames over 25 and 50 ms; CPU time in the renderer call vs the whole frame; GPU time (`EXT_disjoint_timer_query_webgl2`, polled without waiting; `n/a` if the browser lacks it); `renderer.info` summed over the frame's render calls (`autoReset` is switched off and reset once per frame); an **estimated** draw-call and triangle breakdown (track/world, karts, drivers, outlines, fx, other), walked at most once a second (visible meshes x material groups, no frustum culling); an **estimated** video memory (geometry buffers + texture pixels, also of scenes kept but not shown). `globalThis.__perf` holds the same numbers; `await __perf.record(30)` returns a summary of the next 30 s. **P** on the big-screen keyboard logs a one-line JSON summary to the console and shows it for copying (nothing is downloaded). `?fpscap=60` limits the render loop (a drift-free rAF limiter; on a 144 Hz screen frames alternate 3 and 2 refreshes) to test whether a cap helps when two games share the GPU. The track left behind on the pick screen stays in memory (`ensureTrack`) and is counted. Logic is pure and tested in `test/perf.test.js`.

## Tests

```
npm test -- racer                       # this game only
node --test games/racer/test/*.test.js
```

Pure modules have unit tests (`kart`, `track`, `race`, `items`, `bot`, `walls`, `haptics`); `server2.test.js` drives
`createGame` end to end; the screen modules (layout, camera, HUD, sfx mapping, stingers, track mesh) are tested without a
browser. Blender scripts are run by hand, not in CI.
