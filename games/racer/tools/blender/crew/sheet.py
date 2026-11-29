"""Workbench contact sheet of a crew skin (docs/32 §3): flat vertex colour, no Cycles, one Workbench render per cell. Needs bpy. Run through the runner from the drive root:

    node games/racer/tools/blender.js games/racer/tools/blender/crew/sheet.py --skin <skin.glb> --poses <anims.glb> --frames MX_Tackle_Stand:0.5,MX_Header:0.3
                                    --out <sheet.png> [--compare <other.glb>] [--size 360x480] [--head 1] [--flat 1] [--framesonly 1] [--yaw 40,0] [--lineup a.glb,b.glb,...]
                                    --anims <celebrate.glb> --clip CEL_riot --frames 0.1,0.3,0.5,0.7      (clip frames from an animation-only GLB, as celebrate.glb: no skin, so Blender imports it as empties; the clip is read from its JSON)

Row 1: the skin in its bind pose from the front, side, three-quarter and back (the kart tail hidden). Then one cell per `--frames` entry: `<clip>:<t>` poses the skin with
that clip of the poses GLB at t in 0..1 (fraction of the clip), seen three-quarter. `--compare` adds the same cells for a second skin underneath. The sheet is the
look check of a build. `--head 1`: head close-ups instead (bind pose, front, side, three-quarter, other three-quarter; frames ignored).  (the GPU is the owner's: Workbench only, one Blender at a time).
"""
import math
import os
import struct
import sys
import tempfile
import zlib

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def args():
    a = dict(skin=None, poses=None, frames="", out=None, compare=None, size="360x480", head="0", framesonly="0", lineup="", anims=None, clip=None, yaw="40", flat="0")
    v = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    for i in range(0, len(v), 2):
        a[v[i][2:]] = v[i + 1]
    if a["anims"] and not a["poses"]:
        a["poses"] = a["anims"]
    if a["lineup"] and not a["skin"]:
        a["skin"] = a["lineup"].split(",")[0]
    if not a["skin"] or not a["out"]:
        raise SystemExit("usage: sheet.py --skin <glb> --out <png> [--poses <anims.glb> --frames clip:t,...] [--compare <glb>] [--size WxH]")
    return a


def write_png(path, arr):
    """arr (H, W, 3) float 0..1, row 0 at the top."""
    a = (np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8)
    h, w, _ = a.shape
    raw = b"".join(b"\x00" + a[y].tobytes() for y in range(h))
    ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw, 6)) + ch(b"IEND", b""))


def setup(W, H):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_WORKBENCH"
    sc.render.resolution_x, sc.render.resolution_y = W, H
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "Standard"
    sh = sc.display.shading
    sh.light = "STUDIO"
    sh.color_type = "VERTEX"
    sh.show_shadows = False
    sh.show_cavity = False
    sh.show_object_outline = False
    w = bpy.data.worlds.new("w")
    w.color = (0.30, 0.32, 0.36)
    sc.world = w
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = "ORTHO"
    return sc, cam


def rig_scale(path):
    """The Blender-space (x, y, z up) form of the glTF scale of the node `Rig` ((1, 1, 1) when absent): Dart carries (1.12, 1.12, 0.8)."""
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    from crew.rig import read_glb_json
    n = next((x for x in read_glb_json(path)["nodes"] if x.get("name") == "Rig"), {})
    s = n.get("scale", (1.0, 1.0, 1.0))
    return (float(s[0]), float(s[2]), float(s[1]))


FLAT = [False]


