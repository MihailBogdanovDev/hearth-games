"""Builds `celebrate.glb` (docs/32 §8): the six personal celebrations `CEL_<id>`, each keyed every frame at 30 fps on the shared rig (poses.py), exported armature only. Needs bpy.

    node games/racer/tools/blender.js games/racer/tools/blender/crew/celebrate.py --out <celebrate.glb> --anims <anims.glb>      (or: node games/racer/tools/build-crew.js celebrate)

The rig is imported from `anims.glb` (meshes and actions dropped, Ruling 1). Per clip a new action is keyed with `keyframe_insert` (Blender 5: no F-curve access), `location` on
DEF-hips too when the clip has `hips_z`; each action is stashed on its own NLA track with a fake user, so the exporter writes it (ACTIONS mode). No skin, no mesh: the
file is just the animation tracks (≤ 300 KB, its own budget, so Couch Cup's 2 MiB anims.glb stays untouched). Prints `CELEBRATE_OK <bytes>`.
"""
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from crew import poses  # noqa: E402
from crew.rig import load_rig  # noqa: E402

LIMIT = 307200


def args():
    v = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    a = dict(zip((x[2:] for x in v[::2]), v[1::2]))
    if "out" not in a or "anims" not in a:
        raise SystemExit("usage: celebrate.py --out <celebrate.glb> --anims <anims.glb>")
    return a


def key_clip(arm, name, clip):
    """A new action `name` keyed on every frame 0..round(length * FPS) from poses.sample; stashed on its own NLA track."""
    n = round(clip["length"] * poses.FPS)
    ad = arm.animation_data or arm.animation_data_create()
    act = bpy.data.actions.new(name)
    ad.action = act
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
    hips = arm.pose.bones["DEF-hips"]
    hips0 = hips.location.copy()
    up = arm.data.bones["DEF-hips"].matrix_local.to_3x3().inverted() @ Vector((0, 0, 1))   # world up in the hips bone's own axes (a pose-bone `location` is in them)
    for f in range(n + 1):
        t = f / poses.FPS
        for b, q in poses.sample(clip, t).items():
            pb = arm.pose.bones[b]
            pb.rotation_quaternion = q
            pb.keyframe_insert("rotation_quaternion", frame=f)
        if clip.get("hips_z"):
            hips.location = hips0 + up * clip["hips_z"](t)
            hips.keyframe_insert("location", frame=f)
    act.use_fake_user = True
    tr = ad.nla_tracks.new()
    tr.name = name
    tr.strips.new(name, 0, act)
    ad.action = None
    for pb in arm.pose.bones:                      # back to rest for the next clip
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
    return act


def build(clips, out, anims):
    arm, _rig = load_rig(anims)
    sc = bpy.context.scene
    sc.render.fps = poses.FPS
    for cid, clip in clips.items():
        key_clip(arm, "CEL_" + cid, clip)
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out, export_format="GLB", use_selection=True, export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=True,
        export_optimize_animation_size=True, export_optimize_animation_keep_anim_armature=False, export_skins=False, export_def_bones=False, export_apply=False, export_yup=True)
    n = os.path.getsize(out)
    print("CELEBRATE_OK", n, flush=True)
    return n


def main():
    a = args()
    n = build(poses.CLIPS, a["out"], a["anims"])
    if n > LIMIT:
        print("WARNING celebrate.glb %d B exceeds %d" % (n, LIMIT), flush=True)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
