"""Hilltop Fair recipe (docs/31 §3-4): what `track_gen.py` calls for the `fair` dressing. `prepare(c)` builds the height field before the Ground exists (and the
river crossing, the bridge dip and the layout asserts), `barrier_args(c)` gives `build_barriers` the original hard-edge pieces and the choice of which stands
where, `build(c)` makes the world (terrain tiles, water, the start gantry, the dress record `world_meta`), `adopt_struct(c, obj)` turns the generator's ramp
mesh into a `world_vc` mesh.

Second slice (docs/31 task 4): the terrain is the real height field (layered noise, art hills, erosion, moulding, windmill mound, lake basin and river channel:
`terrain.build`) meshed as an adaptive quadtree, split into 128 m tiles plus one far mesh and coloured by `albedo`; the lake and the river are the flat
`scenery_water` mesh. Scatter, landmarks and the bake (`bake.py`: per-vertex sun visibility and AO from a BVH of everything that stands, prop self-AO, wind, water bands) follow in later slices; the `world_meta` payload has its final shape.
Palette values are sRGB hex here and linear in the GLB (`common.hexlin`). Day only: `build` raises on a night look.
"""
import math
import os
import time

import numpy as np

from . import bake, clearance, emit, kit, mesh, scatter, terrain
from .common import hexlin, road_frame, seed_for, smoothstep
from .emit import EXPORT_KW  # noqa: F401  (track_gen passes it to the glTF exporter)

TILE, TILE_SMALL = 128.0, 256.0
ASPHALT = "#C9BBA0"                                # L* ~ 76: >= 15 L* above the near grass
PAL = dict(grass_near="#4F9A3A", grass_mid="#5FAE45", grass_far="#7FBF5A", verge="#5B8A3A", dirt="#B98A55", sand="#E6CF94", wet_sand="#B8A878", haze="#BDEBF0",
           wheat="#E8C15A", water_deep="#2A8FBF", water_shallow="#3FB6D9", water_foam="#EAF7F7")
TERRAIN = dict(cell=1.0, pad=260.0,
               noise=dict(broad=(150.0, 3, 6.5), rolling=(55.0, 3, 4.6), bumps=(16.0, 2, 0.3), base=5.5, floor=1.6),
               hills=[(-150.0, -240.0, 7.0, 90.0, 70.0, 0.3),    # windmill hill (the climb's top)
                      (230.0, -190.0, 9.0, 60.0, 45.0, 0.0),     # east hills: the river's source
                      (-60.0, -120.0, 4.0, 45.0, 35.0, 0.0)],    # knoll beside the water-tower run
               mounds=[("windmill", 1.5, 10.0)],
               rim=dict(width=60.0, height=18.0),
               erosion=dict(thermal=(14, 0.62), hydraulic=60, settle=(6, 0.6)),
               mould=dict(flat=6.0, ease=30.0), target_tris=95000)   # far_tris=9000 of the brief is not enforced (the far mesh is logged and recorded in world_meta): geometry is frozen in task 4's fix round
CLIMB = (723.0, 1072.0)                            # docs/31 §3 sections: the climb + mill (wheat stripes on the hill)
BARRIER = dict(fairground=(1250.0, 115.0), tyre_curv=1.0 / 110.0, pal=kit.BARRIER_PAL)   # boards on s in [1250, L) or [0, 115]; tyre walls on a bend's outside where the road really turns (|1/R| >= tyre_curv: not on the run-on margins); hedges elsewhere
BARRIER_KINDS = dict(                               # world_meta `kinds` of the hard edges: h, r (half the piece thickness), sink, hard, cover, foliage
    tyre_wall=dict(h=0.9, r=0.3, sink=0.06, hard=True, cover=False, foliage=False),
    hedge=dict(h=1.1, r=0.3, sink=0.06, hard=True, cover=False, foliage=False),
    board=dict(h=1.0, r=0.15, sink=0.06, hard=True, cover=False, foliage=False))
LANDMARKS = dict(
    gantry=dict(s=1.5, underside=7.5, beyond_wall=0.65, post=0.7),
    river=[(232, -204), (192, -221), (160, -231), (144, -234), (127, -245), (116, -268), (111, -292), (110, -305)],
    river_hw=4.0, river_bed=0.9, river_bank=0.55,       # half width of the water, bed depth below the level, bank slope (m per m)
    bridge_half=7.0, bridge_min_depth=2.0,              # T.bridges spans river_s +- 7 m; the bed is at least this far under the road
    landing_air=29.0,                               # metres of air after the ramp lip (docs/31 §2: ~29 m over the river)
    lake=dict(x=108.0, y=-333.0, rx=18.0, ry=26.0, level=-6.0, floor=-7.6),
    lake_beyond=6.0, lake_below=1.0,                # the lake: >= 6 m beyond every wall, >= 1 m under the carousel's low inner edge
    carousel=(494.0, 622.0),
    windmill=dict(hub=24.0, blade=11.0, tower_r=4.0, hub_off=3.75),                # hub_off: the sails pivot stands 3.75 m in front of the tower axis (kit.windmill)
    boathouse=dict(x=108.0, y=-304.0),                  # lake north shore, facing south (8 x 6 x 4.5 m)
    balloons=[(108.0, -333.0, 38.0), (100.0, -325.0, 48.0), (116.0, -341.0, 58.0)],   # (x, y, height above the lake level): over the lake
    clear=dict(sail=12.0, tower=3.5, boathouse=12.0, balloon=20.0))
VERGE_PLANE = 2.0                                  # the road plane runs this far beyond the barrier foot before the ground eases away
NEAR_ROAD = 96.0                                    # a tile with no road row this close is merged into `scenery_far`
BANDS = dict(clear=2.0, low=(2.0, 6.0), tree=6.0, far=60.0, low_fill=0.40, low_spacing=1.5, cluster=(4, 8), cluster_r=15.0, child_r=2.5, cover_h=0.3, low_h=1.0,
             rim_fall=0.15, tree_slope=0.5, skirt=0.35, far_r=9.0, max_near=1000, max_far=520,          # trees: scale falls 15 % toward the rim of a cluster; budgets of the two LODs (~100k / ~25k triangles)
             run=(12.0, 26.0), gap_min=12.0, gap_mean=34.0, low_target=0.42, low_min=0.30, low_max=0.50, sky_max=0.60,   # low ring runs; share of 10 m bins aimed at / allowed (dress test: 25-55 %); skyline share allowed (test: 70 %)
             clear_tuft=(0.8, 1.9), clear_tuft_spacing=2.6, band_tuft_spacing=3.4, tree_tuft=0.45, rock_tries=60000, rock_slope_p=0.02, rock_shore_p=0.03)
