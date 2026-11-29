# CLAUDE.md — Sofa Speedway v2 (per-game context)

You are working on a single Hearth game module. **Stay inside this folder.** Do not edit `platform/`,
`shared/`, another game, or the contract/tests — that's a separate, owner-reviewed ticket. Games never import each
other: three.js, crew assets and stinger code are this game's own copies.

- Spec: `docs/29-sofa-speedway-v2.md` (supersedes `docs/15` where they differ; `docs/15`'s spline track, laps,
  checkpoints, respawn and seats carry over). Plan: `docs/superpowers/plans/2026-10-29-racer-v2.md`; state contract
  and decisions: `docs/superpowers/racer-v2/`.
- Implement the contract only via `ctx` (docs/07): `ctx.players()`, `ctx.broadcastEvent(e)`, `ctx.rng()`, `ctx.now()`.
  Safety: `docs/03` (server-authoritative, no network from the screen, family content, CC0/original assets).
- **Server-authoritative.** `drift` / `brake` / `item` (and the legacy `gas`) actions must be booleans from a seated phone; `cam` has no data.
  AI-driven karts (lobby bots, fillers, takeovers) never take input. At most 4 human drivers; phones 5+ spectate.
- `getState()` is plain serializable JSON (shape in `state-contract.md`); advance the sim off `tick(dt)`, never a
  timer, in sub-steps of at most 1/60 s so a fast landing or wall hit can't tunnel.
- **Pure logic first**, in its own module, server wires it: `kart.js`, `track.js`, `race.js`, `items.js`, `bot.js`.
  Write the test in `test/` before the code. Constants at the top of modules carry the spec's numbers.
- **Pick screen:** stick left/right = track, up/down = driver, ITEM = items on/off, **CAM = field size** (6 → 8 → 4),
  DRIFT = ready. Acceleration is automatic in a race (server: gas = !brake for phones); BRAKE + DRIFT at a crawl is the manual reset. Changing anything un-readies everyone; a field change rebuilds the AI fillers.
- **Co-Driver Rally** (prototype, `rally.js`, README): BRAKE on the pick screen = game mode. The race path in `server.js` is untouched when `mode === "race"`; the rally branches (`fillSeatsRally`, `rallyInput`, `rallyAction`, `rallyLeave`, `turrets`) are separate. Roles are server-side (`team.driver` / `team.co`, null = bot); the phone only sends intent, aim and fire are clamped and rate-limited, a driver's ITEM is ignored. Phone text goes through readout field `mode`.
- Juice (particles, shake, sound, stingers) lives in `screen/`, driven by `ctx.broadcastEvent` one-shots: drift, boost,
  land, wall, bump, item, use, hit, trick, go, lap, finallap, finish, respawn. Event sounds are synthesized (`screen/sfx.js`,
  pure mapping in `screen/sfx-map.js`); the engine is two recorded CC0 loops in `assets/sfx/` (idle + load, `.ogg` Opus and
  `.m4a`, ≤ 300 KB total, rows in CREDITS.md), pitched and crossfaded by speed, with the oscillator engine as the fallback.
  Add no other audio files.
- The sim frame is (x, y) ground plane with z up; three.js gets (x, z, −y). Karts, tracks and props are GLBs under
  `assets/` produced by `tools/` (below); a missing track GLB falls back to the procedural `screen/track-mesh.js`.

## Assets and tools

- `npm run racer:assets` (repo root) rebuilds the kart (`tools/blender/kart_gen.py` → `assets/karts/kart_street.glb`)
  and the crew set (`tools/build-crew3d.js` trims `anims.glb`; `tools/build-crew.js <id|all|celebrate>` builds the skins and `celebrate.glb` from `tools/blender/crew/`, docs/32). Blender 4.2+: `HEARTH_BLENDER`, else `D:\Blender\blender.exe`, else `/Applications/Blender.app` (Mac), else PATH; art workspace `HEARTH_ART` (default `D:\Projects\hearth-art\racer` on Windows, `~/hearth-art/racer` elsewhere);
  on Windows run it from a short cwd (`cd /d/`).
