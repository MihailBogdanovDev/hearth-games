"""Keys `Wave` (docs/40 §5): a hello with the right hand, made by us on the crew rig (no mocap). Needs bpy; run through build-anims.js.

    blender -b --factory-startup -P wave.py -- --anims <anims.glb with Idle_Loop> --out <dense.glb>

The clip starts and ends in the first frame of Idle_Loop, so it blends from and back to the wait without a step. In between, each bone of MOVES leaves that stance for its
own pose and returns, a little after its parent (shoulder, upper arm, forearm, hand), and the elbow swings the hand from side to side. Legs and hips keep the stance.

Local axes of the pose bones (rest is a T-pose; right arm): upper_arm z lowers (+) / raises (-), y + turns the elbow so that it folds upwards; forearm x + folds the elbow;
spine, neck, head: x + bows, y + turns to the left, z + tilts to the right.
"""
import math
import sys

import bpy
from mathutils import Euler, Quaternion

FPS = 30
LENGTH = 1.7                                   # seconds
SWINGS, SWING_FROM, SWING_TO = 2.5, 0.30, 1.34  # side to side, between these two moments
FINGERS = [f"DEF-{n}.{i:02d}.R" for n in ("f_index", "f_middle", "f_ring", "f_pinky") for i in (1, 2, 3)]

# bone: (pose in degrees, leaves at, there at, turns back at, home at, swing in degrees about (x, y, z), how far the swing is behind the elbow's in seconds)
MOVES = {
    "DEF-spine.001": ((-1, 0, -3), 0.00, 0.40, 1.20, 1.70, (0, 0, 1.0), 0.06),
    "DEF-spine.003": ((-3, 3, -4), 0.02, 0.42, 1.20, 1.70, (0, 0, 1.5), 0.06),
    "DEF-neck": ((-2, 0, 4), 0.04, 0.44, 1.18, 1.66, (0, 0, 1.5), 0.10),
    "DEF-head": ((-5, 0, 8), 0.05, 0.46, 1.16, 1.66, (0, 0, 2.5), 0.10),
    "DEF-shoulder.R": ((0, 0, -10), 0.00, 0.32, 1.26, 1.62, (0, 0, 0), 0),
    "DEF-upper_arm.R": ((0, 82, -14), 0.02, 0.40, 1.26, 1.62, (0, 0, 3), -0.02),
    "DEF-forearm.R": ((57, 0, 0), 0.00, 0.26, 1.34, 1.70, (21, 0, 0), 0),    # folds first and opens last: the hand travels up past the chest, not out on a stiff arm
    "DEF-hand.R": ((0, 0, 0), 0.04, 0.40, 1.22, 1.68, (12, 0, 0), 0.05),
    **{b: ((4 if b.endswith("01.R") else 8, 0, 0), 0.02, 0.26, 1.30, 1.66, (0, 0, 0), 0) for b in FINGERS},   # the hand opens on its way up
    "DEF-thumb.02.R": ((0, 0, 0), 0.02, 0.26, 1.30, 1.66, (0, 0, 0), 0),
    "DEF-thumb.03.R": ((0, 0, 0), 0.02, 0.26, 1.30, 1.66, (0, 0, 0), 0),
}


def ease(u):
    u = min(max(u, 0.0), 1.0)
    return u * u * u * (u * (6 * u - 15) + 10)


def swing(t):
    """-1..1, side to side; it grows from nothing and dies away."""
    if not SWING_FROM < t < SWING_TO:
        return 0.0
    u = (t - SWING_FROM) / (SWING_TO - SWING_FROM)
    return math.sin(2 * math.pi * SWINGS * u) * min(1.0, 4 * u, 4 * (1 - u))


def moved(name, stance, t):
    """The local rotation of a bone of MOVES at second t."""
    pose, a, b, c, d, amp, late = MOVES[name]
    s = swing(t - late)
    at = Euler([math.radians(p + k * s) for p, k in zip(pose, amp)], "XYZ").to_quaternion()
    if name.startswith(("DEF-spine", "DEF-neck", "DEF-head")):
        at = stance @ at                       # the body leans from where it stands; the arm goes to a place of its own
    return stance.slerp(at, ease((t - a) / (b - a)) * (1 - ease((t - c) / (d - c))))


def main():
    v = sys.argv[sys.argv.index("--") + 1:]
    a = dict(zip((x[2:] for x in v[::2]), v[1::2]))
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    bpy.context.scene.render.fps = FPS
    bpy.ops.import_scene.gltf(filepath=a["anims"])
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    for o in list(bpy.data.objects):
        if o.type == "MESH":
            bpy.data.objects.remove(o)
    ad = arm.animation_data or arm.animation_data_create()
    for tr in list(ad.nla_tracks):
        ad.nla_tracks.remove(tr)
    idle = next(x for x in bpy.data.actions if x.name.startswith("Idle_Loop"))
    ad.action = idle
    if idle.slots:
        ad.action_slot = idle.slots[0]
    bpy.context.scene.frame_set(round(idle.frame_range[0]))
    bpy.context.view_layer.update()
    stance = {pb.name: (pb.matrix_basis.to_quaternion(), pb.matrix_basis.to_translation()) for pb in arm.pose.bones}
    ad.action = None
    for x in list(bpy.data.actions):
        bpy.data.actions.remove(x)

    ad.action = bpy.data.actions.new("Wave")
    last = {}
    for f in range(round(LENGTH * FPS) + 1):
        for pb in arm.pose.bones:
            q, loc = stance[pb.name]
            pb.rotation_mode = "QUATERNION"
            r = moved(pb.name, q, f / FPS) if pb.name in MOVES else Quaternion(q)
            if pb.name in last and r.dot(last[pb.name]) < 0:
                r.negate()
            pb.rotation_quaternion = last[pb.name] = r
            pb.keyframe_insert("rotation_quaternion", frame=f)
            if pb.name == "DEF-hips":
                pb.location = loc
                pb.keyframe_insert("location", frame=f)
    bpy.context.scene.frame_start, bpy.context.scene.frame_end = 0, round(LENGTH * FPS)
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(filepath=a["out"], export_format="GLB", use_selection=True, export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=True,
                              export_optimize_animation_size=False, export_skins=False, export_def_bones=False, export_apply=False, export_yup=True)


main()
