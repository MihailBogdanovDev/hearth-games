"""Bonk Brawl clip retarget (docs/33 §9.1): Mixamo X Bot FBX (`mixamorig:*`, without skin, 30 fps) -> the shared 53-joint `DEF-*` rig, baked at 30 fps.

    node games/racer/tools/blender.js games/fight/tools/blender/retarget_fight.py --anims <racer anims.glb> --fbx <dir> --manifest <clips.json> --out <dir> [--strips <dir>]
    (normally: node games/fight/tools/build-anims.js)

Original code for this repo (the method follows the art workspace's spike/retarget.py + rt2.py, reduced to what the fight set needs): per bone, the world-space rotation delta
(pose * source-rest^-1) is applied to the target's rest orientation and the chain is rebuilt analytically; the hips translation is scaled by the thigh-height ratio, the
feet lift is matched and the body is clamped above the floor. Root mode `inplace` removes the linear start-to-end drift of the hips (xy), `start` keeps the travel
relative to the first frame (and reports it). One key per source frame (step 1, no resample). Finger bones are only keyed for clips with keepFingers.

Writes <out>/dense.glb (armature + every clip, dense, sampled; the JS side reduces and quantises) and <out>/meta.json:
  { "clips": { name: { "frames", "travel": [fwd, side], "impact": tick | null } }, "pairs": { name: { "mate", "dx", "dz", "dyaw" } }, "scale": s }
`impact` is the 0-based tick (30 Hz) of full horizontal extension of the striking limb from the hips. A pair offset is the mate's frame-0 hips in this clip's own frame
(glTF axes, Y up, the clip's hips at the origin facing +Z; dx along X, dz along Z), scaled to the target rig; dyaw = mate yaw - own yaw (radians about +Y, 0 = same facing).
With --strips, each pair also gets a 3-snapshot contact strip (front + top view of the two unmodified source clips) written to that folder.
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

FPS = 30
SIDES = ("L", "R")


def mixamo_map():
    m = {"hips": "mixamorig:Hips", "spine1": "mixamorig:Spine", "spine2": "mixamorig:Spine1", "spine3": "mixamorig:Spine2", "neck": "mixamorig:Neck", "head": "mixamorig:Head"}
    for s in SIDES:
        k = "Left" if s == "L" else "Right"
        for c, n in (("shoulder", "Shoulder"), ("uparm", "Arm"), ("forearm", "ForeArm"), ("hand", "Hand"), ("thigh", "UpLeg"), ("shin", "Leg"), ("foot", "Foot"), ("toe", "ToeBase")):
            m[c + s] = "mixamorig:%s%s" % (k, n)
        for f, fn in (("index", "Index"), ("middle", "Middle"), ("ring", "Ring"), ("pinky", "Pinky")):
            for i in (1, 2, 3):
                m["%s%d%s" % (f, i, s)] = "mixamorig:%sHand%s%d" % (k, fn, i)
        for i in (1, 2, 3):
            m["thumb%d%s" % (i, s)] = "mixamorig:%sHandThumb%d" % (k, i)
    return m


def target_map():
    m = {"hips": "DEF-hips", "spine1": "DEF-spine.001", "spine2": "DEF-spine.002", "spine3": "DEF-spine.003", "neck": "DEF-neck", "head": "DEF-head"}
    for s in SIDES:
        for c, n in (("shoulder", "shoulder"), ("uparm", "upper_arm"), ("forearm", "forearm"), ("hand", "hand"), ("thigh", "thigh"), ("shin", "shin"), ("foot", "foot"), ("toe", "toe")):
            m[c + s] = "DEF-%s.%s" % (n, s)
        for f in ("index", "middle", "ring", "pinky"):
            for i in (1, 2, 3):
                m["%s%d%s" % (f, i, s)] = "DEF-f_%s.0%d.%s" % (f, i, s)
        for i in (1, 2, 3):
            m["thumb%d%s" % (i, s)] = "DEF-thumb.0%d.%s" % (i, s)
    return m


MXM, TGT = mixamo_map(), target_map()
FINGERS = ("index", "middle", "ring", "pinky", "thumb")
RADII = {"hips": .15, "spine1": .14, "spine2": .15, "spine3": .15, "head": .12, "neck": .05, "thigh": .09, "shin": .06, "foot": .04, "toe": .025, "hand": .04, "forearm": .04, "uparm": .05}


def args():
    v = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    a = dict(zip((x[2:] for x in v[::2]), v[1::2]))
    for k in ("anims", "fbx", "manifest", "out"):
        if k not in a:
            raise SystemExit("usage: retarget_fight.py --anims <glb> --fbx <dir> --manifest <json> --out <dir> [--strips <dir>]")
    return a


def is_finger(c):
    return any(f in c for f in FINGERS)


def bone_order(arm):
    out, seen = [], set()

    def add(b):
        if b.name in seen:
            return
        if b.parent:
            add(b.parent)
        seen.add(b.name)
        out.append(b)
    for b in arm.data.bones:
        add(b)
    return out


def import_fbx(path):
    before, abefore = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=path)
    objs = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in objs if o.type == "ARMATURE")
    act = next(a for a in bpy.data.actions if a not in abefore)
    return arm, act, objs


def drop(objs, act=None):
    for o in objs:
        if o.name in bpy.data.objects:
            bpy.data.objects.remove(o)
    if act is not None and act.name in bpy.data.actions:
        bpy.data.actions.remove(act)


def load_target(path):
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
    return arm


def retarget(src, tgt, action, name, scale, root, frames=None, loop=False, keep_fingers=False, impact=None):
    """Bake `action` of `src` onto `tgt` as action `name` (keys at frames 0..n-1). Returns the meta dict."""
    sc = bpy.context.scene
    MW = src.matrix_world
    src.animation_data_create()
    src.animation_data.action = action
    f0, f1 = [int(round(x)) for x in action.frame_range]
    if frames:
        f0, f1 = f0 + frames[0], min(f1, f0 + frames[1])
    tgt.animation_data_create()
    new = bpy.data.actions.new(name)
    new.use_fake_user = True
    tgt.animation_data.action = new
    bones = bone_order(tgt)
    t_rest = {b.name: tgt.matrix_world @ b.matrix_local for b in bones}
    restrel = {b.name: (b.parent.matrix_local.inverted() @ b.matrix_local) if b.parent else b.matrix_local.copy() for b in bones}
    srest = {c: (MW @ src.data.bones[MXM[c]].matrix_local).to_quaternion() for c in MXM}
    shead0 = MW @ src.data.bones[MXM["hips"]].head_local

    def srcpts(c, tail):
        pb = src.pose.bones[MXM[c]]
        return MW @ (pb.matrix @ Vector((0, pb.bone.length, 0))) if tail else (MW @ pb.matrix).translation

    def src_lift():
        pts = []
        for s in SIDES:
            pts += [srcpts("foot" + s, False).z, srcpts("foot" + s, True).z, srcpts("toe" + s, True).z]
        return pts

    src.animation_data.action = None
    for pb in src.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
        pb.scale = (1, 1, 1)
    bpy.context.view_layer.update()
    rest_s = src_lift()
    src.animation_data.action = action

    def tpts_from(pm):
        out = []
        for s in SIDES:
            nf, nt = TGT["foot" + s], TGT["toe" + s]
            out += [pm[nf].translation.z, (pm[nf] @ Vector((0, tgt.data.bones[nf].length, 0))).z, (pm[nt] @ Vector((0, tgt.data.bones[nt].length, 0))).z]
        return out

    pm_rest = {}
    for b in bones:
        pm_rest[b.name] = (pm_rest[b.parent.name] if b.parent else Matrix.Identity(4)) @ restrel[b.name]
    rest_t = tpts_from(pm_rest)

    def hips_at(f):
        sc.frame_set(f)
        return (MW @ src.pose.bones[MXM["hips"]].matrix).translation.copy()

    pA, pB = hips_at(f0), hips_at(f1)
    if loop and f1 - f0 > 3:                       # a last frame that repeats the first closes the loop: drop it
        sc.frame_set(f0)
        qa = {c: (MW @ src.pose.bones[MXM[c]].matrix).to_quaternion() for c in ("hips", "thighL", "shinL", "uparmL", "head")}
        sc.frame_set(f1)
        d = max(qa[c].rotation_difference((MW @ src.pose.bones[MXM[c]].matrix).to_quaternion()).angle for c in qa)
        if d < 0.02:
            f1 -= 1
            pB = hips_at(f1 + 1)
    nout = f1 - f0 + 1
    keyed = [c for c in TGT if c in MXM and (keep_fingers or not is_finger(c))]
    prev = {}
    hips_path, eff = [], []
    limb = {"hand": ("hand", True), "foot": ("foot", True), "knee": ("shin", False), "elbow": ("forearm", False)}.get(impact)
    for i in range(nout):
        sc.frame_set(f0 + i)
        want = {}
        for c in keyed:
            Sp = (MW @ src.pose.bones[MXM[c]].matrix).to_quaternion()
            want[TGT[c]] = (Sp @ srest[c].inverted()) @ t_rest[TGT[c]].to_quaternion()
        hp = (MW @ src.pose.bones[MXM["hips"]].matrix).translation
        hd0 = hp - shead0
        if root == "start":
            hd0.x -= pA.x - shead0.x
            hd0.y -= pA.y - shead0.y
        else:
            q = pA.lerp(pB, i / max(1, nout - 1))
            hd0.x -= q.x - shead0.x
            hd0.y -= q.y - shead0.y
        hd0 = hd0 * scale
        lift_s = min(a - b for a, b in zip(src_lift(), rest_s)) * scale

        def solve(hd):
            pm, B_ = {}, {}
            for b in bones:
                P = pm[b.parent.name] if b.parent else Matrix.Identity(4)
                base = P @ restrel[b.name]
                if b.name in want:
                    if b.name == TGT["hips"]:
                        M = Matrix.Translation(t_rest[b.name].translation + hd) @ want[b.name].to_matrix().to_4x4()
                    else:
                        M = Matrix.Translation(base.translation) @ want[b.name].to_matrix().to_4x4()
                    B = base.inverted() @ M
                    B_[b.name] = B
                    pm[b.name] = base @ B
                else:
                    pm[b.name] = base
            return pm, B_

        hd = hd0.copy()
        pm, B_ = solve(hd)
        hd.z += lift_s - min(a - b for a, b in zip(tpts_from(pm), rest_t))
        pm, B_ = solve(hd)
        low = 1e9
        for c, r in RADII.items():
            for s_ in SIDES + ("",):
                n = TGT.get(c + s_)
                if not n:
                    continue
                bb = tgt.data.bones[n]
                for pt in (pm[n].translation, pm[n] @ Vector((0, bb.length, 0))):
                    low = min(low, pt.z - r)
        if low < 0:
            hd.z += -low
            pm, B_ = solve(hd)
        for n, B in B_.items():
            pb = tgt.pose.bones[n]
            q = B.to_quaternion()
            if n in prev and q.dot(prev[n]) < 0:
                q.negate()
            prev[n] = q.copy()
            pb.rotation_mode = "QUATERNION"
            pb.rotation_quaternion = q
            pb.keyframe_insert("rotation_quaternion", frame=i)
            if n == TGT["hips"]:
                pb.location = B.translation
                pb.keyframe_insert("location", frame=i)
        hips_path.append(pm[TGT["hips"]].translation.copy())
        if limb:
            for s in SIDES if limb[0] in ("hand", "foot", "forearm", "shin") else ("",):
                n = TGT[limb[0] + s]
                eff.append((i, s, pm[n] @ Vector((0, tgt.data.bones[n].length, 0)) if limb[1] else pm[n].translation.copy()))
    new.use_frame_range = True
    new.frame_start, new.frame_end = 0, nout - 1
    meta = {"frames": nout}
    d = (pB - pA) * scale
    if root == "start":
        meta["travel"] = [round(-d.y, 3), round(d.x, 3)]
    if limb:
        best = (-1.0, 0)
        for i, s, p in eff:
            if i > nout * 0.9:
                continue
            dist = math.hypot(p.x - hips_path[i].x, p.y - hips_path[i].y)
            if dist > best[0]:
                best = (dist, i)
        meta["impact"] = best[1]
    tgt.animation_data.action = None
    return meta


def yaw_and_pos(src, f):
    """Hips position and heading of a source rig at frame f, in glTF axes (Y up, forward +Z): (x, z, theta) with theta = atan2(fx, fz)."""
    bpy.context.scene.frame_set(f)
    MW = src.matrix_world
    hp = (MW @ src.pose.bones[MXM["hips"]].matrix).translation
    L = (MW @ src.pose.bones[MXM["thighL"]].matrix).translation
    R = (MW @ src.pose.bones[MXM["thighR"]].matrix).translation
    d = R - L
    fx, fy = -d.y, d.x                                 # up x (right - left): the heading in Blender axes (forward -y)
    return hp.x, -hp.y, math.atan2(fx, -fy)


def wrap(a):
    while a > math.pi:
        a -= 2 * math.pi
    while a < -math.pi:
        a += 2 * math.pi
    return a


def pair_offsets(a_path, b_path, scale):
    """Both FBX unmodified in one scene; frame-0 hips of each in the other's frame. Returns (A->B dict, B->A dict, (armA, armB, frames), objs)."""
    armA, actA, objsA = import_fbx(a_path)
    armB, actB, objsB = import_fbx(b_path)
    for arm, act in ((armA, actA), (armB, actB)):
        arm.animation_data_create()
        arm.animation_data.action = act
    fa, fb = int(round(actA.frame_range[0])), int(round(actB.frame_range[0]))
    ax, az, ath = yaw_and_pos(armA, fa)
    bx, bz, bth = yaw_and_pos(armB, fb)

    def rel(ox, oz, oth, mx, mz, mth):
        wx, wz = mx - ox, mz - oz
        c, s = math.cos(oth), math.sin(oth)
        return {"dx": round((wx * c - wz * s) * scale, 3), "dz": round((wx * s + wz * c) * scale, 3), "dyaw": round(wrap(mth - oth), 3)}
    return rel(ax, az, ath, bx, bz, bth), rel(bx, bz, bth, ax, az, ath), (armA, armB, actA, actB), objsA + objsB


