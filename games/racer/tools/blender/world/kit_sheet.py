"""Kit contact sheet and self-check of the Hilltop Fair prop kit (docs/31 §3, Task 5). Needs bpy.

    node games/racer/tools/blender.js games/racer/tools/blender/world/kit_sheet.py --check
    node games/racer/tools/blender.js games/racer/tools/blender/world/kit_sheet.py [out.png]      (default: hearth-art/racer/renders/fair_kit.png)

`--check` builds the kit and raises with the list of everything wrong, or prints `KIT_OK <n> protos`:
  every proto has one material; triangles <= its cap; min z in [-sink - 0.01, 0.02]; every declared part >= 0.13 m in its smallest dimension; foliage wind = 0
  at z <= trunk top with max wind >= 0.5; no face pure red #E03131 or white #F4F1E8 except on `chevron`; smooth foliage meshes carry custom split normals;
  far LODs have <= 45 % of their full proto's triangles; the landmarks keep the sizes the layout checks use (windmill hub 24 m / blade 11 m / base r 4.0,
  boathouse 8 x 6 x 4.5 m, gantry span).
The sheet (2400 x 1500, grey plane, sun at track_gen's sun_vector(): 30 deg elevation, azimuth -39 deg) stacks three renders: trees (full and far), the small
kit, the landmarks.
"""
import math
import os
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from world import emit, kit                                 # noqa: E402
from world.common import hexlin                             # noqa: E402

#: triangle caps (decisions.md "Kit and caps")
CAPS = dict(tree_oak=150, tree_oak_far=60, tree_pine=140, tree_pine_far=50, tree_blossom=150, tree_blossom_far=60, tree_poplar=110, tree_poplar_far=40,
            bush_a=60, bush_b=70, rock_boulder=80, rock_cluster=110, tuft=6, tuft_flower_y=14, tuft_flower_p=14, hay_bale=24, chevron=30, sight_post=24,
            fence_panel=24, tyre_stack=40)
RED, WHITE = hexlin("#E03131"), hexlin("#F4F1E8")
MIN_PART = 0.13
OUT = os.path.join(os.environ.get("HEARTH_ART") or (r"D:\Projects\hearth-art\racer" if os.name == "nt" else os.path.expanduser("~/hearth-art/racer")), "renders", "fair_kit.png")   # build-tracks.js artDir


def _hits(C, col):
    return int((np.abs(np.asarray(C).reshape(-1, 3) - col).max(axis=1) < 2e-3).sum())


def _canopy_floor(V, T, axis):
    """Lowest z at which the vertical line through `axis` (x, y) meets a canopy triangle (1e9 if it misses): the canopy's underside over the trunk."""
    P = V[T]
    d = axis[None, :] - P[:, 0, :2]
    e1, e2 = P[:, 1, :2] - P[:, 0, :2], P[:, 2, :2] - P[:, 0, :2]
    det = e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]
    ok = np.abs(det) > 1e-12
    det = np.where(ok, det, 1.0)
    u = (d[:, 0] * e2[:, 1] - d[:, 1] * e2[:, 0]) / det
    v = (e1[:, 0] * d[:, 1] - e1[:, 1] * d[:, 0]) / det
    hit = ok & (u >= -1e-9) & (v >= -1e-9) & (u + v <= 1 + 1e-9)
    z = P[:, 0, 2] + u * (P[:, 1, 2] - P[:, 0, 2]) + v * (P[:, 2, 2] - P[:, 0, 2])
    return float(z[hit].min()) if hit.any() else 1e9