ORCHARD = dict(s0=230.0, s1=330.0, sides=(-1, 1), block=18.0, gap=22.0, rows=7, row=6.0, spacing=5.5)    # rows 6 m apart from 8 m beyond the wall (key "from"), 40 m deep; blocks along s leave the skyline open
ORCHARD["from"] = 8.0
VISTA = dict(s0=1000.0, s1=1075.0, step=5.0, eye=2.2)                  # eye rays from the Mill Hook straight to the Ferris axle: nothing tall in the way
SECTIONS = [                                                           # s0, s1, hue accent, tree species weights, flower tuft
    dict(name="fairground", s0=1200.0, s1=120.0, accent="#FFD23F", trees={"tree_oak": 0.4, "tree_poplar": 0.4, "tree_pine": 0.2}, flower="tuft_flower_y"),
    dict(name="orchard", s0=120.0, s1=324.0, accent="#FF8FB3", trees={"tree_blossom": 0.55, "tree_oak": 0.45}, flower="tuft_flower_p"),
    dict(name="river", s0=324.0, s1=494.0, accent="#3FB6D9", trees={"tree_oak": 0.4, "tree_poplar": 0.35, "tree_blossom": 0.25}, flower="tuft_flower_y"),
    dict(name="lake", s0=494.0, s1=723.0, accent="#46C7C0", trees={"tree_pine": 0.4, "tree_poplar": 0.3, "tree_oak": 0.3}, flower="tuft_flower_p"),
    dict(name="climb", s0=723.0, s1=1072.0, accent="#E8C15A", trees={"tree_pine": 0.55, "tree_oak": 0.3, "tree_poplar": 0.15}, flower="tuft_flower_y"),
    dict(name="barn", s0=1072.0, s1=1200.0, accent="#B9573A", trees={"tree_oak": 0.5, "tree_poplar": 0.3, "tree_blossom": 0.2}, flower="tuft_flower_y")]
FENCES = [(10.0, 52.0, -1, 11.5), (132.0, 196.0, 1, 12.0), (1086.0, 1150.0, -1, 12.0), (1214.0, 1262.0, 1, 12.0)]        # (s0, s1, side, metres beyond the wall): scenery fences, >= 10 m beyond
BALES = [(28.0, -1, 12.5), (100.0, 1, 12.5), (1150.0, 1, 12.0), (1172.0, 1, 12.0)]                                      # (s, side, metres beyond the wall): hay bale groups
PLACE = dict(grandstand=dict(s=53.0, side=1, front=6.5), ferris=dict(s=70.0, side=-1, beyond=34.0), water_tower=dict(s=1095.0, side=1, beyond=14.0),
             barn=dict(s=1160.0, side=1, beyond=22.0), clouds=dict(n=14, ring=380.0, z=(70.0, 95.0)))              # landmark anchors (docs/31 landmark table): the grandstand's roof front stands `front` m beyond the wall
STATIC_KINDS = ("chevron", "sight_post", "fence_panel", "hay_bale", "tyre_stack")    # merged into the tile meshes (no draw of their own)
SMALL_KINDS = ("tuft", "tuft_flower_y", "tuft_flower_p", "bush_a", "bush_b", "rock_boulder", "rock_cluster", "tree_oak_far", "tree_pine_far", "tree_blossom_far", "tree_poplar_far")


def _rows_near(c, x0, x1, y0, y1, r):
    T = c.T
    dx = np.maximum(np.maximum(x0 - T.x, T.x - x1), 0.0)
    dy = np.maximum(np.maximum(y0 - T.y, T.y - y1), 0.0)
    return bool((np.hypot(dx, dy) <= r).any())


def _windmill_xy(c):
    """Hairpin centre: the corner with the smallest radius, apex + inward normal x rmin, and the corner (for the facing)."""
    T = c.T
    cn = min(T.corners, key=lambda q: q["rmin"])
    a = T.at(float(T.s[cn["apex"]]))
    sg = 1.0 if cn["sign"] > 0 else -1.0
    return (a["x"] + a["nx"] * sg * cn["rmin"], a["y"] + a["ny"] * sg * cn["rmin"]), cn


def _geo(c):
    """The `landmarks` argument of terrain.carve."""
    lm = LANDMARKS
    return dict(windmill=_windmill_xy(c)[0], lake=lm["lake"], river=lm["river"], river_hw=lm["river_hw"], river_bed=lm["river_bed"], river_bank=lm["river_bank"])


def _wall_points(T, lat_extra=0.0):
    """World (x, y) of the sim wall on both sides of every road row, `lat_extra` m beyond it. Returns (n, 2) arrays (left, right)."""
    eL, eR = T.eL + lat_extra, T.eR + lat_extra
    return (np.stack([T.x + T.nx * eL, T.y + T.ny * eL], axis=1), np.stack([T.x - T.nx * eR, T.y - T.ny * eR], axis=1))


def prepare(c):
    """Before the Ground: the jump landing and the river crossing, the height field (`terrain.build`), the bridge dip `T.bridges` under the river crossing, and the
    layout asserts (each raises with its numbers if the layout moved). Returns the Field."""
    T, log = c.T, c.tg.log
    lm = LANDMARKS
    ramp = T.d["ramps"][0]
    c.ramp_lip_s = float(ramp["s"] + ramp["len"])
    c.land_s = c.ramp_lip_s + lm["landing_air"]
    pts, _ = terrain.river_path(lm["river"])
    best = None
    for i in range(T.n):
        if c.ramp_lip_s - 40.0 <= T.s[i] <= c.land_s + 40.0:
            d = float(np.min(np.hypot(pts[:, 0] - T.x[i], pts[:, 1] - T.y[i])))
            if best is None or d < best[0]:
                best = (d, i)
    row = best[1]
    c.river_s = float(T.s[row])
    lo, hi = c.ramp_lip_s + 5.0, c.land_s - 5.0
    if not lo <= c.river_s <= hi:
        raise RuntimeError("fair: the river crosses the road at s %.1f (%.1f m off the polyline), outside [lip + 5, landing - 5] = [%.1f, %.1f]" % (c.river_s, best[0], lo, hi))
    F = terrain.build(T, c.bbox, TERRAIN, seed_for(c.args.seed, "terrain"), _geo(c), log)
    gy, gx = np.gradient(terrain.blur(F.H, 1.0 / F.cell), F.cell)
    F.slope_s = np.hypot(gx, gy)
    # the bridge: the ground sinks to the river bed under the deck over river_s +- bridge_half
    river = F.water[1]
    P, lv, _ = river["polyline"]
    k = int(np.argmin(np.hypot(P[:, 0] - T.x[row], P[:, 1] - T.y[row])))
    c.river_level = float(lv[k])
    bed_z = c.river_level - river["bed"]
    depth = float(T.z[row] - bed_z)
    if depth < lm["bridge_min_depth"]:
        raise RuntimeError("fair: the river bed at the crossing (s %.1f) is only %.2f m under the road, need >= %.1f" % (c.river_s, depth, lm["bridge_min_depth"]))
    T.bridges = [(c.river_s - lm["bridge_half"], c.river_s + lm["bridge_half"], depth)]
    # the lake: >= 6 m beyond every wall and >= 1 m below the carousel's low inner edge
    lake = F.water[0]
    near = np.inf
    for W in _wall_points(T):
        near = min(near, float(lake["sd"](W[:, 0], W[:, 1]).min()))
    if near < lm["lake_beyond"]:
        raise RuntimeError("fair: the lake shore is %.2f m from the nearest wall, need >= %.1f" % (near, lm["lake_beyond"]))
    a, b = lm["carousel"]
    rows = np.nonzero((T.s >= a) & (T.s <= b))[0]
    inner = -T.outside[rows]                                    # the side opposite the bend's outside (+1 left); 0 on a straight: take both sides
    zl = T.z[rows] + T.eL[rows] * np.sin(T.bank[rows])
    zr = T.z[rows] - T.eR[rows] * np.sin(T.bank[rows])
    low = float(np.where(inner > 0, zl, np.where(inner < 0, zr, np.minimum(zl, zr))).min())
    if lake["level"] > low - lm["lake_below"]:
        raise RuntimeError("fair: the lake level %.2f is not %.1f m below the carousel's low inner edge %.2f" % (lake["level"], lm["lake_below"], low))
    c.carousel_low = low
    # the other landmark clearances of the table (docs/31 §3): sails, tower, boathouse, balloons
    wm = _windmill_at(c)
    wm["z"] = F.base(wm["x"], wm["y"])
    balloons = [(x, y, lake["level"] + h) for (x, y, h) in lm["balloons"]]
    c.clearances = clearance.measure(T, wm, (lm["boathouse"]["x"], lm["boathouse"]["y"]), balloons)
    if c.args.preview:                                          # the debug map of the field this build ships (renders/fair_field.png beside the previews)
        pts = [(wm["x"], wm["y"], (1.0, 0.8, 0.1)), (lm["boathouse"]["x"], lm["boathouse"]["y"], (0.9, 0.4, 0.1))] + [(x, y, (1.0, 1.0, 1.0)) for (x, y, _) in lm["balloons"]]
        terrain.hillshade_png(F, os.path.join(os.path.dirname(os.path.abspath(c.args.preview)), "fair_field.png"), c.tg.sun, pts)
    bad = clearance.failures(c.clearances, lm["clear"])
    if bad:
        raise RuntimeError("fair: landmark clearance failed: " + "; ".join(bad) + " (measured: " + ", ".join("%s %.2f" % kv for kv in sorted(c.clearances.items())) + ")")
    log("fair: clearances " + ", ".join("%s %.1f m" % kv for kv in sorted(c.clearances.items())))
    log("fair: ramp lip s %.1f, landing s %.1f, river crossing s %.1f (level %.2f, bed %.2f, road %.2f, bridge dip %.2f m), lake level %.2f (carousel low edge %.2f, "
        "shore %.1f m from the nearest wall)" % (c.ramp_lip_s, c.land_s, c.river_s, c.river_level, bed_z, T.z[row], depth, lake["level"], low, near))
    return F