def load(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    sq = rig_scale(path)
    arm = next(o for o in new if o.type == "ARMATURE")
    if sq != (1.0, 1.0, 1.0):   # the importer divides the mesh by the armature scale and keeps the scale on the armature, which conjugates every pose by it (a shear); the engine poses the unscaled model and squashes the result: undo both
        arm.scale = (1.0, 1.0, 1.0)
        for o in new:
            if o.type == "MESH" and o.parent == arm:
                o.scale = sq
    if FLAT[0]:                  # --flat 1: face normals, to tell a crack or a fold in the mesh from a shading artefact
        for o in new:
            if o.type == "MESH":
                o.data.polygons.foreach_set("use_smooth", [False] * len(o.data.polygons))
                o.data.update()
    return new, arm, sq


def squashed_copies(objs, sq):
    """The engine applies the `Rig` scale AFTER skinning (the Armature modifier of Blender cancels it, so the import shows the unsquashed model): static copies of the
    evaluated (posed) meshes, scaled by it. The sheet shows what the player sees."""
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in objs:
        if o.type != "MESH" or o.hide_render:
            continue
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
        me.transform(o.matrix_world)
        c = bpy.data.objects.new("sq_" + o.name, me)
        bpy.context.scene.collection.objects.link(c)
        c.scale = sq
        out.append(c)
    return out


def bbox(objs, zmin=None):
    dg = bpy.context.evaluated_depsgraph_get()
    lo, hi = np.full(3, 1e9), np.full(3, -1e9)
    for o in objs:
        if o.type != "MESH" or o.hide_render:
            continue
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        M = o.matrix_world
        co = np.array([(M @ v.co)[:] for v in me.vertices]).reshape(-1, 3)
        ev.to_mesh_clear()
        if zmin is not None:
            co = co[(co[:, 2] > zmin) & (np.abs(co[:, 0]) < 0.3)]
        if len(co):
            lo, hi = np.minimum(lo, co.min(0)), np.maximum(hi, co.max(0))
    return lo, hi


def _qmat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


class JsonClip:
    """One animation of an animation-only GLB (no skin: Blender would import empties), read from its JSON: node-local rotation / translation tracks per bone, sampled by linear
    interpolation. `apply` turns them into pose-bone basis values of the skin's armature: the glTF delta from the node rest, conjugated into the bone's own rest frame (the
    importer's node-to-bone rotation, from the skin's rest pose), so a sheet shows what the game will play."""

    def __init__(self, glb, name):
        import json as _json
        with open(glb, "rb") as f:
            b = f.read()
        jl = struct.unpack_from("<I", b, 12)[0]
        j = _json.loads(b[20:20 + jl].decode("utf-8"))
        bin0 = 28 + jl
        an = next((x for x in j["animations"] if x["name"] == name), None)
        assert an is not None, "clip %s not in %s (it has %s)" % (name, glb, [x["name"] for x in j["animations"]])
        self.name = name
        self.tracks = {}
        for c in an["channels"]:
            s = an["samplers"][c["sampler"]]
            t, v = (self._acc(j, b, bin0, s[k]) for k in ("input", "output"))
            self.tracks[(j["nodes"][c["target"]["node"]]["name"], c["target"]["path"])] = (t, v)
        self.length = max(t[-1] for t, _ in self.tracks.values())

    @staticmethod
    def _acc(j, b, bin0, i):
        a = j["accessors"][i]
        bv = j["bufferViews"][a["bufferView"]]
        n = {"SCALAR": 1, "VEC3": 3, "VEC4": 4}[a["type"]]
        off = bin0 + bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        v = np.frombuffer(b, dtype="<f4", count=a["count"] * n, offset=off).reshape(a["count"], n).astype(float)
        return v[:, 0] if n == 1 else v

    def at(self, bone, path, t):
        t_, v = self.tracks[(bone, path)]
        i = int(np.clip(np.searchsorted(t_, t, side="right") - 1, 0, len(t_) - 2))
        u = float(np.clip((t - t_[i]) / max(t_[i + 1] - t_[i], 1e-9), 0, 1))
        if path == "translation":
            return v[i] * (1 - u) + v[i + 1] * u
        a, c = v[i], v[i + 1]
        if a @ c < 0:
            c = -c
        q = a * (1 - u) + c * u
        return q / np.linalg.norm(q)


def skin_frames(skin, arm):
    """{bone: (node rest rotation (3,3), node rest translation (3,), Cn (3,3): the bone's rest axes in the node's axes)} from the skin's glTF rest pose and the imported armature."""
    from crew.rig import read_glb_json
    j = read_glb_json(skin)
    nodes = j["nodes"]
    parent = {c: i for i, n in enumerate(nodes) for c in n.get("children", ())}
    cache = {}

    def world(i):
        if i not in cache:
            r = _qmat(nodes[i].get("rotation", (0, 0, 0, 1)))
            cache[i] = r if i not in parent else world(parent[i]) @ r
        return cache[i]

    S = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], float)
    out = {}
    M = np.array(arm.matrix_world.to_3x3())
    for i in j["skins"][0]["joints"]:
        n = nodes[i]
        bone = arm.data.bones.get(n["name"])
        if bone is None:
            continue
        Rb = M @ np.array(bone.matrix_local.to_3x3())
        u, _s, vt = np.linalg.svd(Rb)                    # the nearest rotation (the armature may carry a squash)
        Rb = u @ vt
        out[n["name"]] = (_qmat(n.get("rotation", (0, 0, 0, 1))), np.array(n.get("translation", (0, 0, 0)), float), np.linalg.inv(world(i)) @ np.linalg.inv(S) @ Rb)
    return out