def sample_pair(arm, f0, n):
    """Per frame: hips (x, z) in glTF axes, hips height, both wrists (x, y, z) in glTF axes."""
    hp, hh, hands = [], [], []
    for i in range(n):
        bpy.context.scene.frame_set(f0 + i)
        MW = arm.matrix_world
        h = (MW @ arm.pose.bones[MXM["hips"]].matrix).translation
        hp.append((h.x, -h.y))
        hh.append(h.z)
        hands.append([(w.x, w.z, -w.y) for w in ((MW @ arm.pose.bones[MXM["hand" + s]].matrix).translation for s in SIDES)])
    return np.array(hp), np.array(hh), np.array(hands)


def rot(a, v):
    """Rotate xz vectors v (..., 2) by the heading angle a so that a unit step along +z at heading a maps to +z: the inverse of a facing-a frame."""
    c, s = math.cos(a), math.sin(a)
    return np.stack([v[..., 0] * c - v[..., 1] * s, v[..., 0] * s + v[..., 1] * c], axis=-1)


def pair_fit(armA, armB, actA, actB, scale):
    """The offset (A's frame at frame 0: hips at the origin, facing +Z) that makes the two clips interlock, found by a grid search: the mate's frame-0 hips c = (dx, dz) and
    a turn psi of its whole clip about its frame-0 hips. Costs: hips never closer than 0.4 m, never farther than 1.3 m once the takedown has started (after 30 %),
    wrists of A pass within reach of B's hips, B faces A at frame 0 (heading difference near pi), and the two start apart (>= 0.9 m). Returns dx, dz, dyaw (total heading
    difference), the cost and the unrefined measure, all in target-rig metres."""
    fa, fb = int(round(actA.frame_range[0])), int(round(actB.frame_range[0]))
    n = min(int(round(actA.frame_range[1])) - fa, int(round(actB.frame_range[1])) - fb) + 1
    pa, ha, hands_a = sample_pair(armA, fa, n)
    pb, hb, _ = sample_pair(armB, fb, n)
    _, _, tha = yaw_and_pos(armA, fa)
    _, _, thb = yaw_and_pos(armB, fb)
    A = rot(tha, (pa - pa[0]) * scale)
    Bm = rot(tha, (pb - pb[0]) * scale)                     # B's motion in A's frame, before the turn psi and the shift
    hA = hands_a.copy()
    hA[..., [0, 2]] = rot(tha, (hands_a[..., [0, 2]] - pa[0]) * scale)
    hA[..., 1] *= scale
    psis = np.arange(-math.pi, math.pi, 0.1)
    cs = np.arange(-5.0, 5.0001, 0.1)
    cx, cz, ps = np.meshgrid(cs, cs, psis, indexing="ij")
    best = (1e18, None)
    late = np.arange(n) >= int(n * 0.3)
    for k in range(len(psis)):
        c, s_ = math.cos(psis[k]), math.sin(psis[k])
        bx = c * Bm[:, 0] - s_ * Bm[:, 1]
        bz = s_ * Bm[:, 0] + c * Bm[:, 1]
        X = cs[:, None, None] + bx[None, None, :]
        Z = cs[None, :, None] + bz[None, None, :]
        d = np.hypot(X - A[None, None, :, 0], Z - A[None, None, :, 1])
        cost = (np.maximum(0, 0.4 - d) ** 2).sum(-1) * 4 + (np.maximum(0, d - 1.3) ** 2 * late).sum(-1) * 2
        dh = np.min([np.sqrt((X - hA[None, None, :, h, 0]) ** 2 + (Z - hA[None, None, :, h, 2]) ** 2 + (hb[None, None, :] * scale - hA[None, None, :, h, 1]) ** 2) for h in range(2)], axis=0)
        cost = cost + dh.min(-1) ** 2 * 20
        d0 = d[:, :, 0]
        cost = cost + np.maximum(0, 0.9 - d0) ** 2 * 10
        face = wrap(thb - tha + psis[k] - math.pi)
        cost = cost + face * face * 3
        i = np.unravel_index(np.argmin(cost), cost.shape)
        if cost[i] < best[0]:
            best = (float(cost[i]), (float(cs[i[0]]), float(cs[i[1]]), float(wrap(thb - tha + psis[k])), float(psis[k])))
    return {"dx": round(best[1][0], 2), "dz": round(best[1][1], 2), "dyaw": round(best[1][2], 2)}, best[1][3], best[0]