def ground_setup(c):
    """Two overrides of the generator's Ground for the fair. (1) The plane of the road carries on VERGE_PLANE m past the barrier foot before the ground eases into the
    field, so a 2 m triangle across the wall + 0.6 m line never spans the kink (road edge test, +-0.20 m). (2) The ground under the bridge deck sinks to the river bed:
    full depth over river_s +- 5 m, back to the road plane by +- 6.5 m (track_gen's `ground_lift` would taper it over 8 m beyond T.bridges, which would pull the ground
    off the road edge up to 15 m either side of the crossing); replaces `c.gnd.lift`."""
    g = c.gnd
    reach = g.reach
    g.reach = lambda i, l: reach(i, l) + VERGE_PLANE
    T, lift = c.T, c.gnd.lift.copy()
    depth = T.bridges[0][2]
    dist = np.abs(T.s - c.river_s)
    near = dist <= 20.0
    lift[near] = -depth * (1.0 - smoothstep((dist[near] - 5.0) / 1.5))
    c.gnd.lift = lift


def barrier_args(c):
    """kwargs for track_gen.build_barriers: the original pieces and which one stands at (row i, side, s)."""
    f0, f1 = BARRIER["fairground"]

    def pick(T, i, side, s):
        if T.outside[i] == side and abs(T.curv[i]) >= BARRIER["tyre_curv"]:
            return "tyre_wall"
        return "board" if (s >= f0 or s <= f1) else "hedge"

    return dict(kinds=kit.barrier_tpls(BARRIER["pal"]), pick=pick)


def _mix(a, b, t):
    return a + (b - a) * t[..., None]


def albedo(c, F, x, y, z, slope, stripes=True):
    """Terrain colour script, linear RGB (n, 3) at world points (x, y, z) with ground `slope` (rise / run); `stripes=False` leaves the wheat stripes out (the flat-facet colour). Grass near -> mid -> far with the distance from the road
    (25-140 m), half-posterised convexity bands (lighter on crests and high ground, darker in hollows), a verge band 0-2 m beyond the wall, dirt on the apron
    (T.al / T.ar > 0.3 between the barrier foot and the wall + 0.8 m), sand and wet sand at the shores, wheat stripes on the hill of the climb, then the far haze
    (34-134 m, 0.66 x mix(haze, far grass))."""
    T = c.T
    x, y, z = np.asarray(x, dtype=float), np.asarray(y, dtype=float), np.asarray(z, dtype=float)
    ed, d, lat = F.sample(F.ed, x, y), F.sample(F.d, x, y), F.sample(F.lat, x, y)
    cvx = np.clip(F.sample(F.convex, x, y) / 2.2, -1, 1)
    relh = z - F.sample(F.ref, x, y)
    g = np.clip(0.5 + 0.40 * cvx + 0.20 * smoothstep((relh - 1.0) / 10.0), 0, 1)
    g = 0.5 * g + 0.5 * (np.floor(g * 5 + 0.5) / 5.0)                       # half-posterised: soft cel bands on the grass
    near, mid, far = (hexlin(PAL[k]) for k in ("grass_near", "grass_mid", "grass_far"))
    t1, t2 = smoothstep((d - 25.0) / 55.0), smoothstep((d - 80.0) / 60.0)
    col = _mix(_mix(np.broadcast_to(near, (len(x), 3)), np.broadcast_to(mid, (len(x), 3)), t1), np.broadcast_to(far, (len(x), 3)), t2)
    col = col * (0.86 + 0.26 * g)[:, None]
    j, i = F.cell_of(x, y)
    row = F.idx[j, i]
    s_row = T.s[row]
    # wheat stripes on the climb: contour bands of the hill, beyond the verge, fading out far from the road
    sec = smoothstep((s_row - CLIMB[0]) / 20.0) * (1.0 - smoothstep((s_row - CLIMB[1]) / 20.0))
    stripe = 0.5 - 0.5 * np.cos(2.0 * math.pi * (z / 4.0 + 0.1 * np.sin(x * 0.05 + y * 0.03)))      # a smooth wave of the height: follows the contour, no hard edge for a big triangle to alias
    wheat = sec * smoothstep((ed - 4.0) / 6.0) * (1.0 - smoothstep((d - 90.0) / 50.0)) * stripe * 0.22 * (1.0 if stripes else 0.0)      # <= 22 % wheat: ~24 % more luminance than the grass beside it
    col = _mix(col, np.broadcast_to(hexlin(PAL["wheat"]), col.shape), wheat)
    verge = smoothstep(ed / 0.5) * (1.0 - smoothstep((ed - 2.0) / 0.8))
    col = _mix(col, np.broadcast_to(hexlin(PAL["verge"]), col.shape), verge * 0.9)
    apron = np.where(lat > 0, T.al[row], T.ar[row]) > 0.3
    col = _mix(col, np.broadcast_to(hexlin(PAL["dirt"]), col.shape), (apron & (ed < 0.8)).astype(float))
    sd, lvl = F.sample(F.shore, x, y), F.sample(F.wlevel, x, y)
    above = z - lvl
    sand = (1.0 - smoothstep((above - 0.6) / 1.2)) * (1.0 - smoothstep((sd - 2.5) / 4.0)) * smoothstep((ed - 2.0) / 1.0)     # shores only: within ~6 m of the water edge, never on the road verge
    wet = 1.0 - smoothstep((above - 0.05) / 0.45)
    col = _mix(col, _mix(np.broadcast_to(hexlin(PAL["sand"]), col.shape), np.broadcast_to(hexlin(PAL["wet_sand"]), col.shape), wet), sand * 0.95)
    hz = smoothstep((d - 34.0) / 100.0) * 0.66
    col = _mix(col, np.broadcast_to(_mix(hexlin(PAL["haze"])[None, :], hexlin(PAL["grass_far"])[None, :], np.array([0.55]))[0], col.shape), hz)
    return col


