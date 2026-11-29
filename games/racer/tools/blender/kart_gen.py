"""Sofa Speedway kart generator (docs/29 §9). Blender 4.2+/5.0, no add-ons, headless:

    node games/racer/tools/blender.js games/racer/tools/blender/kart_gen.py [-- --style street --render PATH --no-render]

Builds the "street" kart (concept board style A): open go-kart, low deck, side pods, sculpted nose, angled seat with a
back, small rear engine + exhaust, bumpers, steering column + wheel, four wheels with rims (rear wider). Everything is
primitives with 2-segment bevels, flat shaded except the tyres. Material slots are named `paint`, `trim`, `glow`,
`tyre`, `rim` (the game recolours paint/glow per player). Empties: seat, wheel_FL/FR/RL/RR (wheel meshes are their
children), exhaust, underglow.

Blender space: +X is the kart's left, the nose points to -Y, Z is up. glTF export (Y up) maps that to +Z forward.
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

# ---------------------------------------------------------------- parameters
COLOURS = {  # sRGB hex; the game recolours paint and glow per player
    "paint": "#E5512F",
    "trim": "#1F2438",
    "glow": "#46E3E8",
    "tyre": "#151515",
    "rim": "#9AA0AA",
}

STYLES = {
    "street": dict(
        wheelbase=1.35,        # axle to axle, m
        front_bias=0.52,       # share of the wheelbase ahead of the origin
        track_front=1.04,      # wheel centre to wheel centre
        track_rear=1.12,
        wheel_r_front=0.26, wheel_w_front=0.20,
        wheel_r_rear=0.30, wheel_w_rear=0.30,
        pod_size=(0.26, 0.76, 0.38),   # side pod w, l, h
        pod_x=0.40, pod_y=-0.03, pod_z=0.20,
        nose_length=0.75, nose_tip_y=-1.0, nose_w=0.62, nose_tip_w=0.34, nose_h=0.22,
        seat_angle=18.0,       # seat back lean, degrees
        seat_y=0.32,
        bevel=0.035,
    ),
}


# ---------------------------------------------------------------- helpers
def srgb(hexstr):
    h = hexstr.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    lin = [(v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c]
    return (lin[0], lin[1], lin[2], 1.0)


def make_material(name, hexstr, rough=0.6, metal=0.0, emit=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb(hexstr)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emit:
        bsdf.inputs["Emission Color"].default_value = srgb(hexstr)
        bsdf.inputs["Emission Strength"].default_value = emit
    mat.diffuse_color = srgb(hexstr)
    return mat


MAT_ORDER = ["paint", "trim", "glow", "tyre", "rim"]
MAT_INDEX = {n: i for i, n in enumerate(MAT_ORDER)}


def xform(bm, verts, loc=(0, 0, 0), rot=None, off=(0, 0, 0)):
    """Move `verts`: translate by off, rotate by the 3x3/4x4 `rot` about the origin, then translate by loc."""
    if any(off):
        bmesh.ops.translate(bm, verts=verts, vec=Vector(off))
    if rot is not None:
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=rot, verts=verts)
    bmesh.ops.translate(bm, verts=verts, vec=Vector(loc))


def finish(bm, verts, mat, bevel, segs=2, smooth=False):
    faces = {f for v in verts for f in v.link_faces}
    for f in faces:
        f.material_index = MAT_INDEX[mat]
        f.smooth = smooth
    return faces


def bevel_part(bm, verts, width, segs=2, mat=None, smooth=False):
    """Bevel every edge of the part; the new bevel faces get the part's material (bmesh defaults them to slot 0)."""
    if width <= 0:
        return
    edges = list({e for v in verts for e in v.link_edges})
    res = bmesh.ops.bevel(bm, geom=edges, offset=width, offset_type="OFFSET", segments=segs, profile=0.5, affect="EDGES")
    for f in res["faces"]:
        f.material_index = MAT_INDEX[mat]
        f.smooth = smooth


def add_box(bm, size, loc, mat, bevel=0.03, rot=None, off=(0, 0, 0), taper=None, smooth=False, segs=2):
    """A bevelled box. `taper=(sx, sz)` shrinks the front (-Y) end so the part reads as a wedge."""
    verts = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    for v in verts:
        v.co.x *= size[0]; v.co.y *= size[1]; v.co.z *= size[2]
    if taper:
        zmin = -size[2] / 2
        for v in verts:
            if v.co.y < 0:
                v.co.x *= taper[0]
                v.co.z = zmin + (v.co.z - zmin) * taper[1]
    xform(bm, verts, loc, rot, off)
    width = min(bevel, 0.4 * min(size))
    finish(bm, verts, mat, width, smooth=smooth)
    bevel_part(bm, verts, width, segs, mat, smooth)
    return verts