def stick(name, arm, frame, tf, dx, dy, color):
    """A curve object of the posed bones of `arm` at `frame` (bone head -> tail) through the world transform `tf`, shifted by (dx, dy)."""
    bpy.context.scene.frame_set(frame)
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = 0.02
    for pb in arm.pose.bones:
        h = tf(arm.matrix_world @ pb.head)
        t = tf(arm.matrix_world @ pb.tail)
        sp = cu.splines.new("POLY")
        sp.points.add(1)
        sp.points[0].co = (h.x + dx, h.y + dy, h.z, 1)
        sp.points[1].co = (t.x + dx, t.y + dy, t.z, 1)
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = color
    cu.materials.append(mat)
    ob = bpy.data.objects.new(name, cu)
    bpy.context.collection.objects.link(ob)
    return ob


def frame_tf(arm, f0, tha, scale, psi=0.0, c=(0.0, 0.0)):
    """World (Blender) point -> the A-local frame (glTF axes: hips of the rig's frame-0 at the origin, heading +Z), turned by psi and moved by c, back in Blender axes."""
    bpy.context.scene.frame_set(f0)
    h = (arm.matrix_world @ arm.pose.bones[MXM["hips"]].matrix).translation
    p0 = np.array([h.x, -h.y])

    def tf(v):
        l = rot(tha, (np.array([v.x, -v.y]) - p0) * scale)
        l = rot(psi, l) + np.array(c)
        return Vector((l[0], -l[1], v.z * scale))
    return tf