def scenery_water(c, F):
    """The lake (concentric rings of the ellipse, 0.5 m past the shore so the edge tucks under the bank) and the river (a ribbon along the polyline at its level,
    the water edge tucked 0.5 m under the banks): flat at the levels, UV0 = world m / 16, COLOR_0 from `bake.water_colours`. Returns (V (n, 3), T (m, 3), C (n, 3), UV (n, 2))."""
    V, Tr, C = [], [], []
    lake, river = F.water
    cx, cy, rx, ry, level = lake["centre"][0], lake["centre"][1], lake["rx"], lake["ry"], lake["level"]
    n = 64
    th = np.arange(n) * 2 * math.pi / n
    nrm = np.stack([np.cos(th) / rx, np.sin(th) / ry], axis=1)
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
    rings = [0.5, 0.0, -2.0, -6.0, -10.0]                                # signed offsets from the shore (outwards positive)
    base = len(V)
    for off in rings:
        p = np.stack([cx + rx * np.cos(th), cy + ry * np.sin(th)], axis=1) + nrm * off
        sd = terrain.ellipse_sd(p[:, 0], p[:, 1], cx, cy, rx, ry)
        V += [(a, b, level) for a, b in p]
        C.append(bake.water_colours(p, sd, PAL))
    V.append((cx, cy, level))
    C.append(bake.water_colours(np.array([[cx, cy]]), np.array([terrain.ellipse_sd(cx, cy, cx, cy, rx, ry)]), PAL))
    for r in range(len(rings) - 1):
        for k in range(n):
            a0, a1, b0, b1 = base + r * n + k, base + r * n + (k + 1) % n, base + (r + 1) * n + k, base + (r + 1) * n + (k + 1) % n
            Tr += [(a0, a1, b1), (a0, b1, b0)]
    last, ctr = base + (len(rings) - 1) * n, len(V) - 1
    for k in range(n):
        Tr.append((last + k, last + (k + 1) % n, ctr))
    P, lv, arc = river["polyline"]
    hw = river["hw"]
    t = np.append(np.arange(0.0, arc[-1], 3.0), arc[-1])
    px, py, pl = np.interp(t, arc, P[:, 0]), np.interp(t, arc, P[:, 1]), np.interp(t, arc, lv)
    tx, ty = np.gradient(px), np.gradient(py)
    tl = np.hypot(tx, ty)
    nx, ny = -ty / tl, tx / tl                                          # left of the flow
    offs = np.array([hw + 0.5, hw, hw - 0.5, hw - 1.6, 0.0, -(hw - 1.6), -(hw - 0.5), -hw, -(hw + 0.5)])[::-1]       # right bank -> left bank (increasing along the left normal)
    base = len(V)
    ang = np.unwrap(np.arctan2(ty, tx))
    kappa = np.gradient(ang) / np.maximum(np.gradient(t), 1e-6)                 # signed curvature (+ = bending to the left)
    for r in range(len(t)):
        for o in offs:
            if kappa[r] * o > 1e-9:                                             # on the inside of the bend: never offset past 0.85 of the radius (the ribbon would fold over itself)
                o = math.copysign(min(abs(o), 0.85 / abs(kappa[r])), o)
            V.append((px[r] + nx[r] * o, py[r] + ny[r] * o, pl[r]))
        C.append(bake.water_colours(None, np.abs(offs) - hw, PAL, 2.0))
    m = len(offs)
    for r in range(len(t) - 1):
        for q in range(m - 1):
            a, b, cc, d = base + r * m + q, base + (r + 1) * m + q, base + (r + 1) * m + q + 1, base + r * m + q + 1
            Tr += [(a, b, cc), (a, cc, d)]
    V, Tr, C = np.array(V), np.array(Tr, dtype=int), np.concatenate(C)
    nz = (V[Tr[:, 1], 0] - V[Tr[:, 0], 0]) * (V[Tr[:, 2], 1] - V[Tr[:, 0], 1]) - (V[Tr[:, 1], 1] - V[Tr[:, 0], 1]) * (V[Tr[:, 2], 0] - V[Tr[:, 0], 0])
    if (nz > 0).mean() > 0.5:                                           # a ribbon triangle that points down or has no area is a fold of the bend: drop it
        Tr = Tr[nz > 1e-9]
    return V, Tr, C, V[:, :2] / 16.0


def _ground_stats(V, Tri):
    nrm = np.cross(V[Tri[:, 1]] - V[Tri[:, 0]], V[Tri[:, 2]] - V[Tri[:, 0]])
    return int((nrm[:, 2] <= 0).sum())


def _river_line(F):
    """The river's centre line every ~3 m, [[x, y], ...] (world_meta: the tests measure the banks from it)."""
    P, lv, arc = F.water[1]["polyline"]
    t = np.append(np.arange(0.0, arc[-1], 3.0), arc[-1])
    return np.stack([np.interp(t, arc, P[:, 0]), np.interp(t, arc, P[:, 1])], axis=1).tolist()


def _r(v, nd=2):
    if isinstance(v, dict):
        return {k: _r(x, nd) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_r(x, nd) for x in v]
    if isinstance(v, (bool, str)) or v is None:
        return v
    return round(float(v), nd)


def _windmill_at(c):
    """Hairpin centre and the sails' facing (towards the traffic on the climb), z filled by the caller. `hub_off` = how far in front of the tower axis the hub stands
    (the kit puts the sails' pivot at local y = -3.75)."""
    T = c.T
    (x, y), cn = _windmill_xy(c)
    e = T.at(float(cn["s0"]))
    wm = LANDMARKS["windmill"]
    return dict(x=x, y=y, z=0.0, hub=wm["hub"], blade=wm["blade"], tower_r=wm["tower_r"], hub_off=wm["hub_off"], face=math.atan2(-e["ty"], -e["tx"]))


def _anchor(T, s, side, beyond):
    """World (x, y) of lap distance s at `beyond` m beyond the sim wall on `side` (+1 left), and the road heading there."""
    a = T.at(s)
    wall = a["eL"] if side > 0 else a["eR"]
    return a["x"] + a["nx"] * side * (wall + beyond), a["y"] + a["ny"] * side * (wall + beyond), math.atan2(a["ty"], a["tx"])


def _min_ground(ground, x, y, yaw, hx, hy, n=5):
    """Lowest ground height under the rectangle (centre (x, y), half sizes hx, hy, turned by yaw): a landmark's base goes there so it never floats."""
    u, v = np.meshgrid(np.linspace(-hx, hx, n), np.linspace(-hy, hy, n))
    z = ground(x + u * math.cos(yaw) - v * math.sin(yaw), y + u * math.sin(yaw) + v * math.cos(yaw))
    if not np.isfinite(z).any():
        raise RuntimeError("fair: no ground under the landmark at (%.1f, %.1f)" % (x, y))
    return float(np.nanmin(z))