def add_cyl(bm, r, depth, loc, mat, axis="Z", segs=12, bevel=0.0, r2=None, smooth=False, bseg=2):
    """Cylinder/cone along `axis` (X, Y or Z), centred on loc."""
    verts = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r if r2 is None else r2, depth=depth)["verts"]
    if isinstance(axis, Vector):
        rot = Vector((0, 0, 1)).rotation_difference(axis.normalized()).to_matrix()
    else:
        rot = {"Z": None, "X": Matrix.Rotation(math.pi / 2, 3, "Y"), "Y": Matrix.Rotation(math.pi / 2, 3, "X")}[axis]
    xform(bm, verts, loc, rot)
    finish(bm, verts, mat, bevel, smooth=smooth)
    bevel_part(bm, verts, bevel, bseg, mat, smooth)
    return verts


def add_rod(bm, a, b, r, mat, segs=8):
    a, b = Vector(a), Vector(b)
    d = b - a
    verts = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r, depth=d.length)["verts"]
    rot = Vector((0, 0, 1)).rotation_difference(d.normalized()).to_matrix()
    xform(bm, verts, (a + b) / 2, rot)
    finish(bm, verts, mat, 0)
    return verts


def add_torus(bm, major, minor, loc, axis, mat, nmaj=14, nmin=5):
    verts = []
    ring = []
    for i in range(nmaj):
        a = 2 * math.pi * i / nmaj
        row = []
        for j in range(nmin):
            b = 2 * math.pi * j / nmin
            rr = major + minor * math.cos(b)
            row.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), minor * math.sin(b))))
        ring.append(row)
        verts += row
    faces = []
    for i in range(nmaj):
        for j in range(nmin):
            faces.append(bm.faces.new((ring[i][j], ring[(i + 1) % nmaj][j], ring[(i + 1) % nmaj][(j + 1) % nmin], ring[i][(j + 1) % nmin])))
    rot = Vector((0, 0, 1)).rotation_difference(Vector(axis).normalized()).to_matrix()
    xform(bm, verts, loc, rot)
    for f in faces:
        f.material_index = MAT_INDEX[mat]
        f.smooth = True
    return verts


def new_object(name, bm, mats, parent=None, loc=(0, 0, 0)):
    me = bpy.data.meshes.new(name)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if parent is not None:
        ob.parent = parent
    ob.location = loc
    return ob


def new_empty(name, loc, size=0.1, kind="PLAIN_AXES", parent=None):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = kind
    e.empty_display_size = size
    e.location = loc
    bpy.context.scene.collection.objects.link(e)
    if parent is not None:
        e.parent = parent
    return e