def pose_json(sc, arm, clip, t, frames):
    """Pose the skin's armature with `clip` at fraction t of its length (see JsonClip)."""
    s = t * clip.length
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
    for (bone, path) in clip.tracks:
        if bone not in frames or bone not in arm.pose.bones:
            continue
        rest, rest_t, Cn = frames[bone]
        if path == "rotation":
            d = rest.T @ _qmat(clip.at(bone, "rotation", s))
            arm.pose.bones[bone].rotation_quaternion = Matrix((Cn.T @ d @ Cn).tolist()).to_quaternion()
        elif path == "translation":
            tr = clip.at(bone, "translation", s)
            arm.pose.bones[bone].location = Vector((Cn.T @ rest.T @ (tr - rest_t)).tolist())
    bpy.context.view_layer.update()


_FRAMES = {}


def pose(sc, arm, act, t):
    if isinstance(act, JsonClip):
        return pose_json(sc, arm, act, t, _FRAMES[arm.name])
    arm.animation_data_create()
    arm.animation_data.action = act
    try:
        if act.slots:
            arm.animation_data.action_slot = act.slots[0]
    except Exception as e:  # noqa: BLE001
        print("action slot:", e)
    f0, f1 = act.frame_range
    f = f0 + (f1 - f0) * t
    sc.frame_set(int(math.floor(f)), subframe=f - math.floor(f))
    bpy.context.view_layer.update()


def shot(sc, cam, objs, yaw, path, zmin=None, sq=(1.0, 1.0, 1.0), fixed=None):
    if sq != (1.0, 1.0, 1.0):
        copies = squashed_copies(objs, sq)
        hidden = [o for o in objs if o.type == "MESH" and not o.hide_render]
        for o in hidden:
            o.hide_render = True
        try:
            return shot_raw(sc, cam, copies, yaw, path, None if zmin is None else zmin * sq[2], fixed)
        finally:
            for o in hidden:
                o.hide_render = False
            for c in copies:
                me = c.data
                bpy.data.objects.remove(c)
                bpy.data.meshes.remove(me)
    return shot_raw(sc, cam, objs, yaw, path, zmin, fixed)