def landmark_specs(c, ground):
    """The placed landmarks (docs/31 landmark table) as dicts: name, kind (`landmark_<name>` in world_meta), x, y, z (base), yaw, parts (world Parts merged into a tile),
    own (own scene objects: [(name, part, pivot)] with pivot-relative V), h, r (bounding height / radius of the record), rect (the keep-out rectangle (cx, cy, yaw, hx, hy)).
    Landmarks stand with their base on the lowest ground under their footprint (a floating landmark is worse than a buried plinth)."""
    T = c.T
    out = []

    def rect_world(x, y, yaw, lx, ly, hx, hy):
        return (x + lx * math.cos(yaw) - ly * math.sin(yaw), y + lx * math.sin(yaw) + ly * math.cos(yaw), yaw, hx, hy)

    def add(name, parts, x, y, yaw, fx, fy, h, r, lift=-0.15, keep=(0.0, 0.0, 0.0, 0.0), z=None, own=()):
        z = _min_ground(ground, x, y, yaw, fx, fy) + lift if z is None else z
        out.append(dict(name=name, kind="landmark_" + name, x=x, y=y, z=z, yaw=yaw, parts=kit.place(parts, x, y, z, yaw) if parts else [], h=h, r=r,
                        rect=rect_world(x, y, yaw, keep[0], keep[1], keep[2], keep[3]), own=list(own)))
        return out[-1]
    g = PLACE["grandstand"]
    x, y, yaw = _anchor(T, g["s"], g["side"], g["front"] + 7.0)
    add("grandstand", kit.landmark("grandstand"), x, y, yaw, 30.0, 6.0, 9.0, 31.0, keep=(0.0, -1.05, 33.0, 9.0))
    f = PLACE["ferris"]
    x, y, yaw = _anchor(T, f["s"], f["side"], f["beyond"])
    ferris = add("ferris", kit.landmark("ferris_wheel"), x, y, yaw, 10.0, 2.0, 35.4, 17.0, keep=(0.0, 0.0, 17.5, 5.0))
    w = PLACE["water_tower"]
    x, y, yaw = _anchor(T, w["s"], w["side"], w["beyond"])
    add("water_tower", kit.landmark("water_tower"), x, y, yaw, 3.0, 3.0, 18.0, 3.7, keep=(0.0, 0.0, 6.0, 6.0))
    b = PLACE["barn"]
    x, y, yaw = _anchor(T, b["s"], b["side"], b["beyond"])
    add("barn", kit.landmark("barn"), x, y, yaw, 7.0, 4.5, 9.0, 8.3, lift=-0.2, keep=(0.0, 0.0, 9.0, 6.5))
    bh = LANDMARKS["boathouse"]
    add("boathouse", kit.landmark("boathouse"), bh["x"], bh["y"], 0.0, 4.0, 3.0, 4.5, 5.0, lift=-0.2, keep=(0.0, 0.0, 6.0, 5.0))
    wm = _windmill_at(c)
    yaw = wm["face"] + math.pi / 2                                  # local -Y (the door, the sails) looks along `face`
    z = _min_ground(ground, wm["x"], wm["y"], yaw, wm["tower_r"], wm["tower_r"]) + 0.0
    wm["z"] = z
    parts = kit.landmark("windmill", hub=wm["hub"], blade=wm["blade"], tower_r=wm["tower_r"])
    body = [p for p in parts if not p.get("own")]
    sails = [p for p in parts if p.get("own")][0]
    spec = add("windmill", body, wm["x"], wm["y"], yaw, 3.0, 3.0, wm["hub"] + wm["blade"], wm["tower_r"], z=z, keep=(0.0, 0.0, 9.0, 9.0))
    spec["windmill"] = dict(wm, pivot=kit.place([sails], wm["x"], wm["y"], z, yaw)[0]["pivot"], yaw=yaw, sails=sails)
    a = T.at(LANDMARKS["gantry"]["s"])
    half = max(a["eL"], a["eR"]) + LANDMARKS["gantry"]["beyond_wall"] + LANDMARKS["gantry"]["post"]
    out.append(dict(name="gantry", kind="landmark_gantry", x=a["x"], y=a["y"], z=a["z"], yaw=math.atan2(a["ty"], a["tx"]), parts=[], h=LANDMARKS["gantry"]["underside"] + 1.3, r=half,
                    rect=(a["x"], a["y"], math.atan2(a["ty"], a["tx"]), 2.5, half + 1.0), own=[]))
    lake = LANDMARKS["lake"]
    for n, (bx, by, bh_) in enumerate(LANDMARKS["balloons"]):
        parts = kit.landmark("balloon", idx=n)
        z = lake["level"] + bh_
        spec = dict(name="balloon_%d" % n, kind="landmark_balloon", x=bx, y=by, z=z, yaw=0.0, parts=[], h=15.0, r=6.0, rect=(bx, by, 0.0, 0.0, 0.0), own=[("balloon_%d" % n, parts[0], (bx, by, z))])
        out.append(spec)
    return out, ferris


def bridge_fascia(c):
    """The bridge's two sides: a stone fascia 0.75 m beyond the wall over river_s +- bridge_half, from the road edge down to under the river bed, facing away from
    the road. Closes the trench the ground makes under the deck (the ground is a thin shell, from the bank you would see the sky through it)."""
    T = c.T
    half = LANDMARKS["bridge_half"]
    depth = T.bridges[0][2]
    col = hexlin(kit.KIT_PAL["stone"])
    V, Tr = [], []
    for side in (-1, 1):
        ss = np.linspace(c.river_s - half, c.river_s + half, 9)
        base = len(V)
        for sv in ss:
            a = T.at(float(sv))
            wall = a["eL"] if side > 0 else a["eR"]
            lat = side * (wall + 0.75)
            top = a["z"] + lat * math.sin(a["bank"]) - 0.1
            bot = a["z"] + lat * math.sin(a["bank"]) - depth - 0.6
            V += [(a["x"] + a["nx"] * lat, a["y"] + a["ny"] * lat, bot), (a["x"] + a["nx"] * lat, a["y"] + a["ny"] * lat, top)]
        for k in range(len(ss) - 1):
            q = base + 2 * k
            quad = [(q, q + 2, q + 3), (q, q + 3, q + 1)]                     # counter-clockwise seen from the road side for side < 0 ...
            Tr += quad if side > 0 else [(a_, c_, b_) for (a_, b_, c_) in quad]
    V, Tr = np.array(V), np.array(Tr, dtype=int)
    # winding: make every triangle face away from the road (its normal points to the side of larger |lateral|)
    nrm = np.cross(V[Tr[:, 1]] - V[Tr[:, 0]], V[Tr[:, 2]] - V[Tr[:, 0]])
    cen = V[Tr].mean(axis=1)
    ci, _, cl, _ = road_frame(T, cen[:, 0], cen[:, 1])
    out_dir = np.stack([T.nx[ci], T.ny[ci]], axis=1) * np.sign(cl)[:, None]
    flip = (nrm[:, :2] * out_dir).sum(axis=1) < 0
    Tr[flip] = Tr[flip][:, [0, 2, 1]]
    C = np.broadcast_to(col, (len(Tr), 3, 3)).copy()
    B = np.broadcast_to(np.array(kit.BAKE_FLAT), (len(Tr), 3, 4)).copy()
    return dict(name="bridge_fascia", V=V, T=Tr, C=C, B=B, mat="world_vc", smooth=False)