# ---------------------------------------------------------------- the kart
def build(style, P):
    mats = [
        make_material("paint", COLOURS["paint"], rough=0.38),
        make_material("trim", COLOURS["trim"], rough=0.65),
        make_material("glow", COLOURS["glow"], rough=0.4, emit=4.0),
        make_material("tyre", COLOURS["tyre"], rough=0.92),
        make_material("rim", COLOURS["rim"], rough=0.4, metal=0.75),
    ]
    B = P["bevel"]
    bm = bmesh.new()

    fy = -P["wheelbase"] * P["front_bias"]          # front axle y (nose is -Y)
    ry = P["wheelbase"] * (1 - P["front_bias"])     # rear axle y
    px, py, pz = P["pod_x"], P["pod_y"], P["pod_z"]
    pw, pl, ph = P["pod_size"]

    # chassis deck (dark), floor of the kart
    add_box(bm, (0.80, 1.70, 0.08), (0, 0.05, 0.18), "trim", bevel=B)
    # sculpted nose: a low wedge tapering to the tip
    nose_back = P["nose_tip_y"] + P["nose_length"]
    add_box(bm, (P["nose_w"], P["nose_length"], P["nose_h"]), (0, (P["nose_tip_y"] + nose_back) / 2, 0.31), "paint",
            bevel=0.05, taper=(P["nose_tip_w"] / P["nose_w"], 0.7))
    # nose intake slot + front bumper
    add_box(bm, (0.20, 0.03, 0.05), (0, P["nose_tip_y"] - 0.003, 0.30), "trim", bevel=0.008, segs=1)
    add_box(bm, (0.86, 0.08, 0.10), (0, P["nose_tip_y"] - 0.06, 0.26), "trim", bevel=0.03)
    # side pods (paint) with a glow strip down each outer face and a dark intake at the front
    for s in (1, -1):
        add_box(bm, (pw, pl, ph), (s * px, py, pz + ph / 2), "paint", bevel=B + 0.01, taper=(0.75, 0.8))
        add_box(bm, (0.02, pl * 0.78, 0.05), (s * (px + pw / 2 + 0.002), py + 0.05, pz + ph * 0.55), "glow", bevel=0.0)
        add_box(bm, (pw * 0.7, 0.04, ph * 0.4), (s * px, py - pl / 2 - 0.005, pz + ph * 0.5), "trim", bevel=0.01, segs=1)

    # seat: pan + angled back + headrest
    sy = P["seat_y"]
    lean = Matrix.Rotation(-math.radians(P["seat_angle"]), 3, "X")
    add_box(bm, (0.42, 0.34, 0.07), (0, sy, 0.265), "trim", bevel=0.025)
    add_box(bm, (0.44, 0.08, 0.50), (0, sy + 0.17, 0.28), "trim", bevel=0.03, rot=lean, off=(0, 0, 0.25))
    add_box(bm, (0.30, 0.07, 0.15), (0, sy + 0.17, 0.28), "paint", bevel=0.025, rot=lean, off=(0, 0.002, 0.57))
    # seat bolsters
    for s in (1, -1):
        add_box(bm, (0.05, 0.30, 0.10), (s * 0.235, sy, 0.31), "paint", bevel=0.02, segs=1)

    # rear engine, cap, air filter, exhaust, rear bumper, light bar
    ey = 0.88
    add_box(bm, (0.34, 0.34, 0.28), (0, ey, 0.36), "trim", bevel=0.03)
    add_box(bm, (0.30, 0.28, 0.07), (0, ey, 0.535), "paint", bevel=0.025, segs=1)
    add_cyl(bm, 0.06, 0.09, (0.0, ey - 0.02, 0.62), "rim", segs=8, bevel=0.0)
    add_rod(bm, (0.12, ey + 0.1, 0.40), (0.12, 1.07, 0.40), 0.035, "trim", segs=8)
    add_cyl(bm, 0.045, 0.03, (0.12, 1.09, 0.40), "rim", axis="Y", segs=8)
    add_box(bm, (0.80, 0.08, 0.10), (0, 1.06, 0.24), "trim", bevel=0.03)
    add_box(bm, (0.64, 0.02, 0.04), (0, 1.104, 0.245), "glow", bevel=0.0)
    # spoiler on two posts
    for s in (1, -1):
        add_box(bm, (0.04, 0.05, 0.14), (s * 0.20, 0.99, 0.57), "trim", bevel=0.01, segs=1)
    add_box(bm, (0.76, 0.17, 0.035), (0, 1.0, 0.655), "paint", bevel=0.012, rot=Matrix.Rotation(math.radians(-6), 3, "X"), segs=1)

    # steering column + wheel
    a, b = Vector((0, -0.50, 0.29)), Vector((0, -0.25, 0.60))
    add_rod(bm, a, b, 0.025, "trim", segs=8)
    d = (b - a).normalized()
    add_torus(bm, 0.13, 0.022, b + d * 0.02, d, "trim")
    add_cyl(bm, 0.045, 0.05, b + d * 0.02, "trim", axis=d, segs=8)

    body = new_object("kart_body", bm, mats)

    # wheels: empties at the axle, mesh child so the game can steer/spin the empty
    def wheel(name, side, y, r, w, tr):
        e = new_empty(name, (side * tr / 2, y, r), size=0.12)
        wbm = bmesh.new()
        add_cyl(wbm, r, w, (0, 0, 0), "tyre", axis="X", segs=16, bevel=min(0.045, w * 0.25), smooth=True, bseg=1)
        add_cyl(wbm, r * 0.62, w + 0.012, (0, 0, 0), "rim", axis="X", segs=10)
        add_cyl(wbm, r * 0.26, w + 0.05, (0, 0, 0), "rim", axis="X", segs=8)
        for f in wbm.faces:
            f.smooth = f.material_index == MAT_INDEX["tyre"]
        new_object(name + "_mesh", wbm, mats, parent=e)
        return e

    wheel("wheel_FL", 1, fy, P["wheel_r_front"], P["wheel_w_front"], P["track_front"])
    wheel("wheel_FR", -1, fy, P["wheel_r_front"], P["wheel_w_front"], P["track_front"])
    wheel("wheel_RL", 1, ry, P["wheel_r_rear"], P["wheel_w_rear"], P["track_rear"])
    wheel("wheel_RR", -1, ry, P["wheel_r_rear"], P["wheel_w_rear"], P["track_rear"])

    # driver / fx anchors
    new_empty("seat", (0, sy, 0.35), size=0.15, kind="ARROWS")
    new_empty("exhaust", (0.12, 1.12, 0.40), size=0.08)
    new_empty("underglow", (0, 0.0, 0.10), size=0.2, kind="CUBE")
    return body


