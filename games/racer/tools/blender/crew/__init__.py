"""Crew character generator (docs/32 §3): the six night-crew characters built from recipes, flat vertex colour, one material, analytic skin weights.

Modules never import `bpy` at import time unless the table says so. numpy-only (testable anywhere, run by `selftest.py`): sdfkit, palette, shapes, sculpt,
details, paint, weights, verify, and the `Rig` data of rig.py. bpy modules: mesh, emit (patches excepted), rig (`load_rig`, `add_chain`), build, sheet.

Run through the shared runner, from the drive root with absolute paths (`games/racer/tools/blender.js` finds Blender):

    node games/racer/tools/build-crew.js <id|all|celebrate> [--fast] [--keep-going]        builds games/racer/assets/crew3d/<id>_skin.glb
    node games/racer/tools/blender.js games/racer/tools/blender/crew/selftest.py            numpy-only checks, prints `crew_selftest ok`
    node games/racer/tools/blender.js games/racer/tools/blender/crew/sheet.py --skin <glb> --poses <anims.glb> --out <png>   Workbench contact sheet

The contract of a skin (docs/32 §2): the 53 shared `DEF-*` joints in `anims.glb` order with the same rest pose, extra bones only after them and prefixed `SPR_`;
nodes `body`, `tail`, `tail_kart`; `COLOR_0` vertex colour, no textures, no UVs; `_KIT` (0 own, 1 shirt, 2 trim) and `_REGION` (0..31) per vertex; one material `crew`;
at most 20,000 triangles, 1 MiB, 3 primitives.

Three rulings of the plan (docs/superpowers/plans/2026-11-06-crew-phase3.md) shape every skin:
- Ruling 2 (attributes): `_KIT` and `_REGION` are FLOAT, per vertex; the build splits vertices along every kit and region boundary, so each triangle has one kit and one region; `_REGION` is 0..31 from `palette.REGION`.
- Ruling 5 (joint order): after export `emit.reorder_joints` puts the first 53 joints exactly as `anims.glb` has them, then `SPR_*` in chain order, with inverse binds and `JOINTS_0` remapped.
- Ruling 9 (Silk's head follow): the game sets `DEF-head.position` each frame from the neck chain tip, rotation-aware, so Silk's rest pose stays identical to `anims.glb` (the skin only supplies the `SPR_neck_1..5` chain).
"""