def _ellipsoid(cx, cy, cz, rx, ry, rz, seg=7, rings=3):
    """A low-poly ellipsoid (UV sphere with `seg` meridians and `rings` bands between the poles) -> V, T (outward winding)."""
    V = [(cx, cy, cz - rz)]
    for r in range(1, rings + 1):
        lat = -math.pi / 2 + math.pi * r / (rings + 1)
        for k in range(seg):
            a = 2 * math.pi * k / seg
            V.append((cx + rx * math.cos(lat) * math.cos(a), cy + ry * math.cos(lat) * math.sin(a), cz + rz * math.sin(lat)))
    V.append((cx, cy, cz + rz))
    T = []
    top = len(V) - 1
    for k in range(seg):
        j = (k + 1) % seg
        T.append((0, 1 + j, 1 + k))
        for r in range(rings - 1):
            a0, a1, b0, b1 = 1 + r * seg + k, 1 + r * seg + j, 1 + (r + 1) * seg + k, 1 + (r + 1) * seg + j
            T += [(a0, a1, b1), (a0, b1, b0)]
        T.append((1 + (rings - 1) * seg + k, 1 + (rings - 1) * seg + j, top))
    return np.array(V, dtype=float), np.array(T, dtype=int)


def clouds(c, rng):
    """The ring of flat low-poly clouds (`scenery_clouds`): n clouds of three flattened ellipsoids on a ring of r 380 m about the bbox centre, 70-95 m up, cream tops and
    light lavender undersides, on the unlit `world_sky` material (no live light, no baked set: from the road the underside is what you see). Returns one Part."""
    cl = PLACE["clouds"]
    bx, by = (c.bbox[0] + c.bbox[1]) / 2.0, (c.bbox[2] + c.bbox[3]) / 2.0
    Vs, Ts, Cs, off = [], [], [], 0
    top, under = hexlin("#FBF4E2"), hexlin("#D6CEF0")
    for n in range(cl["n"]):
        a = 2 * math.pi * (n + rng.uniform(-0.25, 0.25)) / cl["n"]
        cx, cy, cz = bx + cl["ring"] * math.cos(a), by + cl["ring"] * math.sin(a), rng.uniform(*cl["z"])
        for (dx, dy, k) in ((0.0, 0.0, 1.0), (rng.uniform(14, 22), rng.uniform(-6, 6), 0.7), (-rng.uniform(14, 22), rng.uniform(-6, 6), 0.75)):
            V, T = _ellipsoid(cx + dx, cy + dy, cz, 20.0 * k, 11.0 * k, 4.5 * k)
            t = np.clip((V[T][..., 2] - (cz - 4.5 * k)) / (9.0 * k), 0, 1)[..., None]
            Vs.append(V)
            Ts.append(T + off)
            Cs.append(under + (top - under) * t)
            off += len(V)
    T = np.concatenate(Ts)
    return dict(name="clouds", V=np.concatenate(Vs), T=T, C=np.concatenate(Cs), B=None, mat="world_sky", smooth=False)


def _out_of_bake(obj):
    """Keep a moving or distant object out of the road lightmap bake: the clouds, the drifting balloons and the spinning sails would print static shadows on the asphalt."""
    for fl in ("visible_shadow", "visible_diffuse", "visible_glossy"):
        setattr(obj, fl, False)


def tile_key(kind, x, y, origin):
    """(i, j) of the instance tile: TILE_SMALL for the small kinds, TILE for the rest."""
    size = TILE_SMALL if kind in SMALL_KINDS else TILE
    return int(math.floor((x - origin[0]) / size)), int(math.floor((y - origin[1]) / size))


def _recipe(c, origin):
    """The `recipe` dict scatter.py reads: bands, orchard, sections, fences, bales, the tile sizes and the per-tile choices of the small kinds (bush a/b, flower y/p, rock
    boulder / cluster: one kind per 256 m tile keeps the draw count down; the flower follows the hue of the section the tile mostly lies in)."""
    T = c.T
    rows = np.arange(0, T.n, max(1, int(round(4.0 / T.ds))))
    row_sec = np.array([scatter.section_of(SECTIONS, float(T.s[i])) for i in rows])
    cache = {}

    def flower_of(key):
        if key not in cache:
            x0, y0 = origin[0] + key[0] * TILE_SMALL, origin[1] + key[1] * TILE_SMALL
            m = (T.x[rows] > x0 - 60) & (T.x[rows] < x0 + TILE_SMALL + 60) & (T.y[rows] > y0 - 60) & (T.y[rows] < y0 + TILE_SMALL + 60)
            cnt = np.bincount(row_sec[m], minlength=len(SECTIONS)) if m.any() else np.zeros(len(SECTIONS))
            cache[key] = SECTIONS[int(np.argmax(cnt))]["flower"]
        return cache[key]
    return dict(bands=BANDS, orchard=ORCHARD, sections=SECTIONS, fences=FENCES, bales=BALES, tile=TILE, tile_small=TILE_SMALL,
                bush_of=lambda key: ("bush_a", "bush_b")[(key[0] * 7 + key[1] * 3) % 2], rock_of=lambda key: ("rock_boulder", "rock_cluster")[(key[0] + key[1]) % 2], flower_of=flower_of)


def run_scatter(c, F, ground, specs, protos, origin, ferris=None):
    """Masks + sightline ceiling + the whole scatter + chevrons, sight posts, fences, bales, the skyline thinning, the draw pruning and `scatter.check` (raises with the
    messages if any rule fails). `ground(xs, ys)` -> z. Returns (insts, stats, masks, recipe)."""
    T, log = c.T, c.tg.log
    recipe = _recipe(c, origin)
    rng_for = lambda *k: np.random.default_rng(seed_for(c.args.seed, "scatter", *k))
    land = (c.land_s - 8.0 - 4.0, c.land_s + 30.0 + 4.0)
    masks = scatter.Masks(F, T, F.water, recipe, dict(rects=[s["rect"] for s in specs if s["rect"][3] > 0], landing=land, land_s=c.land_s))
    t0 = time.time()
    ceil = scatter.sightline_ceiling(F, F.H, scatter.camera_rays(T))
    n_vista = 0
    if ferris is not None:
        eyes = np.arange(VISTA["s0"], VISTA["s1"] + 1e-6, VISTA["step"])
        P0 = np.array([[T.at(float(s))["x"], T.at(float(s))["y"], T.at(float(s))["z"] + VISTA["eye"]] for s in eyes])
        target = np.array([ferris["x"], ferris["y"], ferris["z"] + 19.0])
        P1 = np.broadcast_to(target, P0.shape)
        vc = scatter.sightline_ceiling(F, F.H, (P0, np.array(P1)), step=1.5)
        ceil = np.minimum(ceil, vc)
        n_vista = int(np.isfinite(vc).sum())
    masks.set_ceiling(ceil)
    log("scatter: sightline ceiling %.1fs (%d cells constrained, %d by the vista)" % (time.time() - t0, int(np.isfinite(ceil).sum()), n_vista))
    t0 = time.time()
    insts, stats, occ = scatter.scatter(F, masks, protos, recipe, ground, rng_for, origin, log)
    insts += scatter.chevrons(F, masks, protos, recipe, ground, rng_for, occ)
    insts += scatter.sight_posts(F, masks, protos, recipe, ground, c.land_s)
    insts += scatter.fences(F, masks, protos, recipe, ground, occ)
    insts += scatter.bales(F, masks, protos, recipe, ground, rng_for, occ)
    insts, removed = scatter.thin_skyline(F, insts, rng_for("skyline"), limit=BANDS["sky_max"] - 0.05)
    stats["skyline_removed"] = removed
    keep = {k: 6 for k in SMALL_KINDS}
    keep.update({k: 3 for k in scatter.TREES})
    insts = [p for p in scatter.prune([p for p in insts if p["k"] not in STATIC_KINDS], lambda k, x, y: tile_key(k, x, y, origin), keep)] + [p for p in insts if p["k"] in STATIC_KINDS]
    bad = scatter.check(insts, masks, protos, recipe, ground, c.land_s)
    log("scatter: %d instances in %.1fs, %s" % (len(insts), time.time() - t0, ", ".join("%s %s" % kv for kv in sorted(stats.items()))))
    if bad:
        raise RuntimeError("fair: scatter.check failed:\n  " + "\n  ".join(bad[:25]))
    return insts, stats, masks, recipe