- `layout.js` (a runtime module: the desktop build drops `tools/`) turns a track written as straights and arcs (two free straights solved so the loop closes; height, width, per-arc bank and features by mark) into a TrackDef: `tracks/fair.js` (Hilltop Fair, docs/31 §2) is the first (its GLB is built by `track_gen.py`'s `fair` dressing with the `tools/blender/world/` package). A track with no GLB (not in `GLB_TRACK_IDS`, `tracks/index.js`) is never requested from `assets/tracks/` and gets the procedural mesh.
- `tools/export-track.js <id>` writes `tools/out/<id>.track.json` (the driven road, for the Blender track generator);
  `tools/preview-track.js <id>` draws a plan SVG; `tools/blender/thumb_gen.py` renders the lobby `assets/thumb.png`. `tools/glb.js` is a tiny GLB reader/writer.
- Track polish (research §2): `track_gen.py` re-samples the road to <= 0.5 m rows, bakes TWO denoised lightmaps (world + road lighting-only) and instances barrier pieces; `screen/track3d.js` multiplies the road's lightmap by a painted asphalt texture (`road-paint.js`). `look` ("day" golden hour | "night") is an optional track def field (default: `time`), read by `screen/look.js`. Item boxes use `assets/items/item-box.glb` (Kenney Toy Car Kit).
- Render budget (docs/30): `track3d.js` fromGlb makes a loaded GLB runtime-ready, including `glb-merge.js` (sibling primitives whose materials differ only in colour become one vertex-coloured mesh: Sunny Sprint Park's 822-piece ground is one draw); `test/track-budget.test.js` holds draws, materials, geometries and triangles per track after that step. `renderer3d.js` keeps every track the pick screen visits but only the current one once it ends (the rest are disposed), and compiles shaders when the countdown starts. Kart parts and drivers are frustum-culled (driver bounds: `setSkinBounds`, tested over every clip); a removed or rebuilt kart actor must `releaseActor` (bone textures leak otherwise). `?perf=1` shows the effect.
- Comic look (docs/30 §7-§8) is the default; `?look=plain` is the old look, and then nothing from comic.js loads and the game draws as before (`test/comic-wire.test.js`). `screen/comic.js` patches three.js's own MeshBasic / MeshStandard / Points / Sprite materials with `onBeforeCompile` (GLSL in `screen/comic-glsl.js`): display-space posterised two-band colour, stepped fog, and a second output (view normal, surface id, ink mask). One 4x MSAA target, one post pass per frame (ink + grade), the canvas has `antialias: false`; split screen sets `target.viewport / scissor`, never `setViewport`. A walk before each frame (`patchScene`) patches new materials; the minimap and the hit burst are drawn to the canvas after the post pass. A new material type needs a patch in `comic.js` (the test lists the four), a new transparent / glow thing needs the right flags (`flagsOf`); the HUD stays 2D. Speed lines are 2D (`drawSpeedLines`, clipped around `hudPanels` / `rallyPanels` / `photoFinishRect`: a new HUD panel must be added there, a test paints the HUD and compares). Glow (additive Basic) is screen-blended and writes nothing to the ink target; fx3d Points become flat hard-edged discs that do write it; rally's dusk gets plain's tone mapper in the materials and its backdrop as a first full-screen quad (a clear colour would be black times alpha 0). Measure it with `?perf=1` (Comic) and `?look=plain&perf=1`: the overlay counts the post draw and the target's memory.
- Hilltop Fair world (docs/31): `tools/blender/world/` (README) writes terrain, GPU-instanced props and landmarks into `fair.glb`; every world primitive carries `COLOR_0` (linear albedo) and `COLOR_1` = (sun visibility, AO, wind, 1), never multiplied together. `prepareGlbMaterials` builds `world_vc` / `world_vc_foliage` / `world_sky` (`screen/world-glsl.js`; wind is a time uniform in the vertex shader, fed by `fromGlb`'s `tick`). A new world material needs its patch in `comic.js` (`flagsOf` flags) and a field in `primeKey` (defines, flatShading, ...), or it shares a priming draw with another material and compiles mid-race. A `world_vc` mesh without `COLOR_1` is filled with the neutral bake (sun 1, AO 1, wind 0) and warns once: rebuild the track, do not ignore the warning (an unfilled attribute reads (0,0,0,0) and draws black). One Blender at a time (shared GPU).
- Cast: six animals (`snaps dart riot ringo silk christy`, docs/25 §1b) in `assets/crew3d/<id>_skin.glb`, listed in `server.js` DRIVERS, `screen/karts3d.js` DRIVERS and `CREW_IDS` in `tools/build-crew.js` (crew-asset.test.js keeps them equal). Every skin is one material `crew` (vertex colours, `_kit` mask, `_region`; docs/32): untinted in the racer (the brief's own kit colours), `SPR_` spring bones on Silk's neck (`screen/spring.js`). `karts3d.js` scales every skin by one constant (1.6 m / the 1.8 m rig, never per-skin bounding boxes: Dart is squashed on its `Rig` node), shows `tail_kart` and hides `tail`.
- Stingers: HyperFrames sources in `hf/`, WebM renders in `assets/fx/` (each ≤ 1 MB; commands in `hf/README.md`).
- Anything you ship must be CC0 or original and get a row in the root `CREDITS.md` (a separate infra PR).
- The art workspace (Kenney packs, renders) is outside the repo and never committed.

## Verify

`npm test -- racer` (this game), then `npm test`, `npx tsc --noEmit`, `npx eslint .`, `npm run asset-check`.
Real play-test through the lobby with a few phones: `npm start`. See the repo root `CLAUDE.md` for global rules and
`docs/09-adding-a-new-game.md` for the module recipe.