def render_strip(out_png_base, armA, armB, actA, actB, tfA, tfB):
    """Three snapshots (start, 30 %, 60 % of the clip) of both rigs side by side, front and top view."""
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.display.shading.light = "FLAT"
    sc.display.shading.color_type = "MATERIAL"
    sc.render.resolution_x, sc.render.resolution_y = 1800, 600
    sc.render.film_transparent = False
    w = bpy.data.worlds.new("w")
    w.color = (0.93, 0.93, 0.9)
    sc.world = w
    a0, a1 = [int(round(x)) for x in actA.frame_range]
    n = a1 - a0
    frames = [0, int(n * 0.3), int(n * 0.6)]
    objs = []
    for k, off in enumerate(frames):
        bpy.context.scene.frame_set(a0 + off)
        pa = tfA(armA.matrix_world @ armA.pose.bones[MXM["hips"]].matrix.translation)
        pb_ = tfB(armB.matrix_world @ armB.pose.bones[MXM["hips"]].matrix.translation)
        cx, cy = (pa.x + pb_.x) / 2, (pa.y + pb_.y) / 2
        sx = k * 3.4 - cx
        objs.append(stick("A%d" % k, armA, a0 + off, tfA, sx, -cy, (0.85, 0.25, 0.15, 1)))
        objs.append(stick("B%d" % k, armB, a0 + off, tfB, sx, -cy, (0.15, 0.35, 0.85, 1)))
    cam = bpy.data.cameras.new("c")
    co = bpy.data.objects.new("c", cam)
    bpy.context.collection.objects.link(co)
    sc.camera = co
    cam.type = "ORTHO"
    cam.ortho_scale = 10.2
    for tag, loc, rot_ in (("front", (3.4, -8, 0.9), (math.pi / 2, 0, 0)), ("top", (3.4, 0, 8), (0, 0, 0))):
        co.location, co.rotation_euler = loc, rot_
        sc.render.filepath = "%s_%s.png" % (out_png_base, tag)
        bpy.ops.render.render(write_still=True)
    for o in objs:
        bpy.data.objects.remove(o)
    bpy.data.objects.remove(co)


