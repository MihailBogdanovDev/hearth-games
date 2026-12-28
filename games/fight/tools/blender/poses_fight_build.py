"""Builds the dense GLB of the original pose clips (docs/34 §7.1, poses_fight.py): every clip keyed on every frame at 30 fps on the shared rig, armature only. Needs bpy.

    node games/racer/tools/blender.js games/fight/tools/blender/poses_fight_build.py --anims <racer anims.glb> --out <dir> [--strips <dir> --skins <a.glb>,<b.glb>]
    (normally: node games/fight/tools/build-anims.js --only poses)

Writes <out>/dense.glb (the JS side, tools/build-anims.js `processPoses`, drops the tracks the game does not play, reduces and quantises) and <out>/meta.json { "clips": { name: { "frames": n } } }.
Method (the racer's celebrate.py): per clip an action keyed with `keyframe_insert` on every frame (Blender 5: no F-curve access), each stashed on its own NLA track so the
exporter writes it (ACTIONS mode). The hips are posed in WORLD terms (a rotation about the hips and an offset, converted into the hips bone's own axes) and full-body clips
with `ground` have their hips lowered every frame so the lowest bone point stands that high above the floor.
With --strips, a contact strip per clip (a crew skin posed at five moments, front + side, flat shading) goes to that folder: additive clips are shown on a guard stance,
pairs with the mate in front. Output is deterministic (same Blender, same bytes).
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector

sys.dont_write_bytecode = True                    # no __pycache__ in the repo
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import moves_fight as mf  # noqa: E402
import poses_fight as pf  # noqa: E402

FPS = pf.FPS
IDENT = (1.0, 0.0, 0.0, 0.0)


def args():
    v = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    a = dict(zip((x[2:] for x in v[::2]), v[1::2]))
    if "anims" not in a or "out" not in a:
        raise SystemExit("usage: poses_fight_build.py --anims <anims.glb> --out <dir> [--strips <dir> --skins a.glb,b.glb]")
    return a


def load_rig(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in new if o.type == "ARMATURE")
    for o in new:
        if o.type == "MESH":
            bpy.data.objects.remove(o)
    if arm.animation_data:
        arm.animation_data_clear()
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return new, arm


class Hips:
    """World <-> hips-bone-local conversion (the hips bone's rest orientation in armature space; the armature object is at the origin, unrotated)."""

    def __init__(self, arm):
        self.rest = arm.data.bones["DEF-hips"].matrix_local.to_3x3()
        self.inv = self.rest.inverted()

    def rot(self, deg):
        """A world rotation (Euler XYZ degrees, Blender axes) as the pose bone's local quaternion: rest^-1 R rest."""
        R = Euler([math.radians(x) for x in deg], "XYZ").to_matrix()
        return (self.inv @ R @ self.rest).to_quaternion()

    def move(self, v):
        return self.inv @ Vector(v)


def set_pose(arm, hips, quats, h, dz=0.0):
    """Every bone to `quats` (identity when unnamed); the hips from h = (rx, ry, rz, mx, my, mz) plus dz metres of world height."""
    for pb in arm.pose.bones:
        pb.rotation_quaternion = quats.get(pb.name, IDENT)
        if pb.name == "DEF-hips":
            pb.rotation_quaternion = hips.rot(h[:3])
            pb.location = hips.move((h[3], h[4], h[5] + dz))


def lowest(arm):
    bpy.context.view_layer.update()
    z = 1e9
    for pb in arm.pose.bones:
        z = min(z, (arm.matrix_world @ pb.head).z, (arm.matrix_world @ pb.tail).z)
    return z


def solve_frames(arm, hips):
    """{clip: [(quats, h, dz)]} for every frame; dz is the grounding shift (0 when the clip has no `ground`)."""
    out = {}
    for name, c in pf.CLIPS.items():
        fr = []
        for f in range(pf.FRAMES[name]):
            q, h = pf.sample(c, f / FPS)
            dz = 0.0
            if c["ground"] is not None:
                set_pose(arm, hips, q, h)
                dz = c["ground"] - lowest(arm)
            fr.append((q, h, dz))
        out[name] = fr
    return out


def key_clip(arm, name, frames):
    """`frames`: per frame every bone's local rotation and the hips' local offset."""
    ad = arm.animation_data or arm.animation_data_create()
    act = bpy.data.actions.new(name)
    ad.action = act
    for f, (q, loc) in enumerate(frames):
        for pb in arm.pose.bones:
            pb.rotation_quaternion = q.get(pb.name, IDENT)
            if pb.name == "DEF-hips":
                pb.location = loc
                pb.keyframe_insert("location", frame=f)
            pb.keyframe_insert("rotation_quaternion", frame=f)
    act.use_fake_user = True
    tr = ad.nla_tracks.new()
    tr.name = name
    tr.strips.new(name, 0, act)
    ad.action = None
    for pb in arm.pose.bones:
        pb.rotation_quaternion = IDENT
        pb.location = (0, 0, 0)


# ---- strips -----------------------------------------------------------------------------------------------------------------------------------------------

GUARD = pf.merge(pf.chain(4, 0, -4), pf.arms(up=(30, 0, -70), fore=(108, 0, 0)), pf.legs(-14, 24))      # the stance additive clips and the fist are shown on
PAIRS = {}                                                  # no two-body poses any more
CAM = {"default": (2.7, 0.0, 0.9), "FIST": (1.1, 0.0, 1.25)}
W, H_ = 400, 480
SNAPS = 5


def setup():
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.render.resolution_x, sc.render.resolution_y = W, H_
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "Standard"
    sh = sc.display.shading
    sh.light, sh.color_type = "STUDIO", "VERTEX"
    sh.show_shadows = sh.show_cavity = sh.show_object_outline = False
    w = bpy.data.worlds.new("w")
    w.color = (0.30, 0.32, 0.36)
    sc.world = w
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.ortho_scale = 2.5
    mesh = bpy.data.meshes.new("floor")
    mesh.from_pydata([(-6, -6, 0), (6, -6, 0), (6, 6, 0), (-6, 6, 0)], [], [(0, 1, 2, 3)])
    fl = bpy.data.objects.new("floor", mesh)
    sc.collection.objects.link(fl)
    return sc, cam


def load_skin(path, tag):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in new if o.type == "ARMATURE")
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return arm


