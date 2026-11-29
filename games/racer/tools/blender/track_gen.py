"""Sofa Speedway track generator (docs/29 §9, research §2). Blender 4.2+/5.x, headless:

    node games/racer/tools/blender.js games/racer/tools/blender/track_gen.py \
        <track.json> <packsDir> <out.glb> [--preview base.png] [--atlas 2048] [--samples 48] [--seed N] [--fast]

(`node games/racer/tools/build-tracks.js` runs it for both tracks.)

Reads `tools/out/<id>.track.json` (exported from the JS track definition) and builds the whole circuit: road ribbon,
markings, kerbs, barriers, tunnel, ramps, boost pads, start gantry, item-box / light anchors and the dressing
(`downtown` | `boardwalk` | none) from Kenney CC0 props (packs dir = `HEARTH_ART`).

SMOOTH SURFACES (research §2.1): the 2 m physics samples are re-sampled (periodic Catmull-Rom for x, y; monotone cubic for z
and bank, so nothing overshoots) to <= 0.5 m rows and <= 2 deg of heading per row. The road passes through every physics
sample, so the drawn road IS the driven road to a few cm. Road and ground are welded and smooth-shaded for the bake.

EDGE STACK (§2.2): asphalt out to the barrier line (+ the barrier foot), white edge line + centre dashes painted in the
runtime road texture (day) or emissive strips (night), 1 m red/white kerbs ONLY on corner apexes (inside) and exits
(outside), sand run-off outside fast corners where there is room, and one barrier type per role as shared-mesh node
instances (`inst_<kind>_<n>`; screen/track3d.js merges them into InstancedMeshes): Racing Kit railDouble on outer corners,
barrierWall elsewhere. The barrier's road-facing face is exactly the sim wall line (`wallOffset` in the track JSON).

BAKED LIGHTING (runtime contract for screen/track3d.js)
  * TWO atlases, each <= 2048 px (JPEG in the GLB), denoised with Blender's OIDN compositor node, >= 16 px dilation:
    - `baked` (UV channel 0): world (structures, ground; at night also buildings, props): albedo x lighting, exported as the *emissive*
      texture of a black material (the runtime swaps it for an unlit MeshBasicMaterial; do not add a lightMap on top).
    - `baked_road_lm` (UV channel 1 = lightmap, channel 0 = (u across 0..1, v = s / paint_v)): the road's LIGHTING ONLY
      (no albedo), stored x lm_scale. The runtime multiplies it by a painted asphalt texture (edge lines, dashes, grain,
      anisotropic) built from the `track_meta` extras. A road material named `baked_road` is the legacy combined atlas.
  * Look: `day` = golden hour (sun ~30 deg, warm key #FFE2B0, sky fill #8FD3FF), `night` = moon + lamps + neon + windows.
    Chosen by the track JSON `look` (default: `time`).
  * By day the buildings and props are NOT baked (small islands streaked): vertex-coloured `world_lit` material, lit by the runtime hemisphere + sun.
  * Everything else is unbaked: emissive neon, window_*, lamp_head, markings, kerbs, boost pads, sea, barrier instances.

Named nodes (screen/track3d.js hides props*/dressing*/buildings*/scenery*/tunnel* in the minimap and reads at most
4 `light_*` empties, so the first four are spread around the lap): `road` (mesh, extras: half, paint_v, lm_scale),
`markings`, `kerbs`, `neon`, `dressing_windows`, `scenery_sea`, `boost_pads`, `structures`, `ground`, `scenery_ground`,
`buildings`, `props`; `inst_<kind>_<n>` barrier pieces; empties `itembox_<row>_<k>` (3 per row, left to right, 0.8 m above
the road), `light_<n>` (custom prop `color`), `start`, `track_meta`.

SUNNY SPRINT PARK (`dressing` "sprint" | "park", research §4): per-point width / dirt apron (`w`, `al`, `ar` in the track JSON) drive the
asphalt ribbon (5 columns: the outer 1.75 m keep their size so the painted edge line stays put), kerbs, barriers and ground; the terrain
(`Terrain`: smoothed road height + hills + lake basin + creek + pond + level paddock) replaces the flat base; `park_dress` places the
start straight (gantry >= 7 m up, four covered stands, round stand at T1, pits, paddock, flags), the lake (`scenery_water`, 3
`balloon_<n>`, jetty), the creek (bridge fascia, chevron boards, painted arrows and ramp stripes, gate arch), the windmill
(`windmill_hub` empty, child mesh `windmill_sails`: blades in the local XZ plane, so the runtime turns it about local Z), the orchard hill
(barn, water tower, lookout) and corner furniture (chevron boards outside R < 40, tyre stacks and flowers inside, <= 1 m). By day the
Kenney props and the originals are vertex-coloured, runtime-lit (colours x LIT_GAIN to match the baked ground, whose atlas is scaled by
--gain, default 0.72 here). Repeated props are shared-mesh `inst_<kind>_<n>`. Every placement is listed in `<out dir>/<id>.props.json`
(tests: props outside the barrier, nothing within 10 m of the jump landing, nothing tall on a corner's inside).
"""
import math
import os
import random
import sys
from types import SimpleNamespace

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, kdtree

import json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))         # the `world` package (fair dressing) lives beside this file

# ---------------------------------------------------------------- constants
PACK_FMT = {
    "kenney_racing-kit": "GLTF format",
    "kenney_nature-kit": "GLTF format",
    "kenney_city-kit-commercial": "GLB format",
    "kenney_city-kit-roads": "GLB format",
    "kenney_car-kit": "GLB format",
    "kenney_toy-car-kit": "GLB format",
}
USED = []                      # (pack, file) for the CREDITS report
TUNNEL_H = 5.4                 # clear height of a tunnel
WALL_H = 1.0
WALL_OFF = None                # gap between the road edge and the wall's road-facing face: set from the track JSON's wallOffset (track.js WALL_GAP, the sim wall)
WALL_T = 0.6                   # barrier thickness (the asphalt runs under the barrier foot)
LAMP_SPACING = 28.0
# smooth road (research §2.1): a render row turns <= MAX_TURN deg and is <= MAX_STEP m long
MAX_TURN, MAX_STEP, SUB_MIN = 2.0, 0.5, 4
GROUND_DROP = 0.12             # ground under / beside the road sits this far below the road plane
ROAD_TILE = 48.0               # m of road per lightmap tile
ROAD_MARGIN = 16               # px of dilation round every road tile
WORLD_MARGIN = 2               # px between world islands (thousands of small islands: 6 px already shrank the packing to <1% fill); the bake dilates 16 px; the road, with its own layout, gets 16 px all round
LM_SCALE = 0.5                 # road lighting is stored x this (radiance of a white surface can exceed 1); the runtime undoes it
PAINT_V = 8.0                  # metres of road per tile of the runtime paint texture (TEXCOORD_0.v)
PAINT_OUT = 1.75               # metres at each road edge (barrier foot + edge line) that keep their size when the width varies
KERB_W, KERB_H, KERB_BLOCK = 1.0, 0.07, 2.0
SAND_W = 7.0                   # run-off strip width outside the barrier
RAIL_LEN, RAIL_H, RAIL_T = 2.0, 0.95, 0.16
WALLP_LEN, WALLP_H, WALLP_T = 2.0, 0.8, 0.5
LIT_GAIN = 1.0                 # day park: vertex colours of the runtime-lit props are scaled up (the hemisphere + key give ~0.5x the baked ground's light)
SUN_ELEV, SUN_AZ = 30.0, -39.0 # golden hour: low sun from the south-east (the same direction at night for the moon)

PAL = {
    "night": dict(
        ground="#10162B", walk="#222B49", asphalt="#1B2138", concrete="#3A4468", embank="#2A3252",
        tints=["#2A3558", "#352F5E", "#25405C", "#3B3452", "#2F3350", "#20304F"],
        lamp=["#FFC77A", "#8FEBFF"],
    ),
    "day": dict(
        ground="#EBD8A3", walk="#D9C28C", asphalt="#6B6F7E", concrete="#C9CDD6", embank="#CBB583",
        tints=["#FF8A6B", "#FFD166", "#7BD3C2", "#8FC8FF", "#FFB3C7", "#F4F1E8", "#B5E48C"],
        lamp=["#FFFFFF"],
        grass="#7BC950", grass_far="#9FD48A", verge="#6DB848", sand="#EBD8A3",
        sun="#FFE2B0", sky="#8FD3FF",
    ),
}
NEON = {"aqua": "#46E3E8", "pink": "#FF3D8B", "amber": "#FFB43B", "white": "#FFFFFF"}


# ---------------------------------------------------------------- small helpers
def lin1(v):
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def rgb(hexstr):
    h = hexstr.lstrip("#")
    return tuple(lin1(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4))


def mul(c, k):
    return tuple(min(1.0, a * k) for a in c)


def lerp3(a, b, t):
    return tuple(a[k] + (b[k] - a[k]) * t for k in range(3))


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def sd_rect(x, y, x0, x1, y0, y1):
    """Signed distance to an axis-aligned rectangle (negative inside)."""
    cx, cy, hx, hy = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2
    dx, dy = abs(x - cx) - hx, abs(y - cy) - hy
    return math.hypot(max(dx, 0), max(dy, 0)) + min(max(dx, dy), 0)


def log(*a):
    print("track_gen:", *a, flush=True)


# ---------------------------------------------------------------- materials
def new_mat(name, base=(0.5, 0.5, 0.5), emit=None, strength=1.0, rough=0.85):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*base, 1.0)
    b.inputs["Roughness"].default_value = rough
    if emit is not None:
        b.inputs["Emission Color"].default_value = (*emit, 1.0)
        b.inputs["Emission Strength"].default_value = strength
    m["emit_color"] = list(emit) if emit is not None else None
    return m


def emissive_mats(gain):
    """name -> material; strength is raised to `gain` during the bake (they light the scene) and reset to 1 after."""
    out = {}
    for k, h in NEON.items():
        c = rgb(h)
        out["neon_" + k] = new_mat("neon_" + k, mul(c, 0.15), c, 1.0)
    for k, h in (("warm", "#FFC47A"), ("aqua", "#6FE6F5"), ("pink", "#FF6FAE")):
        c = rgb(h)
        out["window_" + k] = new_mat("window_" + k, mul(c, 0.1), c, 1.0)
    c = rgb("#FFF1D0")
    out["lamp_head"] = new_mat("lamp_head", mul(c, 0.2), c, 1.0)
    return out


# ---------------------------------------------------------------- geometry accumulator
class Geo:
    """Faces accumulated in Python lists; `build` makes one mesh object. UVs given in metres (scaled by `dens`)."""

    def __init__(self, name, dens=1.0, lm=True, uv0=False, col=True, mats=None):
        self.name, self.dens, self.lm, self.uv0, self.use_col = name, dens, lm, uv0, col
        self.V, self.F, self.C, self.M, self.UV, self.UV0 = [], [], [], [], [], []
        self.mats = mats or []
        self.obj = None
        self.lit = False           # runtime-lit (vertex-coloured) mesh: colours get LIT_GAIN
        self.smooth = False        # smooth-shaded polygons (the bake then lights them without facets)
        self.weld = False          # merge coincident vertices first (smooth normals across separately built quads)

    @property
    def nv(self):
        return len(self.V)

    def verts(self, pts):
        s = len(self.V)
        self.V.extend(pts)
        return s

    def face(self, idx, col=(0.5, 0.5, 0.5), mat=0, uv=None, uv0=None):
        self.F.append(tuple(idx))
        self.C.append(col)
        self.M.append(mat)
        self.UV.append(uv)
        self.UV0.append(uv0)

    def quad(self, p0, p1, p2, p3, col=(0.5, 0.5, 0.5), mat=0, uv=None, hint=None):
        """A planar quad with normal flipped to face `hint` (a direction) if given. `uv` = 4 (u, v) in metres."""
        if hint is not None:
            a, b, c = Vector(p0), Vector(p1), Vector(p2)
            n = (b - a).cross(c - a)
            if n.dot(Vector(hint)) < 0:
                p0, p1, p2, p3 = p3, p2, p1, p0
                if uv:
                    uv = [uv[3], uv[2], uv[1], uv[0]]
                if isinstance(col[0], (tuple, list)):
                    col = col[::-1]
        s = self.verts([p0, p1, p2, p3])
        self.face((s, s + 1, s + 2, s + 3), col, mat, uv)

    def tri(self, p0, p1, p2, col=(0.5, 0.5, 0.5), mat=0, hint=None):
        if hint is not None:
            n = (Vector(p1) - Vector(p0)).cross(Vector(p2) - Vector(p0))
            if n.dot(Vector(hint)) < 0:
                p1, p2 = p2, p1
        s = self.verts([p0, p1, p2])
        uv = None
        if self.lm:                                    # own planar UV island (1 unit per metre) so a baked triangle never collapses to a texel
            a, b, c = Vector(p0), Vector(p1), Vector(p2)
            e1 = (b - a)
            L = e1.length or 1e-6
            e1 = e1 / L
            nn = (b - a).cross(c - a)
            e2 = nn.cross(e1)
            e2 = e2 / (e2.length or 1e-6)
            uv = [(0.0, 0.0), (L, 0.0), ((c - a).dot(e1), (c - a).dot(e2))]
        self.face((s, s + 1, s + 2), col, mat, uv)

    def box(self, c, size, yaw=0.0, col=(0.5, 0.5, 0.5), mat=0, bottom=False, isl=0):
        """Axis box (size in local x, y, z; c = centre of the base), rotated by yaw about Z. Own UV island per face."""
        hx, hy, h = size[0] / 2, size[1] / 2, size[2]
        cs, sn = math.cos(yaw), math.sin(yaw)

        def P(x, y, z):
            return (c[0] + x * cs - y * sn, c[1] + x * sn + y * cs, c[2] + z)

        co = [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]
        for i in range(4):
            (x0, y0), (x1, y1) = co[i], co[(i + 1) % 4]
            L = math.hypot(x1 - x0, y1 - y0)
            n = ((y1 - y0) / L * cs + (x1 - x0) / L * sn * 0, 0, 0)
            nrm = (cs * (y1 - y0) - sn * -(x1 - x0), sn * (y1 - y0) + cs * -(x1 - x0), 0)
            self.quad(P(x0, y0, 0), P(x1, y1, 0), P(x1, y1, h), P(x0, y0, h), col, mat,
                      [(isl * 90.0, 0), (isl * 90.0 + L, 0), (isl * 90.0 + L, h), (isl * 90.0, h)], hint=nrm)
        self.quad(P(-hx, -hy, h), P(hx, -hy, h), P(hx, hy, h), P(-hx, hy, h), col, mat,
                  [(isl * 90.0, 40), (isl * 90.0 + size[0], 40), (isl * 90.0 + size[0], 40 + size[1]), (isl * 90.0, 40 + size[1])],
                  hint=(0, 0, 1))
        if bottom:
            self.quad(P(-hx, -hy, 0), P(hx, -hy, 0), P(hx, hy, 0), P(-hx, hy, 0), col, mat, None, hint=(0, 0, -1))

    def prism(self, c, r, z0, z1, n=6, col=(0.5, 0.5, 0.5), mat=0):
        pts = [(c[0] + r * math.cos(2 * math.pi * i / n), c[1] + r * math.sin(2 * math.pi * i / n)) for i in range(n)]
        for i in range(n):
            a, b = pts[i], pts[(i + 1) % n]
            mid = ((a[0] + b[0]) / 2 - c[0], (a[1] + b[1]) / 2 - c[1], 0)
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            self.quad((a[0], a[1], z0), (b[0], b[1], z0), (b[0], b[1], z1), (a[0], a[1], z1), col, mat,
                      [(0, 0), (L, 0), (L, z1 - z0), (0, z1 - z0)], hint=mid)
        top = self.verts([(p[0], p[1], z1) for p in pts])
        self.face(tuple(range(top, top + n)), col, mat, [(r + r * math.cos(2 * math.pi * i / n) + 400, r + r * math.sin(2 * math.pi * i / n)) for i in range(n)])

    # -- templates
    def add_tpl(self, T, pos, yaw, scale, tint=None, uv_dens=None, glass_to=None, glass_prob=0.6, glass_mats=(0,),
                panel_to=None, panel_mat=0, pivot=None, rng=None, glass_dark=0.18, pastel=False):
        """Instance a template. `scale` = (sx, sy, sz). Glass faces become dark in this mesh and, with `glass_to`,
        also an emissive copy pushed 4 cm out. `panel_to` receives the billboard panel faces (skipped here)."""
        sx, sy, sz = scale
        cs, sn = math.cos(yaw), math.sin(yaw)
        P = T["P"].copy()
        if pivot is not None:
            P[:, 0] -= pivot[0]
            P[:, 1] -= pivot[1]
        P *= np.array([sx, sy, sz])
        X = P[:, 0] * cs - P[:, 1] * sn + pos[0]
        Y = P[:, 0] * sn + P[:, 1] * cs + pos[1]
        W = np.stack([X, Y, P[:, 2] + pos[2]], axis=1)
        base = self.nv
        self.V.extend(map(tuple, W.tolist()))
        k = (sx * sy * sz) ** (1 / 3) * (self.dens if uv_dens is None else uv_dens)
        tint = tint or (1, 1, 1)
        rng = rng or random
        lit = {}
        for fi, (poly, loops) in enumerate(zip(T["polys"], T["loops"])):
            if T["panel"][fi]:
                if panel_to is not None:
                    idx = [W[v] for v in poly]
                    panel_to.append(([tuple(p) for p in idx], panel_mat))
                continue
            col = T["col"][fi]
            glass = T["glass"][fi]
            if glass:
                col = mul(col, glass_dark)
            elif pastel:
                f = 0.45 + 0.55 * min(1.0, (col[0] * 0.3 + col[1] * 0.6 + col[2] * 0.1) * 1.6)
                col = (tint[0] * f, tint[1] * f, tint[2] * f)
            else:
                col = (col[0] * tint[0], col[1] * tint[1], col[2] * tint[2])
            uv =[(T["uv"][l][0] * k, T["uv"][l][1] * k) for l in loops]
            self.face([base + v for v in poly], col, 0, uv)
            if glass and glass_to is not None:
                g = T["gid"][fi]
                if g not in lit:
                    lit[g] = (rng.random() < glass_prob, rng.choice(glass_mats))
            if glass and glass_to is not None and lit[T["gid"][fi]][0]:
                pts = [W[v] for v in poly]
                n = np.cross(pts[1] - pts[0], pts[2] - pts[0])
                ln = np.linalg.norm(n)
                if ln > 1e-9:
                    n = n / ln * 0.05
                    glass_to.append(([tuple(p + n) for p in pts], lit[T["gid"][fi]][1]))

    def build(self, scene, uvname="lightmap"):
        me = bpy.data.meshes.new(self.name)
        me.from_pydata(self.V, [], self.F)
        me.update()
        if self.use_col:
            ca = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
            flat = []
            gk = LIT_GAIN if self.lit else 1.0
            for f, c in zip(self.F, self.C):
                if isinstance(c[0], (tuple, list)):          # one colour per corner (smooth ground)
                    for q in c:
                        flat.extend((q[0] * gk, q[1] * gk, q[2] * gk, 1.0))
                else:
                    flat.extend((c[0] * gk, c[1] * gk, c[2] * gk, 1.0) * len(f))
            ca.data.foreach_set("color", flat)
        if self.uv0:
            l0 = me.uv_layers.new(name="uv0")
            flat = []
            for f, u in zip(self.F, self.UV0):
                for i in range(len(f)):
                    flat.extend(u[i] if u else (0.0, 0.0))
            l0.data.foreach_set("uv", flat)
        if self.lm:
            l1 = me.uv_layers.new(name=uvname)
            flat = []
            d = self.dens
            for f, u in zip(self.F, self.UV):
                for i in range(len(f)):
                    flat.extend((u[i][0] * d, u[i][1] * d) if u else (0.0, 0.0))
            l1.data.foreach_set("uv", flat)
            l1.active_render = True
            me.uv_layers.active = l1
        for m in self.mats:
            me.materials.append(m)
        if len(self.mats) > 1 or any(self.M):
            me.polygons.foreach_set("material_index", self.M)
        if self.weld:
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
            bm.to_mesh(me)
            bm.free()
        if self.smooth:
            me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
        obj = bpy.data.objects.new(self.name, me)
        scene.collection.objects.link(obj)
        self.obj = obj
        return obj


# ---------------------------------------------------------------- templates (Kenney models)
TPL = {}