def check_protos(protos, bad):
    for name in CAPS:
        if name not in protos:
            bad.append("%s: missing" % name)
    for name, p in protos.items():
        if name not in CAPS:
            bad.append("%s: not in the kit list" % name)
        T, V = np.asarray(p["T"]), np.asarray(p["V"])
        n = len(T)
        if p["mat"] not in ("world_vc", "world_vc_foliage"):
            bad.append("%s: material %r" % (name, p["mat"]))
        if bool(p["foliage"]) != (p["mat"] == "world_vc_foliage"):
            bad.append("%s: foliage flag and material disagree" % name)
        if name in CAPS and n > CAPS[name]:
            bad.append("%s: %d triangles > cap %d" % (name, n, CAPS[name]))
        if not (np.isfinite(V).all() and T.min() >= 0 and T.max() < len(V)):
            bad.append("%s: bad vertex / index data" % name)
            continue
        if np.asarray(p["C"]).shape != (n, 3, 3) or np.asarray(p["B"]).shape != (n, 3, 4):
            bad.append("%s: C / B shapes %s %s" % (name, np.asarray(p["C"]).shape, np.asarray(p["B"]).shape))
            continue
        zmin = float(V[:, 2].min())
        if not -p["sink"] - 0.01 <= zmin <= 0.02:
            bad.append("%s: min z %.3f not in [%.2f, 0.02]" % (name, zmin, -p["sink"] - 0.01))
        ext = V.max(axis=0) - V.min(axis=0)                                 # measured: the whole proto is at least 0.13 m thick every way
        if ext.min() < MIN_PART:
            bad.append("%s: bounding box %s has a side under %.2f m" % (name, np.round(ext, 3), MIN_PART))
        tags = np.asarray(p["tags"])
        if (tags == 1).any():                                               # trunk: measured top, joined into the canopy
            tv = np.unique(T[tags == 1])
            top = float(V[tv, 2].max())
            if abs(top - p["trunk_top"]) > 1e-3:
                bad.append("%s: declared trunk top %.3f, geometry %.3f" % (name, p["trunk_top"], top))
            ring = V[tv][V[tv][:, 2] > top - 1e-6]
            axis = ring[:, :2].mean(axis=0)
            width = float(np.ptp(ring[:, 0]))
            if width < MIN_PART:
                bad.append("%s: trunk top is %.3f m wide" % (name, width))
            low = _canopy_floor(V, T[tags == 0], axis)
            if top < low + 0.2:
                bad.append("%s: trunk top %.2f is not 0.2 m into the canopy (lowest canopy z over the trunk %.2f)" % (name, top, low))
        for part, dim in p["dims"]:
            if dim < MIN_PART:
                bad.append("%s: part %s is %.3f m thick (< %.2f)" % (name, part, dim, MIN_PART))
        if p["foliage"]:
            wind = np.asarray(p["B"])[..., 2]
            Z = V[T][..., 2]
            low = wind[Z <= p["trunk_top"] + 1e-6]
            if low.size and low.max() > 1e-6:
                bad.append("%s: wind %.3f at z <= trunk top %.2f" % (name, low.max(), p["trunk_top"]))
            if wind.max() < 0.5:
                bad.append("%s: max wind %.2f < 0.5" % (name, wind.max()))
        elif np.asarray(p["B"])[..., 2].max() > 0:
            bad.append("%s: wind on a non-foliage proto" % name)
        if name != "chevron":
            for label, col in (("red", RED), ("white", WHITE)):
                k = _hits(p["C"], col)
                if k:
                    bad.append("%s: %d corners are pure %s" % (name, k, label))
        if p.get("lod_of"):
            full = protos.get(p["lod_of"])
            if full is None or n > 0.45 * len(full["T"]):
                bad.append("%s: %d triangles is more than 45%% of %s (%s)" % (name, n, p["lod_of"], None if full is None else len(full["T"])))
    mats = emit.world_materials(None)
    for name, p in protos.items():
        if p.get("smooth") and p["foliage"]:
            me = emit.proto_mesh(p, mats)
            if not me.has_custom_normals:
                bad.append("%s: canopy has no custom split normals" % name)


LANDMARK_NAMES = ("gantry", "windmill", "ferris_wheel", "water_tower", "grandstand", "barn", "boathouse", "balloon_0", "balloon_1", "balloon_2")


def landmark_parts(name):
    if name.startswith("balloon"):
        return kit.landmark("balloon", idx=int(name[-1]))
    return kit.landmark(name)