def static_parts(insts, protos):
    """The merged kinds (chevron, sight post, fence, bale, tyre stack) as world-frame Parts, one per instance: [(x, y, Part)]."""
    out = []
    for p in insts:
        if p["k"] not in STATIC_KINDS:
            continue
        q = protos[p["k"]]
        V = np.asarray(q["V"], dtype=float) * np.array([p["s"], p["s"], p["s"] * p["sz"]])
        cs, sn = math.cos(p["yaw"]), math.sin(p["yaw"])
        W = np.stack([V[:, 0] * cs - V[:, 1] * sn + p["x"], V[:, 0] * sn + V[:, 1] * cs + p["y"], V[:, 2] + p["z"]], axis=1)
        out.append((p["x"], p["y"], dict(name="static_" + p["k"], V=W, T=q["T"], C=q["C"], B=q["B"], mat=q["mat"], smooth=False)))
    return out


def _kinds_meta(protos, insts):
    """world_meta `kinds` for every kind in use: unit h / r, placement sink, hard, cover, foliage, inst (GPU instanced: True; merged into a tile mesh: False)."""
    out = {}
    for k in sorted({p["k"] for p in insts}):
        q = protos[k]
        out[k] = dict(h=round(float(q["h"]), 3), r=round(float(q["r"]), 3), sink=scatter.sink_of(k), hard=False, solid=bool(q.get("hard")), cover=bool(q.get("cover")), foliage=bool(q.get("foliage")),
                      inst=k not in STATIC_KINDS)
    return out


def _windmill(c, spec):
    w = spec["windmill"]
    return dict(x=w["x"], y=w["y"], z=w["z"], hub=w["hub"], blade=w["blade"], tower_r=w["tower_r"], face=w["face"], pivot=list(w["pivot"]), hub_off=w["hub_off"])