def srgb_arr_to_lin(a):
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def load_tpl(packs, pack, name, smart=True):
    """Import one Kenney GLB; return a numpy template (recentred: bbox centre xy = 0, base z = 0), with per-face
    albedo sampled from the palette texture, glass / billboard-panel flags and a smart-projected lightmap UV
    normalised to 1 UV unit per metre."""
    key = (pack, name)
    if key in TPL:
        return TPL[key]
    path = os.path.join(packs, pack, "Models", PACK_FMT[pack], name + ".glb")
    USED.append((pack, "Models/%s/%s.glb" % (PACK_FMT[pack], name)))
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    new_names = [o.name for o in new]
    meshes = [o for o in new if o.type == "MESH"]
    for o in meshes:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    me = obj.data
    M = obj.matrix_world.copy()
    obj.matrix_world = Matrix.Identity(4)
    me.transform(M)
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    lo, hi = co.min(axis=0), co.max(axis=0)
    shift = np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]])
    co = co - shift
    # materials -> colour source
    mat_src = []
    for slot in obj.material_slots:
        m = slot.material
        img, fac = None, (0.7, 0.7, 0.7)
        if m is not None:
            fac = (m.diffuse_color[0], m.diffuse_color[1], m.diffuse_color[2])   # glTF importer: baseColorFactor
        if m and m.use_nodes:
            for n in m.node_tree.nodes:
                if n.type == "TEX_IMAGE" and n.image:
                    img = n.image
                if n.type == "BSDF_PRINCIPLED":
                    if not n.inputs["Base Color"].is_linked:
                        c = n.inputs["Base Color"].default_value
                        if c[0] + c[1] + c[2] > 0.06:
                            fac = (c[0], c[1], c[2])
        arr = None
        if img is not None:
            w, h = img.size
            arr = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)[:, :, :3]
            if not img.is_float and img.colorspace_settings.name.lower().startswith("srgb"):
                arr = srgb_arr_to_lin(arr)
        mat_src.append((m.name if m else "", arr, fac))
    # smart UV
    if smart:
        lay = me.uv_layers.new(name="lm")
        me.uv_layers.active = lay
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode="OBJECT")
    nl = len(me.loops)
    lv = np.empty(nl, dtype=np.int32)
    me.loops.foreach_get("vertex_index", lv)
    uv_src = np.empty(nl * 2)
    me.uv_layers[0].data.foreach_get("uv", uv_src)
    uv_src = uv_src.reshape(-1, 2)
    uv_lm = np.zeros((nl, 2))
    if smart:
        a = np.empty(nl * 2)
        me.uv_layers["lm"].data.foreach_get("uv", a)
        uv_lm = a.reshape(-1, 2)
    polys, loops, cols, glass, panel, nrms = [], [], [], [], [], []
    area3 = 0.0
    areauv = 0.0
    for p in me.polygons:
        ls = list(range(p.loop_start, p.loop_start + p.loop_total))
        polys.append([int(lv[l]) for l in ls])
        loops.append(ls)
        name_m, arr, fac = mat_src[p.material_index] if p.material_index < len(mat_src) else ("", None, (0.7,) * 3)
        if arr is not None:
            u, v = uv_src[ls].mean(axis=0)
            hh, ww = arr.shape[:2]
            c = arr[min(hh - 1, max(0, int((v % 1.0) * hh))), min(ww - 1, max(0, int((u % 1.0) * ww)))]
            c = (float(c[0]), float(c[1]), float(c[2]))
        else:
            c = fac
        srgb_c = [(x * 12.92 if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055) for x in c]
        nrm = p.normal
        flat_wall = abs(nrm.z) < 0.2 and max(abs(nrm.x), abs(nrm.y)) > 0.97
        is_glass = ((srgb_c[2] - srgb_c[0] > 0.09 and srgb_c[2] > 0.5) and flat_wall) or name_m.startswith("glass")
        glass.append(bool(is_glass))
        nrms.append((nrm.x, nrm.y, nrm.z))
        panel.append(name_m.startswith("tankco"))
        cols.append(c)
        area3 += p.area
        if smart:
            q = uv_lm[ls]
            x, y = q[:, 0], q[:, 1]
            areauv += abs(float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))) / 2
    if smart and areauv > 0:
        uv_lm = uv_lm / math.sqrt(areauv / max(area3, 1e-9))     # 1 UV unit per metre (at template scale)
    # glass faces sharing an edge and a plane are one pane (a lit window must light both of its triangles)
    parent = list(range(len(polys)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    edges = {}
    for fi, poly in enumerate(polys):
        if not glass[fi]:
            continue
        for q in range(len(poly)):
            k = (min(poly[q], poly[(q + 1) % len(poly)]), max(poly[q], poly[(q + 1) % len(poly)]))
            for fj in edges.get(k, []):
                if sum(a * b for a, b in zip(nrms[fi], nrms[fj])) > 0.98:
                    parent[find(fi)] = find(fj)
            edges.setdefault(k, []).append(fi)
    gid = [find(i) for i in range(len(polys))]
    T = dict(P=co, polys=polys, loops=loops, col=cols, glass=glass, panel=panel, uv=uv_lm, gid=gid,
             size=(float(hi[0] - lo[0]), float(hi[1] - lo[1]), float(hi[2] - lo[2])),
             tris=sum(len(p) - 2 for p in polys))
    # anchors for posts: the base xy (lowest verts) and the head xy (highest verts)
    z = co[:, 2]
    lowm, topm = z < z.min() + 0.04 * max(z.max(), 1e-6), z > z.max() * 0.93
    T["base_xy"] = (float(co[lowm, 0].mean()), float(co[lowm, 1].mean()))
    T["top"] = (float(co[topm, 0].mean()), float(co[topm, 1].mean()), float(z.max()))
    for nm in new_names + [obj.name]:
        if nm in bpy.data.objects:
            bpy.data.objects.remove(bpy.data.objects[nm], do_unlink=True)
    TPL[key] = T
    return T


def _cr(v, t):
    """Periodic Catmull-Rom through v (one value per sample), `len(t)` points per segment -> (n * len(t),)."""
    p0, p1, p2, p3 = np.roll(v, 1), v, np.roll(v, -1), np.roll(v, -2)
    tt = t[None, :]
    out = 0.5 * ((2 * p1)[:, None] + (p2 - p0)[:, None] * tt + (2 * p0 - 5 * p1 + 4 * p2 - p3)[:, None] * tt ** 2
                 + (3 * p1 - p0 - 3 * p2 + p3)[:, None] * tt ** 3)
    return out.reshape(-1)


def _pchip(v, t):
    """Periodic monotone cubic (Fritsch-Carlson, equal spacing): passes through v and never overshoots it."""
    d = np.roll(v, -1) - v
    dm = np.roll(d, 1)
    m = np.where(d * dm > 0, 2 * d * dm / np.where(d + dm == 0, 1.0, d + dm), 0.0)
    m1, v1 = np.roll(m, -1), np.roll(v, -1)
    tt = t[None, :]
    h00, h10, h01, h11 = 2 * tt ** 3 - 3 * tt ** 2 + 1, tt ** 3 - 2 * tt ** 2 + tt, -2 * tt ** 3 + 3 * tt ** 2, tt ** 3 - tt ** 2
    return (v[:, None] * h00 + m[:, None] * h10 + v1[:, None] * h01 + m1[:, None] * h11).reshape(-1)


def box_smooth(a, w):
    """Circular moving average over +-w samples."""
    c = np.concatenate([a[-w:], a, a[:w]]) if w > 0 else a
    k = np.cumsum(np.concatenate([[0.0], c]))
    return (k[2 * w + 1:] - k[:-(2 * w + 1)]) / (2 * w + 1) if w > 0 else a


# ---------------------------------------------------------------- track model
class Track:
    """The track re-sampled for rendering: `n` rows ~0.5 m apart (`ds`), all arrays dense. `s` keeps the sim's arc length."""

    def __init__(self, d):
        S = d["samples"]
        self.d = d
        self.W = float(d["width"])
        global WALL_OFF
        WALL_OFF = float(d["wallOffset"]) - self.W / 2    # the sim wall line: one constant, owned by track.js
        self.length = float(d["length"])
        c = {k: np.array([p[k] for p in S], dtype=float) for k in ("x", "y", "z", "bank", "nx", "ny", "s")}
        c["w"] = np.array([p.get("w", self.W) for p in S], dtype=float)         # per-point width / dirt apron (sprint); else the nominal width
        c["al"] = np.array([p.get("al", 0.0) for p in S], dtype=float)
        c["ar"] = np.array([p.get("ar", 0.0) for p in S], dtype=float)
        n0 = len(S)
        hd = np.arctan2(np.roll(c["y"], -1) - c["y"], np.roll(c["x"], -1) - c["x"])
        turn = np.abs(np.arctan2(np.sin(np.roll(hd, -1) - hd), np.cos(np.roll(hd, -1) - hd)))
        seg = self.length / n0
        self.sub = max(SUB_MIN, int(math.ceil(seg / MAX_STEP)), int(math.ceil(math.degrees(turn.max()) / MAX_TURN)))
        t = np.arange(self.sub) / self.sub
        self.x, self.y = _cr(c["x"], t), _cr(c["y"], t)
        self.z = _pchip(c["z"], t)
        self.bank = np.radians(_pchip(c["bank"], t))
        self.hw = _pchip(c["w"] / 2, t)                    # half tarmac width per row
        self.al, self.ar = np.maximum(_pchip(c["al"], t), 0.0), np.maximum(_pchip(c["ar"], t), 0.0)
        self.eL, self.eR = self.hw + self.al + WALL_OFF, self.hw + self.ar + WALL_OFF   # barrier road-facing face, left (+lat) / right (-lat)
        self.rim = self.hw + WALL_OFF + WALL_T             # asphalt half extent (under the barrier foot; symmetric)
        self.varw = bool(self.hw.max() - self.hw.min() > 1e-3)
        nx, ny = _cr(c["nx"], t), _cr(c["ny"], t)
        ln = np.hypot(nx, ny)
        self.nx, self.ny = nx / ln, ny / ln
        s1 = np.append(c["s"][1:], self.length)
        self.s = (c["s"][:, None] + (s1 - c["s"])[:, None] * t[None, :]).reshape(-1)
        self.n = n0 * self.sub
        self.ds = self.length / self.n
        tx = np.roll(self.x, -1) - np.roll(self.x, 1)
        ty = np.roll(self.y, -1) - np.roll(self.y, 1)
        tl = np.hypot(tx, ty)
        self.tx, self.ty = tx / tl, ty / tl
        self.kd = kdtree.KDTree(self.n)
        for i in range(self.n):
            self.kd.insert((self.x[i], self.y[i], 0.0), i)
        self.kd.balance()
        area = float(np.sum(self.x * np.roll(self.y, -1) - np.roll(self.x, -1) * self.y))
        self.ccw = area > 0               # inside of the loop is on the left when ccw
        # signed curvature (1/R, + = left turn) from the heading change over +-4 m
        head = np.arctan2(self.ty, self.tx)
        k = max(1, int(round(4.0 / self.ds)))
        a, b = np.roll(head, k), np.roll(head, -k)
        dth = np.arctan2(np.sin(b - a), np.cos(b - a))
        self.curv = dth / (2 * k * self.ds)
        self.rad = np.where(np.abs(self.curv) > 1e-6, 1.0 / np.where(self.curv == 0, 1.0, self.curv), 1e9)   # signed: + left turn
        self.corners = []                 # filled by analyse_corners
        self.outside = np.zeros(self.n, dtype=int)     # per row: the side (-1 / +1) that is the outside of a corner, else 0
        self.sand = np.zeros(self.n)                   # per row: run-off weight 0..1, on the side `outside`

    def sidx(self, sv):
        sv = sv % self.length
        i = int(np.searchsorted(self.s, sv, side="right") - 1)
        return max(0, min(self.n - 1, i)), sv

    def at(self, sv):
        i, sv = self.sidx(sv)
        j = (i + 1) % self.n
        s0, s1 = self.s[i], (self.s[j] if j > 0 else self.length)
        f = (sv - s0) / max(s1 - s0, 1e-9)

        def L(a):
            return a[i] + (a[j] - a[i]) * f
        nx, ny = L(self.nx), L(self.ny)
        ln = math.hypot(nx, ny)
        tx, ty = L(self.tx), L(self.ty)
        tl = math.hypot(tx, ty)
        return dict(x=L(self.x), y=L(self.y), z=L(self.z), nx=nx / ln, ny=ny / ln, bank=L(self.bank), tx=tx / tl, ty=ty / tl,
                    hw=L(self.hw), al=L(self.al), ar=L(self.ar), eL=L(self.eL), eR=L(self.eR), rim=L(self.rim))

    def pt(self, sv, lat, up=0.0):
        a = self.at(sv)
        return (a["x"] + a["nx"] * lat, a["y"] + a["ny"] * lat, a["z"] + lat * math.sin(a["bank"]) + up)

    def edge(self, sv, side):
        """Barrier face distance from the centreline on `side` (+1 left, -1 right) at s (the sim wall; includes a dirt apron)."""
        a = self.at(sv)
        return a["eL"] if side > 0 else a["eR"]

    def near(self, x, y):
        co, i, d = self.kd.find((x, y, 0.0))
        return i, d

    def dist(self, x, y):
        return self.near(x, y)[1]

    def in_tunnel(self, sv):
        sv %= self.length
        return any(u["s"] <= sv <= u["s"] + u["len"] for u in self.d["tunnels"])

    def lateral(self, x, y, i):
        """Signed distance of (x, y) from row i along the left normal."""
        return (x - self.x[i]) * self.nx[i] + (y - self.y[i]) * self.ny[i]


def find_corners(T, rmax=90.0, gap=12.0, min_len=14.0, min_turn=30.0, split=False):
    """Corner runs from curvature (research §1.4/§2.2): rows whose smoothed |1/R| > 1/rmax, gaps <= `gap` m closed, runs
    shorter than `min_len` m or turning less than `min_turn` deg dropped; `split`: a run that changes turning direction (esses, chicane)
    is cut at the sign change. -> [{i0, i1 (row range, may wrap), sign (+ left),
    rmin, turn, arc, apex (row), s0, s1}]."""
    n, ds = T.n, T.ds
    ks = box_smooth(np.abs(T.curv), max(1, int(round(6.0 / ds))))
    m = ks > 1.0 / rmax
    if m.all() or not m.any():
        return []
    q = int(np.argmin(m))                                  # a row outside any corner: start there so runs never wrap
    order = [(q + k) % n for k in range(n)]
    runs, cur = [], None
    for k, i in enumerate(order):
        if m[i]:
            cur = [k, k] if cur is None else [cur[0], k]
        elif cur is not None:
            runs.append(cur)
            cur = None
    if cur is not None:
        runs.append(cur)
    g = int(round(gap / ds))
    merged = []
    for r in runs:
        if merged and r[0] - merged[-1][1] <= g and np.sign(T.curv[order[merged[-1][1]]]) == np.sign(T.curv[order[r[0]]]):
            merged[-1][1] = r[1]
        else:
            merged.append(list(r))
    if split:
        ksg = box_smooth(T.curv, max(1, int(round(5.0 / ds))))
        pieces = []
        for a, b in merged:
            start, prev = a, 0
            for k in range(a, b + 1):
                sg = 1 if ksg[order[k]] > 0 else -1
                if prev and sg != prev:
                    pieces.append([start, k - 1])
                    start = k
                prev = sg
            pieces.append([start, b])
        merged = pieces
    out = []
    for a, b in merged:
        idx = [order[k] for k in range(a, b + 1)]
        arc = (b - a + 1) * ds
        sgn = 1 if float(np.sum(T.curv[idx])) > 0 else -1
        turn = math.degrees(float(np.sum(np.abs(T.curv[idx]))) * ds)
        if arc < min_len or turn < min_turn:
            continue
        apex = idx[int(np.argmax(ks[idx]))]
        out.append(dict(i0=idx[0], i1=idx[-1], idx=idx, sign=sgn, rmin=1.0 / float(ks[apex]), turn=turn, arc=arc, apex=apex,
                        s0=float(T.s[idx[0]]), s1=float(T.s[idx[-1]]) + (T.length if T.s[idx[-1]] < T.s[idx[0]] else 0.0)))
    return out


def analyse_corners(T):
    """Fill T.corners (kerb corners), T.outside (barrier roles) and T.sand (run-off weights)."""
    sp = T.varw                          # per-point-width tracks (sprint) split S-bends at the sign change
    T.corners = find_corners(T, rmax=90.0, gap=12.0, min_len=14.0, min_turn=30.0, split=sp)
    ds = T.ds
    for c in find_corners(T, rmax=150.0, gap=8.0, min_len=20.0, min_turn=15.0, split=sp):       # barrier role: rails on the outside of any real bend
        for i in c["idx"]:
            T.outside[i] = -c["sign"]
    # run-off: outside of FAST corners (R 45..160 m), not hairpins, and only where the space outside is clear of other road
    edge = float(T.rim.max())
    for c in find_corners(T, rmax=160.0, gap=8.0, min_len=18.0, min_turn=20.0, split=sp):
        if c["rmin"] < 45.0:
            continue
        side = -c["sign"]
        w = np.zeros(T.n)
        for k, i in enumerate(c["idx"]):
            u = k / max(1, len(c["idx"]) - 1)
            w[i] = smoothstep(min(u, 1 - u) * c["arc"] / 14.0) if c["arc"] > 28 else 0.0   # ramp in/out over 14 m
        for i in c["idx"]:
            if w[i] <= 0:
                continue
            p = (T.x[i] + T.nx[i] * side * (edge + SAND_W + 3.0), T.y[i] + T.ny[i] * side * (edge + SAND_W + 3.0))
            j, dd = T.near(*p)
            ds_arc = abs(T.s[j] - T.s[i])
            ds_arc = min(ds_arc, T.length - ds_arc)
            if dd < SAND_W + 5.0 and ds_arc > 40.0:                                  # another stretch of road is right there
                w[i] = 0.0
        w = np.minimum(w, box_smooth(w, max(1, int(round(8.0 / ds)))) * 1.6)
        for i in c["idx"]:
            if w[i] > T.sand[i]:
                T.sand[i] = w[i]
                T.outside[i] = side


# ---------------------------------------------------------------- road, markings, kerbs, walls
def road_half(T):
    """Half width of the asphalt at its widest: out to the barrier's road-facing face and under its foot."""
    return float(T.rim.max())


def nominal_half(T):
    """The runtime paint texture's half width (track_meta `half`): the nominal width plus the barrier gap and foot."""
    return T.W / 2 + WALL_OFF + WALL_T


def pack_road(T, size):
    """Lightmap layout for the road: tiles of ROAD_TILE m x full width, ROAD_MARGIN px round each, in an atlas of `size` px.
    Returns (texels per metre, tile w px, tile h px, tiles per row)."""
    wm = 2 * road_half(T)
    nch = int(math.ceil(T.length / ROAD_TILE))
    d = 18.0
    while d > 2.0:
        tw, th = ROAD_TILE * d + 2 * ROAD_MARGIN, wm * d + 2 * ROAD_MARGIN
        per, rows = int(size // tw), int(size // th)
        if per >= 1 and rows >= 1 and per * rows >= nch:
            return d, tw, th, per
        d -= 0.25
    raise RuntimeError("road does not fit the lightmap atlas")


def build_road(T, G, pal, pier_s, size):
    """The road ribbon on every dense row: 3 columns (barrier line left, centre, barrier line right, incl. the barrier foot),
    smooth-shaded. On a track with per-point width (sprint) 5 columns: the outer PAINT_OUT m on each side keep their metres (edge
    line stays 0.3 m inside the tarmac edge) and the middle stretches. UV0 = (u across 0..1 of the NOMINAL asphalt, v = s / PAINT_V)
    for the runtime paint; UV1 = the road's own lightmap tiles. Materials: 0 asphalt, 1 pier deck."""
    n, hmax, hn = T.n, road_half(T), nominal_half(T)
    d, tw, th, per = pack_road(T, size)
    G.d_px = d
    cols = 5 if T.varw else 3
    uu = [0.0, PAINT_OUT / (2 * hn), 0.5, 1 - PAINT_OUT / (2 * hn), 1.0] if cols == 5 else [0.0, 0.5, 1.0]
    grid, lats = [], []
    for i in range(n):
        r = float(T.rim[i])
        L = [-r, -(r - PAINT_OUT), 0.0, r - PAINT_OUT, r] if cols == 5 else [-r, 0.0, r]
        lats.append(L)
        grid.append(G.verts([(T.x[i] + T.nx[i] * l, T.y[i] + T.ny[i] * l, T.z[i] + l * math.sin(T.bank[i])) for l in L]))
    asph, wood = rgb(pal["asphalt"]), rgb("#B88A58")
    for i in range(n):
        j = (i + 1) % n
        s0 = T.s[i]
        s1 = T.s[j] if j > 0 else T.length
        k = int(s0 // ROAD_TILE)
        sc = k * ROAD_TILE
        ox, oy = (k % per) * tw + ROAD_MARGIN, (k // per) * th + ROAD_MARGIN
        on_pier = pier_s is not None and pier_s[0] <= s0 <= pier_s[1]
        for c in range(cols - 1):
            v = (grid[i] + c, grid[j] + c, grid[j] + c + 1, grid[i] + c + 1)
            a0, a1 = lats[i][c] + hmax, lats[i][c + 1] + hmax          # lightmap rows: metres from the widest edge
            b0, b1 = lats[j][c] + hmax, lats[j][c + 1] + hmax
            G.face(v, wood if on_pier else asph, 1 if on_pier else 0,
                   uv=[((ox + (s0 - sc) * d) / size, (oy + a0 * d) / size), ((ox + (s1 - sc) * d) / size, (oy + b0 * d) / size),
                       ((ox + (s1 - sc) * d) / size, (oy + b1 * d) / size), ((ox + (s0 - sc) * d) / size, (oy + a1 * d) / size)],
                   uv0=[(uu[c], s0 / PAINT_V), (uu[c], s1 / PAINT_V), (uu[c + 1], s1 / PAINT_V), (uu[c + 1], s0 / PAINT_V)])


def strip(G, T, s0, s1, lat0, lat1, up, step, col, mat=0):
    """A flat strip following the road (markings, kerbs, pads); flat shaded quads."""
    n = max(1, int(math.ceil((s1 - s0) / step)))
    prev = None
    for i in range(n + 1):
        sv = s0 + (s1 - s0) * i / n
        a, b = T.pt(sv, lat0, up), T.pt(sv, lat1, up)
        if prev:
            G.quad(prev[0], b if False else a, b, prev[1], col, mat, hint=(0, 0, 1))
        prev = (a, b)


def strip_quad(G, T, s0, s1, lat0, lat1, up, col, mat=0, sub=1):
    for i in range(sub):
        a0 = s0 + (s1 - s0) * i / sub
        a1 = s0 + (s1 - s0) * (i + 1) / sub
        G.quad(T.pt(a0, lat0, up), T.pt(a1, lat0, up), T.pt(a1, lat1, up), T.pt(a0, lat1, up), col, mat, hint=(0, 0, 1))


def build_markings(T, G, night, mats):
    """mats: 0 white, 1 yellow, 2 dark (checker). By day the edge line and dashes are painted in the runtime road texture
    (crisp, anisotropic, lit by the road's lightmap); at night they are emissive strips. The start chequer is geometry."""
    W, L = T.W, T.length
    if night:
        w = 0.22
        for side in (-1, 1):
            lat = side * (W / 2 - 0.55)
            n = int(L / 1.0)
            for i in range(n):
                strip_quad(G, T, i * 1.0, min(L, i * 1.0 + 1.0), lat - w / 2, lat + w / 2, 0.03, (1, 1, 1), 0)
        d = 0.0
        while d + 3.0 < L:
            strip_quad(G, T, d, d + 3.0, -0.12, 0.12, 0.03, (1, 1, 1), 1, sub=3)
            d += 8.0
    # start/finish chequer, 2 rows of ~1 m cells across the tarmac at s 1, s in [0, 2]
    Wc = 2 * T.at(1.0)["hw"]
    cells = int(Wc)
    for r in range(2):
        for c in range(cells):
            lat0 = -Wc / 2 + c * (Wc / cells)
            strip_quad(G, T, r * 1.0, r * 1.0 + 1.0, lat0, lat0 + Wc / cells, 0.035, (1, 1, 1), 0 if (r + c) % 2 == 0 else 2)


def kerb_edge(T, sv, side):
    """Outer line of a kerb: flush with the barrier line; where a dirt apron lies beyond the road edge, the outer rim of the asphalt."""
    a = T.at(sv)
    ap = a["al"] if side > 0 else a["ar"]
    return a["hw"] + WALL_OFF + WALL_T * min(1.0, ap / 1.0)


def kerb_run(T, G, side, s0, s1):
    """A raised 1 m kerb (6-8 cm, bevelled inner edge) on `side`, flush with the barrier line, in 2 m red/white blocks whose
    colour follows the global block index so neighbouring runs line up. G mats: 0 red, 1 white."""
    sa = math.ceil(s0 / KERB_BLOCK) * KERB_BLOCK
    sb = math.floor(s1 / KERB_BLOCK) * KERB_BLOCK
    sv = sa
    step = 0.5

    def prof(a):
        e = kerb_edge(T, a, side)
        return [(side * (e - KERB_W), 0.0), (side * (e - KERB_W + 0.14), KERB_H), (side * e, KERB_H)]
    while sv < sb - 1e-6:
        mat = int(round(sv / KERB_BLOCK)) % 2
        m = int(round(KERB_BLOCK / step))
        for q in range(m):
            a0, a1 = sv + q * step, sv + (q + 1) * step
            p0, p1 = prof(a0), prof(a1)
            for k in range(2):
                (la, ua), (lb, ub) = p0[k], p0[k + 1]
                (lc, uc), (ld, ud) = p1[k], p1[k + 1]
                G.quad(T.pt(a0, la, ua + 0.01), T.pt(a1, lc, uc + 0.01), T.pt(a1, ld, ud + 0.01), T.pt(a0, lb, ub + 0.01),
                       (1, 1, 1), mat, hint=(0, 0, 1))
        sv += KERB_BLOCK


def build_kerbs(T, G, night):
    """Kerbs ONLY on corner apexes (inside edge) and exits (outside edge), from the curvature (research §1.4, §2.2)."""
    L = T.length
    n = 0
    for c in T.corners:
        s0, s1 = c["s0"], c["s1"]
        arc = s1 - s0
        sa = float(T.s[c["apex"]])
        if sa < s0:
            sa += L
        a0, a1 = max(s0 + 0.1 * arc, sa - 0.24 * arc), min(s1, sa + 0.14 * arc)
        if a1 - a0 < 8.0:
            mid = (a0 + a1) / 2
            a0, a1 = mid - 4.0, mid + 4.0
        kerb_run(T, G, c["sign"], a0, a1)                          # apex: inside edge
        n += 1
        if arc >= 26.0:                                            # exit: the outside edge as the car runs wide
            e0, e1 = max(s0 + 0.7 * arc, a1), s1
            if e1 - e0 >= 8.0:
                kerb_run(T, G, -c["sign"], e0, e1)
                n += 1
    return n


def build_walls(T, S, N, night, pal):
    """Full-height tunnel walls (S, baked: the open barrier pieces are instanced elsewhere) and, at night, the neon strip
    along the barrier line (N)."""
    W, n = T.W, T.n
    conc = rgb(pal["concrete"])
    rng = random.Random(3)
    lo, hi = W / 2 + WALL_OFF, W / 2 + WALL_OFF + WALL_T
    for side in (-1, 1):
        l0, l1 = side * lo, side * hi          # l0 = road-facing, l1 = outer
        cache = {}

        def row(i):
            if i not in cache:
                ii = i % n
                pts = []
                for lat, h in ((l0, -0.6), (l0, TUNNEL_H), (l1, TUNNEL_H), (l1, -0.6)):
                    pts.append((T.x[ii] + T.nx[ii] * lat, T.y[ii] + T.ny[ii] * lat, T.z[ii] + lat * math.sin(T.bank[ii]) + h))
                cache[i] = S.verts(pts)
            return cache[i]
        for i in range(n):
            sv0 = T.s[i]
            if not T.in_tunnel(sv0):
                continue
            a, b = row(i), row(i + 1)
            chunk = i // 16
            sc = T.s[chunk * 16]
            s1 = T.s[(i + 1) % n] if i + 1 < n else T.length
            col = mul(conc, 0.85 + 0.3 * rng.random())
            uvb = chunk * 60.0
            for fi, (p, q, colx) in enumerate(((0, 1, col), (1, 2, mul(conc, 1.25)), (2, 3, col))):
                uv = [(sv0 - sc + uvb, fi * 10.0), (s1 - sc + uvb, fi * 10.0), (s1 - sc + uvb, fi * 10.0 + 1.0), (sv0 - sc + uvb, fi * 10.0 + 1.0)]
                S.face((a + p, b + p, b + q, a + q), colx, 0, uv)
    # neon strip along the road-facing barrier line (night only)
    if night:
        inner_side = 1 if T.ccw else -1
        stride = max(1, int(round(1.0 / T.ds)))
        for side in (-1, 1):
            m = 0 if side == inner_side else 1       # aqua inner, pink outer
            lat = side * (W / 2 + WALL_OFF - 0.02)
            for i in range(0, n, stride):
                sv0 = T.s[i]
                sv1 = sv0 + stride * T.ds
                tun = T.in_tunnel(sv0)
                h0, h1 = (0.8, 1.0) if tun else (0.55, 0.75)
                a0, a1 = T.pt(sv0, lat), T.pt(sv1, lat)
                N.quad((a0[0], a0[1], a0[2] + h0), (a1[0], a1[1], a1[2] + h0), (a1[0], a1[1], a1[2] + h1), (a0[0], a0[1], a0[2] + h1),
                       (1, 1, 1), m, hint=(-T.nx[i] * side, -T.ny[i] * side, 0))


def build_tunnels(T, S, N, night, pal, lights):
    conc = rgb(pal["concrete"])
    W = T.W
    for u in T.d["tunnels"]:
        s0, s1 = u["s"], u["s"] + u["len"]
        n = int((s1 - s0) / 2)
        lo, hi = -(W / 2 + WALL_OFF + WALL_T), W / 2 + WALL_OFF + WALL_T
        for i in range(n):
            a0, a1 = s0 + 2 * i, s0 + 2 * (i + 1)
            # ceiling (bottom) and top
            S.quad(T.pt(a0, lo, TUNNEL_H), T.pt(a1, lo, TUNNEL_H), T.pt(a1, hi, TUNNEL_H), T.pt(a0, hi, TUNNEL_H), mul(conc, 0.8), 0,
                   [(a0 - s0 + 300, 0), (a1 - s0 + 300, 0), (a1 - s0 + 300, 2 * hi), (a0 - s0 + 300, 2 * hi)], hint=(0, 0, -1))
            S.quad(T.pt(a0, lo, TUNNEL_H + 1.0), T.pt(a1, lo, TUNNEL_H + 1.0), T.pt(a1, hi, TUNNEL_H + 1.0), T.pt(a0, hi, TUNNEL_H + 1.0),
                   mul(conc, 1.1), 0, [(a0 - s0 + 600, 0), (a1 - s0 + 600, 0), (a1 - s0 + 600, 2 * hi), (a0 - s0 + 600, 2 * hi)], hint=(0, 0, 1))
        # ceiling light strips + portal frames (neon)
        if night:
            for lat in (-W / 4, W / 4):
                for i in range(n):
                    a0, a1 = s0 + 2 * i, s0 + 2 * (i + 1)
                    N.quad(T.pt(a0, lat - 0.2, TUNNEL_H - 0.02), T.pt(a1, lat - 0.2, TUNNEL_H - 0.02), T.pt(a1, lat + 0.2, TUNNEL_H - 0.02),
                           T.pt(a0, lat + 0.2, TUNNEL_H - 0.02), (1, 1, 1), 0, hint=(0, 0, -1))
            for sv, sg in ((s0, -1), (s1, 1)):
                a = T.at(sv)
                off = (-a["tx"] * 0.05 * sg + 0.0, -a["ty"] * 0.05 * sg)
                for lat in (lo, hi):
                    p = T.pt(sv, lat)
                    N.quad((p[0], p[1], p[2] - 0.5), (p[0] + a["nx"] * 0.3, p[1] + a["ny"] * 0.3, p[2] - 0.5),
                           (p[0] + a["nx"] * 0.3, p[1] + a["ny"] * 0.3, p[2] + TUNNEL_H + 1.0), (p[0], p[1], p[2] + TUNNEL_H + 1.0), (1, 1, 1), 1)
                N.quad(T.pt(sv, lo, TUNNEL_H + 0.7), T.pt(sv, hi, TUNNEL_H + 0.7), T.pt(sv, hi, TUNNEL_H + 1.0), T.pt(sv, lo, TUNNEL_H + 1.0), (1, 1, 1), 1,
                       hint=(a["tx"] * sg, a["ty"] * sg, 0))
            sv = s0 + 6
            while sv < s1:
                p = T.pt(sv, 0, TUNNEL_H - 0.6)
                lights.append((p, "#8FEBFF", "tunnel", 160.0))
                sv += 14


def build_ramps(T, S, mats_hazard, night):
    W = T.W
    for r in T.d["ramps"]:
        s0, ln, lift = r["s"], r["len"], r["lift"]
        s1 = s0 + ln
        col = rgb("#3A4468") if night else rgb("#C89A60")
        n = 4
        hw = T.at(s0)["hw"] - 0.3
        for i in range(n):
            a0, a1 = s0 + ln * i / n, s0 + ln * (i + 1) / n
            h0, h1 = 0.03 + lift * i / n, 0.03 + lift * (i + 1) / n
            S.quad(T.pt(a0, -hw, h0), T.pt(a1, -hw, h1), T.pt(a1, hw, h1), T.pt(a0, hw, h0), col, 0,
                   [(i * 5 + 900, 0), (i * 5 + 900 + 4.5, 0), (i * 5 + 900 + 4.5, 2 * hw), (i * 5 + 900, 2 * hw)], hint=(0, 0, 1))
        for side in (-1, 1):
            S.quad(T.pt(s0, side * hw, 0.0), T.pt(s1, side * hw, 0.03 + lift), T.pt(s1, side * hw, 0.0), T.pt(s0, side * hw, 0.0), col, 0,
                   [(950, 0), (950 + ln, 0), (950 + ln, lift), (950, 0)], hint=(T.at(s0)["nx"] * side, T.at(s0)["ny"] * side, 0))
        S.quad(T.pt(s1, -hw, 0.0), T.pt(s1, hw, 0.0), T.pt(s1, hw, 0.03 + lift), T.pt(s1, -hw, 0.03 + lift), mul(col, 0.8), 0,
               [(970, 0), (970 + 2 * hw, 0), (970 + 2 * hw, lift), (970, lift)], hint=(T.at(s1)["tx"], T.at(s1)["ty"], 0))


def build_boosts(T, B, neon_pad_mats):
    """B: unbaked Geo with mats [boost_base, neon_aqua]."""
    W = T.W
    for b in T.d["boosts"]:
        s0, ln, lat = b["s"], b["len"], b["lateral"]
        hw = 2.6
        strip_quad(B, T, s0, s0 + ln, lat - hw, lat + hw, 0.045, (1, 1, 1), 0, sub=3)
        n = 4
        for i in range(n):
            sc = s0 + 1.0 + i * (ln - 2.0) / n
            for side in (-1, 1):
                # chevron arm: parallelogram from the outer edge (back) to the centre (forward)
                o0, o1 = lat + side * (hw - 0.5), lat + side * (hw - 1.1)
                c0, c1 = lat + side * 0.15, lat + side * 0.75
                B.quad(T.pt(sc, o0, 0.055), T.pt(sc + 1.5, c0, 0.055), T.pt(sc + 1.5, c1, 0.055), T.pt(sc, o1, 0.055), (1, 1, 1), 1, hint=(0, 0, 1))


# ---------------------------------------------------------------- ground
def ground_lift(T):
    """Extra ground height per row: 0 beside the road, the tunnel roof over a tunnel (eased in / out over ~8 m)."""
    lift = np.zeros(T.n)
    for u in T.d["tunnels"]:
        for i in range(T.n):
            if u["s"] <= T.s[i] <= u["s"] + u["len"]:
                lift[i] = TUNNEL_H + 1.0 + GROUND_DROP - 0.05
    for (b0, b1, depth) in getattr(T, "bridges", []):     # a dip under a bridge deck (creek crossing): the ground sinks to the creek bed
        for i in range(T.n):
            if b0 <= T.s[i] <= b1:
                lift[i] = -depth
    k = max(1, int(round(8.0 / T.ds)))
    sm = box_smooth(lift, k)
    return np.where(np.abs(sm) > np.abs(lift), sm, lift)


class Ground:
    """Terrain height: under and beside the road it follows the road plane (banked, GROUND_DROP below it) out to the
    barrier foot (further out on a dirt-apron side), then eases to the base terrain over ~5 m, so the verge meets the road edge
    without a step."""

    def __init__(self, T, pier_mask, base_fn, color_fn):
        self.T, self.pier, self.base, self.color = T, pier_mask, base_fn, color_fn
        self.edge = float(max(T.eL.max(), T.eR.max())) + WALL_T          # widest road + apron + wall (cell subdivision)
        self.lift = ground_lift(T)
        self.prof = box_smooth(T.z - GROUND_DROP + self.lift, max(1, int(round(8.0 / T.ds))))
        self.ease = (6.0, 2.6) if T.varw else (5.0, 1.15)        # sprint: gentler verge slopes (the chase camera sits low)

    def reach(self, i, l):
        """Distance from the centreline out to which the ground is the road plane on the side of lateral `l`."""
        T = self.T
        return (T.eL[i] if l > 0 else T.eR[i]) + WALL_T + 0.3

    def road_z(self, i, x, y):
        T = self.T
        r = self.reach(i, T.lateral(x, y, i)) - 0.3
        lc = max(-r, min(r, T.lateral(x, y, i)))
        return T.z[i] + lc * math.sin(T.bank[i]) - GROUND_DROP + self.lift[i]

    def h(self, x, y):
        T = self.T
        i, d = T.near(x, y)
        b = self.base(x, y)
        if self.pier is not None and self.pier[i]:
            return b
        P = self.road_z(i, x, y)
        rin = self.reach(i, T.lateral(x, y, i))
        if d <= rin:
            return P
        dz = abs(P - b)
        rout = max(self.ease[0], dz * self.ease[1])
        t = smoothstep((d - rin) / rout)
        return P + (b - P) * t


def build_ground(T, gnd, G_near, G_far, bbox, night, pal):
    x0, x1, y0, y1 = bbox
    CELL = 24.0
    gx0, gy0 = math.floor(x0 / CELL) * CELL, math.floor(y0 / CELL) * CELL
    stack = []
    for ix in range(int((x1 - gx0) / CELL) + 1):
        for iy in range(int((y1 - gy0) / CELL) + 1):
            stack.append((gx0 + ix * CELL, gy0 + iy * CELL, CELL))
    cache = {}

    def vz(x, y):
        k = (round(x, 2), round(y, 2))
        if k not in cache:
            cache[k] = gnd.h(x, y)
        return cache[k]

    cells = []
    sea_sd = getattr(gnd, "sea_sd", None)
    fine_sd = getattr(gnd, "fine_sd", None)      # park: 3 m cells along the creek and pond so the channel is not a blur
    edge = gnd.edge
    while stack:
        x, y, sz = stack.pop()
        cx, cy = x + sz / 2, y + sz / 2
        d = T.dist(cx, cy) - sz * 0.71
        split = sz > 1.5 and ((sz >= 24 and d < 46) or (sz == 12 and d < 24) or (sz == 6 and d < 15) or (sz == 3 and d < edge + 7.0) or
                              (sz > 6 and sea_sd is not None and abs(sea_sd(cx, cy)) < sz * 1.2) or
                              (sz > 3 and fine_sd is not None and fine_sd(cx, cy) < sz * 1.0))
        if split:
            h = sz / 2
            stack += [(x, y, h), (x + h, y, h), (x, y + h, h), (x + h, y + h, h)]
        else:
            i, dc = T.near(cx, cy)
            covered = dc + sz * 0.71 < T.hw[i] - 1.0 and abs(gnd.lift[i]) < 0.5 and not (gnd.pier is not None and gnd.pier[i])
            if not covered:                       # cells wholly under the asphalt are never seen
                cells.append((x, y, sz))
    for (x, y, sz) in cells:
        G = G_near if sz <= 6 else G_far
        pts = [(x, y), (x + sz, y), (x + sz, y + sz), (x, y + sz)]
        zs = [vz(*p) for p in pts]
        cx, cy = x + sz / 2, y + sz / 2
        zc = (zs[0] + zs[1] + zs[2] + zs[3]) / 4
        P3 = [(p[0], p[1], z) for p, z in zip(pts, zs)]
        # lightmap: planar blocks (one UV island per block, so the packer sees hundreds of islands, not tens of thousands);
        # density 1.0 for the fine cells beside the road, 0.5 for the 6 m cells further out
        B, k = (48.0, 1.0) if sz <= 3 else (96.0, 0.5)
        bx, by = math.floor(x / B), math.floor(y / B)
        uvq = [((px - bx * B) * k + bx * (B * k + 8.0) + (0 if sz <= 3 else 5000.0), (py - by * B) * k + by * (B * k + 8.0)) for px, py in pts]
        mat = 0
        flip = abs(zs[0] - zs[2]) > abs(zs[1] - zs[3])      # split along the diagonal that follows the surface best
        if G is G_far:                      # far ground is unbaked (flat colour, runtime lit): no lightmap blotches
            col = tuple(min(1.0, v * LIT_GAIN * (1.0 if LIT_GAIN > 1.0 else 1.0)) for v in gnd.color(cx, cy, zc, sz))     # runtime-lit: matched to the baked near ground
            key = tuple(round(v, 3) for v in col)
            mat = G_far.cmap.get(key)
            if mat is None:
                mat = len(G_far.mats)
                G_far.cmap[key] = mat
                G_far.mats.append(new_mat("ground_%d" % mat, col, None, 1.0, 1.0))
            uvq = None
            col = col
        else:
            col = [gnd.color(p[0], p[1], z, sz) for p, z in zip(pts, zs)]     # per-corner: smooth grass / verge / sand blends
        if not flip:
            G.quad(P3[0], P3[1], P3[2], P3[3], col, mat, uvq, hint=(0, 0, 1))
        else:
            G.quad(P3[1], P3[2], P3[3], P3[0], (col[1:] + col[:1]) if isinstance(col, list) else col, mat, uvq[1:] + uvq[:1] if uvq else None, hint=(0, 0, 1))
        if getattr(gnd, "skirts", False) and (sz >= 6 or (sz >= 3 and fine_sd is not None and fine_sd(cx, cy) < 3.0)):      # rolling terrain: a 0.7 m skirt under the coarse cells hides the T-junction cracks beside finer ones
            fc = tuple(min(1.0, v * LIT_GAIN) for v in gnd.color(cx, cy, zc, sz))
            fm = G_far.cmap.get(tuple(round(v, 3) for v in fc))
            if fm is None:
                fm = len(G_far.mats)
                G_far.cmap[tuple(round(v, 3) for v in fc)] = fm
                G_far.mats.append(new_mat("ground_%d" % fm, fc, None, 1.0, 1.0))
            for q in range(4):
                a, b = P3[q], P3[(q + 1) % 4]
                G_far.quad(a, b, (b[0], b[1], b[2] - 0.7), (a[0], a[1], a[2] - 0.7), (1, 1, 1), fm, hint=(b[1] - a[1], -(b[0] - a[0]), 0))
    return cache


# ---------------------------------------------------------------- empties + export helpers
def add_empty(scene, name, loc, extras=None, kind="PLAIN_AXES", size=0.5):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = kind
    e.empty_display_size = size
    e.location = Vector(loc)
    for k, v in (extras or {}).items():
        e[k] = v
    scene.collection.objects.link(e)
    return e


def build_anchors(T, scene):
    for ri, row in enumerate(T.d["itemRows"]):
        cnt = row.get("count")
        if cnt:                                         # a row with its own count: items.js ROW_PITCH (2.8 m) inside the road
            gap = min(2.8, (2 * T.at(row["s"])["hw"] - 3) / (cnt - 1))
            lats = [(k - (cnt - 1) / 2) * gap for k in range(cnt)]
        else:
            lats = (-T.W * 0.25, 0.0, T.W * 0.25)
        for k, lat in enumerate(lats):
            p = T.pt(row["s"], lat, 0.8)
            add_empty(scene, "itembox_%d_%d" % (ri, k), p, {"row": ri, "slot": k, "s": row["s"]}, "CUBE", 0.6)
    p = T.pt(0.0, 0.0, 0.0)
    a = T.at(0.0)
    add_empty(scene, "start", p, {"heading_x": a["tx"], "heading_y": a["ty"]}, "ARROWS", 2.0)


# ---------------------------------------------------------------- generic loft + props
def loft(S, T, s0, s1, lat0, lat1, zb, zt, col, faces="abt", step=2.0, isl=0):
    """Prism along the road between laterals lat0 < lat1 (road-relative z offsets zb..zt). Faces: a = at lat0,
    b = at lat1, t = top, u = underside."""
    n = max(1, int(math.ceil((s1 - s0) / step)))
    for i in range(n):
        a0 = s0 + (s1 - s0) * i / n
        a1 = s0 + (s1 - s0) * (i + 1) / n
        P = lambda sv, lat, h: T.pt(sv, lat, h)
        nx, ny = T.at(a0)["nx"], T.at(a0)["ny"]
        ln = a1 - a0
        chunk = int(a0 // 16)
        o = isl * 3000.0 + chunk * 50.0 - (a0 // 16) * 16 * 0
        uo = lambda a: a - (a0 // 16) * 16 + o
        if "a" in faces:
            S.quad(P(a0, lat0, zb), P(a1, lat0, zb), P(a1, lat0, zt), P(a0, lat0, zt), col, 0,
                   [(uo(a0), 0), (uo(a1), 0), (uo(a1), zt - zb), (uo(a0), zt - zb)], hint=(-nx, -ny, 0))
        if "b" in faces:
            S.quad(P(a0, lat1, zb), P(a1, lat1, zb), P(a1, lat1, zt), P(a0, lat1, zt), col, 0,
                   [(uo(a0), 20), (uo(a1), 20), (uo(a1), 20 + zt - zb), (uo(a0), 20 + zt - zb)], hint=(nx, ny, 0))
        if "t" in faces:
            S.quad(P(a0, lat0, zt), P(a1, lat0, zt), P(a1, lat1, zt), P(a0, lat1, zt), col, 0,
                   [(uo(a0), 40), (uo(a1), 40), (uo(a1), 40 + lat1 - lat0), (uo(a0), 40 + lat1 - lat0)], hint=(0, 0, 1))
        if "u" in faces:
            S.quad(P(a0, lat0, zb), P(a1, lat0, zb), P(a1, lat1, zb), P(a0, lat1, zb), col, 0,
                   [(uo(a0), 80), (uo(a1), 80), (uo(a1), 80 + lat1 - lat0), (uo(a0), 80 + lat1 - lat0)], hint=(0, 0, -1))


class Ctx:
    pass


def face_road_yaw(T, x, y):
    """Yaw so a template whose front faces local -Y looks at the nearest road sample; returns (yaw, ux, uy)."""
    i, d = T.near(x, y)
    ux, uy = T.x[i] - x, T.y[i] - y
    l = math.hypot(ux, uy) or 1.0
    ux, uy = ux / l, uy / l
    return math.atan2(ux, -uy), ux, uy


def place_lamps(c, skip=lambda s: False, every=LAMP_SPACING):
    T, night = c.T, c.night
    tpl = load_tpl(c.packs, "kenney_racing-kit", "lightPostModern")
    ax, ay = tpl["top"][0] - tpl["base_xy"][0], tpl["top"][1] - tpl["base_xy"][1]
    arm_ang = math.atan2(ay, ax) if math.hypot(ax, ay) > 0.01 else 0.0
    k = 8.0 / tpl["size"][2]
    idx = 0
    sv = 10.0
    side = 1
    while sv < T.length - 6:
        for side in (-1, 1):
            s = sv + (every / 2 if side > 0 else 0)
            if s >= T.length - 6 or skip(s) or T.in_tunnel(s):
                continue
            p = T.pt(s, side * (T.W / 2 + WALL_OFF + WALL_T + 1.2))
            a = T.at(s)
            des = math.atan2(-a["ny"] * side, -a["nx"] * side)
            yaw = des - arm_ang
            z = c.gnd.h(p[0], p[1]) if c.gnd else p[2]
            sc = (k, k, k)
            c.props.add_tpl(tpl, (p[0], p[1], z), yaw, sc, tint=(0.8, 0.82, 0.9), pivot=tpl["base_xy"], uv_dens=c.props.dens)
            hx = (tpl["top"][0] - tpl["base_xy"][0]) * k
            hy = (tpl["top"][1] - tpl["base_xy"][1]) * k
            hxw = p[0] + hx * math.cos(yaw) - hy * math.sin(yaw)
            hyw = p[1] + hx * math.sin(yaw) + hy * math.cos(yaw)
            hz = z + tpl["size"][2] * k
            if night:
                c.neon.box((hxw, hyw, hz - 0.22), (0.9, 0.5, 0.14), yaw, mat=4)
                col = c.pal["lamp"][idx % len(c.pal["lamp"])]
                c.lights.append(((hxw, hyw, hz - 0.5), col, "street", 700.0))
            else:
                c.lights.append(((hxw, hyw, hz - 0.3), "#FFFFFF", "street", 0.0))
            idx += 1
        sv += every


def add_neon_sign(c, x, y, z, ux, uy, w, h, colour_idx):
    """A neon plane at (x, y, z..z+h) facing (ux, uy): frame + brighter core, both emissive."""
    tx, ty = -uy, ux
    for (ww, hh, dz, mat) in ((w, h, 0.0, colour_idx), (w * 0.82, h * 0.7, 0.04, 3)):
        p0 = (x - tx * ww / 2, y - ty * ww / 2, z + (h - hh) / 2)
        p1 = (x + tx * ww / 2, y + ty * ww / 2, z + (h - hh) / 2)
        o = (ux * dz, uy * dz, 0)
        c.neon.quad((p0[0] + o[0], p0[1] + o[1], p0[2]), (p1[0] + o[0], p1[1] + o[1], p1[2]),
                    (p1[0] + o[0], p1[1] + o[1], p0[2] + hh), (p0[0] + o[0], p0[1] + o[1], p0[2] + hh), (1, 1, 1), mat, hint=(ux, uy, 0))


class Placed:
    def __init__(self, T, min_gap):
        self.T, self.items, self.min_gap = T, [], min_gap
        self.segs = []
        self.forbid = []          # (s0, s1, clear): no prop within `clear` m of the barrier on these stretches (the jump landing)

    def ok(self, x, y, r, gap=None):
        T = self.T
        i, d = T.near(x, y)
        if d < r + T.rim[i] + max(T.al[i], T.ar[i]) + (self.min_gap if gap is None else gap):
            return False
        for (f0, f1, clear) in self.forbid:
            for k in range(max(0, int(round((f0 - 6.0) / T.ds))), min(T.n, int(round((f1 + 6.0) / T.ds))), 6):
                if math.hypot(T.x[k] - x, T.y[k] - y) < r + T.rim[k] + clear:
                    return False
        for (px, py, pr) in self.items:
            if math.hypot(px - x, py - y) < r + pr + 2.0:
                return False
        for (ax, ay, bx, by, hw) in self.segs:
            dx, dy = bx - ax, by - ay
            t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
            if math.hypot(x - (ax + t * dx), y - (ay + t * dy)) < r + hw + 2.0:
                return False
        return True

    def add(self, x, y, r):
        self.items.append((x, y, r))


def pick_window_mats(rng):
    base = rng.choice([0, 0, 0, 1, 2])
    return [base] * 6 + [0, 1, 2]


def downtown_dress(c):
    T, rng, pal, night = c.T, c.rng, c.pal, c.night
    W = T.W
    pl = c.placed
    DET = ["building-%s" % ch for ch in "abcdefghijklm"]
    SKY = ["building-skyscraper-%s" % ch for ch in "abcde"]
    LOW = ["low-detail-building-%s" % ch for ch in "abcdefghijklm"] + ["low-detail-building-wide-a", "low-detail-building-wide-b"]
    pk = "kenney_city-kit-commercial"
    budget = c.args.bld_tris
    tris = 0
    count = 0
    sign_n = 0
    for row in range(3):
        s = rng.uniform(0, 12)
        while s < T.length:
            for side in (-1, 1):
                roll = rng.random()
                if tris > budget:
                    continue
                if tris < budget * 0.55 and roll < (0.36 if row == 0 else 0.18):
                    name, kind = rng.choice(DET), "det"
                elif tris < budget * 0.9 and roll < (0.55 if row == 0 else 0.7):
                    name, kind = rng.choice(SKY), "sky"
                else:
                    name, kind = rng.choice(LOW), "low"
                tpl = load_tpl(c.packs, pk, name)
                if kind == "det":
                    k = rng.uniform(11, 15); kz = rng.uniform(1.0, 1.5)
                elif kind == "sky":
                    k = rng.uniform(10, 13); kz = rng.uniform(0.9, 1.2)
                else:
                    k = rng.uniform(12, 18) if tpl["size"][0] < 0.8 else rng.uniform(13, 17); kz = rng.uniform(0.9, 1.5)
                fw, fd = tpl["size"][0] * k, tpl["size"][1] * k
                r = 0.5 * math.hypot(fw, fd) * 0.95
                lat = side * (W / 2 + WALL_OFF + WALL_T + 9.0 + r + row * 30.0 + rng.uniform(0, 3.0))
                p = T.pt(s + rng.uniform(-3, 3), lat)
                if not pl.ok(p[0], p[1], r):
                    continue
                pl.add(p[0], p[1], r)
                yaw, ux, uy = face_road_yaw(T, p[0], p[1])
                z = c.gnd.h(p[0], p[1]) - 0.3
                tint = rgb(rng.choice(pal["tints"]))
                glass_to = []
                c.bld.add_tpl(tpl, (p[0], p[1], z), yaw, (k, k, k * kz), tint=tint, glass_to=glass_to if night else None,
                              glass_prob=rng.uniform(0.25, 0.6), glass_mats=pick_window_mats(rng), rng=rng, glass_dark=0.16 if night else 0.9)
                for pts, m in glass_to:
                    c.win.quad(pts[0], pts[1], pts[2], pts[3], (1, 1, 1), m) if len(pts) == 4 else c.win.tri(pts[0], pts[1], pts[2], (1, 1, 1), m)
                tris += tpl["tris"]
                count += 1
                if night and row == 0 and rng.random() < 0.22:
                    sz = tpl["size"][2] * k * kz
                    hh = rng.choice([1.4, 4.5, 3.0])
                    ww = 4.5 if hh < 2 else 1.3
                    add_neon_sign(c, p[0] + ux * (fd / 2 + 0.25), p[1] + uy * (fd / 2 + 0.25), min(sz - hh - 1, rng.uniform(5, 14)), ux, uy, ww, hh, rng.choice([0, 1, 2]))
                    sign_n += 1
            s += rng.uniform(8, 14)
    c.stats["buildings"] = count
    c.stats["signs"] = sign_n
    # billboards and construction barriers (row-0 side, facing the road)
    bb = load_tpl(c.packs, "kenney_racing-kit", "billboardLow")
    nb = 0
    for _ in range(60):
        if nb >= 9:
            break
        s = rng.uniform(0, T.length)
        side = rng.choice((-1, 1))
        lat = side * (W / 2 + WALL_OFF + WALL_T + 4.5)
        p = T.pt(s, lat)
        if T.in_tunnel(s) or not pl.ok(p[0], p[1], 4.0) or T.dist(p[0], p[1]) < W / 2 + 4.0:
            continue
        pl.add(p[0], p[1], 4.0)
        yaw, ux, uy = face_road_yaw(T, p[0], p[1])
        panels = []
        z = c.gnd.h(p[0], p[1])
        c.props.add_tpl(bb, (p[0], p[1], z), yaw, (9, 9, 9), panel_to=panels, panel_mat=rng.choice([0, 1, 2]))
        for pts, m in panels:
            c.neon.quad(pts[0], pts[1], pts[2], pts[3], (1, 1, 1), m) if len(pts) == 4 else c.neon.tri(pts[0], pts[1], pts[2], (1, 1, 1), m)
        nb += 1
    bw = load_tpl(c.packs, "kenney_racing-kit", "barrierWall")
    py = load_tpl(c.packs, "kenney_racing-kit", "pylon")
    for _ in range(14):
        s = rng.uniform(0, T.length)
        if T.in_tunnel(s):
            continue
        side = rng.choice((-1, 1))
        a = T.at(s)
        yaw = math.atan2(a["ty"], a["tx"])
        for q in range(rng.randint(2, 4)):
            p = T.pt(s + q * 5.2, side * (W / 2 + WALL_OFF + WALL_T + 3.2))
            z = c.gnd.h(p[0], p[1])
            c.props.add_tpl(bw, (p[0], p[1], z), yaw, (5, 4, 7), tint=(1, 1, 1))
        for q in range(3):
            p = T.pt(s - 3 - q * 1.6, side * (W / 2 + WALL_OFF + WALL_T + 2.4))
            c.props.add_tpl(py, (p[0], p[1], c.gnd.h(p[0], p[1])), 0, (8, 8, 8))
    # skyline: tall silhouettes far out
    far = 0
    for _ in range(400):
        if far >= 36:
            break
        ang = rng.uniform(0, 2 * math.pi)
        cx = (c.bbox[0] + c.bbox[1]) / 2 + math.cos(ang) * rng.uniform(150, 260)
        cy = (c.bbox[2] + c.bbox[3]) / 2 + math.sin(ang) * rng.uniform(110, 210)
        if not (c.bbox[0] + 20 < cx < c.bbox[1] - 20 and c.bbox[2] + 20 < cy < c.bbox[3] - 20):
            continue
        name = rng.choice(SKY[:3] + LOW[:6])
        tpl = load_tpl(c.packs, pk, name)
        k = rng.uniform(14, 22)
        r = 0.5 * math.hypot(tpl["size"][0], tpl["size"][1]) * k
        if not pl.ok(cx, cy, r):
            continue
        pl.add(cx, cy, r)
        glass_to = []
        yaw = rng.uniform(0, 6.28)
        c.bld.add_tpl(tpl, (cx, cy, c.gnd.h(cx, cy) - 0.3), yaw, (k, k, k * rng.uniform(1.2, 2.2)), tint=rgb(rng.choice(pal["tints"])),
                      glass_to=glass_to if night else None, glass_prob=0.45, glass_mats=pick_window_mats(rng), rng=rng, glass_dark=0.16 if night else 0.9)
        for pts, m in glass_to:
            c.win.quad(pts[0], pts[1], pts[2], pts[3], (1, 1, 1), m) if len(pts) == 4 else c.win.tri(pts[0], pts[1], pts[2], (1, 1, 1), m)
        far += 1
    c.stats["skyline"] = far


def downtown_ground_color(c):
    T, prof, pal = c.T, c.prof, c.pal
    g, w, e = rgb(pal["ground"]), rgb(pal["walk"]), rgb(pal["embank"])

    def color(x, y, z, sz):
        i, d = T.near(x, y)
        near = prof[i]
        if d < c.gnd.rin + max(5.0, abs(near) * 1.15) and abs(near) > 0.6:
            return e
        if d < T.W / 2 + 10:
            return w
        return g
    return color


def build_cross_streets(c):
    T = c.T
    col = rgb(c.pal["asphalt"])
    for r in T.d["ramps"]:
        a = T.at(r["s"] + r["len"] / 2)
        for side in (-1, 1):
            e0 = T.W / 2 + WALL_OFF + WALL_T
            p0 = (a["x"] + a["nx"] * side * e0, a["y"] + a["ny"] * side * e0)
            p1 = (a["x"] + a["nx"] * side * (e0 + 70), a["y"] + a["ny"] * side * (e0 + 70))
            c.placed.segs.append((p0[0], p0[1], p1[0], p1[1], 7.0))
            n = 28
            for i in range(n):
                ta, tb = i / n, (i + 1) / n
                def pp(t, off):
                    x = p0[0] + (p1[0] - p0[0]) * t + a["tx"] * off
                    y = p0[1] + (p1[1] - p0[1]) * t + a["ty"] * off
                    return (x, y, c.gnd.h(x, y) + 0.04)
                c.struct.quad(pp(ta, -6), pp(tb, -6), pp(tb, 6), pp(ta, 6), col, 0,
                              [(1500 + i * 3.0, 0), (1500 + i * 3.0 + 2.5, 0), (1500 + i * 3.0 + 2.5, 12), (1500 + i * 3.0, 12)], hint=(0, 0, 1))
                if i % 3 == 0:
                    c.marks.quad(pp(ta, -0.12), pp(tb - 0.01, -0.12), pp(tb - 0.01, 0.12), pp(ta, 0.12), (1, 1, 1), 1, hint=(0, 0, 1))


# ---------------------------------------------------------------- boardwalk
SEA_Z = -0.35
DISC = (374.0, -212.0, 48.0)


def sea_sd(x, y):
    """Signed distance to the sea (negative inside). Sea = north of y=78, the bay east of x=372 (y -196..-26) and
    everything east of x=415 / south of y=-262, minus the sandbar disc."""
    big = 1e5
    parts = [
        sd_rect(x, y, -big, big, 96, big),
        sd_rect(x, y, 372, big, -196, -26),
        sd_rect(x, y, 415, big, -big, big),
        sd_rect(x, y, -big, big, -big, -262),
    ]
    d = min(parts)
    disc = math.hypot(x - DISC[0], y - DISC[1]) - DISC[2]
    return max(d, -disc)


def sea_base(x, y):
    t = max(0.0, min(1.0, -sea_sd(x, y) / 14.0))
    return 0.04 - 2.1 * smoothstep(t)


def boardwalk_ground_color(c):
    T = c.T
    sand, wet, bed = rgb("#EBD8A3"), rgb("#CDB886"), rgb("#7FB8B0")
    walk, emb = rgb("#D7C38F"), rgb("#CDB786")

    def color(x, y, z, sz):
        if z < SEA_Z - 0.1:
            return bed
        if z < 0.0:
            return wet
        i, d = T.near(x, y)
        if d < T.W / 2 + 6 and abs(c.prof[i] - sea_base(x, y)) > 0.4:
            return emb
        return sand if d > T.W / 2 + 4 else walk
    return color


def pier_range(T):
    idx = [i for i in range(T.n) if T.z[i] > 0.3 and sea_sd(T.x[i], T.y[i]) < 0.0]
    if not idx:
        return None, None
    mask = np.zeros(T.n, dtype=bool)
    mask[idx] = True
    return (float(T.s[idx[0]]), float(T.s[idx[-1]])), mask


def build_pier(c, rng_):
    T, S = c.T, c.struct
    pr = c.pier
    if not pr:
        return
    s0, s1 = pr
    wood = rgb("#9B7348")
    dark = rgb("#6E4F2E")
    loft(S, T, s0, s1, -T.W / 2 - 1.0, T.W / 2 + 1.0, -0.7, -0.02, wood, faces="abu", isl=1)
    sv = s0 + 2.0
    while sv < s1:
        for lat in (-T.W / 2 + 0.4, T.W / 2 - 0.4):
            p = T.pt(sv, lat)
            c.struct.prism((p[0], p[1]), 0.32, SEA_Z - 1.8, p[2] - 0.5, 6, dark)
        a = T.at(sv)
        sv += 8.0


def boardwalk_dress(c):
    T, rng, night = c.T, c.rng, c.night
    W, pl = T.W, c.placed
    pk_n, pk_r, pk_c = "kenney_nature-kit", "kenney_racing-kit", "kenney_city-kit-commercial"
    edge = W / 2 + WALL_OFF + WALL_T
    land = lambda x, y: sea_sd(x, y) > 6.0
    # market zone: samples on the inland street
    market = [i for i in range(T.n) if T.y[i] < -55 and T.x[i] < 345 and sea_sd(T.x[i], T.y[i]) > 40]
    ms = (float(T.s[market[0]]), float(T.s[market[-1]])) if market else (0, 0)
    # low colourful buildings along the market street
    LOWS = ["low-detail-building-%s" % ch for ch in "abcdefghijklm"] + ["low-detail-building-wide-a", "low-detail-building-wide-b"]
    DETS = ["building-%s" % ch for ch in "abcdefghijklm"]
    nb = 0
    for row in range(2):
        s = ms[0] + rng.uniform(0, 8)
        while s < ms[1]:
            for side in (-1, 1):
                use_det = nb % 4 == 0 and c.stats.get("btris", 0) < 14000
                name = rng.choice(DETS if use_det else LOWS)
                tpl = load_tpl(c.packs, pk_c, name)
                k = rng.uniform(7, 10) if use_det else rng.uniform(8, 11)
                kz = rng.uniform(0.9, 1.3) if use_det else rng.uniform(0.35, 0.6)
                fw, fd = tpl["size"][0] * k, tpl["size"][1] * k
                r = 0.5 * math.hypot(fw, fd) * 0.95
                lat = side * (edge + 8.0 + r + row * 24 + rng.uniform(0, 3))
                p = T.pt(s + rng.uniform(-2, 2), lat)
                if not (pl.ok(p[0], p[1], r) and land(p[0], p[1])):
                    continue
                pl.add(p[0], p[1], r)
                yaw, ux, uy = face_road_yaw(T, p[0], p[1])
                c.bld.add_tpl(tpl, (p[0], p[1], c.gnd.h(p[0], p[1]) - 0.1), yaw, (k, k, k * kz), tint=rgb(rng.choice(c.pal["tints"])), glass_dark=0.9, pastel=True)
                c.stats["btris"] = c.stats.get("btris", 0) + (tpl["tris"])
                nb += 1
            s += rng.uniform(10, 17)
    c.stats["buildings"] = nb
    # stalls (racing-kit tents) on the market street shoulders
    tent = load_tpl(c.packs, pk_r, "tent")
    tentl = load_tpl(c.packs, pk_r, "tentLong")
    ns = 0
    s = ms[0] + 10
    while s < ms[1] and ns < 14:
        side = rng.choice((-1, 1))
        p = T.pt(s, side * (edge + 3.5))
        if pl.ok(p[0], p[1], 3.0) or True:
            if T.dist(p[0], p[1]) > edge + 2.0 and land(p[0], p[1]):
                yaw, ux, uy = face_road_yaw(T, p[0], p[1])
                c.props.add_tpl(rng.choice([tent, tentl]), (p[0], p[1], c.gnd.h(p[0], p[1])), yaw, (6, 6, 6), tint=rgb(rng.choice(c.pal["tints"])), pastel=True)
                pl.add(p[0], p[1], 3.5)
                ns += 1
        s += rng.uniform(16, 26)
    # palms along the inland side of the roads
    palms = [load_tpl(c.packs, pk_n, n) for n in ("tree_palm", "tree_palmTall", "tree_palmBend", "tree_palmDetailedTall")]
    npalm = 0
    s = 4.0
    while s < T.length and npalm < c.args.palms:
        for side in (-1, 1):
            p = T.pt(s + rng.uniform(-3, 3), side * (edge + rng.uniform(3.0, 11.0)))
            if T.dist(p[0], p[1]) < edge + 2.5 or not land(p[0], p[1]) or not pl.ok(p[0], p[1], 1.0, 2.0):
                continue
            if pl.items and False:
                continue
            pl.add(p[0], p[1], 1.5)
            k = rng.uniform(4.5, 7.0)
            c.props.add_tpl(rng.choice(palms), (p[0], p[1], c.gnd.h(p[0], p[1])), rng.uniform(0, 6.28), (k, k, k * rng.uniform(0.9, 1.2)))
            npalm += 1
        s += rng.uniform(5, 9)
    c.stats["palms"] = npalm
    # beach clusters: platform + parasol (+ small tent) on the sea side of the beachfront
    plat = load_tpl(c.packs, pk_n, "platform_beach")
    para = [load_tpl(c.packs, pk_c, n) for n in ("detail-parasol-a", "detail-parasol-b")]
    ntent = load_tpl(c.packs, pk_n, "tent_detailedOpen")
    ncl = 0
    s = 20.0
    while s < T.length and ncl < 26:
        a = T.at(s)
        for side in (-1, 1):
            p = T.pt(s, side * (edge + rng.uniform(5.0, 12.0)))
            if not (land(p[0], p[1]) and sea_sd(p[0], p[1]) < 60 and T.dist(p[0], p[1]) > edge + 3.0):
                continue
            if not pl.ok(p[0], p[1], 3.5, 3.0):
                continue
            pl.add(p[0], p[1], 3.5)
            z = c.gnd.h(p[0], p[1])
            yaw = rng.uniform(0, 6.28)
            c.props.add_tpl(plat, (p[0], p[1], z), yaw, (5.5, 5.5, 5.5), tint=(1, 1, 1))
            for dx, dy in ((-1.6, 0.8), (1.5, -0.9)):
                q = (p[0] + dx, p[1] + dy)
                c.props.add_tpl(rng.choice(para), (q[0], q[1], z + 0.25), rng.uniform(0, 6.28), (7, 7, 7), tint=rgb(rng.choice(c.pal["tints"])))
            if rng.random() < 0.4:
                c.props.add_tpl(ntent, (p[0] + 4.5, p[1], z), yaw, (6, 6, 6))
            ncl += 1
        s += rng.uniform(22, 38)
    c.stats["clusters"] = ncl
    # grandstand near the start (left side), flags and banner towers along the start straight
    gs = load_tpl(c.packs, pk_r, "grandStandCovered")
    for off in (24.0, 50.0):
        p = T.pt(off, edge + 5.0 + gs["size"][1] * 3.5)
        yaw, ux, uy = face_road_yaw(T, p[0], p[1])
        c.props.add_tpl(gs, (p[0], p[1], c.gnd.h(p[0], p[1])), yaw, (13, 7, 7), tint=(1, 1, 1))
        pl.add(p[0], p[1], 10.0)
    flag = [load_tpl(c.packs, pk_r, n) for n in ("flagCheckers", "flagRed", "flagGreen")]
    for i in range(10):
        for side in (-1, 1):
            p = T.pt(8.0 + i * 14.0, side * (edge + 1.6))
            c.props.add_tpl(flag[(i + (side > 0)) % 3], (p[0], p[1], c.gnd.h(p[0], p[1])), math.atan2(T.at(8.0)["ty"], T.at(8.0)["tx"]), (7, 7, 7), pivot=None)
    bt = load_tpl(c.packs, pk_r, "bannerTowerRed")
    for sv in (4.0, 100.0):
        for side in (-1, 1):
            p = T.pt(sv, side * (edge + 3.5))
            c.props.add_tpl(bt, (p[0], p[1], c.gnd.h(p[0], p[1])), 0, (6, 6, 6))
    # rocks / bushes on the sandbar and dune
    bush = load_tpl(c.packs, pk_n, "plant_bush")
    rock = load_tpl(c.packs, pk_n, "rock_largeA")
    for _ in range(40):
        s = rng.uniform(0, T.length)
        side = rng.choice((-1, 1))
        p = T.pt(s, side * (edge + rng.uniform(2.5, 9)))
        if T.dist(p[0], p[1]) < edge + 2 or not land(p[0], p[1]):
            continue
        k = rng.uniform(4, 8)
        c.props.add_tpl(rng.choice([bush, bush, rock]), (p[0], p[1], c.gnd.h(p[0], p[1])), rng.uniform(0, 6.28), (k, k, k), tint=(1, 1, 1))


# ---------------------------------------------------------------- barriers (shared-mesh instances)
def tpl_mesh(name, T, tint, mat):
    """A Blender mesh from a loaded template (local coordinates, per-face colour as a vertex colour)."""
    me = bpy.data.meshes.new(name)
    me.from_pydata(T["P"].tolist(), [], T["polys"])
    me.update()
    ca = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    flat = []
    for poly, col in zip(T["polys"], T["col"]):
        flat.extend((col[0] * tint[0] * LIT_GAIN, col[1] * tint[1] * LIT_GAIN, col[2] * tint[2] * LIT_GAIN, 1.0) * len(poly))
    ca.data.foreach_set("color", flat)
    me.materials.append(mat)
    return me


def vcol_mat(name, rough=0.85):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = rough
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Col"
    nt.links.new(vc.outputs["Color"], b.inputs["Base Color"])
    return m


def build_barriers(c, scene, kinds=None, pick=None):
    """One barrier type per role, repeated along the sim wall line (research §2.2): Racing Kit `railDouble` on the outside of
    bends, `barrierWall` everywhere else. Pieces are ~2 m, placed on the tangent at their centre with the road-facing face
    exactly on the wall line (W/2 + wallOffset), pitched / rolled with the road, 4 % overlapped so curves show no gap.
    Each kind is ONE Blender mesh shared by every piece (a few KB in the GLB); screen/track3d.js merges them into
    InstancedMeshes. The asphalt runs under the barrier foot, so pieces sink 6 cm into it. Tunnel stretches have real walls.
    With `kinds` ({kind: template}) and `pick(T, i, side, s) -> kind` (the fair): its own pieces, one per exported 2 m segment, see edge_pieces."""
    if kinds is not None:
        return edge_pieces(c, scene, kinds, pick)
    T, night = c.T, c.night
    mat = vcol_mat("barrier")
    kinds = {
        "rail": (load_tpl(c.packs, "kenney_racing-kit", "railDouble", smart=False), RAIL_LEN, RAIL_H, RAIL_T, (0.4, 0.45, 0.62) if night else (1, 1, 1)),
        "wall": (load_tpl(c.packs, "kenney_racing-kit", "barrierWall", smart=False), WALLP_LEN, WALLP_H, WALLP_T, (0.4, 0.45, 0.62) if night else (1, 1, 1)),
    }
    meshes = {k: tpl_mesh("barrier_" + k, v[0], v[4], mat) for k, v in kinds.items()}
    n = int(math.ceil(T.length / RAIL_LEN))
    step = T.length / n
    count = {"rail": 0, "wall": 0}
    for side in (-1, 1):
        for k in range(n):
            sm = (k + 0.5) * step
            if T.in_tunnel(sm):
                continue
            i, _ = T.sidx(sm)
            kind = "rail" if T.outside[i] == side else "wall"
            tpl, plen, ph, pt, _tint = kinds[kind]
            sz = tpl["size"]
            along = 0 if sz[0] >= sz[1] else 1
            thick = 1 - along
            sc = [1.0, 1.0, ph / sz[2]]
            sc[along] = step * 1.04 / sz[along]
            sc[thick] = pt / sz[thick]
            latf = lambda v: side * (T.edge(v, side) + pt / 2)          # the road-facing face sits on the sim wall (width / apron aware)
            lat = latf(sm)
            ap = T.at(sm)["al" if side > 0 else "ar"]
            pos = Vector(T.pt(sm, lat, -0.06 - 0.1 * min(1.0, ap)))      # on a dirt apron the foot meets the ground, 12 cm below the road plane
            f = (Vector(T.pt(sm + 0.5, latf(sm + 0.5))) - Vector(T.pt(sm - 0.5, latf(sm - 0.5)))).normalized()
            lv = Vector(T.pt(sm, lat + 1.0)) - Vector(T.pt(sm, lat))
            lv = (lv - f * lv.dot(f)).normalized()
            up = f.cross(lv).normalized()
            ex, ey = (f, lv) if along == 0 else (-lv, f)
            R = Matrix(((ex.x, ey.x, up.x), (ex.y, ey.y, up.y), (ex.z, ey.z, up.z)))
            o = bpy.data.objects.new("inst_%s_%d" % (kind, count[kind]), meshes[kind])
            o.matrix_world = Matrix.Translation(pos) @ R.to_4x4() @ Matrix.Diagonal((sc[0], sc[1], sc[2], 1.0))
            scene.collection.objects.link(o)
            count[kind] += 1
    c.stats["rails"], c.stats["wallpieces"] = count["rail"], count["wall"]


def edge_pieces(c, scene, kinds, pick):
    """The fair's hard edges (docs/31 "Barrier style"): one piece per exported 2 m sample segment and side, standing on the SIM wall exactly: the piece's road face
    is the vertical plane through the two segment-end points `lateral = w/2 + apron + WALL_OFF` out along the segment's own normal (what `locate` / `wallOffset`
    measure), so the drawn face is the driven wall to the millimetre (the road ribbon is the smooth curve through the same samples, a few cm apart in a tight bend).
    Pieces are pitched with the road but not rolled with the bank (the face stays vertical), 4 % longer than their segment (no gaps), sunk 6 cm. `pick` chooses the kind.
    Templates: x = along, y = thickness (symmetric), z up (world.kit.barrier_tpls)."""
    T = c.T
    S = T.d["samples"]
    n0 = len(S)
    mat = vcol_mat("barrier")
    meshes = {k: tpl_mesh("barrier_" + k, tpl, (1.0, 1.0, 1.0), mat) for k, tpl in kinds.items()}
    count = {k: 0 for k in kinds}
    for side in (-1, 1):
        for i in range(n0):
            a, b = S[i], S[(i + 1) % n0]
            sm = a["s"] + 0.5 * ((b["s"] if i + 1 < n0 else T.length) - a["s"])
            if T.in_tunnel(sm):
                continue
            kind = pick(T, T.sidx(sm)[0], side, sm)
            tpl = kinds[kind]
            thick = tpl["size"][1]
            ux, uy = b["x"] - a["x"], b["y"] - a["y"]
            ul = math.hypot(ux, uy)
            ux, uy = ux / ul, uy / ul
            lns = (-uy, ux)                                       # the segment's left normal
            pts = []
            for p in (a, b):
                lat = side * (p.get("w", T.W) / 2 + (p.get("al", 0.0) if side > 0 else p.get("ar", 0.0)) + WALL_OFF)
                pts.append(Vector((p["x"] + lns[0] * lat, p["y"] + lns[1] * lat, p["z"] + lat * math.sin(math.radians(p["bank"])))))
            f = (pts[1] - pts[0])
            plen = f.length
            f.normalize()
            lv = Vector((-f.y, f.x, 0.0)).normalized()            # horizontal, perpendicular to the chord: the face stays vertical
            up = f.cross(lv).normalized()
            bank = math.radians(0.5 * (a["bank"] + b["bank"]))
            drop = max(0.0, -side * thick * math.sin(bank))      # the road falls away behind the face: sink the foot to the road plane under the back
            mid = (pts[0] + pts[1]) * 0.5 + lv * (side * thick / 2) - Vector((0.0, 0.0, 0.06 + drop))
            R = Matrix(((f.x, lv.x, up.x), (f.y, lv.y, up.y), (f.z, lv.z, up.z)))
            o = bpy.data.objects.new("inst_%s_%d" % (kind, count[kind]), meshes[kind])
            o.matrix_world = Matrix.Translation(mid) @ R.to_4x4() @ Matrix.Diagonal((plen * 1.04 / tpl["size"][0], 1.0, 1.0, 1.0))
            scene.collection.objects.link(o)
            count[kind] += 1
    for k, v in count.items():
        c.stats["barrier_" + k] = v


# ---------------------------------------------------------------- start gantry
def build_gantry(c):
    T = c.T
    tpl = load_tpl(c.packs, "kenney_racing-kit", "overheadLights")
    if getattr(c, "park", False):                        # festival gantry: red beam, yellow lights, white posts
        t2 = dict(tpl)
        rgbl = lambda v: tuple(lin1(q / 255.0) for q in v)
        out = []
        for cc in tpl["col"]:
            if abs(cc[0] - lin1(141 / 255.0)) < 0.02:            # grey -> cream
                out.append(rgbl((244, 238, 226)))
            elif cc[0] > 0.8 and cc[1] < 0.5:                    # salmon (the lights) -> sun yellow
                out.append(rgbl((255, 210, 63)))
            else:                                                # white (the beam, posts) -> circuit red
                out.append(rgbl((226, 62, 54)))
        t2["col"] = out
        tpl = t2
    a = T.at(1.5)
    k = (2 * a["hw"] + 3.0) / tpl["size"][0]
    gz = getattr(c, "gantry_z", 6.2)                       # z scale: the bar's underside sits at 0.5 * gz * 0.694 / 0.694 ... = 0.5 * gz m
    yaw = math.atan2(a["ny"], a["nx"])
    c.props.add_tpl(tpl, (a["x"], a["y"], a["z"] - 0.05), yaw, (k, 3.2 if gz < 8 else 7.0, gz), tint=(1, 1, 1))
    if c.night:
        for side in (-1, 1):
            p = T.pt(1.5, side * (T.W / 2 + 0.8), 0.0)
            c.neon.box((p[0], p[1], p[2]), (0.5, 0.5, tpl["size"][2] * 6.2), yaw, mat=(0 if side > 0 else 1))
        c.lights.append((T.pt(1.5, 0.0, 6.2 * tpl["size"][2] - 1.0), "#FFFFFF", "gantry", 0.0))
    c.lights.append((T.pt(1.5, 0.0, 6.0), "#FFFFFF", "gantry", 0.0))
    if hasattr(c, "rec"):                                   # record the gantry: bar underside at ~0.5 * z scale (the bar spans z 0.5..0.69 of the template)
        rec(c, "gantry", a["x"], a["y"], a["z"], 1.5, 0.5 * gz)


# ---------------------------------------------------------------- bake
def setup_cycles(scene, samples):
    scene.render.engine = "CYCLES"
    cy = scene.cycles
    cy.samples = samples
    cy.use_adaptive_sampling = False
    cy.use_denoising = False                 # baking is not denoised by Cycles; we run the OIDN compositor node ourselves
    cy.max_bounces = 4
    cy.diffuse_bounces = 3
    cy.glossy_bounces = 1
    cy.transmission_bounces = 0
    cy.caustics_reflective = False
    cy.caustics_refractive = False
    cy.device = "CPU"
    try:
        pref = bpy.context.preferences.addons["cycles"].preferences
        pref.compute_device_type = "CUDA"
        pref.get_devices()
        for d in pref.devices:
            d.use = d.type == "CUDA"
        if any(d.use for d in pref.devices):
            cy.device = "GPU"
    except Exception as e:
        log("GPU unavailable:", e)
    log("cycles device", cy.device)


def sun_vector():
    """Unit vector towards the sun (sim frame, z up): SUN_ELEV above the horizon, azimuth SUN_AZ (deg from +x)."""
    el, az = math.radians(SUN_ELEV), math.radians(SUN_AZ)
    return Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))


def make_world(scene, night, pal):
    w = bpy.data.worlds.new("w")
    scene.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes["Background"]
    if night:
        bg.inputs[0].default_value = (0.02, 0.04, 0.10, 1)
        bg.inputs[1].default_value = 2.5
    else:
        bg.inputs[0].default_value = (*rgb(pal["sky"]), 1)       # sky fill #8FD3FF
        bg.inputs[1].default_value = 1.0


def add_lights(scene, c, night, lamp_power, pal):
    if night:
        moon = bpy.data.lights.new("moon", "SUN")
        moon.energy = 0.25
        moon.color = (0.55, 0.65, 1.0)
        moon.angle = math.radians(8)
        mo = bpy.data.objects.new("moon", moon)
        mo.rotation_euler = Vector((-0.4, -0.5, -0.75)).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(mo)
    else:
        sun = bpy.data.lights.new("sun", "SUN")
        sun.energy = 5.0                                          # sin(30 deg) = 0.5: the same flat-ground light as 3.4 at 45 deg, +45 %
        sun.color = rgb(pal["sun"])                               # warm key #FFE2B0
        sun.angle = math.radians(4)
        so = bpy.data.objects.new("sun", sun)
        so.rotation_euler = (-sun_vector()).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(so)
    n = 0
    for (pos, col, kind, power) in c.lights:
        if power <= 0:
            continue
        L = bpy.data.lights.new("L%d" % n, "POINT")
        L.energy = power * lamp_power
        L.color = rgb(col)
        L.shadow_soft_size = 0.35
        o = bpy.data.objects.new("L%d" % n, L)
        o.location = Vector(pos)
        scene.collection.objects.link(o)
        n += 1
    return n


def uv_pack(objs, margin_px, size, rotate=True):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(udim_source="ACTIVE_UDIM", rotate=rotate, margin_method="FRACTION", margin=margin_px / float(size),
                            shape_method="AABB")
    bpy.ops.object.mode_set(mode="OBJECT")


def uv_fill(objs):
    """Fraction of the 0..1 UV square covered by the faces of `objs` (lightmap layer)."""
    tot = 0.0
    for o in objs:
        me = o.data
        uv = me.uv_layers["lightmap"].data
        n = len(me.loops)
        a = np.empty(n * 2)
        uv.foreach_get("uv", a)
        a = a.reshape(-1, 2)
        for p in me.polygons:
            q = a[p.loop_start:p.loop_start + p.loop_total]
            x, y = q[:, 0], q[:, 1]
            tot += abs(float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))) / 2
    return tot


def mk_baked_mat(name, img, uvname):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    b.inputs["Roughness"].default_value = 1.0
    t = nt.nodes.new("ShaderNodeTexImage")
    t.image = img
    t.interpolation = "Linear"
    u = nt.nodes.new("ShaderNodeUVMap")
    u.uv_map = uvname
    nt.links.new(u.outputs["UV"], t.inputs["Vector"])
    nt.links.new(t.outputs["Color"], b.inputs["Emission Color"])
    b.inputs["Emission Strength"].default_value = 1.0
    return m


def mk_src_mat(name, img):
    """Bake source: the vertex colour as base colour, `img` the active image node (the bake target)."""
    src = bpy.data.materials.new(name)
    src.use_nodes = True
    nt = src.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = 0.95
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Col"
    nt.links.new(vc.outputs["Color"], b.inputs["Base Color"])
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.nodes.active = tex
    return src


def bake_pass(objs, kind, margin):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if kind == "light":                       # irradiance only: no albedo, no emission of the target itself
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, margin=margin, margin_type="EXTEND", use_clear=True)
    else:                                     # albedo x lighting (+ own emission)
        bpy.ops.object.bake(type="COMBINED", pass_filter={"EMIT", "DIRECT", "INDIRECT", "DIFFUSE"}, margin=margin, margin_type="EXTEND", use_clear=True)


def denoise(img, size):
    """OIDN through Blender's compositor Denoise node on a float image -> float (size, size, 4) array. Own scene: no camera needed."""
    sc = bpy.data.scenes.new("dn")
    ng = bpy.data.node_groups.new("dn", "CompositorNodeTree")
    sc.compositing_node_group = ng
    ni = ng.nodes.new("CompositorNodeImage")
    ni.image = img
    dn = ng.nodes.new("CompositorNodeDenoise")
    dn.inputs["HDR"].default_value = False        # the atlas is already clamped to 0..1
    out = ng.nodes.new("NodeGroupOutput")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    ng.links.new(ni.outputs["Image"], dn.inputs["Image"])
    ng.links.new(dn.outputs["Image"], out.inputs[0])
    sc.render.resolution_x = sc.render.resolution_y = size
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "OPEN_EXR"
    sc.render.image_settings.color_depth = "32"
    tmp = os.path.join(bpy.app.tempdir, "dn_%s.exr" % img.name)
    sc.render.filepath = tmp
    bpy.ops.render.render(write_still=True, scene=sc.name)
    r = bpy.data.images.load(tmp)
    a = np.array(r.pixels[:], dtype=np.float32).reshape(size, size, 4)
    bpy.data.images.remove(r)
    bpy.data.scenes.remove(sc)
    return a


def srgb_encode(a):
    a = np.clip(a, 0.0, 1.0)
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * np.power(a, 1 / 2.4) - 0.055)


def finish_atlas(name, img, size, gain, path):
    """Denoise the float bake, scale by `gain`, store as an 8-bit sRGB image (PNG scratch copy at `path`; the GLB gets a JPEG)."""
    raw = np.array(img.pixels[:], dtype=np.float32).reshape(size, size, 4)
    # clamp to what the 8-bit atlas can hold BEFORE denoising: a neon-lit texel at 100x must not bleed into its neighbours
    lin0 = np.clip(raw[:, :, :3] * gain, 0.0, 1.0)
    tmp = bpy.data.images.new(name + "_in", size, size, alpha=False, float_buffer=True)
    tmp.colorspace_settings.name = "Linear Rec.709"
    pix = np.ones((size, size, 4), dtype=np.float32)
    pix[:, :, :3] = lin0
    tmp.pixels = pix.ravel().tolist()
    a = denoise(tmp, size)
    lin = np.clip(a[:, :, :3], 0.0, 1.0)
    lum = lambda v: v[:, :, 0] * 0.2 + v[:, :, 1] * 0.7 + v[:, :, 2] * 0.1
    log("%s atlas luminance mean %.3f p50 %.3f p95 %.3f max %.3f (x%.2f); noise removed: rms %.4f" % (
        name, lum(lin).mean(), np.percentile(lum(lin), 50), np.percentile(lum(lin), 95), lum(lin).max(), gain,
        float(np.sqrt(np.mean((lin0 - lin) ** 2)))))
    enc = np.zeros((size, size, 4), dtype=np.float32)
    enc[:, :, :3] = srgb_encode(lin)
    enc[:, :, 3] = 1.0
    out = bpy.data.images.new(name, size, size, alpha=False)
    out.colorspace_settings.name = "sRGB"
    out.pixels = enc.ravel().tolist()
    out.filepath_raw = path
    out.file_format = "PNG"
    out.save()
    return out


# ---------------------------------------------------------------- preview
def bloom(path, strength):
    im = bpy.data.images.load(path)
    w, h = im.size
    a = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)
    rgbp = a[:, :, :3]
    bright = np.clip(rgbp - 0.55, 0, None)
    acc = np.zeros_like(bright)
    cur = bright
    for lvl in range(5):
        k = 2 ** (lvl + 1)
        # box blur by repeated shifted sums at a downscaled resolution
        small = cur[:(h // k) * k, :(w // k) * k].reshape(h // k, k, w // k, k, 3).mean(axis=(1, 3))
        for _ in range(3):
            p = np.pad(small, ((1, 1), (1, 1), (0, 0)), mode="edge")
            small = (p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:] + 4 * p[1:-1, 1:-1]) / 8.0
        up = np.repeat(np.repeat(small, k, axis=0), k, axis=1)
        full = np.zeros_like(bright)
        full[:up.shape[0], :up.shape[1]] = up
        acc += full * (0.5 ** lvl)
    a[:, :, :3] = np.clip(rgbp + acc * strength, 0, 1)
    im.pixels = a.ravel().tolist()
    im.filepath_raw = path
    im.file_format = "PNG"
    im.save()
    bpy.data.images.remove(im)


VIEWS = None        # --views a,b limits the previews (tuning)


def render_view(scene, cam_pos, target, path, night, lens=26):
    if VIEWS and not any(("-" + v + ".png") in path for v in VIEWS):
        return
    cam_d = bpy.data.cameras.new("pcam")
    cam_d.lens = lens
    cam_d.clip_end = 3000
    cam = bpy.data.objects.new("pcam", cam_d)
    scene.collection.objects.link(cam)
    cam.location = Vector(cam_pos)
    cam.rotation_euler = (Vector(target) - Vector(cam_pos)).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    if night:
        bloom(path, 0.9)
    bpy.data.objects.remove(cam, do_unlink=True)
    log("preview", path)


def render_previews(scene, c, base, args):
    T, night = c.T, c.night
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1600, 900
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "Standard"
    scene.cycles.max_bounces = 2
    # runtime-like key + hemisphere for the unbaked pieces
    for o in [o for o in scene.objects if o.type == "LIGHT"]:
        bpy.data.objects.remove(o, do_unlink=True)
    sun = bpy.data.lights.new("psun", "SUN")
    sun.energy = 1.0 if night else 3.0
    sun.color = (0.6, 0.7, 1.0) if night else (1.0, 0.95, 0.85)
    so = bpy.data.objects.new("psun", sun)
    so.rotation_euler = Vector((-0.5, 0.4, -0.75)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(so)
    w = scene.world.node_tree.nodes["Background"]
    w.inputs[0].default_value = (0.03, 0.05, 0.12, 1) if night else (0.45, 0.68, 1.0, 1)
    w.inputs[1].default_value = 1.0
    root, ext = os.path.splitext(base)
    if args.shots:                                   # --shots file.json: [{name, from: [s, lat, up] | pos: [x, y, z], to: [s, lat, up] | target: [x, y, z], lens}]
        for sh in json.load(open(args.shots, encoding="utf-8")):
            f = T.pt(*sh["from"]) if "from" in sh else tuple(sh["pos"])
            t = T.pt(*sh["to"]) if "to" in sh else tuple(sh["target"])
            render_view(scene, f, t, root + "-" + sh["name"] + ".png", night, sh.get("lens", 26))
        return
    a = T.at(0.0)
    tx, ty, nx, ny = a["tx"], a["ty"], a["nx"], a["ny"]
    p0 = T.pt(40.0, 0.0, 1.0)
    # low 3/4 aerial of the start area
    side = 1 if T.ccw else -1
    cp = (p0[0] - tx * 95 + nx * side * 40, p0[1] - ty * 95 + ny * side * 40, p0[2] + 80)
    render_view(scene, cp, (p0[0] + tx * 25, p0[1] + ty * 25, p0[2] + 2), root + "-aerial.png", night, 30)
    # race height, behind the line looking down the straight
    q0 = T.pt(T.length - 14, 0.0, 2.3)
    q1 = T.pt(30.0, 0.0, 1.4)
    render_view(scene, q0, q1, root + "-race.png", night, 30)
    # a second mid-lap race view and a high overview for the review
    mid = c.mid_s
    m0 = T.pt(mid - 14, 0.0, 2.2)
    m1 = T.pt(mid + 30, 0.0, 1.3)
    render_view(scene, m0, m1, root + "-lap.png", night, 30)
    xs, ys = (T.x.min() + T.x.max()) / 2, (T.y.min() + T.y.max()) / 2
    span = max(T.x.max() - T.x.min(), T.y.max() - T.y.min())
    render_view(scene, (xs - span * 0.35, ys - span * 0.75, span * 0.75), (xs, ys, 0), root + "-overview.png", night, 28)
    # a sofa-height view just past the item row
    ir = T.d["itemRows"][0]["s"]
    r0 = T.pt(ir - 16, 0.0, 2.0)
    r1 = T.pt(ir + 25, 0.0, 1.2)
    render_view(scene, r0, r1, root + "-items.png", night, 30)


# ---------------------------------------------------------------- main
class Args:
    pass


def parse():
    av = sys.argv[sys.argv.index("--") + 1:]
    a = Args()
    a.preview = None
    a.shots = None
    a.atlas = 2048
    a.samples = 128
    a.seed = 1
    a.fast = "--fast" in av
    a.bld_tris = 60000
    a.palms = 70
    a.lamp = 1.0
    a.gain = 1.0
    valued = ("--preview", "--atlas", "--samples", "--seed", "--lamp", "--gain", "--bld-tris", "--views", "--shots")
    for i, x in enumerate(av):
        if x == "--preview":
            a.preview = av[i + 1]
        elif x == "--atlas":
            a.atlas = int(av[i + 1])
        elif x == "--samples":
            a.samples = int(av[i + 1])
        elif x == "--seed":
            a.seed = int(av[i + 1])
        elif x == "--lamp":
            a.lamp = float(av[i + 1])
        elif x == "--gain":
            a.gain = float(av[i + 1])
        elif x == "--views":
            global VIEWS
            VIEWS = av[i + 1].split(",")
        elif x == "--shots":
            a.shots = av[i + 1]
        elif x == "--bld-tris":
            a.bld_tris = int(av[i + 1])
    pos = [x for i, x in enumerate(av) if not x.startswith("--") and (i == 0 or av[i - 1] not in valued)]
    a.json, a.packs, a.out = pos[0], pos[1], pos[2]
    return a


# ---------------------------------------------------------------- Sunny Sprint Park (research §4, docs/29)
# Layout in sim coordinates (x east, y north; clockwise lap, start line at the origin heading +x): the lake fills the infield between
# the start straight and the esses, the creek runs from its south-west shore down across the road at s ~398 (the jump flies over
# it) to a pond, the windmill stands in the Carousel infield, the orchard on the hill beside the climb.
LAKE = (64.0, -60.0, 56.0, 26.0)           # centre x, y, semi-axes (x, y)
LAKE_Z = -2.35                             # water level (the esses run at -2.0)
CREEK = [(30.0, -74.0), (16.0, -90.0), (6.0, -103.0), (0.5, -115.0), (0.0, -130.0), (8.0, -146.0), (24.0, -160.0), (42.0, -176.0), (56.0, -192.0)]
POND = (62.0, -200.0, 11.0)
PADDOCK = (30.0, 124.0, -3.0, 56.0)         # s0, s1, lateral from the barrier (left side): level concrete behind the pits
CREEK_HALF = 3.0                           # flat bed half width; banks climb 0.55 m per m beyond it
BRIDGE_HALF = 6.0                          # s range (each side of the creek crossing) where the ground sinks under the road deck
BRIDGE_DEPTH = 1.6
SPRITE_COL = dict(
    red="#E8413A", white="#F4F1E8", yellow="#FFD23F", orange="#FF8A3D", blue="#3FB6D9", green="#4FAE4A", dark="#2A2D38",
    wood="#B8864F", brick="#B5654A", cream="#F3E7CC", roof="#C0392B", sand="#E6CF94", dirt="#B98A55", concrete="#B9BAB4",
)


def hexc(name):
    return rgb(SPRITE_COL.get(name, name))


def wob(th):
    return 0.06 * math.sin(3 * th + 1.0) + 0.04 * math.sin(5 * th + 2.2) + 0.025 * math.sin(8 * th)


def lake_sd(x, y):
    """Signed distance (m, roughly) to the lake shore: negative inside. Organic outline: an ellipse with a few harmonics."""
    cx, cy, ax, ay = LAKE
    u, v = (x - cx) / ax, (y - cy) / ay
    return (math.hypot(u, v) - (1.0 + wob(math.atan2(v, u)))) * math.sqrt(ax * ay)


def catmull_open(pts, per=8):
    """Open Catmull-Rom through pts -> a dense list of (x, y)."""
    P = [pts[0]] + list(pts) + [pts[-1]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per):
            t = k / per
            out.append(tuple(0.5 * ((2 * p1[a]) + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t * t
                                    + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t ** 3) for a in range(2)))
    out.append(tuple(pts[-1]))
    return out


def smin(a, b, k=0.8):
    h = max(k - abs(a - b), 0.0) / k
    return min(a, b) - h * h * k * 0.25


class Terrain:
    """The park's base height: a smoothed copy of the road height (so the road never sits in a trench), gentle rolling hills away from
    the road, the lake basin, the creek channel and the pond. Ground.h blends it with the road plane beside the road."""

    def __init__(self, T, bbox, bowl=None, flat=None):
        self.T = T
        self.flat = flat                       # (s0, s1, lat0, lat1 beyond the barrier): a level paddock
        self.bowl = bowl                       # (x, y, radius, depth): the banked Carousel's infield sits lower, so the verge meets the low inside edge
        sub = np.arange(0, T.n, 6)
        rx, ry, rz = T.x[sub], T.y[sub], T.z[sub]
        self.cell = 8.0
        self.gx0, self.gy0 = bbox[0] - 16.0, bbox[2] - 16.0
        nx, ny = int((bbox[1] - bbox[0] + 48) / self.cell) + 2, int((bbox[3] - bbox[2] + 48) / self.cell) + 2
        gx = self.gx0 + np.arange(nx) * self.cell
        gy = self.gy0 + np.arange(ny) * self.cell
        X, Y = np.meshgrid(gx, gy, indexing="ij")
        sig = 38.0
        num = np.zeros(X.shape)
        den = np.zeros(X.shape)
        for k in range(len(rx)):
            w = np.exp(-((X - rx[k]) ** 2 + (Y - ry[k]) ** 2) / (2 * sig * sig))
            num += w * rz[k]
            den += w
        self.F = num / (den + 0.4)
        self.ck = catmull_open(CREEK, 8)
        self.ckx = np.array([p[0] for p in self.ck])
        self.cky = np.array([p[1] for p in self.ck])
        # creek water level: starts at the lake level and never rises downstream; 0.9 m under the smoothed ground
        wz, cur = [], LAKE_Z
        for (x, y) in self.ck:
            cur = min(cur, self.field(x, y) - 0.9)
            wz.append(cur)
        self.ckz = np.array(wz)
        self.pond_z = float(self.ckz[-1]) - 0.1

    def field(self, x, y):
        fx, fy = (x - self.gx0) / self.cell, (y - self.gy0) / self.cell
        i, j = int(math.floor(fx)), int(math.floor(fy))
        i = max(0, min(self.F.shape[0] - 2, i))
        j = max(0, min(self.F.shape[1] - 2, j))
        u, v = max(0.0, min(1.0, fx - i)), max(0.0, min(1.0, fy - j))
        F = self.F
        return (F[i, j] * (1 - u) * (1 - v) + F[i + 1, j] * u * (1 - v) + F[i, j + 1] * (1 - u) * v + F[i + 1, j + 1] * u * v)

    def creek(self, x, y):
        d = np.hypot(self.ckx - x, self.cky - y)
        j = int(np.argmin(d))
        return float(d[j]), j

    def pond_sd(self, x, y):
        return math.hypot(x - POND[0], y - POND[1]) - POND[2]

    def fine_sd(self, x, y):
        """Refinement hint for the ground cells: distance to the creek / pond banks."""
        return min(self.creek(x, y)[0] - 9.0, self.pond_sd(x, y) - 3.0)

    def __call__(self, x, y):
        T = self.T
        ri, d = T.near(x, y)
        h = self.field(x, y) + 1.1 * math.sin(x * 0.021 + 0.7) * math.sin(y * 0.017 + 1.9) * smoothstep((d - 30.0) / 70.0)
        if self.flat:                          # the paddock behind the pits is dead flat (the concrete pad sits on it, no grass pokes through)
            f0, f1, l0, l1 = self.flat
            l = T.lateral(x, y, ri)
            w = smoothstep((T.s[ri] - (f0 - 8.0)) / 8.0) * smoothstep(((f1 + 8.0) - T.s[ri]) / 8.0) * smoothstep((l - T.eL[ri] - l0 + 4.0) / 4.0) * smoothstep((T.eL[ri] + l1 - l) / 6.0)
            if w > 0:
                h = h * (1 - w) + (T.z[ri] - GROUND_DROP) * w
        if self.bowl:
            bx, by, br, bd = self.bowl
            h -= bd * (1.0 - smoothstep((math.hypot(x - bx, y - by) - br * 0.6) / (br * 0.9)))
        sd = lake_sd(x, y)
        m = smoothstep((4.0 - sd) / 14.0)
        if m > 0:
            h = h * (1 - m) + (LAKE_Z - 1.7) * m
        mp = smoothstep((1.5 - self.pond_sd(x, y)) / 6.0)
        if mp > 0:
            h = h * (1 - mp) + (self.pond_z - 1.2) * mp
        dc, j = self.creek(x, y)
        if dc < 18.0:
            carve = float(self.ckz[j]) - 0.8 + max(0.0, dc - CREEK_HALF) * 0.55
            h = smin(h, carve)
        return h


def park_ground_color(c):
    """Day parkland: grass near -> lighter grass far with a faint mowing patchwork, a darker verge band at the barrier, sand run-off
    outside fast corners, dirt on the hairpin apron, wet sand on the lake and creek shores."""
    T, pal = c.T, c.pal
    grass, far, verge, sand = rgb(pal["grass"]), rgb(pal["grass_far"]), rgb(pal["verge"]), rgb(pal["sand"])
    dirt, wet = hexc("dirt"), hexc("#B8A878")
    terr = c.terrain

    def color(x, y, z, sz):
        i, d = T.near(x, y)
        l = T.lateral(x, y, i)
        col = lerp3(grass, far, smoothstep((d - 25.0) / 120.0))
        if sz <= 6:                                                   # the far ground is flat-coloured per cell: no patchwork there
            k = 1.0 + 0.045 * math.sin(x * 0.19 + 1.3) * math.sin(y * 0.23) + 0.03 * math.sin(x * 0.07 - y * 0.05)
            col = tuple(min(1.0, v * k) for v in col)
        edge = (T.eL[i] if l > 0 else T.eR[i]) + WALL_T
        if d < edge + 4.0:
            col = lerp3(verge, col, smoothstep((d - edge) / 4.0))
        w = T.sand[i]
        if w > 0 and l * T.outside[i] > 0:
            a = abs(l)
            f = w * smoothstep((edge + SAND_W - a) / 2.5) * smoothstep((a - edge + 0.5) / 0.8)
            col = lerp3(col, sand, f)
        ap = T.al[i] if l > 0 else T.ar[i]
        if ap > 0.3 and T.rim[i] - 0.1 < abs(l) < (T.eL[i] if l > 0 else T.eR[i]) + 0.8:
            col = lerp3(col, dirt, smoothstep(ap / 2.0))
        # shores: wet sand a little above the waterline, around the lake, the creek and the pond
        for wl, near in ((LAKE_Z, lake_sd(x, y) < 12.0), (terr.pond_z, terr.pond_sd(x, y) < 8.0)):
            if near and z < wl + 0.6:
                col = lerp3(col, sand if z > wl - 0.1 else wet, smoothstep((wl + 0.6 - z) / 0.5))
        dc, j = terr.creek(x, y)
        if dc < 14.0 and z < float(terr.ckz[j]) + 0.55:
            col = lerp3(col, sand if z > float(terr.ckz[j]) - 0.1 else wet, smoothstep((float(terr.ckz[j]) + 0.55 - z) / 0.5))
        return col
    return color

# ---- primitives for the original (Blender-generated) pieces: oriented boxes, frusta, ellipsoids. UVs in metres for the baked ones.
def _outward_quad(G, p0, p1, p2, p3, col, mat, hint, uv=None):
    G.quad(p0, p1, p2, p3, col, mat, uv, hint=hint)


def obox(G, c, ex, ey, ez, hx, hy, hz, col, mat=0):
    """Oriented box centred at c: unit axes ex, ey, ez, half extents hx, hy, hz. Six outward quads."""
    c = Vector(c)
    ax = [Vector(ex), Vector(ey), Vector(ez)]
    hs = (hx, hy, hz)
    for a in range(3):
        b, d = (a + 1) % 3, (a + 2) % 3
        for sg in (-1, 1):
            def corner(u, v):
                co = [0, 0, 0]
                co[a], co[b], co[d] = sg, u, v
                return tuple(c + ax[0] * (hs[0] * co[0]) + ax[1] * (hs[1] * co[1]) + ax[2] * (hs[2] * co[2]))
            wb, hd = 2 * hs[b], 2 * hs[d]
            G.quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), col, mat, [(0, 0), (wb, 0), (wb, hd), (0, hd)], hint=ax[a] * sg)


def zbox(G, c, size, yaw, col, mat=0):
    """Axis box standing on c (base centre), size (x, y, z) in the yaw frame; same as Geo.box with oriented-box quads."""
    cs, sn = math.cos(yaw), math.sin(yaw)
    obox(G, (c[0], c[1], c[2] + size[2] / 2), (cs, sn, 0), (-sn, cs, 0), (0, 0, 1), size[0] / 2, size[1] / 2, size[2] / 2, col, mat)


def frustum(G, cx, cy, z0, z1, r0, r1, n, col, cols=None, top=True, bottom=False, rot=0.0, mat=0):
    """A regular n-gon frustum (r0 at z0, r1 at z1). `cols` = per-side colours. r1 ~ 0 closes to a point (a cone)."""
    a = [rot + 2 * math.pi * i / n for i in range(n)]
    for i in range(n):
        j = (i + 1) % n
        cc = cols[i % len(cols)] if cols else col
        p0, p1 = (cx + r0 * math.cos(a[i]), cy + r0 * math.sin(a[i]), z0), (cx + r0 * math.cos(a[j]), cy + r0 * math.sin(a[j]), z0)
        q0, q1 = (cx + r1 * math.cos(a[i]), cy + r1 * math.sin(a[i]), z1), (cx + r1 * math.cos(a[j]), cy + r1 * math.sin(a[j]), z1)
        mid = (math.cos((a[i] + a[j]) / 2), math.sin((a[i] + a[j]) / 2), 0.2)
        L = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        if r1 < 1e-3:
            G.tri(p0, p1, q0, cc, mat, hint=mid)
        else:
            G.quad(p0, p1, q1, q0, cc, mat, [(0, 0), (L, 0), (L * r1 / r0, z1 - z0), (0, z1 - z0)], hint=mid)
    if top and r1 >= 1e-3:
        pts = [(cx + r1 * math.cos(t), cy + r1 * math.sin(t), z1) for t in a]
        _poly(G, pts, col if not cols else cols[0], mat, (0, 0, 1))
    if bottom:
        pts = [(cx + r0 * math.cos(t), cy + r0 * math.sin(t), z0) for t in a]
        _poly(G, pts, col if not cols else cols[0], mat, (0, 0, -1))


def _poly(G, pts, col, mat, hint):
    """An n-gon facing `hint`, fan-split into triangles (Geo faces share no verts, so every one is its own lightmap island)."""
    c = tuple(sum(p[k] for p in pts) / len(pts) for k in range(3))
    for i in range(len(pts)):
        G.tri(pts[i], pts[(i + 1) % len(pts)], c, col, mat, hint=hint)


def ellipsoid(G, c, rx, ry, rz, gores, rings, colfn, mat=0, z0=-1.0, z1=1.0):
    """A UV-ellipsoid (poles on z) from latitude fraction z0..z1 (-1 south pole ... 1 north pole); colfn(gore, ring) -> colour."""
    cx, cy, cz = c
    pts = lambda g, r: (cx + rx * math.sqrt(max(0.0, 1 - ((z0 + (z1 - z0) * r / rings)) ** 2)) * math.cos(2 * math.pi * g / gores),
                        cy + ry * math.sqrt(max(0.0, 1 - ((z0 + (z1 - z0) * r / rings)) ** 2)) * math.sin(2 * math.pi * g / gores),
                        cz + rz * (z0 + (z1 - z0) * r / rings))
    for g in range(gores):
        for r in range(rings):
            q = [pts(g, r), pts(g + 1, r), pts(g + 1, r + 1), pts(g, r + 1)]
            mid = tuple(sum(p[k] for p in q) / 4 - (cx, cy, cz)[k] for k in range(3))
            if abs(q[0][0] - q[1][0]) + abs(q[0][1] - q[1][1]) < 1e-6:
                G.tri(q[0], q[2], q[3], colfn(g, r), mat, hint=mid)
            elif abs(q[2][0] - q[3][0]) + abs(q[2][1] - q[3][1]) < 1e-6:
                G.tri(q[0], q[1], q[2], colfn(g, r), mat, hint=mid)
            else:
                G.quad(q[0], q[1], q[2], q[3], colfn(g, r), mat, None, hint=mid)


# ---- instancing: one Blender mesh per kind (tint baked into its vertex colours), one object per placement (`inst_<kind>_<n>`;
# screen/track3d.js merges them into InstancedMeshes named props_<kind>)
class Inst:
    def __init__(self, c, scene):
        self.c, self.scene = c, scene
        self.meshes, self.count = {}, {}
        self.mat = vcol_mat("world_lit", 0.9)

    def kind(self, key, tpl, tint=(1, 1, 1), recolor=None):
        if key not in self.meshes:
            T = dict(tpl)
            if recolor:
                T["col"] = [recolor(cc) for cc in tpl["col"]]
            self.meshes[key] = tpl_mesh("inst_" + key, T, tint, self.mat)
        return key

    def mesh_from(self, key, G):
        """An instanced kind from an original Geo (no object is created for the Geo)."""
        if key not in self.meshes:
            me = bpy.data.meshes.new("inst_" + key)
            me.from_pydata(G.V, [], G.F)
            me.update()
            ca = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
            flat = []
            for f, cc in zip(G.F, G.C):
                flat.extend((cc[0] * LIT_GAIN, cc[1] * LIT_GAIN, cc[2] * LIT_GAIN, 1.0) * len(f))
            ca.data.foreach_set("color", flat)
            me.materials.append(self.mat)
            self.meshes[key] = me
        return key

    def add(self, key, x, y, z, yaw=0.0, sx=1.0, sy=None, sz=None):
        sy = sx if sy is None else sy
        sz = sx if sz is None else sz
        n = self.count.get(key, 0)
        self.count[key] = n + 1
        o = bpy.data.objects.new("inst_%s_%d" % (key, n), self.meshes[key])
        o.matrix_world = Matrix.Translation((x, y, z)) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Diagonal((sx, sy, sz, 1.0))
        self.scene.collection.objects.link(o)
        return o


def tree_recolor(leaf, trunk=(150, 100, 62)):
    """Face-colour map for a Nature Kit tree: the teal foliage palette entry -> `leaf` (sRGB 0..255), the pinkish trunk -> `trunk`."""
    L = tuple(lin1(v / 255.0) for v in leaf)
    Tn = tuple(lin1(v / 255.0) for v in trunk)

    def f(col):
        sr = [(x * 12.92 if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055) for x in col]
        if sr[1] > sr[0] * 1.15 and sr[2] > sr[0] * 0.7:
            return L
        return Tn
    return f


def recoloured(tpl, fn):
    """A copy of a template with its face colours mapped through fn (linear rgb -> linear rgb)."""
    t = dict(tpl)
    t["col"] = [fn(cc) for cc in tpl["col"]]
    return t


def rock_grey(col):
    """Nature Kit rocks carry teal / pink palette accents: neutral warm stone."""
    lum = 0.3 * col[0] + 0.59 * col[1] + 0.11 * col[2]
    lum = 0.55 * lum + 0.45 * 0.3
    return (lum * 1.0, lum * 0.95, lum * 0.88)


def to_wood(col):
    """Bluish palette entries -> weathered wood; warm ones stay."""
    sr = [(x * 12.92 if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055) for x in col]
    if sr[2] > sr[0] * 0.9:
        return tuple(lin1(v / 255.0) for v in (176, 128, 78))
    return col


def yaw_facing(dx, dy):
    """Yaw so a template whose front is local -Y faces the horizontal direction (dx, dy)."""
    return math.atan2(dx, -dy)


def yaw_to_road(T, s, side, toward=0.0):
    """Yaw so a front(-Y)-facing prop beside the road on `side` looks at the road; `toward` radians turn it back toward oncoming traffic."""
    a = T.at(s)
    fx, fy = -side * a["nx"], -side * a["ny"]
    ca, sa = math.cos(toward), math.sin(toward)
    fx, fy = fx * ca - a["tx"] * sa, fy * ca - a["ty"] * sa          # a little back along the travel direction
    return yaw_facing(fx, fy)


def beside(T, s, side, off, up=0.0):
    """A point `off` m beyond the barrier's outer face on `side` (+1 left, -1 right) at s."""
    return T.pt(s, side * (T.edge(s, side) + WALL_T + off), up)


RK_MAP = {(141, 141, 141): (218, 212, 200), (244, 156, 154): (226, 66, 58)}


def tplc(c, pack, name):
    """A template for the park; Racing Kit pieces get the circuit palette (grey -> warm concrete, salmon -> red)."""
    t = load_tpl(c.packs, pack, name, smart=False)
    if pack != RK:
        return t
    key = ("rk", name)
    if key not in TPL:
        t2 = dict(t)
        out = []
        for col in t["col"]:
            sr = tuple(int(round(255 * (x * 12.92 if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055))) for x in col)
            m = next((v for k, v in RK_MAP.items() if max(abs(a - b) for a, b in zip(k, sr)) <= 3), None)
            out.append(tuple(lin1(v / 255.0) for v in m) if m else col)
        t2["col"] = out
        TPL[key] = t2
    return TPL[key]


def rec(c, kind, x, y, z, r, h, inst=False):
    c.rec.append(dict(k=kind, x=round(x, 2), y=round(y, 2), z=round(z, 2), r=round(r, 2), h=round(h, 2)))


def inside_rule_ok(c, x, y, r, h):
    """Research §1.4: nothing taller than 1 m within 8 m of the INSIDE road edge of a corner (the chase camera swings in there), and tall
    things (trees, towers) stay >= 12 m back: this keeps 12 m."""
    if h <= 1.0:
        return True
    T = c.T
    i, d = T.near(x, y)
    for k in (i, (i + 30) % T.n, (i - 30) % T.n):          # +-12 m along (rows are 0.4 m): the camera looks ahead and behind
        ins = -T.outside[k]
        if ins == 0:
            continue
        l = T.lateral(x, y, k)
        if l * ins > 0 and abs(l) - (T.eL[k] if l > 0 else T.eR[k]) - WALL_T < 12.0 + r:
            return False
    return True


def water_ok(c, x, y, margin=4.0):
    """True when (x, y) is clear of the lake, the pond and the creek (by `margin` m)."""
    t = c.terrain
    return lake_sd(x, y) > margin and t.pond_sd(x, y) > margin and t.creek(x, y)[0] > CREEK_HALF + 3.0 + margin


def put(c, tpl, x, y, yaw, k, kz=None, ky=None, tint=None, gap=None, check=True, name="", z=None, ik=None, tall=None, reserve=False):
    """Place a template (merged `props` mesh, or an instance of kind `ik`). Returns True if placed. Scale (k, ky or k, kz or k)."""
    kz = k if kz is None else kz
    ky = k if ky is None else ky
    sx, sy, sz = tpl["size"]
    r = 0.5 * math.hypot(sx * k, sy * ky) * 0.9
    h = sz * kz
    if check and not c.placed.ok(x, y, r, gap):
        return False
    if not inside_rule_ok(c, x, y, r, h if tall is None else tall):      # the camera corridor rule holds for every prop, placed by hand or not
        return False
    zz = c.gnd.h(x, y) if z is None else z
    if ik is not None:
        c.inst.add(ik, x, y, zz, yaw, k, ky, kz)
    else:
        c.props.add_tpl(tpl, (x, y, zz), yaw, (k, ky, kz), tint=tint or (1, 1, 1))
    if check or reserve:
        c.placed.add(x, y, r)
    rec(c, name or "prop", x, y, zz, r, h)
    return True

# ---- the park's dressing
RK, NK, TK, CK_, CC = "kenney_racing-kit", "kenney_nature-kit", "kenney_toy-car-kit", "kenney_car-kit", "kenney_city-kit-commercial"


def pad(c, s0, s1, l0, l1, col, lift=0.05, step=4.0, G=None):
    """A flat apron of concrete / dirt following the ground between laterals l0..l1 (road-relative, + left) over s0..s1: a conforming grid."""
    T = c.T
    G = G or c.struct
    ns = max(1, int(math.ceil((s1 - s0) / step)))
    nl = max(1, int(math.ceil(abs(l1 - l0) / step)))
    grid = {}

    def v(i, j):
        if (i, j) not in grid:
            p = T.pt(s0 + (s1 - s0) * i / ns, l0 + (l1 - l0) * j / nl)
            grid[(i, j)] = (p[0], p[1], c.gnd.h(p[0], p[1]) + lift)
        return grid[(i, j)]
    for i in range(ns):
        for j in range(nl):
            a, b, cc, d = v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j + 1)
            G.quad(a, b, cc, d, col, 0, [(i * step, j * step), ((i + 1) * step, j * step), ((i + 1) * step, (j + 1) * step), (i * step, (j + 1) * step)], hint=(0, 0, 1))