def shot_raw(sc, cam, objs, yaw, path, zmin=None, fixed=None):
    lo, hi = bbox(objs, zmin)
    c = (lo + hi) / 2
    W, H = sc.render.resolution_x, sc.render.resolution_y
    cam.data.sensor_fit = "HORIZONTAL"
    cam.data.ortho_scale = max((hi - lo)[0] * 1.12, (hi - lo)[2] * 1.12 * W / H, 0.5)
    if fixed:                                         # a lineup: one scale and one ground line for every skin
        cam.data.ortho_scale = fixed[0]
        c[2] = fixed[1]
    yr = math.radians(yaw)
    cam.location = Vector((c[0] + math.sin(yr) * 8, c[1] - math.cos(yr) * 8, c[2]))
    cam.rotation_euler = (Vector(c) - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(path)
    im.colorspace_settings.name = "Non-Color"
    a = np.empty(sc.render.resolution_x * sc.render.resolution_y * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(sc.render.resolution_y, sc.render.resolution_x, 4)[::-1, :, :3]


def cells(skin, frames, poses_acts, sc, cam, tmp, head=False, framesonly=False, yaw=40.0):
    objs, arm, sq = load(skin)
    for o in objs:
        if o.type == "MESH" and o.name not in ("body", "tail"):               # the kart tail, and the bone-shape helper (Icosphere) the importer adds
            o.hide_render = True
    if any(isinstance(x, JsonClip) for x in poses_acts.values()):
        _FRAMES[arm.name] = skin_frames(skin, arm)
    row = []
    for view in ((0, 90, 40, -40) if head else (() if framesonly else (0, 90, 40, 180))):
        row.append(shot(sc, cam, objs, view, tmp, 1.58 if head else None, sq))
    for clip, t in ([] if head else frames):
        pose(sc, arm, poses_acts[clip], t)
        row.append(shot(sc, cam, objs, yaw, tmp, None, sq))
    for o in objs:
        bpy.data.objects.remove(o)
    return row


def lineup(paths, sc, cam, tmp, yaw=40, scale=2.5, zc=1.1):
    """One cell per skin at the same scale and ground line (player-visible size: a Rig scale is applied), three-quarter view."""
    row = []
    for p in paths:
        objs, arm, sq = load(p)
        for o in objs:
            if o.type == "MESH" and o.name not in ("body", "tail"):
                o.hide_render = True
        row.append(shot(sc, cam, objs, yaw, tmp, None, sq, (scale, zc)))
        for o in objs:
            bpy.data.objects.remove(o)
    return row


def _has_skin(path):
    from crew.rig import read_glb_json
    return bool(read_glb_json(path).get("skins"))


def main():
    a = args()
    FLAT[0] = a["flat"] == "1"
    W, H = (int(x) for x in a["size"].split("x"))
    sc, cam = setup(W, H)
    frames = [((f.split(":")[0], float(f.split(":")[1])) if ":" in f else (a["clip"], float(f))) for f in a["frames"].split(",") if f]
    acts = {}
    if frames:
        assert a["poses"], "--frames needs --poses (or --anims)"
        if a["anims"] and not _has_skin(a["anims"]):
            acts = {c: JsonClip(a["anims"], c) for c in {c for c, _ in frames}}
        else:
            objs, parm, _sq = load(a["poses"])
            for o in objs:
                o.hide_render = True
                o.hide_viewport = True
            acts = {x.name: x for x in bpy.data.actions}
        missing = [c for c, _ in frames if c not in acts]
        assert not missing, "clips not in %s: %s (it has %s)" % (a["poses"], missing, sorted(acts))
    tmp = os.path.join(tempfile.gettempdir(), "hearth-crew-sheet.png")
    if a["lineup"]:
        write_png(a["out"], np.concatenate(lineup(a["lineup"].split(","), sc, cam, tmp), 1))
        print("SHEET", a["out"], flush=True)
        return
    hd = a["head"] == "1"
    rows = [np.concatenate(cells(a["skin"], frames, acts, sc, cam, tmp, hd, a["framesonly"] == "1", y), 1) for y in (float(v) for v in a["yaw"].split(","))]   # one row per --yaw (default 40: three-quarter)
    if a["compare"]:
        rows.append(np.concatenate(cells(a["compare"], frames, acts, sc, cam, tmp, hd, a["framesonly"] == "1"), 1))
    sheet = np.concatenate(rows, 0)
    write_png(a["out"], sheet)
    print("SHEET", a["out"], sheet.shape[1], "x", sheet.shape[0], flush=True)


main()
