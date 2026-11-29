# 26 — Couch Cup "Neon 3D" mode (spec)

> **Cast note (2026-11-01):** otis/nox/hush below are now the six animals of docs/25 §1b; the rest of this spec still applies.

> **Status: APPROVED by owner (2026-10-28):** "a gamemode to test out that looks exactly like A · The court loop in the
> spike-2 artefact" (source `~/hearth-art/spike/court2.html`).
> Same server/sim and controls as today; only the big-screen renderer changes. Builds on docs/23–25.

> **Status (2026-10-28):** Neon 3D is the **only** arena since #263; see the note in §1. Default-arena and cycle wording below is history.

## 1. What it is
> **Status (2026-10-28):** Neon 3D is now the **only** arena (#263). The street and Neon 2D arenas, the `arena` state field and the TACKLE arena toggle are removed, and so is the 2D fallback in §2 Performance. If WebGL or the GLBs fail, the screen shows "3D not available". Team pick is the roster plus a countdown, and any button toggles READY. Kits are red vs blue (#262). The cycle text below is history.

A third arena **"Neon 3D"**: a live three.js renderer that draws the match as the spike's court loop does — real 3D
Night Crew characters (otis/nox/hush skins + shared animations), the 3D neon night court, a perspective broadcast camera
that follows the ball, the 3D ball with blob shadow, floating name plates. TACKLE in team pick cycles
`street → neon → neon3d`. State `arena` gains `"neon3d"` (server-validated). Default stays `"neon"` until the owner
says otherwise.

## 2. Renderer (games/football/screen/)
- `screen/three.js` loads the game's own vendored bundle `games/football/vendor/three.bundle.min.js` (three r16x +
  GLTFLoader + SkeletonUtils, built like `games/splat/vendor` — copy the build recipe, never import from splat).
  Offline-safe: no CDN.
- `screen/court3d.js`: the spike scene 1:1 — skyline plane, court texture (glowing aqua lines, amber boxes, rose spot),
  back wall + two neon strips, poles with bulbs + additive glow sprites, amber emissive goals with nets, hemisphere +
  2 spot keys + rose/aqua rim point lights, fog, ACES tone mapping. Court size from state (world units → metres scale
  constant), not hard-coded.
- `screen/actors3d.js`: one Actor per body + keeper (clone skin via SkeletonUtils, AnimationMixer, crossfades). Kit
  colour per team on the jersey shell material (red `#E5512F` / blue `#5A78EE` since #262; keepers `#9A2A18` / `#2A3FA8`), lime gloves. Roster →
  character: `spriteVariant` picks otis/nox/hush; humans keep the phone-colour ring + name plate.
- **State → animation** (pure, tested `anim3d.js`): speed thresholds idle / `Jog_Fwd_Loop` / `Sprint_Loop` (timeScale
  from speed, so feet don't slide); events → one-shots: kick/shot `MX_Kick_Shoot`, pass `MX_Pass_Short`, loft
  `MX_Kick_Short`, header `MX_Header`, tackle lunge `MX_Tackle_Slide`, duel lost/tackled `MX_Tackled_Back` or `MX_Trip`
  → `MX_Fallen_Idle` → `MX_Stand_Up`, trick `MX_Spin_Move`, receive `MX_Receive`; keeper idle `MX_Keeper_Idle`, step
  `MX_Keeper_Step_A`, dive `MX_Keeper_Dive_A/B` by side, catch `MX_Keeper_Catch`, hold + throw `MX_Keeper_Throw`;
  celebrate phase: scorer team `MX_Victory`/`MX_Cheer`, others `MX_Defeated`. Facing from velocity, else toward ball.
  In-place clips (hips XZ stripped, as the spike's `makeInPlace`); the sim drives position.
- **Camera** (`cam3d.js`, pure parts tested): broadcast view like the spike (fov ~37, height ~5 m, ~9.5 m back, lead the
  ball, smooth). Celebrate: low close camera on the scorer. Replay phase: plays the screen's existing replay buffer
  through the 3D renderer with angle 1 broadcast, angle 2 low behind-goal.
- **HUD**: reuse today's 2D HUD (score/clock/style meters/popups/minimap/stingers) on a transparent 2D canvas over the
  WebGL canvas. Team pick screen stays 2D (canvas HUD, no WebGL).
- **Performance**: ≤ 8 bodies; target 60 fps on an M-series MacBook at 1080p; pixel ratio ≤ 2; shadows = blob decals
  (no shadow maps). Fallback (removed in #263): there is no 2D court any more; on WebGL/GLB failure the screen shows "3D not available".

## 3. Assets + licence
- `games/football/assets/crew3d/`: `anims.glb` trimmed to the clips above (target ≤ 2 MB), `otis_skin.glb`,
  `nox_skin.glb`, `hush_skin.glb` (+ kit shell variants if needed). Built from `~/hearth-art/spike/glb2/` by a script in
  `games/football/tools/` (path argument, nothing fetched).
- Mixamo clips ship **only inside the game's own asset files** (retargeted, merged into our GLB, used in-game — allowed
  by the Mixamo terms); raw FBX never enter the repo; the repo stays private. CREDITS rows (separate infra PR first):
  Quaternius UAL (CC0) base, Adobe Mixamo animation (in-game use), outfits original.

## 4. Tests
anim3d state→clip mapping (thresholds, one-shot priority, fall → stand-up sequence, keeper set), camera framing math,
module smoke (arena-cycle test removed in #263) with a stubbed THREE (no WebGL in node).