def tris(name):
    return sum(len(p.vertices) - 2 for p in bpy.data.objects[name].data.polygons)


def tri_count():
    n = 0
    for ob in bpy.data.objects:
        if ob.type == "MESH":
            n += sum(len(p.vertices) - 2 for p in ob.data.polygons)
    return n


# ---------------------------------------------------------------- preview render
def render_preview(path):
    scene = bpy.context.scene
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except TypeError:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = scene.render.resolution_y = 1024
    scene.render.resolution_percentage = 100
    scene.render.filepath = path
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"
    try:
        scene.eevee.taa_render_samples = 64
    except AttributeError:
        pass

    world = bpy.data.worlds.new("backdrop")
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = srgb("#0A1030")
    bg.inputs["Strength"].default_value = 1.0
    scene.world = world

    # floor
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, radius=7.0, segments=48)
    floor_mat = make_material("floor", "#10183F", rough=0.85)
    floor = new_object("floor", bm, [floor_mat])
    floor.location = (0, 0, -0.001)

    target = Vector((0, 0, 0.32))

    def aim(ob, loc):
        ob.location = loc
        ob.rotation_euler = (target - Vector(loc)).to_track_quat("-Z", "Y").to_euler()

    cam_data = bpy.data.cameras.new("cam")
    cam_data.lens = 58
    cam = bpy.data.objects.new("cam", cam_data)
    scene.collection.objects.link(cam)
    aim(cam, (3.5, -4.0, 1.75))
    scene.camera = cam

    def area(name, loc, energy, colour, size):
        data = bpy.data.lights.new(name, "AREA")
        data.energy = energy
        data.size = size
        data.color = colour[:3]
        ob = bpy.data.objects.new(name, data)
        scene.collection.objects.link(ob)
        aim(ob, loc)

    area("key", (3.0, -3.0, 4.0), 700, (1.0, 0.95, 0.88), 3.0)
    area("fill", (-4.5, -2.0, 1.8), 250, (0.55, 0.65, 1.0), 4.0)
    area("rim", (-2.5, 4.5, 2.6), 250, (0.4, 0.95, 1.0), 2.5)

    bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------- main
def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    here = os.path.dirname(os.path.abspath(__file__))
    out_dir = os.path.normpath(os.path.join(here, "..", "..", "assets", "karts"))
    style = "street"
    glb = None
    art = os.environ.get("HEARTH_ART") or (r"D:\Projects\hearth-art\racer" if os.name == "nt" else os.path.expanduser("~/hearth-art/racer"))   # build-tracks.js artDir
    render = os.path.join(art, "renders", "kart_street.png")
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--style":
            style = argv[i + 1]; i += 1
        elif a == "--out":
            glb = argv[i + 1]; i += 1
        elif a == "--render":
            render = argv[i + 1]; i += 1
        elif a == "--no-render":
            render = None
        i += 1
    glb = glb or os.path.join(out_dir, "kart_%s.glb" % style)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    build(style, STYLES[style])
    print("kart_gen: %s triangles=%d (body %d, one wheel %d)" % (style, tri_count(), tris("kart_body"), tris("wheel_FL_mesh")))

    os.makedirs(os.path.dirname(glb), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=glb, export_format="GLB", export_yup=True, export_apply=True, export_materials="EXPORT",
        export_draco_mesh_compression_enable=False, export_cameras=False, export_lights=False,
    )
    print("kart_gen: wrote %s (%d bytes)" % (glb, os.path.getsize(glb)))

    if render:
        os.makedirs(os.path.dirname(render), exist_ok=True)
        render_preview(render)
        print("kart_gen: preview %s" % render)


main()