def park_prepare(c):
    """Before the ground is built: the creek crossing (bridge dip) and the jump landing keep-out."""
    T = c.T
    best = None
    for i in range(T.n):
        if 380.0 <= T.s[i] <= 430.0:
            d = min(math.hypot(px - T.x[i], py - T.y[i]) for (px, py) in c.terrain.ck)
            if best is None or d < best[0]:
                best = (d, i)
    sc = float(T.s[best[1]])
    T.bridges = [(sc - BRIDGE_HALF, sc + BRIDGE_HALF, BRIDGE_DEPTH)]
    c.creek_s = sc
    ramp = T.d["ramps"][0] if T.d["ramps"] else None
    if ramp:
        land = ramp["s"] + ramp["len"] + 13.0
        c.placed.forbid.append((land - 8.0, land + 22.0, 10.0))    # nothing within 10 m of the landing (research §1.4: and no overhead within 30 m)
        c.land_s = land
    log("creek crosses the road at s %.1f (%.1f m off the polyline); landing s %.0f" % (sc, best[0], getattr(c, "land_s", 0)))


def wface(G, P3, cols, uvs):
    """A water face facing up (reverses the winding when needed), per-corner colours and UV0."""
    a, b, d = Vector(P3[0]), Vector(P3[1]), Vector(P3[2])
    if (b - a).cross(d - a).z < 0:
        P3, cols, uvs = P3[::-1], cols[::-1], uvs[::-1]
    s0 = G.verts(P3)
    G.face(tuple(range(s0, s0 + len(P3))), tuple(cols), 0, None, list(uvs))