def build(c):
    """The world: terrain tiles (`scenery_tile_<i>_<j>`, one `world_vc` primitive each: terrain, landmark bodies, bridge fascia, merged static props), `scenery_far`,
    `scenery_water`, `scenery_clouds`, the GPU-instanced props, the animated landmarks (`windmill_hub` > `windmill_sails`, `balloon_<n>`), `world_meta`. Returns stats."""
    tg, T, F, scene = c.tg, c.T, c.field, c.scene
    if c.night:
        raise RuntimeError("fair: day only")
    if getattr(c, "dress_done", False):
        raise RuntimeError("fair.build runs once")
    c.dress_done = True
    mats = emit.world_materials(tg)
    c.world_mats = mats
    ground_setup(c)
    ox, oy = math.floor(c.bbox[0] / TILE_SMALL) * TILE_SMALL, math.floor(c.bbox[2] / TILE_SMALL) * TILE_SMALL
    origin = (ox, oy)
    t0 = time.time()
    V, Tri = mesh.build_terrain_mesh(F, c.gnd.h, TERRAIN["target_tris"], tg.log)
    n_all = len(Tri)
    Tri = mesh.cull_under_road(V, Tri, T)
    tg.log("terrain mesh: %d vertices, %d triangles (%d under the asphalt culled), %.1fs" % (len(V), len(Tri), n_all - len(Tri), time.time() - t0))
    ground = mesh.height_sampler(F, V, Tri)
    near = {}

    def is_far(i, j):
        if (i, j) not in near:
            x0, y0 = ox + i * TILE, oy + j * TILE
            near[(i, j)] = _rows_near(c, x0, x0 + TILE, y0, y0 + TILE, NEAR_ROAD)
        return not near[(i, j)]

    tiles = mesh.split_tiles(V, Tri, TILE, (ox, oy), is_far, index=True)
    seed = c.args.seed
    protos = {k: bake.proto_bake(p, seed) for k, p in kit.build_kit(seed).items()}     # instanced props: sun 1, self-AO, wind
    specs, ferris = landmark_specs(c, ground)
    # the start gantry straddles the road at s 1.5: posts >= wall + 0.65 m, beam underside 7.5 m over the road
    g = LANDMARKS["gantry"]
    a = T.at(g["s"])
    half = max(a["eL"], a["eR"]) + g["beyond_wall"] + g["post"]
    parts = kit.landmark("gantry", span=2 * half, clear=g["underside"], post=g["post"])
    yaw = math.atan2(a["ty"], a["tx"]) - math.pi / 2          # local +y = the direction of travel, local x = the road's right
    parts = kit.place(parts, a["x"], a["y"], a["z"], yaw)
    under = a["z"] + g["underside"]
    clear = under - max(T.pt(g["s"], l)[2] for l in (-half, -a["eR"], 0.0, a["eL"], half))
    tg.log("fair: gantry span %.1f m, underside %.2f m, clear %.2f m over the road" % (2 * half, under, clear))
    c.lights.append((T.pt(g["s"], 0.0, 6.0), "#FFFFFF", "gantry", 0.0))
    placed = []                                        # (part, x, y): every static part, baked below once the scatter is known

    def put(part, x, y):
        placed.append((part, x, y))
    for p in parts:
        put(p, p["V"][:, 0].mean(), p["V"][:, 1].mean())
    for sp in specs:
        for p in sp["parts"]:
            put(p, p["V"][:, 0].mean(), p["V"][:, 1].mean())
    fascia = bridge_fascia(c)
    put(fascia, fascia["V"][:, 0].mean(), fascia["V"][:, 1].mean())
    # scatter
    insts, sstats, masks, recipe = run_scatter(c, F, ground, specs, protos, origin, ferris)
    for (x, y, part) in static_parts(insts, protos):
        put(part, x, y)
    # the bake: one BVH of the terrain, every static part and every tree / bush / rock instance (moving casters are not parts: balloons, sails, clouds)
    t_bake = time.time()
    sun = np.array([float(tg.sun[k]) for k in range(3)])
    dyn = [p for p in insts if p["k"] not in STATIC_KINDS]
    bvh = bake.occluders([dict(V=V, T=Tri)] + [p for p, _, _ in placed], protos, dyn)
    c.world_bvh, c.world_sun = bvh, sun
    t_bvh = time.time() - t_bake
    Bterr = bake.bake_part(dict(V=V, T=Tri, smooth=True), bvh, sun, seed)["B"]
    by_tile = {}
    for part, x, y in placed:
        key = (int(math.floor((x - ox) / TILE)), int(math.floor((y - oy) / TILE)))
        key = "far" if is_far(*key) else key
        by_tile.setdefault(key, []).append(bake.bake_part(part, bvh, sun, seed))
    bake_s = time.time() - t_bake
    tg.log("bake: BVH of %d parts + %d instances in %.1fs, %d terrain vertices + %d part corners baked, %.1fs in all" % (
        len(placed) + 1, len(dyn), t_bvh, int(len(np.unique(Tri))), int(sum(3 * len(p["T"]) for p, _, _ in placed)), bake_s))
    tris, terr_tris, down = 0, {}, 0
    for key, (Vt, Tt, used) in sorted(tiles.items(), key=lambda kv: str(kv[0])):
        slope = F.sample(F.slope_s, Vt[:, 0], Vt[:, 1])
        C = albedo(c, F, Vt[:, 0], Vt[:, 1], Vt[:, 2], slope)
        C0 = albedo(c, F, Vt[:, 0], Vt[:, 1], Vt[:, 2], slope, stripes=False)
        P3 = Vt[Tt]
        cen = P3.mean(axis=1)
        Cc = albedo(c, F, cen[:, 0], cen[:, 1], cen[:, 2], F.sample(F.slope_s, cen[:, 0], cen[:, 1]), stripes=False)
        fr = smoothstep((F.sample(F.slope_s, cen[:, 0], cen[:, 1]) - 0.5) / 0.3)[:, None, None]    # steep faces: one flat colour per facet
        Cn = C0[Tt] * (1 - fr) + Cc[:, None, :] * fr + (C - C0)[Tt]            # steep faces flat per facet, the wheat stripes stay a per-vertex blend
        B = Bterr[used]
        top = dict(name="terrain", V=Vt, T=Tt, C=Cn, B=B, mat="world_vc", smooth=True)
        m = emit.merge([top] + by_tile.pop(key, []))
        name = "scenery_far" if key == "far" else "scenery_tile_%d_%d" % key
        emit.mesh_object(scene, name, m["V"], m["T"], m["C"], m["B"], mats["world_vc"], smooth=m["smooth"])
        tris += len(m["T"])
        terr_tris[name] = int(len(Tt))
        down += _ground_stats(Vt, Tt)
    assert not by_tile, "landmark parts outside every tile: %s" % list(by_tile)
    far_tris = terr_tris.get("scenery_far", 0)
    tg.log("world tris: terrain+landmarks+static props=%d in %d tiles (+ far: %d terrain triangles), terrain %d, facing down %d" % (
        tris, sum(1 for k in tiles if k != "far"), far_tris, sum(terr_tris.values()), down))
    # GPU instances
    inst = [p for p in insts if p["k"] not in STATIC_KINDS]
    groups = emit.instance_groups(scene, protos, inst, mats, lambda k, x, y: tile_key(k, x, y, origin))
    itris = {}
    for (k, i, j), (holder, kids) in groups.items():
        itris[k] = itris.get(k, 0) + len(kids) * len(protos[k]["T"])
    tg.log("world tris: instanced %d in %d holders (%s)" % (sum(itris.values()), len(groups), ", ".join("%s %d" % kv for kv in sorted(itris.items()))))
    # animated landmarks: their own objects
    for sp in specs:
        if "windmill" in sp:
            w = sp["windmill"]
            hub = emit.empty(scene, "windmill_hub", loc=w["pivot"])
            hub.rotation_euler = (0.0, 0.0, w["yaw"])
            s_ = w["sails"]
            so = emit.mesh_object(scene, "windmill_sails", np.asarray(s_["V"]) - np.array(s_["pivot"]), s_["T"], s_["C"], s_["B"], mats["world_vc"], smooth=False, parent=hub)
            _out_of_bake(so)
        for (name, part, pivot) in sp["own"]:
            o = emit.mesh_object(scene, name, np.asarray(part["V"]) - np.array(part["pivot"]), part["T"], part["C"], part["B"], mats["world_vc"], smooth=False)
            o.location = pivot
            _out_of_bake(o)
    cl = clouds(c, np.random.default_rng(seed_for(c.args.seed, "clouds")))
    cobj = emit.mesh_object(scene, "scenery_clouds", cl["V"], cl["T"], cl["C"], None, mats["world_sky"], smooth=False)
    _out_of_bake(cobj)
    tg.log("world tris: clouds=%d" % len(cl["T"]))
    wv, wt, wc, wuv = scenery_water(c, F)
    wobj = emit.mesh_object(scene, "scenery_water", wv, wt, wc, None, mats["water"], uv0=wuv)
    c.water.obj = wobj                                          # track_gen then keeps the water out of the road bake (visible_shadow / diffuse / glossy off)
    tg.log("world tris: water=%d" % len(wt))
    lk = LANDMARKS["lake"]
    kinds = dict(BARRIER_KINDS)
    kinds.update(_kinds_meta(protos, insts))
    for sp in specs:
        kinds[sp["kind"]] = dict(h=round(sp["h"], 2), r=round(sp["r"], 2), sink=0.0, hard=False, solid=True, cover=False, foliage=False, inst=False, landmark=True)
    names = sorted(kinds)
    rows = [[names.index(p["k"]), round(p["x"], 2), round(p["y"], 2), round(p["z"], 3), round(p["yaw"], 3), round(p["s"], 3), round(p["sz"], 3)] for p in insts]
    wspec = [sp for sp in specs if "windmill" in sp][0]
    for sp in specs:
        rows.append([names.index(sp["kind"]), round(sp["x"], 2), round(sp["y"], 2), round(sp["z"], 3), round(sp["yaw"], 3), 1.0, 1.0])
    payload = dict(
        version=1, tile=TILE, tileSmall=TILE_SMALL, origin=[ox, oy], asphalt=ASPHALT,
        ramp_lip_s=c.ramp_lip_s, landing_s=c.land_s, river_s=c.river_s,
        lake=dict(x=lk["x"], y=lk["y"], rx=lk["rx"], ry=lk["ry"], level=F.water[0]["level"], floor=lk["floor"]),
        river=dict(hw=LANDMARKS["river_hw"], bed=LANDMARKS["river_bed"], level=c.river_level, bridge=[c.river_s - LANDMARKS["bridge_half"], c.river_s + LANDMARKS["bridge_half"]], line=_river_line(F)),
        windmill=_windmill(c, wspec), terrain=dict(tris=terr_tris, total=sum(terr_tris.values()), far=far_tris),
        gantry=dict(s=g["s"], clear=clear), third_party=[], bake_excluded=["scenery_clouds", "scenery_water", "balloon_0", "balloon_1", "balloon_2", "windmill_sails"], kinds=kinds, smallKinds=list(SMALL_KINDS), kindNames=names)
    payload = _r(payload)
    payload["sun"] = [round(float(sun[k]), 4) for k in range(3)]
    payload["props"] = rows
    emit.world_meta(scene, tg, payload)
    return dict(tiles=len(tiles), tris=tris, terrain_tris=sum(terr_tris.values()), gantry_clear=clear, bake_s=bake_s, instances=len(inst), holders=len(groups), static=len(insts) - len(inst), scatter=sstats)


def adopt_struct(c, obj):
    """The generator's ramp mesh (`structures`) becomes a `world_vc` mesh: lightmap UV removed, Bake from the world's BVH (flat, per corner), the material swapped (nothing of the world is baked into an atlas)."""
    me = obj.data
    for name in list(me.uv_layers.keys()):
        me.uv_layers.remove(me.uv_layers[name])
    n = len(me.loops)
    bk = me.color_attributes.new(emit.BAKE_ATTR, "FLOAT_COLOR", "CORNER")
    B = bake.bake_loops(me, [list(r) for r in obj.matrix_world], c.world_bvh, c.world_sun, c.args.seed)
    bk.data.foreach_set("color", B.reshape(-1).tolist())
    col = me.color_attributes["Col"]
    me.color_attributes.active_color = col
    me.color_attributes.render_color_index = list(me.color_attributes.keys()).index("Col")
    me.materials.clear()
    me.materials.append(c.world_mats["world_vc"])