def place(arm, loc, yaw):
    arm.rotation_mode = "XYZ"
    arm.location = Vector(loc)
    arm.rotation_euler = (0, 0, math.radians(yaw))


def shoot(sc, cam, objs_center, view, path, scale):
    cx, cy, cz = objs_center
    sc.camera.data.ortho_scale = scale
    if view == "front":
        cam.location = Vector((cx, cy - 8, cz))
        cam.rotation_euler = (math.pi / 2, 0, 0)
    elif view == "top":
        cam.location = Vector((cx, cy, cz + 8))
        cam.rotation_euler = (0, 0, 0)
    else:                                                   # the fighter's own left: the camera on +x looking -x
        cam.location = Vector((cx + 8, cy, cz))
        cam.rotation_euler = (math.pi / 2, 0, math.pi / 2)
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(path)
    im.colorspace_settings.name = "Non-Color"
    a = np.empty(W * H_ * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(H_, W, 4)


def compose(rows, path):
    """rows: list of lists of (H, W, 4) float arrays (bottom row first, as Blender stores pixels); saved as a PNG."""
    img = np.vstack([np.hstack(r) for r in rows[::-1]])           # the first row ends up on top
    im = bpy.data.images.new("strip", img.shape[1], img.shape[0], alpha=False, float_buffer=False)
    im.pixels.foreach_set(img.ravel())
    im.filepath_raw = path
    im.file_format = "PNG"
    im.save()
    bpy.data.images.remove(im)


def pose_skin(arm, hips, q, h, dz):
    set_pose(arm, hips, q, h, dz)


def strips(solved, out_dir, skins, hips):
    os.makedirs(out_dir, exist_ok=True)
    sc, cam = setup()
    A = load_skin(skins[0], "A")
    B = load_skin(skins[1 % len(skins)], "B")
    base_q = {b: pf.euler_quat(e) for b, e in GUARD.items()}
    set_pose(A, hips, base_q, pf.HIPS_DEFAULT)
    base_dz = 0.06 - lowest(A)
    done = set()
    for name, c in pf.CLIPS.items():
        if name in done:
            continue
        mate = PAIRS.get(name)
        files = [(name, mate)] if mate else [(name, None)]
        n = pf.FRAMES[name]
        frames = [round(i * (n - 1) / (SNAPS - 1)) for i in range(SNAPS)]
        views = ("front", "side", "top") if (mate or c["ground"]) else ("front", "side")
        rows = {v: [] for v in views}
        for fi in frames:
            q, h, dz = solved[name][fi]
            if c["additive"] or c["fingers_only"]:         # the delta on the guard stance (q = base * delta, hips offsets add)
                qq = {b: pf.qmul(base_q.get(b, IDENT), q.get(b, IDENT)) for b in set(base_q) | set(q)}
                hh = tuple(x for x in h)
                set_pose(A, hips, qq, hh, base_dz)
            else:
                set_pose(A, hips, q, h, dz)
            place(A, (0, 0, 0), 0)
            sca, cy_, cz_ = CAM.get(name, CAM["default"])
            cen = [0.0, cy_, cz_]
            objs = [A]
            if mate:
                mn, loc, yaw = mate
                q2, h2, dz2 = solved[mn][fi]
                set_pose(B, hips, q2, h2, dz2)
                place(B, loc, yaw)
            else:
                place(B, (50, 0, 0), 0)
            bpy.context.view_layer.update()
            for view in views:
                rows[view].append(shoot(sc, cam, cen, view, os.path.join(out_dir, "_tmp.png"), sca))
        compose([rows[v] for v in views], os.path.join(out_dir, "%s.png" % (name + "+" + mate[0] if mate else name)))
        print("STRIP", name, flush=True)
    if os.path.exists(os.path.join(out_dir, "_tmp.png")):
        os.remove(os.path.join(out_dir, "_tmp.png"))


def main():
    a = args()
    pf.self_test()
    os.makedirs(a["out"], exist_ok=True)
    sc = bpy.context.scene
    sc.render.fps = FPS
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    _objs, arm = load_rig(a["anims"])
    hips = Hips(arm)
    solved = solve_frames(arm, hips)
    frames = {name: [({**q, "DEF-hips": tuple(hips.rot(h[:3]))}, hips.move((h[3], h[4], h[5] + dz))) for q, h, dz in solved[name]] for name in pf.CLIPS}
    body = mf.Body(arm)
    frames.update({name: body.bake(name) for name in mf.MOVES})
    for name in frames:
        key_clip(arm, name, frames[name])
    sc.frame_start, sc.frame_end = 0, max(len(f) for f in frames.values()) - 1
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(filepath=os.path.join(a["out"], "dense.glb"), export_format="GLB", use_selection=True, export_animations=True, export_animation_mode="ACTIONS",
                              export_force_sampling=True, export_optimize_animation_size=False, export_skins=False, export_def_bones=False, export_apply=False, export_yup=True)
    with open(os.path.join(a["out"], "meta.json"), "w") as f:
        json.dump({"clips": {n: {"frames": len(f)} for n, f in frames.items()}}, f, indent=1, sort_keys=True)
    if a.get("strips"):
        strips(solved, a["strips"], a["skins"].split(","), hips)
    print("POSES_BUILD_OK", len(frames), flush=True)


main()
