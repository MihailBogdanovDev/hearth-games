"""Sofa Speedway lobby thumbnail (docs/29 §9). Blender 4.2+/5.0, headless; original art only:

    node games/racer/tools/blender.js games/racer/tools/blender/thumb_gen.py -- [--glb PATH] [--out PATH] [--seed N]

The generated street kart (assets/karts/kart_street.glb) on a wet neon road at night: pink / aqua edge tubes, amber
dashes, a block of towers with lit windows, a neon gantry, a glossy asphalt sheen. 640x400 like the other lobby thumbs.
"""
import math
import os
import random
import sys

import bpy
from mathutils import Vector


def srgb(hexstr):
    h = hexstr.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    lin = [(v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c]
    return (lin[0], lin[1], lin[2], 1.0)


def material(name, hexstr, rough=0.5, metal=0.0, emit=0.0, emit_hex=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    b = mat.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = srgb(hexstr)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = srgb(emit_hex or hexstr)
        b.inputs["Emission Strength"].default_value = emit
    return mat


def box(name, loc, size, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = size
    ob.data.materials.append(mat)
    return ob


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    glb = os.path.normpath("games/racer/assets/karts/kart_street.glb")
    out = os.path.normpath("games/racer/assets/thumb.png")
    seed = 7
    i = 0
    while i < len(argv):
        if argv[i] == "--glb":
            glb = argv[i + 1]; i += 1
        elif argv[i] == "--out":
            out = argv[i + 1]; i += 1
        elif argv[i] == "--seed":
            seed = int(argv[i + 1]); i += 1
        i += 1
    rng = random.Random(seed)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except TypeError:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = 640, 400, 100
    scene.render.filepath = out
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"
    try:
        scene.eevee.taa_render_samples = 96
    except AttributeError:
        pass

    world = bpy.data.worlds.new("night")
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = srgb("#0A1738")
    bg.inputs["Strength"].default_value = 0.9
    scene.world = world

    # --- the kart: nose toward -Y in Blender space, so a camera on -Y sees its front
    bpy.ops.import_scene.gltf(filepath=glb)
    for ob in list(bpy.context.scene.objects):
        if ob.type == "MESH":
            for slot in ob.material_slots:
                n = slot.material.name.split(".")[0] if slot.material else ""
                if n == "paint":
                    slot.material.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = srgb("#FF7A1F")
    for ob in bpy.context.scene.objects:
        if ob.parent is None and ob.type in {"EMPTY", "MESH"} and ob.name not in {"floor"}:
            ob.rotation_euler[2] += math.radians(-24)  # a three-quarter pose on the road

    # --- the road: wet asphalt running along Y, kerb tubes and dashes
    asphalt = material("asphalt", "#141C3A", rough=0.16, metal=0.0)
    box("road", (0, 20, -0.05), (7.0, 120.0, 0.1), asphalt)
    pink = material("neon_pink", "#FF3D8B", emit=9.0)
    aqua = material("neon_aqua", "#46E3E8", emit=9.0)
    amber = material("neon_amber", "#FFB43B", emit=7.0)
    box("edge_l", (-3.6, 20, 0.08), (0.18, 120.0, 0.16), pink)
    box("edge_r", (3.6, 20, 0.08), (0.18, 120.0, 0.16), aqua)
    for k in range(-1, 14):
        box("dash%d" % k, (0.0, -4.0 + k * 3.2, 0.005), (0.14, 1.5, 0.01), amber)
    box("verge_l", (-9.5, 20, -0.12), (11.0, 120.0, 0.2), material("verge", "#0A1030", rough=0.9))
    box("verge_r", (9.5, 20, -0.12), (11.0, 120.0, 0.2), material("verge2", "#0A1030", rough=0.9))

    # --- towers along both sides, getting taller away from the camera; lit windows are small emissive boxes
    wall = material("tower", "#0B1433", rough=0.7)
    warm = [material("win_a", "#FFC46B", emit=4.0), material("win_b", "#9EE8F0", emit=3.0), material("win_c", "#FF8FB8", emit=3.0)]
    for side in (-1, 1):
        y = 3.0
        while y < 80:
            h = rng.uniform(6, 16) + y * 0.14
            w, d = rng.uniform(3.5, 5.5), rng.uniform(3.0, 5.0)
            cx = side * (8.0 + w / 2 + rng.uniform(0, 1.5))
            box("tower", (cx, y, h / 2), (w, d, h), wall)
            face = cx - side * w / 2  # the wall that looks at the road
            cols, rows = max(2, int(d / 0.9)), max(3, int(h / 1.1))
            for r in range(rows):
                for c in range(cols):
                    if rng.random() < 0.45:
                        box("win", (face - side * 0.01, y - d / 2 + (c + 0.5) * d / cols, 0.7 + r * h / rows),
                            (0.04, 0.4, 0.5), rng.choice(warm))
            y += rng.uniform(4.5, 7.0)

    # --- a synthwave sun low on the horizon, striped
    sun = material("sun", "#FF3D8B", emit=3.5, emit_hex="#FF5A7A")
    bpy.ops.mesh.primitive_circle_add(vertices=64, radius=10.0, fill_type="NGON", location=(-4, 95, 11), rotation=(math.pi / 2, 0, 0))
    bpy.context.active_object.data.materials.append(sun)
    for k in range(5):
        box("sun_cut%d" % k, (-4, 94.5, 4.0 + k * 1.6), (24.0, 0.3, 0.2 + k * 0.14), material("cut%d" % k, "#0A1738", rough=1.0))

    # --- a neon gantry over the road in the distance
    box("gantry_l", (-3.9, 22, 3.0), (0.3, 0.3, 6.0), material("steel", "#1F2438", rough=0.4))
    box("gantry_r", (3.9, 22, 3.0), (0.3, 0.3, 6.0), material("steel2", "#1F2438", rough=0.4))
    box("gantry_top", (0, 22, 6.2), (8.2, 0.5, 0.8), pink)
    box("gantry_bar", (0, 21.7, 5.4), (8.0, 0.1, 0.18), aqua)

    # --- camera: low, wide, rolled a touch for speed
    cam_data = bpy.data.cameras.new("cam")
    cam_data.lens = 34
    cam = bpy.data.objects.new("cam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = (2.2, -4.4, 0.85)
    target = Vector((0.0, 0.0, 0.55))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.rotation_euler[1] = math.radians(4.0)  # roll
    scene.camera = cam

    def area(name, loc, energy, colour, size):
        data = bpy.data.lights.new(name, "AREA")
        data.energy, data.size, data.color = energy, size, colour[:3]
        ob = bpy.data.objects.new(name, data)
        scene.collection.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = (Vector((0, 0, 0.4)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()

    area("key", (2.5, -3.0, 3.5), 520, (1.0, 0.9, 0.85), 3.0)
    area("pink", (-5.5, 1.5, 2.5), 200, (1.0, 0.25, 0.55), 3.0)
    area("aqua", (5.0, 3.0, 2.0), 380, (0.27, 0.89, 0.91), 3.0)
    glow = bpy.data.lights.new("underglow", "POINT")
    glow.energy, glow.color, glow.shadow_soft_size = 60, (0.27, 0.89, 0.91), 0.4
    g = bpy.data.objects.new("underglow", glow)
    scene.collection.objects.link(g)
    g.location = (0.0, 0.0, 0.12)

    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    bpy.ops.render.render(write_still=True)
    print("thumb_gen: wrote %s" % out)


if __name__ == "__main__":
    main()