def water_mesh(c):
    """Lake, creek and pond water: one unbaked mesh `scenery_water`, vertex-coloured #2A8FBF (deep) -> #3FB6D9 (shallow); UV0 = world metres
    / 16 so the runtime ripple texture scrolls."""
    G = c.water
    deep, shallow = hexc("#2A8FBF"), hexc("#3FB6D9")
    cx, cy, ax, ay = LAKE
    rings = [0.0, 0.3, 0.55, 0.78, 0.95, 1.08, 1.22]
    K = 72
    pt = lambda k, f: (cx + (ax * (1 + wob(2 * math.pi * k / K)) * f) * math.cos(2 * math.pi * k / K),
                       cy + (ay * (1 + wob(2 * math.pi * k / K)) * f) * math.sin(2 * math.pi * k / K))
    col = lambda f: lerp3(deep, shallow, smoothstep(f / 1.0))
    uv = lambda p: (p[0] / 16.0, p[1] / 16.0)
    for k in range(K):
        for r in range(len(rings) - 1):
            f0, f1 = rings[r], rings[r + 1]
            p = [pt(k, f0), pt(k + 1, f0), pt(k + 1, f1), pt(k, f1)]
            P3 = [(q[0], q[1], LAKE_Z) for q in p]
            cc = (col(f0), col(f0), col(f1), col(f1))
            if r == 0:
                wface(G, [P3[0], P3[2], P3[3]], [cc[0], cc[2], cc[3]], [uv(p[0]), uv(p[2]), uv(p[3])])
                continue
            wface(G, P3, list(cc), [uv(q) for q in p])
    # creek ribbon + pond
    t = c.terrain
    pts = t.ck
    half = CREEK_HALF + 1.2
    L = []
    for j, (x, y) in enumerate(pts):
        a, b = pts[max(0, j - 1)], pts[min(len(pts) - 1, j + 1)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        ln = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / ln, dx / ln
        z = float(t.ckz[j])
        L.append(((x + nx * half, y + ny * half, z), (x - nx * half, y - ny * half, z)))
    cr = lerp3(shallow, deep, 0.25)
    for j in range(len(L) - 1):
        q = [L[j][0], L[j + 1][0], L[j + 1][1], L[j][1]]
        wface(G, q, [cr, cr, cr, cr], [uv(v) for v in q])
    px, py, pr = POND
    for k in range(24):
        a0, a1 = 2 * math.pi * k / 24, 2 * math.pi * (k + 1) / 24
        for (f0, f1) in ((0.0, 1.35),):
            q = [(px, py, t.pond_z), (px + pr * f1 * math.cos(a0), py + pr * f1 * math.sin(a0), t.pond_z), (px + pr * f1 * math.cos(a1), py + pr * f1 * math.sin(a1), t.pond_z)]
            wface(G, q, [cr, cr, cr], [uv(v) for v in q])


def make_balloon(c, idx, base, scale, cols):
    """A hot-air balloon: stripes of `cols` round an ellipsoid envelope, a basket and four ropes. Its own object (`balloon_<n>`, origin at
    the basket) so screen/track3d.js can bob and drift it."""
    G = Geo("balloon_%d" % idx, lm=False, mats=[c.lit_mat])
    G.lit = True
    R = 5.0 * scale
    ellipsoid(G, (0, 0, 9.5 * scale), R, R, 6.4 * scale, 12, 6, lambda g, r: hexc(cols[g % len(cols)]), 0, z0=-0.62, z1=1.0)
    # throat skirt
    frustum(G, 0, 0, 5.0 * scale, 6.4 * scale, 1.55 * scale, 2.6 * scale, 12, hexc(cols[0]), None, top=False, mat=0)
    zbox(G, (0, 0, 0), (1.5 * scale, 1.5 * scale, 1.1 * scale), 0.0, hexc("wood"))
    for sx in (-1, 1):
        for sy in (-1, 1):
            a = Vector((0.7 * scale * sx, 0.7 * scale * sy, 1.1 * scale))
            b = Vector((1.2 * scale * sx, 1.2 * scale * sy, 5.2 * scale))
            mid = (a + b) / 2
            d = (b - a).normalized()
            ex = d.cross(Vector((0, 0, 1))).normalized() if abs(d.z) < 0.99 else Vector((1, 0, 0))
            ey = d.cross(ex).normalized()
            obox(G, mid, ex, ey, d, 0.05, 0.05, (b - a).length / 2, hexc("dark"))
    o = G.build(c.scene)
    o.location = Vector(base)
    c.stats.setdefault("balloons", 0)
    c.stats["balloons"] += 1
    return o


def road_chevrons(c, s, n=3, width=6.0, depth=2.6, gap=2.4, col_i=1):
    """Big yellow forward chevrons painted on the road (turn-in cue before the jump / hairpin), in the `marks` decal mesh."""
    T = c.T
    for k in range(n):
        s0 = s + k * (depth + gap)
        hw = width / 2
        for sg in (-1, 1):
            quad = [T.pt(s0, sg * hw, 0.02), T.pt(s0 + depth * 0.8, 0.0, 0.02), T.pt(s0 + depth * 0.8 + 0.9, 0.0, 0.02), T.pt(s0 + 0.9, sg * hw, 0.02)]
            c.marks.quad(quad[0], quad[1], quad[2], quad[3], (1, 1, 1), col_i, hint=(0, 0, 1))
    # (the arms meet at the centre line; the pair reads as one ">" with its apex forward)


def ramp_paint(c):
    """Yellow / black diagonal chevron bands on the jump ramp's wooden top (research §4.2), following the ramp plane."""
    T = c.T
    for r in T.d["ramps"]:
        s0, ln, lift = r["s"], r["len"], r["lift"]
        hw = T.at(s0)["hw"] - 0.3
        band = ln / 8.0
        h = lambda sv: 0.03 + lift * (sv - s0) / ln + 0.012
        for k in range(8):
            a0, a1 = s0 + k * band, s0 + (k + 1) * band
            m = 1 if k % 2 == 0 else 2                       # yellow / dark
            for sg in (-1, 1):
                p0, p1 = (a0, sg * hw), (a0 + band * 0.9, 0.0)
                q0, q1 = (a1, sg * hw), (a1 + band * 0.9, 0.0)
                if q1[0] > s0 + ln + 1e-6:
                    continue
                # a chevron arm: from the outer edge at a0..a1 up to the centre line at a0+d..a1+d (apex forward)
                pts = [(p0[0], p0[1]), (p1[0], p1[1]), (q1[0], q1[1]), (q0[0], q0[1])]
                P3 = [T.pt(sv, lat, h(min(sv, s0 + ln))) for (sv, lat) in pts]
                c.marks.quad(P3[0], P3[1], P3[2], P3[3], (1, 1, 1), m, hint=(0, 0, 1))


def chevron_meshes(c):
    """Original sign meshes (instanced): a black board with yellow chevrons, pointing right (`chev_r`), left (`chev_l`), up (`chev_u`),
    on two posts. Local frame: front faces -Y, +x is the viewer's right, base at z 0, 3.2 m wide, 2.0 m high board on 1.0 m posts."""
    out = {}
    black, yellow = hexc("#23252E"), hexc("yellow")
    for key in ("chev_r", "chev_l", "chev_u"):
        G = Geo(key, lm=False, mats=[c.lit_mat])
        w, hgt, z0 = 2.4, 1.2, 1.0                           # board 2.4 x 1.2 m, bottom edge 1 m up (coordinator review: half the old size)
        SX, SZ = 0.75, 0.6                                   # chevron art was drawn for 3.2 x 2.0
        zbox(G, (-0.8, 0, 0), (0.1, 0.1, z0 + 0.2), 0.0, hexc("#F4F1E8"))
        zbox(G, (0.8, 0, 0), (0.1, 0.1, z0 + 0.2), 0.0, hexc("#F4F1E8"))
        zbox(G, (0, 0, z0), (w, 0.1, hgt), 0.0, black)
        y = -0.056                                           # on the front face
        zm = z0 + hgt / 2
        if key == "chev_u":
            for k in range(2):
                zc = z0 + 0.1 + k * 0.5
                for sg in (-1, 1):
                    P = [(sg * 0.9, y, zc), (0, y, zc + 0.3), (0, y, zc + 0.58), (sg * 0.9, y, zc + 0.28)]
                    G.quad(*P, yellow, 0, None, hint=(0, -1, 0))
        else:
            d = 1 if key == "chev_r" else -1
            for k in range(2):
                xc = (-0.55 * d + k * 1.05 * d) * SX
                for sg in (-1, 1):
                    P = [(xc - 0.55 * d * SX, y, zm + sg * 0.85 * SZ), (xc + 0.15 * d * SX, y, zm), (xc + 0.6 * d * SX, y, zm), (xc - 0.1 * d * SX, y, zm + sg * 0.85 * SZ)]
                    G.quad(*P, yellow, 0, None, hint=(0, -1, 0))
        out[key] = c.inst.mesh_from(key, G)
    return out


def tyre_mesh(c, n_tyres=3):
    """A stack of black tyres with a white band (original): 3 x 0.3 m."""
    G = Geo("tyres", lm=False, mats=[c.lit_mat])
    for k in range(n_tyres):
        frustum(G, 0, 0, k * 0.3, k * 0.3 + 0.3, 0.52, 0.52, 10, hexc("#25262C"), top=(k == n_tyres - 1), bottom=(k == 0), rot=0.3 * k)
        frustum(G, 0, 0, k * 0.3 + 0.12, k * 0.3 + 0.18, 0.525, 0.525, 10, hexc("#F4F1E8") if k % 2 == 0 else hexc("red"), top=False, rot=0.3 * k)
    return c.inst.mesh_from("tyres", G)


def park_start(c):
    T, rng = c.T, c.rng
    pl = c.placed
    gs, rnd_s = tplc(c, RK, "grandStandCovered"), tplc(c, RK, "grandStandRound")
    # covered grandstands both sides of the main straight (x4), a round one outside T1
    for (s, side) in ((8.0, 1), (23.0, 1), (16.0, -1), (31.0, -1)):
        p = beside(T, s, side, 5.5 + 4.6)
        put(c, gs, p[0], p[1], yaw_to_road(T, s, side), 14.0, kz=6.7, ky=9.0, name="stand", check=False, reserve=True)
    p = beside(T, 150.0, 1, 12.0)
    put(c, rnd_s, p[0], p[1], yaw_to_road(T, 150.0, 1), 10.0, kz=9.0, ky=10.0, name="stand_round", check=False, reserve=True)
    # pits: garages + office on the outside (left), a paddock pad behind them
    g, co, off = tplc(c, RK, "pitsGarage"), tplc(c, RK, "pitsGarageCorner"), tplc(c, RK, "pitsOffice")
    for k, s in enumerate((58.0, 69.0, 80.0, 91.0)):
        p = beside(T, s, 1, 13.0)
        put(c, g, p[0], p[1], yaw_to_road(T, s, 1), 10.5, kz=9.0, ky=9.0, name="pits", check=False, reserve=True)
    p = beside(T, 102.0, 1, 13.0)
    put(c, off, p[0], p[1], yaw_to_road(T, 102.0, 1), 10.5, kz=14.0, ky=9.0, name="pits_office", check=False, reserve=True)
    p = beside(T, 47.0, 1, 13.0)
    put(c, co, p[0], p[1], yaw_to_road(T, 47.0, 1), 10.5, kz=9.0, ky=9.0, name="pits_corner", check=False, reserve=True)
    pad(c, 44.0, 110.0, T.edge(60.0, 1) + 1.5, T.edge(60.0, 1) + 38.0, hexc("concrete"), lift=0.06, step=3.0)
    tents = [tplc(c, RK, "tent"), tplc(c, RK, "tentLong")]
    for k, (s, off_) in enumerate(((52.0, 34.0), (66.0, 34.0), (82.0, 34.0), (98.0, 34.0))):
        p = beside(T, s, 1, off_)
        tint = (1.0, 0.8, 0.55) if k % 2 else (0.5, 0.75, 1.1)
        put(c, tents[k % 2], p[0], p[1], yaw_to_road(T, s, 1), 6.5, kz=5.5, ky=6.5, tint=tint, name="tent", check=False, reserve=True)
    for k, (nm, s) in enumerate((("van", 60.0), ("truck", 74.0), ("delivery", 86.0))):
        t = tplc(c, CK_, nm)
        p = beside(T, s, 1, 27.0)
        put(c, t, p[0], p[1], yaw_to_road(T, s, 1) + math.pi / 2, 2.6, name="van", check=False, reserve=True, tint=[(1, 1, 1), (1, 0.9, 0.5), (0.7, 0.9, 1.1)][k])
    # flags: a chequered line each side of the line at s 0, red / green flags along the straight, banner towers
    fl = {n: tplc(c, RK, n) for n in ("flagCheckers", "flagGreen", "flagRed")}
    a0 = T.at(0.0)
    for k in range(-2, 3):
        for side in (-1, 1):
            s = k * 4.0
            p = beside(T, s, side, 0.9)
            put(c, fl["flagCheckers"], p[0], p[1], math.atan2(a0["ty"], a0["tx"]) + math.pi / 2, 5.0, ky=5.0, check=False, name="flag")
    for k in range(-4, 7):
        for side in (-1, 1):
            s = (k * 18.0 + (9.0 if side > 0 else 0.0)) % T.length
            sw = s if s < T.length / 2 else s - T.length
            if abs(sw) < 14.0:
                continue
            p = beside(T, s, side, 0.9)
            put(c, fl["flagRed" if (k + (side > 0)) % 2 else "flagGreen"], p[0], p[1], math.atan2(T.at(s)["ty"], T.at(s)["tx"]) + math.pi / 2, 6.0, ky=6.0, check=False, name="flag")
    bt = {n: tplc(c, RK, n) for n in ("bannerTowerRed", "bannerTowerGreen")}
    for k, (s, side) in enumerate(((-30.0, 1), (-30.0, -1), (62.0, -1), (104.0, -1), (-62.0, -1), (112.0, 1))):
        p = beside(T, s % T.length, side, 2.4)
        put(c, bt["bannerTowerRed" if k % 2 == 0 else "bannerTowerGreen"], p[0], p[1], 0.0, 6.5, name="banner", check=False)
    # spectator fence in front of the stands and pits
    fk = c.inst.kind("fence", tplc(c, RK, "fenceStraight"), (1.0, 1.0, 1.0))
    ft = tplc(c, RK, "fenceStraight")
    for side in (-1, 1):
        s = 2.0
        while s < 128.0:
            p = beside(T, s + 3.0, side, 1.9)
            yaw = math.atan2(T.at(s + 3.0)["ty"], T.at(s + 3.0)["tx"])
            c.inst.add(fk, p[0], p[1], c.gnd.h(p[0], p[1]), yaw, 6.0, 4.0, 2.2)
            s += 6.0
    c.stats["start_props"] = 1


def park_lake(c):
    T, rng, S = c.T, c.rng, c.struct
    t = c.terrain
    water_mesh(c)
    # three hot-air balloons (original), slow bob / drift at runtime
    for k, (x, y, z, sc, cols) in enumerate(((46.0, -62.0, 36.0, 1.0, ("red", "white", "yellow")), (80.0, -50.0, 46.0, 1.25, ("blue", "white", "orange")), (96.0, -74.0, 31.0, 0.85, ("yellow", "red", "white", "blue")))):
        make_balloon(c, k, (x, y, z), sc, cols)
    # jetty + canoes on the south shore, rocks and reeds
    rng2 = random.Random(5)
    # jetty: planks from the shore at (76, -82) out into the lake along -> north
    jx, jy, jz = 74.0, -88.5, LAKE_Z + 0.35
    zbox(c.props, (jx, jy + 8.0, jz - 0.1), (2.6, 16.0, 0.18), 0.0, hexc("wood"))
    for k in range(7):
        for sx in (-1.15, 1.15):
            zbox(c.props, (jx + sx, jy + 1.2 + k * 2.4, LAKE_Z - 0.9), (0.22, 0.22, 1.3), 0.0, hexc("#6B4A2B"))
    rec(c, "jetty", jx, jy + 7.5, jz, 8.0, 0.4)
    canoe = tplc(c, NK, "canoe")
    ck = c.inst.kind("canoe", canoe, (1.0, 1.0, 1.0), lambda cc: tuple(lin1(v / 255.0) for v in (226, 78, 60)) if cc[2] <= cc[0] * 1.2 and cc[0] > 0.3 else cc)
    for (cx_, cy_, yw) in ((jx + 4.5, jy + 9.0, 1.2), (jx - 5.0, jy + 5.0, 0.2)):
        c.inst.add(ck, cx_, cy_, LAKE_Z - 0.05, yw, 3.4, 3.4, 3.4)
    rocks = [recoloured(tplc(c, NK, n), rock_grey) for n in ("rock_largeA", "rock_largeB", "stone_largeC", "rock_smallA")]
    nr = 0
    for _ in range(300):
        if nr >= 8:
            break
        ang = rng2.uniform(0, 2 * math.pi)
        f = 1.0 + wob(ang) + rng2.uniform(-0.02, 0.03)
        x, y = LAKE[0] + LAKE[2] * f * math.cos(ang), LAKE[1] + LAKE[3] * f * math.sin(ang)
        if T.dist(x, y) < 18.0:
            continue
        z = c.gnd.h(x, y)
        if z < LAKE_Z - 0.2:
            continue
        k = rng2.uniform(2.5, 4.5)
        c.props.add_tpl(rng2.choice(rocks), (x, y, z - 0.15), rng2.uniform(0, 6.28), (k, k, k * rng2.uniform(0.7, 1.2)), tint=(0.95, 0.95, 0.95))
        rec(c, "rock", x, y, z, 1.8 * k * 0.5, 0.26 * k)
        nr += 1
    c.stats["rocks"] = nr


def park_creek(c):
    T = c.T
    S = c.struct
    sc = c.creek_s
    rim = float(T.at(sc)["rim"])
    # bridge fascia + deck underside: a wooden deck beam under the road across the creek
    loft(S, T, sc - BRIDGE_HALF - 1.5, sc + BRIDGE_HALF + 1.5, -rim, rim, -0.8, -0.04, hexc("wood"), faces="abu", isl=7)
    for side in (-1, 1):
        for k in range(5):
            sv = sc - BRIDGE_HALF - 1.0 + k * (2 * BRIDGE_HALF + 2.0) / 4
            p = T.pt(sv, side * (rim - 0.5), -0.04)
            zbox(S, (p[0], p[1], p[2] - 2.4), (0.5, 0.5, 2.4), 0.0, hexc("#6B4A2B"))
    # footbridge upstream: a plank bridge across the creek, 30 m north-east of the road
    t = c.terrain
    j = 8
    px, py = t.ck[j]
    qx, qy = t.ck[j + 3]
    dx, dy = qx - px, qy - py
    ln = math.hypot(dx, dy)
    ux, uy = dx / ln, dy / ln
    nx, ny = -uy, ux
    seg = recoloured(tplc(c, NK, "bridge_woodNarrow"), to_wood)
    bz = float(t.ckz[j]) + 0.55
    for k in range(-1, 2):
        x, y = px + nx * k * 4.6, py + ny * k * 4.6
        c.props.add_tpl(seg, (x, y, bz), math.atan2(ny, nx), (4.4, 2.8, 3.0))
    rec(c, "footbridge", px, py, bz, 7.5, 1.6)
    # yellow/black "up" chevron boards before the ramp, a big painted arrow and the gate arch
    ramp = T.d["ramps"][0]
    kinds = c.chev
    for s, sides in ((338.0, (1,)), (346.0, (1,)), (354.0, (1,)), (362.0, (1,))):      # left (outside) only: the right is the inside of the esses last bend (camera rule)
        for side in sides:
            p = beside(T, s, side, 3.2)
            yaw = yaw_to_road(T, s, side, 0.25)
            if not inside_rule_ok(c, p[0], p[1], 1.2, 2.2):
                continue
            c.inst.add("chev_u", p[0], p[1], c.gnd.h(p[0], p[1]), yaw, 1.0, 1.0, 1.0)
            rec(c, "chev", p[0], p[1], 0.0, 1.2, 2.2)
    road_chevrons(c, 340.0, n=3, width=5.2)
    arch = tplc(c, TK, "gate-finish")
    a = T.at(ramp["s"] - 4.0)
    k = (2 * a["hw"] + 2.0) / arch["size"][0]
    c.props.add_tpl(arch, (a["x"], a["y"], a["z"] - 0.03), math.atan2(a["ny"], a["nx"]), (k, k * 1.2, k * 1.0), tint=(1, 1, 1))
    rec(c, "arch", a["x"], a["y"], a["z"], 3.0, arch["size"][2] * k)
    ramp_paint(c)
    # ramp side rails: bright posts at the lip
    for side in (-1, 1):
        p = T.pt(ramp["s"] + ramp["len"], side * (T.at(ramp["s"])["hw"] + 0.9), 0.0)
        zbox(c.props, (p[0], p[1], p[2]), (0.5, 0.5, 1.6), 0.0, hexc("yellow"))


def carousel_centre(c):
    T = c.T
    best = None
    for cn in T.corners:
        if cn["sign"] > 0 and 440 < cn["s0"] < 470:
            best = cn
    if not best:
        return None
    idx = best["idx"][len(best["idx"]) // 4: 3 * len(best["idx"]) // 4]
    cx = cy = r = 0.0
    for i in idx:
        R = abs(T.rad[i])
        cx += T.x[i] + T.nx[i] * R
        cy += T.y[i] + T.ny[i] * R
        r += R
    return cx / len(idx), cy / len(idx), r / len(idx)


def park_windmill(c):
    T, S = c.T, c.props
    cc = carousel_centre(c)
    if cc is None:
        log("no Carousel found: no windmill")
        return
    cx, cy, R = cc
    z0 = c.gnd.h(cx, cy)
    face = math.atan2(-113.0 - cy, -10.0 - cx)                 # sails face the creek straight (the approach)
    log("windmill at (%.1f, %.1f), carousel R %.1f, ground z %.2f, faces %.0f deg" % (cx, cy, R, z0, math.degrees(face)))
    brick, cream, red, roof = hexc("brick"), hexc("cream"), hexc("red"), hexc("roof")
    frustum(S, cx, cy, z0 - 0.3, z0 + 3.2, 6.4, 6.0, 8, brick, None, top=False, rot=0.39)
    frustum(S, cx, cy, z0 + 3.2, z0 + 24.0, 6.0, 3.9, 8, cream, None, top=False, rot=0.39)
    frustum(S, cx, cy, z0 + 12.5, z0 + 14.0, 5.0, 4.75, 8, red, None, top=False, rot=0.39)         # festival band
    frustum(S, cx, cy, z0 + 24.0, z0 + 24.4, 4.9, 4.9, 8, hexc("#8C5A3A"), None, top=True, bottom=True, rot=0.39)   # eave ring
    frustum(S, cx, cy, z0 + 24.4, z0 + 29.5, 4.4, 0.0, 8, roof, None, top=False, rot=0.39)
    frustum(S, cx, cy, z0 + 29.0, z0 + 31.0, 0.18, 0.12, 6, hexc("yellow"), None, top=True)
    # gallery ring + door + windows (decor), facing the approach
    ring = frustum
    ring(S, cx, cy, z0 + 9.2, z0 + 9.6, 5.3, 5.3, 8, hexc("#8C5A3A"), None, top=True, bottom=True, rot=0.39)
    fx, fy = math.cos(face), math.sin(face)
    for (dz, hw_, h_, col) in ((0.0, 1.0, 2.6, "#6B3B25"),):
        zbox(S, (cx + fx * 6.1, cy + fy * 6.1, z0), (0.3, 2.0, 2.6), face, hexc(col))
    for k in range(6):
        a = face + 0.95 * (k - 2.5) + 0.2
        zbox(S, (cx + math.cos(a) * 5.0, cy + math.sin(a) * 5.0, z0 + 7.0 + (k % 2) * 7.0), (0.3, 1.1, 1.6), a, hexc("#3A4A6A"))
    # axle + hub
    hubz = z0 + 24.8
    hr = 6.4
    hx, hy = cx + fx * hr, cy + fy * hr
    obox(S, (cx + fx * 4.5, cy + fy * 4.5, hubz), (fx, fy, 0), (-fy, fx, 0), (0, 0, 1), 2.1, 0.55, 0.55, hexc("#6B4A2B"))
    hub = add_empty(c.scene, "windmill_hub", (hx, hy, hubz), {"kind": "windmill"}, "ARROWS", 2.0)
    hub.rotation_euler = (0, 0, face - math.pi / 2)         # local +Y points where the sails face
    G = Geo("windmill_sails", lm=False, mats=[c.lit_mat])
    G.lit = True
    zc = Vector((0, 1, 0))
    wood, dark = hexc("#6B4A2B"), hexc("#3F2A18")
    obox(G, (0, 0.15, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), 1.15, 0.55, 1.15, red)
    obox(G, (0, 0.8, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1), 0.45, 0.4, 0.45, hexc("yellow"))
    BL = 17.0
    for k in range(4):
        ph = math.radians(45 + 90 * k)
        d = Vector((math.cos(ph), 0, math.sin(ph)))
        p = Vector((-math.sin(ph), 0, math.cos(ph)))
        obox(G, d * 9.1, d, zc, p, 8.0, 0.22, 0.24, dark)
        # lattice sail: 6 alternating cream / red panels along the blade, offset to one side of the spar
        for q in range(6):
            r0 = 4.0 + q * 2.2
            obox(G, d * (r0 + 1.1) + p * 1.9 + zc * 0.18, d, zc, p, 1.1, 0.07, 1.55, cream if q % 2 == 0 else red)
        obox(G, d * (BL - 0.2) , d, zc, p, 0.25, 0.3, 0.3, hexc("yellow"))
    sails = G.build(c.scene)
    sails.parent = hub
    sails.location = (0, 0, 0)
    c.stats["windmill_h"] = round(hubz - z0 + BL, 1)
    rec(c, "windmill", cx, cy, z0, 6.4, hubz - z0 + BL)
    c.windmill = dict(x=cx, y=cy, z=z0, hub=(hx, hy, hubz), face=face, R=R, blade=BL)
    c.placed.add(cx, cy, R - 7.0)                         # the Carousel infield stays clear: only the windmill, flowers and tyre stacks
    # foot: flowerbed ring + tyre stacks only (camera rule: nothing tall in the Carousel infield)
    fk = {nm: c.inst.kind("flower_" + nm, tplc(c, NK, "flower_%sA" % nm)) for nm in ("red", "yellow", "purple")}
    n = 0
    for k in range(10):
        ang = 2 * math.pi * k / 10
        for rr in (8.2, 9.8):
            x, y = cx + rr * math.cos(ang + rr), cy + rr * math.sin(ang + rr)
            c.inst.add(fk[("red", "yellow", "purple")[(k + int(rr)) % 3]], x, y, c.gnd.h(x, y), ang * 3, 2.2, 2.2, 2.2)
            n += 1
    tk = tyre_mesh(c)
    for k in range(10):
        ang = 2 * math.pi * k / 10 + 0.3
        x, y = cx + 14.5 * math.cos(ang), cy + 14.5 * math.sin(ang)
        c.inst.add("tyres", x, y, c.gnd.h(x, y), ang, 1.0, 1.0, 1.0)
        rec(c, "tyres", x, y, 0.0, 0.6, 0.9)
    c.stats["windmill_flowers"] = n

def hill_spot(c, region, clear, r=8.0, target=None):
    """The point in `region` (x0, x1, y0, y1) furthest from the road and the water (at least `clear` m), or, with a `target`, the valid
    point nearest to it: for a landmark."""
    T = c.T
    best = None
    x0, x1, y0, y1 = region
    gx = x0
    while gx <= x1:
        gy = y0
        while gy <= y1:
            d = T.dist(gx, gy)
            if d >= clear and water_ok(c, gx, gy, 10.0) and c.placed.ok(gx, gy, r, 2.0):
                score = d if target is None else -math.hypot(gx - target[0], gy - target[1])
                if best is None or score > best[3]:
                    best = (d, gx, gy, score)
            gy += 4.0
        gx += 4.0
    return best


def water_tower_parts(c, x, y, z, k=1.0):
    S = c.props
    steel, white, red = hexc("#8A93A6"), hexc("white"), hexc("red")
    for a in (0.78, 2.35, 3.93, 5.5):                      # four splayed legs
        lx, ly = x + 3.3 * k * math.cos(a), y + 3.3 * k * math.sin(a)
        zbox(S, (lx, ly, z - 0.4), (0.7 * k, 0.7 * k, 15.0 * k), a, steel)
    frustum(S, x, y, z + 15.0 * k, z + 15.6 * k, 4.8 * k, 4.8 * k, 12, steel, None, top=True, bottom=True)
    frustum(S, x, y, z + 15.6 * k, z + 21.0 * k, 4.8 * k, 4.8 * k, 12, white, [white, red], top=False)
    frustum(S, x, y, z + 21.0 * k, z + 23.5 * k, 4.8 * k, 0.4 * k, 12, red, None, top=False)
    return 23.5 * k


def lookout_parts(c, x, y, z):
    S = c.props
    wood, roof = hexc("wood"), hexc("roof")
    for sx in (-1, 1):
        for sy in (-1, 1):
            zbox(S, (x + sx * 2.0, y + sy * 2.0, z - 0.3), (0.5, 0.5, 11.0), 0.0, wood)
    for zz in (4.0, 8.0):
        zbox(S, (x, y, z + zz), (4.6, 4.6, 0.35), 0.0, hexc("#9A6B3E"))
    zbox(S, (x, y, z + 11.0), (5.6, 5.6, 0.4), 0.0, hexc("#9A6B3E"))
    for sx in (-1, 1):
        zbox(S, (x + sx * 2.7, y, z + 11.4), (0.25, 5.4, 1.1), 0.0, wood)
        zbox(S, (x, y + sx * 2.7, z + 11.4), (5.4, 0.25, 1.1), 0.0, wood)
    frustum(S, x, y, z + 12.5, z + 15.5, 4.4, 0.3, 4, roof, None, top=False, rot=math.pi / 4)
    for sx in (-1, 1):                                       # a post at each corner holding the roof
        for sy in (-1, 1):
            zbox(S, (x + sx * 2.5, y + sy * 2.5, z + 11.4), (0.3, 0.3, 1.2), 0.0, wood)
    return 15.5


def barn_parts(c, x, y, z, yaw):
    S = c.props
    red, white, roof = hexc("#C2443C"), hexc("white"), hexc("#7B6A5A")
    w, d, h = 12.0, 8.0, 5.0
    zbox(S, (x, y, z - 0.2), (w, d, h), yaw, red)
    cs, sn = math.cos(yaw), math.sin(yaw)
    ex, ey = Vector((cs, sn, 0)), Vector((-sn, cs, 0))
    # gabled roof: two slabs from the ridge down to the eaves
    slope = math.atan2(2.6, d / 2)
    zz = Vector((0, 0, 1))
    for sg in (-1, 1):
        ctr = Vector((x, y, z - 0.2 + h + 1.3)) + ey * (sg * d * 0.25)
        wide = ey * (sg * math.cos(slope)) - zz * math.sin(slope)
        nrm = zz * math.cos(slope) + ey * (sg * math.sin(slope))
        obox(S, ctr, ex, wide, nrm, w / 2 + 0.6, math.hypot(d / 2, 2.6) / 2 + 0.4, 0.18, roof)
    for sg in (-1, 1):                                        # gable fill
        pts = [Vector((x, y, z - 0.2 + h)) + ex * (sg * w / 2) - ey * (d / 2), Vector((x, y, z - 0.2 + h)) + ex * (sg * w / 2) + ey * (d / 2),
               Vector((x, y, z - 0.2 + h + 2.6)) + ex * (sg * w / 2)]
        S.tri(tuple(pts[0]), tuple(pts[1]), tuple(pts[2]), red, 0, hint=ex * sg)
    # door + white cross trim on the long front (-ey side faces the road side by convention)
    zbox(S, (x - ey.x * (d / 2 + 0.05), y - ey.y * (d / 2 + 0.05), z), (3.6, 0.2, 3.8), yaw, white)
    zbox(S, (x - ey.x * (d / 2 + 0.12), y - ey.y * (d / 2 + 0.12), z), (3.0, 0.2, 3.2), yaw, hexc("#9A3A32"))
    frustum(S, x + ex.x * (w / 2 + 3.5), y + ex.y * (w / 2 + 3.5), z - 0.2, z + 8.5, 2.1, 2.1, 10, hexc("#D9D6CC"), None, top=False)
    frustum(S, x + ex.x * (w / 2 + 3.5), y + ex.y * (w / 2 + 3.5), z + 8.5, z + 10.5, 2.2, 0.2, 10, hexc("#8A93A6"), None, top=False)
    return 10.5


def park_hill(c):
    """S3 (orange orchard): rows of autumn-coloured round trees on the slope beside the climb, a barn and silo, the water tower outside the
    hairpin and a wooden lookout in the hairpin's wedge."""
    T, rng = c.T, c.rng
    rows = [tplc(c, NK, n) for n in ("tree_fat", "tree_default")]
    keys = []
    for tpl, nm, leaf in ((rows[0], "orch_a", (238, 146, 52)), (rows[0], "orch_b", (226, 176, 56)), (rows[1], "orch_c", (226, 112, 58)), (rows[1], "orch_d", (170, 192, 64))):
        keys.append((tpl, c.inst.kind(nm, tpl, (1, 1, 1), tree_recolor(leaf))))
    n = 0
    for row in range(5):
        s = 575.0 + (row % 2) * 4.0
        while s < 655.0:
            p = beside(T, s, 1, 15.0 + row * 8.5)
            tpl, key = keys[(row * 3 + int(s / 8)) % len(keys)]
            k = rng.uniform(3.8, 4.6) if tpl is rows[0] else rng.uniform(2.9, 3.4)
            if water_ok(c, p[0], p[1], 6.0) and put(c, tpl, p[0], p[1], rng.uniform(0, 6.28), k, kz=k * rng.uniform(0.95, 1.2), ik=key, name="orchard", gap=9.0):
                n += 1
            s += 7.6
    c.stats["orchard"] = n
    # barn + silo near the orchard, water tower outside the hairpin, lookout in the wedge
    bs = hill_spot(c, (-30.0, 40.0, -215.0, -150.0), 30.0, 11.0, target=(8.0, -185.0))
    if bs:
        z = c.gnd.h(bs[1], bs[2])
        i, d = T.near(bs[1], bs[2])
        yaw = math.atan2(T.y[i] - bs[2], T.x[i] - bs[1]) + math.pi / 2
        hgt = barn_parts(c, bs[1], bs[2], z, yaw)
        c.placed.add(bs[1], bs[2], 10.0)
        rec(c, "barn", bs[1], bs[2], z, 10.0, hgt)
    ws = hill_spot(c, (8.0, 70.0, -310.0, -235.0), 30.0, 6.0, target=(24.0, -262.0))
    if ws:
        z = c.gnd.h(ws[1], ws[2])
        hgt = water_tower_parts(c, ws[1], ws[2], z)
        c.placed.add(ws[1], ws[2], 6.0)
        rec(c, "water_tower", ws[1], ws[2], z, 6.0, hgt)
        c.water_tower = (ws[1], ws[2])
    ls = hill_spot(c, (-75.0, -40.0, -250.0, -215.0), 22.0, 4.0)
    if ls:
        z = c.gnd.h(ls[1], ls[2])
        hgt = lookout_parts(c, ls[1], ls[2], z)
        c.placed.add(ls[1], ls[2], 4.0)
        rec(c, "lookout", ls[1], ls[2], z, 4.0, hgt)
        c.stats["lookout_clear"] = round(ls[0], 1)


def park_corners(c):
    """Turn-in cues and corner furniture from the curvature (research §1.4): chevron boards on the outside of every corner tighter than
    R 40, tyre stacks and flowers on the inside (<= 1 m), bushes and rocks outside."""
    T, rng = c.T, c.rng
    chev = c.chev
    flowers = [c.inst.kind("flower_" + nm, tplc(c, NK, "flower_%sA" % nm)) for nm in ("red", "yellow", "purple")]
    bush = c.inst.kind("bush", tplc(c, NK, "plant_bushLarge"), (1, 1, 1), tree_recolor((84, 172, 66)))
    nchev = ntyre = nflow = 0
    for cn in T.corners:
        arc = cn["s1"] - cn["s0"]
        sg = cn["sign"]                      # + left
        out = -sg
        if cn["rmin"] < 40.0:
            sa_ = float(T.s[cn["apex"]])
            if sa_ < cn["s0"]:
                sa_ += T.length
            for k in ((-1, 0, 1) if arc < 120 else (-1.5, -0.5, 0.5, 1.5)):                 # 3 boards (4 on a long bend) centred on the apex, 8 m apart
                sv = (sa_ + k * 8.0) % T.length
                p = beside(T, sv, out, 3.2)                                                  # set back >= 3 m behind the barrier
                yaw = yaw_to_road(T, sv, out, 0.35)
                key = "chev_l" if sg > 0 else "chev_r"
                if not inside_rule_ok(c, p[0], p[1], 1.3, 2.2):          # the outside of this bend is the inside of the next one (S-bend junction)
                    continue
                if any(q["k"] == "stand_round" and math.hypot(q["x"] - p[0], q["y"] - p[1]) < 13.0 for q in c.rec):    # not in front of the round stand
                    continue
                c.inst.add(key, p[0], p[1], c.gnd.h(p[0], p[1]), yaw, 1.0, 1.0, 1.0)
                rec(c, "chev", p[0], p[1], 0.0, 1.3, 2.2)
                nchev += 1
        # inside: tyre stacks at the apex, flower beds
        sa = float(T.s[cn["apex"]])
        for k in (-1, 1):
            sv = (sa + k * 6.0) % T.length
            p = beside(T, sv, sg, 1.8)
            if c.placed.ok(p[0], p[1], 0.7, 0.5) or True:
                c.inst.add("tyres", p[0], p[1], c.gnd.h(p[0], p[1]), rng.uniform(0, 6.28), 1.0, 1.0, 1.0)
                rec(c, "tyres", p[0], p[1], 0.0, 0.6, 0.9)
                ntyre += 1
        s = cn["s0"] + 0.15 * arc
        while s < cn["s1"] - 0.1 * arc:
            sv = s % T.length
            for q in range(2):
                p = beside(T, sv + rng.uniform(-1.5, 1.5), sg, rng.uniform(4.5, 7.0))
                if not water_ok(c, p[0], p[1], 3.0):
                    continue
                c.inst.add(flowers[(q + int(s)) % 3], p[0], p[1], c.gnd.h(p[0], p[1]), rng.uniform(0, 6.28), 2.0, 2.0, 2.0)
                nflow += 1
            s += 20.0
        # outside: a bush line well back
        s = cn["s0"]
        while s < cn["s1"]:
            sv = s % T.length
            p = beside(T, sv, out, rng.uniform(5.0, 9.0))
            if water_ok(c, p[0], p[1], 3.0) and c.placed.ok(p[0], p[1], 1.4, 3.0) and inside_rule_ok(c, p[0], p[1], 1.4, 1.3):
                k = rng.uniform(4.0, 6.0)
                c.inst.add(bush, p[0], p[1], c.gnd.h(p[0], p[1]), rng.uniform(0, 6.28), k, k, k * 1.1)
                c.placed.add(p[0], p[1], 1.4)
                rec(c, "bush", p[0], p[1], 0.0, 1.4, 1.3)
            s += rng.uniform(16, 24)
    c.stats["chevrons"], c.stats["tyre_stacks"], c.stats["flowers"] = nchev, ntyre, nflow


def park_fillers(c):
    """Nature Kit tree clusters (3-7) in the mid band with gaps, rocks, a few far houses."""
    T, rng = c.T, c.rng
    specs = []
    greens = ((96, 188, 68), (70, 164, 78))
    for nm in ("tree_default", "tree_oak", "tree_tall", "tree_pineTallA", "tree_simple"):
        tpl = tplc(c, NK, nm)
        for j in range(1 if "pine" in nm else 2):
            leaf = (44, 134, 84) if "pine" in nm else greens[j]
            specs.append((tpl, c.inst.kind("t_%s_%s" % (nm.replace("tree_", ""), "ab"[j]), tpl, (1, 1, 1), tree_recolor(leaf)), nm))
    ncl = ntree = 0
    s = rng.uniform(0, 14)
    while s < T.length:
        for side in (-1, 1):
            if rng.random() < 0.28:
                continue
            ctr = beside(T, s + rng.uniform(-4, 4), side, rng.uniform(14.0, 30.0))
            if not water_ok(c, ctr[0], ctr[1], 8.0):
                continue
            n = rng.randint(3, 7)
            got = 0
            for _ in range(n * 3):
                if got >= n:
                    break
                a, rr = rng.uniform(0, 6.28), rng.uniform(0, 7.5)
                x, y = ctr[0] + rr * math.cos(a), ctr[1] + rr * math.sin(a)
                tpl, key, nm = rng.choice(specs)
                k = rng.uniform(5.0, 7.5)
                if not water_ok(c, x, y, 3.0):
                    continue
                if put(c, tpl, x, y, rng.uniform(0, 6.28), k, kz=k * rng.uniform(0.9, 1.25), ik=key, name="tree", gap=11.0):
                    got += 1
            if got:
                ncl += 1
                ntree += got
        s += rng.uniform(26, 40)
    c.stats["clusters"], c.stats["trees"] = ncl, ntree
    # rocks on the outside of corners and a few big boulders on the hill
    rocks = [recoloured(tplc(c, NK, n), rock_grey) for n in ("rock_largeA", "rock_largeC", "rock_largeE", "stone_largeB")]
    nr = 0
    for _ in range(200):
        if nr >= 8:
            break
        s = rng.uniform(0, T.length)
        side = rng.choice((-1, 1))
        p = beside(T, s, side, rng.uniform(6.0, 16.0))
        k = rng.uniform(3.0, 5.0)
        if water_ok(c, p[0], p[1], 5.0) and put(c, rng.choice(rocks), p[0], p[1], rng.uniform(0, 6.28), k, kz=k * rng.uniform(0.8, 1.4), name="rock", gap=5.0, tint=(0.95, 0.95, 0.95)):
            nr += 1
    c.stats["rocks_far"] = nr
    # distant village: a few low colourful houses far out south-east (Racing-adjacent City Kit Commercial, low detail)
    nh = 0
    lows = [tplc(c, CC, n) for n in ("low-detail-building-wide-a", "low-detail-building-wide-b", "low-detail-building-a", "low-detail-building-c")]
    spots = [(150.0, -150.0), (172.0, -178.0), (140.0, -196.0), (190.0, -140.0), (205.0, -168.0), (-170.0, -40.0), (-190.0, -70.0)]
    for (x, y) in spots:
        if T.dist(x, y) < 40.0 or not water_ok(c, x, y, 8.0):
            continue
        tpl = lows[nh % len(lows)]
        k = rng.uniform(9.0, 12.0)
        tint = rgb(rng.choice(["#FF8A6B", "#FFD166", "#7BD3C2", "#8FC8FF", "#FFB3C7"]))
        z = c.gnd.h(x, y)
        c.bld.add_tpl(tpl, (x, y, z - 0.2), rng.uniform(0, 6.28), (k, k, k * 0.55), tint=tint, glass_dark=0.9, pastel=True)
        rec(c, "house", x, y, z, 0.5 * math.hypot(tpl["size"][0], tpl["size"][1]) * k, tpl["size"][2] * k * 0.55)
        nh += 1
    c.stats["houses"] = nh


def park_dress(c):
    """Sunny Sprint Park's dressing hook (research §4, docs/29): start/finish + grandstands + pits, the lake with balloons, the creek under
    the jump, the windmill landmark, the orchard hill, corner furniture and tree clusters. Records every prop placement in c.rec."""
    T = c.T
    c.inst = Inst(c, c.scene)
    c.chev = chevron_meshes(c)
    tyre_mesh(c)
    park_start(c)
    park_lake(c)
    park_creek(c)
    park_windmill(c)
    park_hill(c)
    park_corners(c)
    park_fillers(c)
    c.stats["instances"] = sum(c.inst.count.values())
    c.stats["records"] = len(c.rec)


def main():
    args = parse()
    d = json.load(open(args.json, encoding="utf-8"))
    look = d.get("look") or d["time"]
    night = look == "night"
    dressing = d.get("dressing")
    boardwalk, downtown = dressing == "boardwalk", dressing == "downtown"
    park = dressing in ("sprint", "park")
    fair = dressing == "fair"
    if fair and night:
        raise RuntimeError("fair: day only")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    pal = PAL["night" if night else "day"]
    T = Track(d)
    analyse_corners(T)
    log("%s: %d rows (every %.2f m, %d per sample), %.0f m, width %.0f, look %s, ccw=%s, %d corners (kerbs), %d barrier-role rows, %d sand rows" % (
        d["id"], T.n, T.ds, T.sub, T.length, T.W, look, T.ccw, len(T.corners), int((T.outside != 0).sum()), int((T.sand > 0).sum())))
    for cn in T.corners:
        log("corner s %.0f-%.0f %s R%.0f turn %.0f deg apex s %.0f" % (cn["s0"], cn["s1"], "L" if cn["sign"] > 0 else "R", cn["rmin"], cn["turn"], T.s[cn["apex"]]))
    c = Ctx()
    c.T, c.night, c.pal, c.args, c.packs = T, night, pal, args, args.packs
    c.rng = random.Random(args.seed * 7919 + len(d["id"]))
    c.scene, c.park = scene, park
    c.rec = []
    global LIT_GAIN
    LIT_GAIN = 1.4 if (park and not night) else 1.0
    if park and not night and not any(x == "--gain" for x in sys.argv):
        args.gain = 0.72                                  # baked ground / structures match the runtime-lit props (see LIT_GAIN)
    c.lit_mat = vcol_mat("world_lit", 0.9)
    c.stats, c.lights = {}, []
    c.placed = Placed(T, 8.0)
    wf = None
    if fair:                                              # the world generator (tools/blender/world): every fair-only step below is behind `fair`
        from world import fair as wf
        c.tg = SimpleNamespace(WALL_T=WALL_T, GROUND_DROP=GROUND_DROP, rgb=rgb, lin1=lin1, vcol_mat=vcol_mat, add_empty=add_empty, sun=sun_vector(), log=log)
    # materials
    em = emissive_mats(1.0)
    NM = [em["neon_aqua"], em["neon_pink"], em["neon_amber"], em["neon_white"], em["lamp_head"]]
    WM = [em["window_warm"], em["window_aqua"], em["window_pink"]]
    mk = new_mat("marking_white", (0.92, 0.92, 0.92), (0.92, 0.92, 0.92) if night else None, 0.35, 0.6)
    mky = new_mat("marking_yellow", rgb("#FFC857"), rgb("#FFC857") if night else None, 0.35, 0.6)
    mkd = new_mat("check_dark", (0.02, 0.02, 0.03), None, 1.0, 0.8)
    kerb_red = new_mat("kerb_pink" if night else "kerb_red", rgb("#FF3D8B") if night else rgb("#E03131"),
                       rgb("#FF3D8B") if night else (rgb("#E03131") if park else None), 0.7 if night else 0.45, 0.6)
    kerb_white = new_mat("kerb_white", (0.9, 0.9, 0.92), (0.9, 0.9, 0.92) if night else ((0.9, 0.9, 0.92) if park else None), 0.3 if night else 0.45, 0.6)
    boost_base = new_mat("boost_base", rgb("#0E2B52" if night else "#2A2112"), rgb("#0E2B52" if night else "#2A2112"), 0.8, 0.5)
    boost_chev = new_mat("boost_chevron", rgb("#46E3E8" if night else "#FFD23F"), rgb("#46E3E8" if night else "#FFD23F"), 1.0, 0.5)
    sea_mat = new_mat("sea", rgb("#2AA9E0"), rgb("#2AA9E0"), 0.35, 0.3)
    # geometry containers
    c.road = Geo("road", 1.0, lm=True, uv0=True, mats=[new_mat("road_a"), new_mat("road_b")])
    c.road.smooth = True
    c.struct = Geo("structures", 0.6)
    c.gn = Geo("ground", 0.5)
    c.gn.smooth, c.gn.weld = True, True
    # one material per distinct far-ground colour = 822 materials / primitives / draw calls on Sunny Sprint Park. screen/glb-merge.js folds them into ONE
    # vertex-coloured mesh at load (same colours, GLB untouched). Emitting that from here (col=True, one `ground_far` material, per-face colour, no cmap)
    # needs a re-bake of the three GLBs, so it is left for the next regeneration (docs/30 §3).
    c.gf = Geo("scenery_ground", lm=False, col=False, mats=[])
    c.gf.cmap = {}
    c.bld = Geo("buildings", 0.3)
    c.props = Geo("props", 0.5)
    c.bld.lit = c.props.lit = not night
    c.neon = Geo("neon", lm=False, col=False, mats=NM)
    c.win = Geo("dressing_windows", lm=False, col=False, mats=WM)
    c.marks = Geo("markings", lm=False, col=False, mats=[mk, mky, mkd])
    c.kerbs = Geo("kerbs", lm=False, col=False, mats=[kerb_red, kerb_white])
    c.boost = Geo("boost_pads", lm=False, col=False, mats=[boost_base, boost_chev])
    pier_s, pier_mask = (None, None)
    c.pier = None
    if boardwalk:
        c.pier, pier_mask = pier_range(T)
        pier_s = c.pier
        log("pier s range", c.pier)
    # extents
    pad = 260 if fair else (120 if boardwalk else (150 if downtown else 240))
    if boardwalk:
        c.bbox = (T.x.min() - 100, T.x.max() + 130, T.y.min() - 100, T.y.max() + 140)
    else:
        c.bbox = (T.x.min() - pad, T.x.max() + pad, T.y.min() - pad, T.y.max() + pad)
    base_fn = sea_base if boardwalk else (lambda x, y: 0.0)
    if park:
        cc_ = carousel_centre(c)
        c.terrain = Terrain(T, c.bbox, (cc_[0], cc_[1], 34.0, 2.2) if cc_ else None, PADDOCK)
        park_prepare(c)                                   # sets T.bridges (the creek dip) before the ground reads it
        base_fn = c.terrain
    if fair:
        c.field = wf.prepare(c)                           # height field, landing and river crossing, before the Ground reads the base
        base_fn = c.field.base
    c.gnd = Ground(T, pier_mask, base_fn, None)
    c.prof = c.gnd.prof
    c.gnd.sea_sd = sea_sd if boardwalk else (lake_sd if park else None)
    if park:
        c.gnd.fine_sd = c.terrain.fine_sd
        c.gnd.skirts = True
    if not fair:                                          # the fair has no build_ground (its terrain is the world generator's)
        c.gnd.color = boardwalk_ground_color(c) if boardwalk else (downtown_ground_color(c) if downtown else park_ground_color(c))
    c.water = Geo("scenery_water", lm=False, uv0=True, mats=[vcol_mat("water", 0.25)])
    c.gantry_z = 14.5 if park else 6.2
    # build
    build_road(T, c.road, pal, pier_s, args.atlas)
    log("road lightmap: %.1f texels/m across %d tiles" % (c.road.d_px, int(math.ceil(T.length / ROAD_TILE))))
    build_markings(T, c.marks, night, None)
    nk = build_kerbs(T, c.kerbs, night)
    build_walls(T, c.struct, c.neon, night, pal)
    build_tunnels(T, c.struct, c.neon, night, pal, c.lights)
    build_ramps(T, c.struct, None, night)
    build_boosts(T, c.boost, None)
    if not fair:
        build_ground(T, c.gnd, c.gn, c.gf, c.bbox, night, pal)
    if boardwalk:
        build_pier(c, None)
    elif downtown:
        build_cross_streets(c)
    if not fair:                                          # the fair's gantry is an original landmark (world.kit), appended by wf.build
        build_gantry(c)
    if boardwalk:
        place_lamps(c, skip=lambda s: False, every=LAMP_SPACING * 1.5)
        boardwalk_dress(c)
    elif downtown:
        place_lamps(c)
        downtown_dress(c)
    elif park:
        park_dress(c)
    elif fair:
        c.world = wf.build(c)
    c.stats["kerb_runs"] = nk
    # mid-lap camera station: tightest corner
    c.mid_s = float(T.s[int(np.argmin(np.abs(T.rad)))])
    # sea
    sea = None
    if boardwalk:
        sea = Geo("scenery_sea", lm=False, col=False, mats=[sea_mat])
        b = 2500
        cx, cy = (c.bbox[0] + c.bbox[1]) / 2, (c.bbox[2] + c.bbox[3]) / 2
        sea.quad((cx - b, cy - b, SEA_Z), (cx + b, cy - b, SEA_Z), (cx + b, cy + b, SEA_Z), (cx - b, cy + b, SEA_Z), (1, 1, 1), 0, hint=(0, 0, 1))
    # emit objects
    all_geos = [c.road, c.struct, c.gn, c.bld, c.props]
    for g in all_geos + [c.gf, c.neon, c.win, c.marks, c.kerbs, c.boost, c.water] + ([sea] if sea else []):
        if g.F:
            g.build(scene)
    tri = lambda g: sum(len(f) - 2 for f in g.F)
    log("tris: " + ", ".join("%s=%d" % (g.name, tri(g)) for g in all_geos + [c.gf, c.neon, c.win, c.marks, c.kerbs, c.boost]))
    if fair and c.struct.obj:
        wf.adopt_struct(c, c.struct.obj)                  # ramps -> world_vc, no lightmap UV
    build_barriers(c, scene, **(wf.barrier_args(c) if fair else {}))
    build_anchors(T, scene)
    half = nominal_half(T)                               # the runtime paint is built for the nominal width (see build_road)
    c.road.obj["half"] = half
    c.road.obj["paint_v"] = PAINT_V
    c.road.obj["lm_scale"] = LM_SCALE
    add_empty(scene, "track_meta", (0, 0, 0), {"look": look, "half": half, "width": T.W, "paint_v": PAINT_V, "lm_scale": LM_SCALE,
                                              "wall_offset": float(d["wallOffset"]), "version": 2, **({"asphalt": wf.ASPHALT, "dressing": dressing} if fair else {})}, "PLAIN_AXES", 0.1)
    street = [l for l in c.lights if l[2] == "street"] or c.lights
    first = []
    for q in range(4):                                    # the loader keeps 4 lights: spread them around the lap
        pick = street[(len(street) * q) // 4]
        first.append(pick)
    ordered = first + [l for l in c.lights if all(l is not f for f in first)]
    for k, (pos, col, kind, power) in enumerate(ordered):
        add_empty(scene, "light_%d" % k, pos, {"color": col, "kind": kind}, "SPHERE", 0.4)
    if c.water.obj is not None:                            # the water is not baked: it must not black out the shore cells beneath it either
        for fl in ("visible_shadow", "visible_diffuse", "visible_glossy"):
            if hasattr(c.water.obj, fl):
                setattr(c.water.obj, fl, False)
    # bake
    baked_geos = (c.struct, c.gn, c.bld, c.props) if night else (c.struct, c.gn)
    if fair:
        baked_geos = ()                                   # the fair's world is vertex data (Col + Bake), only the road gets a lightmap
    world_objs = [g.obj for g in baked_geos if g.F]
    lit_objs = [g.obj for g in (c.bld, c.props) if g.F and g not in baked_geos]    # day: runtime hemisphere + sun, flat Kenney colours
    lit_mat = c.lit_mat
    for o in lit_objs:
        o.data.materials.clear()
        o.data.materials.append(lit_mat)
        if "lightmap" in o.data.uv_layers:
            o.data.uv_layers.remove(o.data.uv_layers["lightmap"])
    road_obj = c.road.obj
    emit_mats = [(m, 25.0) for m in NM] + [(m, 10.0) for m in WM] if night else []
    road_mi = np.zeros(len(road_obj.data.polygons), dtype=np.int32)
    road_obj.data.polygons.foreach_get("material_index", road_mi)
    atlas_dir = os.path.dirname(os.path.abspath(args.preview or args.out))
    base = os.path.splitext(os.path.basename(args.out))[0]
    c.road_lm = None
    if args.fast:
        setup_cycles(scene, 8)
        make_world(scene, night, pal)
        fin = bpy.data.materials.new("baked_road_lm" if fair else "baked")
        fin.use_nodes = True
        nt = fin.node_tree
        b = nt.nodes["Principled BSDF"]
        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Col"
        nt.links.new(vc.outputs["Color"], b.inputs["Base Color"])
        for o in world_objs + [road_obj]:
            o.data.materials.clear()
            o.data.materials.append(fin)
        road_obj.data.polygons.foreach_set("material_index", np.zeros_like(road_mi))
    else:
        setup_cycles(scene, args.samples)
        make_world(scene, night, pal)
        nl = add_lights(scene, c, night, args.lamp, pal)
        log("lights:", nl)
        size = args.atlas
        img_w = bpy.data.images.new("lm_world", size, size, alpha=False, float_buffer=True)
        img_r = bpy.data.images.new("lm_road", size, size, alpha=False, float_buffer=True)
        for im in (img_w, img_r):
            im.colorspace_settings.name = "Linear Rec.709"
        src_w, src_r = mk_src_mat("bake_world", img_w), mk_src_mat("bake_road", img_r)
        for o in world_objs:
            o.data.materials.clear()
            o.data.materials.append(src_w)
        road_obj.data.materials.clear()
        road_obj.data.materials.append(src_r)
        road_obj.data.polygons.foreach_set("material_index", np.zeros_like(road_mi))
        if world_objs:
            uv_pack(world_objs, WORLD_MARGIN, size)
            log("world lightmap: %d objects, %.0f%% of the %d px atlas covered by islands" % (len(world_objs), 100 * uv_fill(world_objs), size))
        for m, g in emit_mats:
            m.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = g
        if world_objs:
            log("baking world (%d spp) ..." % args.samples)
            bake_pass(world_objs, "combined", ROAD_MARGIN)
        log("baking road lighting (%d spp) ..." % args.samples)
        bake_pass([road_obj], "light", ROAD_MARGIN)
        for m, g in emit_mats:
            m.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 1.0
        fw = finish_atlas("lm_world_final", img_w, size, args.gain, os.path.join(atlas_dir, base + "_atlas_world.png")) if world_objs else None
        fr = finish_atlas("lm_road_final", img_r, size, LM_SCALE, os.path.join(atlas_dir, base + "_atlas_road.png"))
        if fw is not None:
            fw.pack()
        fr.pack()
        m_base = mk_baked_mat("baked", fw, "lightmap") if world_objs else None
        m_road = mk_baked_mat("baked_road_lm", fr, "lightmap")
        m_deck = mk_baked_mat("baked_deck_lm", fr, "lightmap")
        for o in world_objs:
            o.data.materials.clear()
            o.data.materials.append(m_base)
            if "Col" in o.data.color_attributes:
                o.data.color_attributes.remove(o.data.color_attributes["Col"])
        road_obj.data.materials.clear()
        road_obj.data.materials.append(m_road)
        road_obj.data.materials.append(m_deck)
        road_obj.data.polygons.foreach_set("material_index", road_mi)
        if "Col" in road_obj.data.color_attributes:
            road_obj.data.color_attributes.remove(road_obj.data.color_attributes["Col"])
        c.road_lm = (m_road, m_deck)
        for o in [o for o in scene.objects if o.type == "LIGHT"]:
            bpy.data.objects.remove(o, do_unlink=True)
    # export
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    if fair and USED:                                     # original work only: the fair loads no Kenney template
        raise RuntimeError("fair: third-party templates used: %s" % ", ".join(sorted("%s/%s" % u for u in set(USED))))
    old_kw = dict(export_format="GLB", export_yup=True, export_apply=True, export_normals=False,
                  export_materials="EXPORT", export_image_format="JPEG", export_jpeg_quality=84, export_extras=True,
                  export_cameras=False, export_lights=False, export_draco_mesh_compression_enable=False)
    bpy.ops.export_scene.gltf(filepath=args.out, **(wf.EXPORT_KW if fair else old_kw))
    log("wrote %s (%d bytes)" % (args.out, os.path.getsize(args.out)))
    for k, v in sorted(c.stats.items()):
        log("stat", k, v)
    if park:                                              # placement list for the tests (props clear of the road and the jump landing)
        pj = os.path.join(os.path.dirname(os.path.abspath(args.json)), d["id"] + ".props.json")
        with open(pj, "w", encoding="utf-8") as fh:
            json.dump(dict(creek_s=round(c.creek_s, 2), landing_s=round(getattr(c, "land_s", 0.0), 2), windmill=getattr(c, "windmill", None), props=c.rec,
                           instances=dict(sorted(c.inst.count.items()))), fh, indent=0, default=lambda o: list(o) if isinstance(o, tuple) else float(o))
            fh.write("\n")
        log("wrote", pj, len(c.rec), "placements")
    seen = set()
    for pack, f in USED:
        if (pack, f) not in seen:
            seen.add((pack, f))
            print("KENNEY_USED %s/%s" % (pack, f))
    if args.preview:
        if c.road_lm:                      # the preview has no runtime paint: tint the lighting-only road with the asphalt colour
            for m in c.road_lm:
                nt = m.node_tree
                b = nt.nodes["Principled BSDF"]
                tex = [n for n in nt.nodes if n.type == "TEX_IMAGE"][0]
                mix = nt.nodes.new("ShaderNodeMix")
                mix.data_type = "RGBA"
                mix.blend_type = "MULTIPLY"
                mix.inputs[0].default_value = 1.0
                mix.inputs[7].default_value = (*(rgb(pal["asphalt"]) if m is c.road_lm[0] else rgb("#B88A58")), 1.0)
                nt.links.new(tex.outputs["Color"], mix.inputs[6])
                nt.links.new(mix.outputs[2], b.inputs["Emission Color"])
                b.inputs["Emission Strength"].default_value = 1.0 / LM_SCALE
        render_previews(scene, c, args.preview, args)


main()