def main():
    a = args()
    clips = json.load(open(a["manifest"]))
    os.makedirs(a["out"], exist_ok=True)
    sc = bpy.context.scene
    sc.render.fps = FPS
    for o in list(bpy.data.objects):                # the factory scene's cube, camera and light
        bpy.data.objects.remove(o)
    tgt = load_target(a["anims"])
    pairs, meta = {}, {}
    # target / source scale: thigh height ratio (the first clip's rig is enough, every Mixamo X Bot is the same size)
    probe, pact, pobjs = import_fbx(os.path.join(a["fbx"], clips[0]["name"] + ".fbx"))
    scale = (tgt.matrix_world @ tgt.data.bones["DEF-thigh.L"].head_local).z / (probe.matrix_world @ probe.data.bones["mixamorig:LeftUpLeg"].head_local).z
    drop(pobjs, pact)
    done = set()
    for c in clips:
        if c.get("pair") and c["name"] not in done:
            n1, n2 = c["name"], c["pair"]
            o1, o2, rigs, objs = pair_offsets(os.path.join(a["fbx"], n1 + ".fbx"), os.path.join(a["fbx"], n2 + ".fbx"), scale)
            fit, psi, cost = pair_fit(rigs[0], rigs[1], rigs[2], rigs[3], scale)
            fit_b = {"dx": fit["dx"], "dz": fit["dz"], "dyaw": fit["dyaw"]}
            pairs[n1] = dict(mate=n2, **o1)
            pairs[n2] = dict(mate=n1, **o2)
            c, sn = math.cos(fit["dyaw"]), math.sin(fit["dyaw"])      # A seen from B: translate by -c, then into B's frame (heading dyaw)
            pairs[n1]["fit"] = fit_b
            pairs[n2]["fit"] = {"dx": round(-fit["dx"] * c + fit["dz"] * sn, 2), "dz": round(-fit["dx"] * sn - fit["dz"] * c, 2), "dyaw": round(wrap(-fit["dyaw"]), 2)}
            print("PAIR", n1, n2, o1, o2, "fit", fit_b, "psi", round(psi, 2), "cost", round(cost, 3), flush=True)
            if a.get("strips"):
                os.makedirs(a["strips"], exist_ok=True)
                base = os.path.join(a["strips"], "%s__%s" % (n1, n2))
                fa = int(round(rigs[2].frame_range[0]))
                fb = int(round(rigs[3].frame_range[0]))
                _, _, tha = yaw_and_pos(rigs[0], fa)
                ident = frame_tf(rigs[0], fa, tha, scale)
                render_strip(base + "_raw", rigs[0], rigs[1], rigs[2], rigs[3], ident, frame_tf(rigs[1], fb, tha, scale))
                render_strip(base + "_fit", rigs[0], rigs[1], rigs[2], rigs[3], ident, frame_tf(rigs[1], fb, tha, scale, psi, (fit["dx"], fit["dz"])))
            drop(objs)
            for act in rigs[2:]:
                bpy.data.actions.remove(act)
            done.update((n1, n2))
    for c in clips:
        arm, act, objs = import_fbx(os.path.join(a["fbx"], c["name"] + ".fbx"))
        m = retarget(arm, tgt, act, c["name"], scale, c["root"], frames=c.get("trim"), loop=bool(c.get("loop")), keep_fingers=bool(c.get("keepFingers")), impact=c.get("impact"))
        meta[c["name"]] = m
        drop(objs, act)
        print("CLIP", c["name"], m, flush=True)
    ad = tgt.animation_data
    for act in [x for x in bpy.data.actions]:      # one NLA track per action so the exporter writes each (ACTIONS mode)
        tr = ad.nla_tracks.new()
        tr.name = act.name
        tr.strips.new(act.name, 0, act)
    ad.action = None
    bpy.ops.object.select_all(action="DESELECT")
    tgt.select_set(True)
    bpy.context.view_layer.objects.active = tgt
    bpy.ops.export_scene.gltf(filepath=os.path.join(a["out"], "dense.glb"), export_format="GLB", use_selection=True, export_animations=True, export_animation_mode="ACTIONS",
                              export_force_sampling=True, export_optimize_animation_size=False, export_skins=False, export_def_bones=False, export_apply=False, export_yup=True)
    with open(os.path.join(a["out"], "meta.json"), "w") as f:
        json.dump({"clips": meta, "pairs": pairs, "scale": scale}, f, indent=1, sort_keys=True)
    print("RETARGET_OK", len(meta), flush=True)


main()