def check_landmarks(bad):
    for name in LANDMARK_NAMES:
        parts = landmark_parts(name)
        if not parts:
            bad.append("landmark %s: no parts" % name)
            continue
        for p in parts:
            V, T = np.asarray(p["V"]), np.asarray(p["T"])
            if not (np.isfinite(V).all() and len(T) and T.min() >= 0 and T.max() < len(V)):
                bad.append("landmark %s/%s: bad data" % (name, p["name"]))
                continue
            if p["mat"] != "world_vc":
                bad.append("landmark %s/%s: material %s" % (name, p["name"], p["mat"]))
            if _hits(p["C"], RED) or _hits(p["C"], WHITE):
                bad.append("landmark %s/%s: pure red or white" % (name, p["name"]))
            if np.asarray(p["C"]).shape != (len(T), 3, 3) or np.asarray(p["B"]).shape != (len(T), 3, 4):
                bad.append("landmark %s/%s: C / B shapes" % (name, p["name"]))
        V = np.concatenate([p["V"] for p in parts])
        lo, hi = V.min(axis=0), V.max(axis=0)
        d = hi - lo
        if name == "windmill":
            body = [p for p in parts if p["name"] == "landmark_windmill"]
            sails = [p for p in parts if p["name"] == "windmill_sails"]
            if len(body) != 1 or len(sails) != 1 or "pivot" not in sails[0]:
                bad.append("windmill: needs `landmark_windmill` and one `windmill_sails` part with a pivot")
                continue
            piv = np.asarray(sails[0]["pivot"], dtype=float)
            Vb = body[0]["V"]
            rb = float(np.hypot(Vb[Vb[:, 2] < 0.2][:, 0], Vb[Vb[:, 2] < 0.2][:, 1]).max())
            if abs(piv[2] - 24.0) > 0.01:
                bad.append("windmill: hub at %.2f m, need 24" % piv[2])
            blade = float(np.linalg.norm(sails[0]["V"] - piv, axis=1).max())
            if not 10.95 <= blade <= 11.0 + 1e-3:
                bad.append("windmill: blade %.3f m, need 11" % blade)
            if abs(rb - 4.0) > 0.02 or float(np.hypot(Vb[:, 0], Vb[:, 1]).max()) > 4.02:
                bad.append("windmill: base radius %.3f (max %.3f), need 4.0" % (rb, float(np.hypot(Vb[:, 0], Vb[:, 1]).max())))
        if name == "boathouse" and np.abs(d - np.array([8.0, 6.0, 4.5])).max() > 0.02:
            bad.append("boathouse: size %s, need 8 x 6 x 4.5" % np.round(d, 3))
        if name == "gantry" and abs(d[0] - 20.0) > 0.01:
            bad.append("gantry: default span %.2f" % d[0])
        if name == "water_tower" and abs(hi[2] - 18.0) > 0.05:
            bad.append("water_tower: top %.2f, need 18" % hi[2])
        if name == "grandstand" and (abs(d[0] - 60.0) > 0.05 or abs(hi[2] - 9.0) > 0.05):
            bad.append("grandstand: size %s, need 60 wide, 9 tall" % np.round(d, 2))
        if name == "barn" and np.abs(d - np.array([14.0, 9.0, 9.0])).max() > 0.6:
            bad.append("barn: size %s, need 14 x 9 x 9" % np.round(d, 2))
        if name == "ferris_wheel" and (abs(d[2] - 35.0) > 1.5 or abs(d[0] - 32.0) > 2.5):
            bad.append("ferris_wheel: size %s, need a 32 m wheel on a 19 m axle" % np.round(d, 2))


def check():
    bad = []
    protos = kit.build_kit(7)
    check_protos(protos, bad)
    check_landmarks(bad)
    if bad:
        raise RuntimeError("kit self-check failed:\n  " + "\n  ".join(bad))
    print("KIT_OK %d protos" % len(protos))
    for k, p in protos.items():
        print("  %-14s %4d tris (cap %d)" % (k, len(p["T"]), CAPS[k]))
    return protos


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if "--check" in args:
        check()
        return
    protos = check()
    render_sheet(protos, args[0] if args else OUT)


SUN_ELEV, SUN_AZ = 30.0, -39.0          # track_gen.sun_vector()


def _scene(w, h):
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    sc = bpy.context.scene
    for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "BLENDER_WORKBENCH"):
        try:
            sc.render.engine = eng
            break
        except TypeError:
            continue
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "Standard"
    wd = bpy.data.worlds.new("sheet_world") if sc.world is None else sc.world
    sc.world = wd
    wd.use_nodes = True
    bg = wd.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.62, 0.72, 0.86, 1.0)
    bg.inputs["Strength"].default_value = 0.9
    return sc


def _sun(sc):
    el, az = math.radians(SUN_ELEV), math.radians(SUN_AZ)
    d = np.array([math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)])
    lamp = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    lamp.data.energy, lamp.data.angle = 3.2, math.radians(1.5)
    from mathutils import Vector
    lamp.rotation_euler = Vector((-d[0], -d[1], -d[2])).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(lamp)


def _camera(sc, cx, cz, width, pitch=74.0):
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.type, cam.data.ortho_scale = "ORTHO", width
    cam.data.clip_start, cam.data.clip_end = 0.1, 2000.0
    p = math.radians(pitch)
    cam.rotation_euler = (p, 0.0, 0.0)
    dist = 400.0
    cam.location = (cx, -dist * math.sin(p), cz + dist * math.cos(p))
    sc.collection.objects.link(cam)
    sc.camera = cam


