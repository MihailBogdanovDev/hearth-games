# 32 — The six crew characters, rebuilt (docs/30 Phase 3)

Status: spec, 2026-11-06. Expands docs/30 §5 Phase 3 and `hearth-art/spike-toon/PLAN.md` v2 "Phase 3". Research (Opus R&D, file:line
evidence and sources there): `.superpowers/research/pipeline.md`, `game-side.md`, `tech.md` in the `crew/phase3` worktree, copied to
`hearth-art/research/phase3-*.md`. Way of working: Opus plans and reviews, Sonnet codes. All of Phase 3 lands on one branch,
`crew/phase3`, and merges to main once, at the end (owner's call, 2026-11-06).

## 1. What and why

Snaps (crocodile), Dart (frog), Riot (hyena), Ringo (monkey), Silk (snake) and Christy (weasel) play in Couch Cup and Sofa Speedway. Today
each skin is a blocky script build with 11–14 flat materials and 13–18 primitives (≈ 16–18 draws, and one skeleton per primitive after a
clone). The owner liked the spike Riot (SDF shapes, sculpt, details) and its face; it has two faults the owner wants fixed: **the lower jaw
sits detached on the chest** and **the legs are fused together**. Phase 3 rebuilds all six with the spike's method, fixes those faults,
makes every character flat-coloured and cheap, gives Silk real neck and tail motion, and gives each character a personal celebration.

**Owner decisions in force.** Riot's face is approved, keep it. Silk gets extra bones. Splat Squad keeps its old cast and look. Family-
friendly (docs/03), CC0 or original work only. Faces stay scripted (no artist) unless a later review says they fall short.

## 2. Character contract (what every new skin is)

| Item | Rule |
|---|---|
| Rig | The shared 53 `DEF-*` joints in today's order, **rest pose identical to `anims.glb`** (game-side §0.3: whole-clip UAL translation tracks snap moved bones back). Proportions come from geometry around fixed bones, plus Dart's existing `Rig` scale (1.12/0.8/1.12). |
| Extra bones | Allowed only after the 53, prefixed `SPR_` (never `DEF-`: the keeper-glove match `/^DEF-hand/` is unanchored). Silk's neck and tail chains, and short `SPR_tail` chains on the other tailed characters (§7). |
| Nodes | `body` (skinned mesh), `tail`, `tail_kart` as today; tail-less characters (Dart) have no tail nodes. +Z forward after `root`, as today. |
| Colour | **Vertex colours** (`COLOR_0`, sRGB-authored, linear in file) from one cast palette; **no textures, no UVs**. Nodes load in Node without a DOM stub (fixes the spike's `driver-facing.test.js` failure). |
| Kit mask | Custom attribute `_KIT` (loads as `_kit`), one float per vertex: 0 own colour, 1 shirt (today's `top`), 2 trim (today's `top_trim`). |
| Region ID | Custom attribute `_REGION` (loads as `_region`), small integer per clothing/body piece, so Comic ink still draws between jacket, shirt, trousers, skin with one material. |
| Material | **One** material per character, name `crew`, shared by `body` and tails. |
| Budget (test) | Per character: ≤ 20,000 triangles (body + both tails), ≤ 1 MiB skin file, 1 material, ≤ 3 primitives in the file (body, tail, tail_kart), **≤ 2 drawn in game** (one tail is hidden per game), 0 images. |
| Weights | ≤ 4 influences, normalized. Every head-piece vertex (skull, muzzle, jaw, ears, hair, eyes, glasses) 100 % `DEF-head`; neck blend only on the neck column. Each leg's vertices weighted only to its own side. |

## 3. Pipeline (in the repo)

The spike code (`hearth-art/spike-toon/riot/`) moves into **`games/racer/tools/blender/crew/`**, mirroring the world generator
(`tools/blender/world/`, run through `tools/blender.js`). One source of truth; the racer owns the build, Couch Cup copies its output.

- **Package:** `sdfkit.py` (fields, mirrored parts, smooth unions; reused), `shapes.py` (shared part kits: limbs, hands, boots, heads,
  snouts, tails, garments), `sculpt.py` / `details.py` (displacement and real-geometry detail), `mesh.py` (surface → voxel remesh →
  joint-protected decimate, per shell), `weights.py` (weights from the parts that built each region, not copied from old skins),
  `paint.py` (palette → `COLOR_0`, `_KIT`, `_REGION`), `rig.py` (import the 53 from `anims.glb`, add `SPR_` chains), `emit.py` (glTF),
  `build.py` (entry), `palette.py` (one cast palette, colours from `hearth-art/characters/cast6_brief.md`), `recipes/<id>.py`.
- **Recipe:** a Python module per character: declarative part list (shape, size, placement relative to bones, palette swatch, kit, region,
  bone binding) plus a few hooks for the odd bits (Snaps' snout, Silk's tail loop).
- **CLI:** `node games/racer/tools/build-crew.js <id|all> [--fast]` writes `games/racer/assets/crew3d/<id>_skin.glb`;
  `games/football/tools/build-crew3d.js` copies the six skins (as it already copies files today). Deterministic: same input, same bytes.
  No Cycles bake (colour is per vertex), so builds are CPU-only, 15–60 s each. One Blender at a time (the owner games on this GPU).
- **Remesh:** QuadriFlow is dropped (it fails by design on these shapes). Voxel remesh at a size that hits the budget, light decimate,
  joints (knees, elbows, hips, shoulders, neck) kept denser. Each garment shell remeshed apart so colour edges stay crisp.
- **Python checks** (`verify.py`, no render): joint list and rest pose equal to `anims.glb`; head pieces 100 % head; no vertex weighted to
  both legs; budgets; no vertex below the sole plane.

## 4. Riot fixes (3a)

- **Jaw:** raise and close the jaw into the muzzle (spike `forms.py:57-62` puts it 14.5 cm low, below the head joint), weight it 100 %
  head. The face above the jaw line (eyes, brow, snout, ears, mohawk) keeps its shape: compare against the spike with front and ¾ renders.
- **Legs:** a rounded 2.8 cm gap from the crotch down (no smooth union across the midline), thighs and boots slimmed so each leg is its own
  body; each leg weights to its own side only.
- **Knees:** front/back uneven knee blend, a kneecap, denser loops at the joint; checked on the tackle pose (109–128° bend).
- **Colour:** flat palette from the brief (tan coat, dark spots as vertex colour, slate mohawk, black biker jacket, red tee kit, yellow
  glasses). Painted texture detail removed (docs/30 §7).

## 5. Game changes

One material, vertex colour plus `_kit` and `_region`, in both games, for both looks.

- **Shared shader hook** (one small module per game, identical copies, tested identical): an `onBeforeCompile` patch that reads `color`,
  `_kit` and `_region`; uniforms `uKitShirt`, `uKitTrim` (and a glow strength for Couch Cup blackout). Racer drivers stay untinted (kit =
  the brief's own colours) unless the plan finds kart colour tinting is free.
- **Couch Cup:** `actors3d.js` `tintKit` and `setDark` work from the mask, not material names; `Actor` keeps `char`; `Actor.dispose`
  disposes skeletons (leak found in R&D).
- **Comic (both games):** kit colour mixes per fragment by `_kit` (replaces "whole material becomes kit colour", `comic-glsl.js:145`);
  ink surface ID adds `_region` so clothing borders keep their lines; flat (non-textured) saturation path kept.
- **Transition:** until all six are rebuilt, games accept both old multi-material skins and new single-material skins. The old path is
  deleted in the last task once all six are new.
- **Tests:** `neon3d.test.js` (joint count ≥ 53 with the first 53 fixed; kit by mask), `comic.test.js` (kit by mask), `kart-cull.test.js`
  (counts relative), `driver-facing.test.js` (loads new skins), plus a per-character budget test in each game (§2 table).

## 6. The other five (3b)

Order: Snaps, Dart, Ringo, Christy, Silk. Each from its recipe, the brief's design, and the shared kits.

- **Snaps:** pear body, long two-jaw snout with teeth and one gold tooth, sunglasses low on the snout, tilted cap, hoodie plus open varsity
  jacket (kit = jacket body and shoulder panels), thick scuted tail.
- **Dart:** wide flat head, no neck, big eyes on top, squat stance (keep the 0.8 `Rig` squash), huge hands with bulb fingertips built on
  the finger bones, no tail.
- **Ringo:** long arms faked with mesh around fixed bones (longer forearm sleeves and big hands), ringed fingers, spiky cream hair, curled
  tail.
- **Christy:** long neck blend, long flat head, slicked hair with mullet, heavy brows, toothpick, leather jacket, long thin tail.
- **Silk:** long S-neck above the collar, wedge head, round gold glasses, open jacket with long hem, tail looping to the ground round the
  feet. Built with its `SPR_` chains (§7) from the start.

Each gets front, side, ¾ and in-game shots (racer kart and Couch Cup pitch, plain and Comic), reviewed by Opus against the brief and the
§2 table before the next starts.

## 7. Spring bones (3c)

- **Solver:** our own ~120-line verlet chain (tech §1), one module per game (identical copies, tested identical). Fixed sub-steps so feel
  does not change with frame rate, simulated in the character root's space, ground-plane and kart-seat colliders. Runs once per frame per
  character after the mixer, not per viewport. Visual only, not part of the sim.
- **Silk:** neck chain (`SPR_neck_1..5`) off `DEF-neck`; each frame `DEF-head` is offset by the chain tip's displacement from its rest (a delta, so the rest pose stays identical to `anims.glb`) and shared clips stay unchanged. Tail
  chain (`SPR_tail_1..10`) off `DEF-hips`.
- **Other tails:** Snaps, Riot, Ringo, Christy get short tail chains with per-character presets. Racer `tail_kart` stays as the fallback;
  replace it with a spring tail plus seat collider only if it looks right in shots.
- **Hooks:** after `crew.update` in racer `karts3d.js`, after `brace` in Couch Cup `actors3d.js`.
- **Cost:** ≤ 0.5 ms per frame for all characters on screen (bench).

## 8. Personal celebrations (3d)

- **Clips:** one per character, made in bpy from a pose library with eased blends and sine layers (no mocap): Riot laughs head back,
  Snaps chomps, Dart hops, Ringo drums his chest, Silk sways and coils, Christy straightens his jacket and flicks the toothpick. 2–3 s,
  `CEL_<id>`, original work.
- **Files:** `crew3d/celebrate.glb` per game, its own budget (≤ 300 KB), so Couch Cup's 2 MiB `anims.glb` limit is untouched.
- **Hooks:** Couch Cup: the scorer plays its clip in the goal "win" mood (and the unused `siuu` event). Racer: on crossing the finish in
  1st–3rd and on the podium; drivers stay seated, so racer clips use the upper-body tracks only.

## 9. Out of scope, noted

- Couch Cup and racer `anims.glb` include Mixamo clips under "Mixamo terms" (docs/25). A pre-existing decision; Phase 3 adds no Mixamo
  content. Revisit separately.
- Splat Squad's cast (otis, nox, hush) and look.

## 10. Rollout

One branch, `crew/phase3`, one worktree (`D:\wt\phase3`), one plan (`docs/superpowers/plans/2026-11-06-crew-phase3.md`), subagent-driven:
Sonnet implements each task, Opus reviews each task and the whole branch. Parts: **3a** pipeline + Riot + game support; **3b** the other
five; **3c** spring bones; **3d** celebrations; then cleanup (old skin path removed, CREDITS rows, docs/30 status), a 1- and 4-viewport
bench against main (no fps regression; ≥ 60 fps target on the owner's GTX 1060), the final Opus review, one PR, merge after green CI.

## 11. Risks

- Closing the jaw changes the face the owner likes. Mitigation: only the jaw moves; before/after renders.
- Scripted faces for the other five may fall short of the 2D art. Fallback (owner decides then): hand sculpt or an artist for heads only.
- Knees may still pinch at 110–145°.
- Colour edges on remeshed shells and Blender's vertex-colour export format are untested.
- Ringo's long arms can only be faked around fixed bones.
- Spring tails can jitter or clip through karts; tuning by eye.