def _ground(sc, width, y0=-60.0):
    gm = bpy.data.materials.new("sheet_grey")
    gm.diffuse_color = (0.30, 0.30, 0.30, 1.0)
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.30, 0.30, 0.30, 1.0)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 1.0
    me = bpy.data.meshes.new("sheet_plane")
    me.from_pydata([(-2000, y0, 0), (2000, y0, 0), (2000, 300, 0), (-2000, 300, 0)], [], [(0, 1, 2), (0, 2, 3)])
    me.materials.append(gm)
    sc.collection.objects.link(bpy.data.objects.new("sheet_plane", me))


def _band(path, w, h, items, cx, width, mats):
    """Render `items` ([(Part-like dict, x, y, z)]) on a grey plane."""
    sc = _scene(w, h)
    _ground(sc, width)
    _sun(sc)
    for k, (p, x, y, z) in enumerate(items):
        me = emit.mesh_data("sheet_%d" % k, np.asarray(p["V"]) + [x, y, z], p["T"], p["C"], p["B"], mats[p["mat"]], smooth=bool(np.any(p.get("smooth", False))),
                            normals=p.get("N"))
        sc.collection.objects.link(bpy.data.objects.new("sheet_%d" % k, me))
    _camera(sc, cx, 0.0 + (width * h / w) * 0.40, width)
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)


def render_sheet(protos, out):
    """Three bands (trees 2400 x 540, small kit 2400 x 360, landmarks 2400 x 600) stacked into one 2400 x 1500 PNG."""
    mats = {n: bpy.data.materials.get(n) or emit.world_materials(None)[n] for n in ("world_vc", "world_vc_foliage")}
    tmp = os.path.dirname(out)
    os.makedirs(tmp, exist_ok=True)
    W = 2400
    trees = ["tree_oak", "tree_pine", "tree_blossom", "tree_poplar", "tree_oak_far", "tree_pine_far", "tree_blossom_far", "tree_poplar_far"]
    items = [(protos[n], -21.0 + 6.0 * k, 0.0, 0.0) for k, n in enumerate(trees)]
    _band(os.path.join(tmp, "_kit_trees.png"), W, 540, items, 0.0, 52.0, mats)
    small = ["bush_a", "bush_b", "rock_boulder", "rock_cluster", "tuft", "tuft_flower_y", "tuft_flower_p", "hay_bale", "chevron", "sight_post", "fence_panel", "tyre_stack"]
    xs = [-17.0 + 3.2 * k for k in range(len(small))]
    items = [(protos[n], x + (-1.0 if n == "fence_panel" else 0.0), 0.0, 0.0) for n, x in zip(small, xs)]
    _band(os.path.join(tmp, "_kit_small.png"), W, 360, items, 1.0, 43.0, mats)
    items, x = [], -92.0
    for name, kw, half in (("windmill", {}, 6), ("ferris_wheel", {}, 18), ("water_tower", {}, 5), ("grandstand", {}, 31), ("barn", {}, 8), ("boathouse", {}, 5),
                           ("gantry", {}, 11), ("balloon", dict(idx=0), 6), ("balloon", dict(idx=1), 6), ("balloon", dict(idx=2), 6)):
        x += half + 3.0
        z = 12.0 if name == "balloon" else 0.0
        for p in kit.landmark(name, **kw):
            items.append((p, x, 0.0, z))
        x += half
    items = [(dict(p, smooth=False), px, py, pz) for p, px, py, pz in items]
    _band(os.path.join(tmp, "_kit_landmarks.png"), W, 600, items, (-92.0 + x) / 2, (x + 92.0) + 12.0, mats)
    bands = []
    for n in ("_kit_landmarks.png", "_kit_small.png", "_kit_trees.png"):
        im = bpy.data.images.load(os.path.join(tmp, n))
        a = np.empty(im.size[0] * im.size[1] * 4, dtype=np.float32)
        im.pixels.foreach_get(a)
        bands.append(a.reshape(im.size[1], im.size[0], 4))
    sheet = np.concatenate(bands, axis=0)
    assert sheet.shape[:2] == (1500, W), sheet.shape
    img = bpy.data.images.new("fair_kit", W, 1500, alpha=False)
    img.pixels.foreach_set(sheet.reshape(-1))
    img.filepath_raw, img.file_format = out, "PNG"
    img.save()
    for n in ("_kit_landmarks.png", "_kit_small.png", "_kit_trees.png"):
        os.remove(os.path.join(tmp, n))
    print("sheet:", out)


if __name__ == "__main__":
    main()
