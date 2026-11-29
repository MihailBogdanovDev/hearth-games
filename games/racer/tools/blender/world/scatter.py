"""Scatter of the Hilltop Fair world (docs/31 §3-4, numpy only): the masks (distance beyond the wall, slope, shore, camera sightline ceiling, corner insides, landing
zone, landmark keep-outs, sections), Poisson / cluster scatter in bands, the orchard, chevrons, sight posts and fences, and the self-check that gates the export.

Bands (metres beyond the sim wall, `BANDS` of fair.py): 0-2 m clear (grass tufts under 0.3 m, kerbs and barriers; chevrons and sight posts from 0.6 m), 2-6 m low ring
(bushes and flowers under 1 m, Poisson 1.5 m, in runs that fill part of the length with gaps), beyond 6 m clusters of 4-8 trees (Poisson 15 m centres, 2.5 m children),
far trees beyond 60 m (far LODs, thinner). Every candidate passes `Masks.ok` (the `ed` band rule, the sightline `ceiling`, the corner `inner` rule: > 1 m props stay 8 m
and > 3 m props 12 m off the inside wall, +-12 m along; the landing zone, keep-outs, shore >= 1.5 m, slope), the foot spread on the real ground, and the shared `Occ`.
`check` re-measures every rule on the finished list (plus the low ring share and the skyline proxy) and `fair.build` raises if it is not empty.

Inst = dict(k, x, y, z, yaw, s, sz, r, h, g): sim frame, z = base of the prop (ground minus the kind's sink x s), `r` / `h` the radius and height of the placed prop,
`g` = group id (a cluster, a run). Every random draw comes from `rng_for(stage, key...)` = `common.seed_for(seed, "scatter", ...)`.
"""
import math

import numpy as np

from .common import Noise, road_frame, smoothstep

TREES = ("tree_oak", "tree_pine", "tree_blossom", "tree_poplar")
LOWRING = ("bush_a", "bush_b", "tuft_flower_y", "tuft_flower_p")
SINK = dict(tree=0.12, bush=0.08, rock=0.18, tuft=0.02, static=0.04)   # placement sink (m per unit scale): the base of a prop is `ground - sink * s`


def sink_of(k):
    if k.startswith("tree_"):
        return SINK["tree"]
    if k.startswith("bush_"):
        return SINK["bush"]
    if k.startswith("rock_"):
        return SINK["rock"]
    if k.startswith("tuft"):
        return SINK["tuft"]
    return SINK["static"]


class Occ:
    """Spacing grid: `add(x, y, r)` registers a disc, `ok(x, y, r)` is True while no registered disc is nearer than the sum of the radii. `rmax` bounds the search window."""

    def __init__(self, cell=6.0):
        self.cell, self.g, self.rmax = cell, {}, 0.0

    def ok(self, x, y, r, rmax=None):
        c = self.cell
        k = int(math.ceil((r + (self.rmax if rmax is None else rmax)) / c))
        cx, cy = int(x // c), int(y // c)
        for ix in range(cx - k, cx + k + 1):
            for iy in range(cy - k, cy + k + 1):
                for (px, py, pr) in self.g.get((ix, iy), ()):
                    if math.hypot(px - x, py - y) < r + pr:
                        return False
        return True

    def add(self, x, y, r):
        self.g.setdefault((int(x // self.cell), int(y // self.cell)), []).append((x, y, r))
        self.rmax = max(self.rmax, r)


def poisson(rng, ok, radius, bounds, k=30, grid=None):
    """Bridson's Poisson-disc sampling inside `bounds` = (x0, x1, y0, y1) on the region where `ok(xs, ys)` (vectorised, bool array) holds, minimum spacing `radius`.
    Several seeds are thrown first (the region is not convex); `grid` (dict) is shared between calls so neighbouring tiles keep the spacing across their border.
    Returns [(x, y)]."""
    x0, x1, y0, y1 = bounds
    cs = radius / math.sqrt(2.0)
    grid = {} if grid is None else grid

    def near(x, y):
        ci, cj = int(x // cs), int(y // cs)
        for a in range(ci - 2, ci + 3):
            for b in range(cj - 2, cj + 3):
                p = grid.get((a, b))
                if p is not None and (p[0] - x) ** 2 + (p[1] - y) ** 2 < radius * radius:
                    return True
        return False

    out, active = [], []

    def take(x, y):
        grid[(int(x // cs), int(y // cs))] = (x, y)
        out.append((x, y))
        active.append((x, y))

    n_seed = max(60, int((x1 - x0) * (y1 - y0) / (radius * radius * 4.0)))
    sx, sy = rng.uniform(x0, x1, n_seed), rng.uniform(y0, y1, n_seed)
    for x, y, good in zip(sx.tolist(), sy.tolist(), np.asarray(ok(sx, sy), dtype=bool).tolist()):
        if good and not near(x, y):
            take(x, y)
    while active:
        a = int(rng.integers(len(active)))
        px, py = active[a]
        ang, rad = rng.uniform(0, 2 * math.pi, k), radius * (1.0 + rng.uniform(0, 1, k))
        cx, cy = px + rad * np.cos(ang), py + rad * np.sin(ang)
        inside = (cx >= x0) & (cx < x1) & (cy >= y0) & (cy < y1)
        good = np.asarray(ok(cx, cy), dtype=bool) & inside
        hit = False
        for x, y, g in zip(cx.tolist(), cy.tolist(), good.tolist()):
            if g and not near(x, y):
                take(x, y)
                hit = True
                break
        if not hit:
            active.pop(a)
    return out


# ------------------------------------------------------------------------------------------------------------------------------ masks
def _turn_rows(T, back=8.0, thr=1.0 / 110.0):
    """Per row: +1 / -1 where the road turns left / right (|1/R| > thr over +-`back` m: a little looser than the dress test's 1/90), else 0."""
    k = max(1, int(round(back / T.ds)))
    head = np.arctan2(T.ny, T.nx)
    dh = np.arctan2(np.sin(np.roll(head, -k) - np.roll(head, k)), np.cos(np.roll(head, -k) - np.roll(head, k)))
    arc = np.hypot(np.roll(T.x, -k) - np.roll(T.x, k), np.roll(T.y, -k) - np.roll(T.y, k))
    return np.where(np.abs(dh) / np.maximum(arc, 1e-6) > thr, np.sign(dh), 0.0)


def inner_mask(F, T, back=12.0, step=3.0):
    """Per cell: the smallest distance beyond the wall (m, measured to the wall of row j) over the rows j within +-`back` m (every `step` m) of the cell's nearest row
    for which the cell lies on the INSIDE of the corner at row j (inf if none). A prop of radius r and height h is allowed where `inner - r >= 8` (h <= 3) or
    `>= 12` (h > 3); h <= 1 is exempt (the sprint rule, docs/31 §3)."""
    turn = _turn_rows(T)
    off = np.arange(-back, back + 1e-6, step)
    best = np.full(F.X.shape, np.inf)
    for o in off:
        j = (F.idx + int(round(o / T.ds))) % T.n
        lat = (F.X - T.x[j]) * T.nx[j] + (F.Y - T.y[j]) * T.ny[j]
        inside = (lat * turn[j]) > 0
        dist = np.abs(lat) - np.where(lat > 0, T.eL[j], T.eR[j])
        best = np.where(inside & (dist < best), dist, best)
    return best


def camera_rays(T, eye=2.2, ahead=(20.0, 60.0), step=2.0, lats=(-3.0, 0.0, 3.0), target_up=1.0, ahead_step=4.0):
    """Eye rays of the chase camera: from every `step` m of road (the eye `eye` m over the road at lateral `lats`) to the road centre `ahead` m on (20..60 m in
    `ahead_step` steps, `target_up` over the road). Returns (P0 (n, 3), P1 (n, 3))."""
    rows = np.arange(0, T.n, max(1, int(round(step / T.ds))))
    P0, P1 = [], []
    for a in np.arange(ahead[0], ahead[1] + 1e-6, ahead_step):
        j = (rows + int(round(a / T.ds))) % T.n
        for lat in lats:
            P0.append(np.stack([T.x[rows] + T.nx[rows] * lat, T.y[rows] + T.ny[rows] * lat, T.z[rows] + lat * np.sin(T.bank[rows]) + eye], axis=1))
            P1.append(np.stack([T.x[j], T.y[j], T.z[j] + target_up], axis=1))
    return np.concatenate(P0), np.concatenate(P1)


def sightline_ceiling(F, H, rays, step=0.7, floor=0.3, grow=2):
    """Per cell: the lowest height above the ground (m) of any ray crossing it (inf if none). Ray samples are `step` m apart; a ray stops counting once the ground is
    within `floor` m of it (it is blocked by the terrain, a prop there changes nothing). The result is min-filtered over (2 grow + 1)^2 cells: a ray between two samples still counts and a canopy 2 m wide cannot reach into the ray corridor."""
    P0, P1 = rays
    out = np.full(H.shape, np.inf)
    D = P1 - P0
    L = np.linalg.norm(D, axis=1)
    for a in range(0, len(L), 3000):
        sl = slice(a, a + 3000)
        n = int(L[sl].max() / step) + 2
        t = (np.arange(n)[None, :] * step) / np.maximum(L[sl, None], 1e-6)
        valid = t <= 1.0
        t = np.minimum(t, 1.0)
        X, Y, Z = (P0[sl, k, None] + t * D[sl, k, None] for k in range(3))
        j, i = F.cell_of(X, Y)
        hgt = Z - H[j, i]
        blocked = np.maximum.accumulate(hgt <= floor, axis=1)
        use = valid & ~blocked
        np.minimum.at(out, (j[use], i[use]), hgt[use])
    P = np.pad(out, grow, constant_values=np.inf)
    ny, nx = out.shape
    m = out
    for dy in range(-grow, grow + 1):
        for dx in range(-grow, grow + 1):
            m = np.minimum(m, P[grow + dy:grow + dy + ny, grow + dx:grow + dx + nx])
    return m


def section_of(sections, s):
    """Index of the section holding lap distance `s` (a section whose s0 > s1 wraps the seam)."""
    for k, sec in enumerate(sections):
        a, b = sec["s0"], sec["s1"]
        if (a <= s < b) if a < b else (s >= a or s < b):
            return k
    return 0


class Masks:
    """The per-cell fields and the keep-outs every candidate is judged against (see the module doc). `F` = terrain.Field (ed, d, idx, shore, slope_s), `T` = Track,
    `recipe` = dict(bands, sections, ...), `landmarks` = dict(rects=[(cx, cy, yaw, hx, hy)] keep-outs, landing=(s0, s1) lap range of the landing zone, land_s).
    `ceiling` is filled by `set_ceiling` (inf = unconstrained)."""

    def __init__(self, F, T, water, recipe, landmarks):
        self.F, self.T, self.recipe = F, T, recipe
        self.water = water
        self.bands = recipe["bands"]
        self.ed, self.d = F.ed, F.d
        self.slope = F.slope_s if getattr(F, "slope_s", None) is not None else F.slope()[0]
        self.shore = F.shore
        self.inner = inner_mask(F, T)
        self.ceiling = np.full(F.X.shape, np.inf)
        self.row_s = T.s[F.idx]
        self.rects = list(landmarks.get("rects", []))
        self.land = landmarks.get("landing")
        self.land_s = landmarks.get("land_s")
        secs = recipe["sections"]
        self.sec_of_row = np.array([section_of(secs, float(s)) for s in T.s], dtype=int)

    def set_ceiling(self, ceil):
        self.ceiling = ceil

    def _cell(self, A, x, y):
        j, i = self.F.cell_of(x, y)
        return A[j, i]

    def ed_at(self, x, y):
        return self.F.sample(self.ed, x, y)

    def keepout(self, x, y, r):
        """True where a disc of radius r at (x, y) touches a landmark keep-out rectangle."""
        x, y, r = np.asarray(x, dtype=float), np.asarray(y, dtype=float), np.asarray(r, dtype=float)
        hit = np.zeros(np.shape(x), dtype=bool)
        for (cx, cy, yaw, hx, hy) in self.rects:
            c, s = math.cos(yaw), math.sin(yaw)
            u, v = (x - cx) * c + (y - cy) * s, -(x - cx) * s + (y - cy) * c
            hit |= (np.abs(u) <= hx + r) & (np.abs(v) <= hy + r)
        return hit

    def in_landing(self, x, y):
        """True on cells whose nearest road row is in the landing zone's lap range (circular)."""
        if self.land is None:
            return np.zeros(np.shape(x), dtype=bool)
        s = self._cell(self.row_s, x, y)
        a, b = self.land
        return (s >= a) & (s <= b)

    def ok(self, x, y, h, r, kind="", cover=False, slope=0.6, shore=1.5):
        """Boolean array: every placement rule that needs only the masks. `h` and `r` are the placed height and radius (arrays or scalars); `kind` names
        chevron / sight_post (the only kinds allowed in the clear band besides covers)."""
        x, y = np.atleast_1d(np.asarray(x, dtype=float)), np.atleast_1d(np.asarray(y, dtype=float))
        h, r = np.broadcast_to(np.asarray(h, dtype=float), x.shape), np.broadcast_to(np.asarray(r, dtype=float), x.shape)
        F = self.F
        inside = (x > F.x0 + 2) & (x < F.x1 - 2) & (y > F.y0 + 2) & (y < F.y1 - 2)
        x, y = np.where(inside, x, F.x0 + 3), np.where(inside, y, F.y0 + 3)
        ed = F.sample(self.ed, x, y)
        good = inside & (F.sample(self.shore, x, y) >= shore) & (F.sample(self.slope, x, y) <= slope)
        edge = kind in ("chevron", "sight_post")
        if edge:
            good &= ed >= 0.6
        else:
            clear = ed < 2.0
            good &= ~clear | (cover & (h < 0.28) & (ed >= 0.7))
            good &= ~((ed >= 2.0) & (ed < 6.0)) | (h < 0.95)
        good &= h < self._cell(self.ceiling, x, y) - 0.05
        need = np.where(h > 3.0, 12.0, 8.0) + 1.3
        good &= (h <= 1.0) | (self._cell(self.inner, x, y) - r >= need)
        if kind != "sight_post":
            good &= ~(self.in_landing(x, y) & (ed - r < 11.0))
        good &= ~self.keepout(x, y, r)
        return good


# ------------------------------------------------------------------------------------------------------------------------------ helpers
def _tile_of(x, y, origin, size):
    return int(math.floor((x - origin[0]) / size)), int(math.floor((y - origin[1]) / size))


def tile_species(T, sections, origin, size, keys, reach=40.0, top=2):
    """{(i, j): [(species, weight)]} the `top` species of the sections the road rows near each tile belong to (weights summed over the rows within `reach` m of the
    tile rect), so every tile carries two tree kinds at most (one draw each)."""
    secs = sections
    out = {}
    row_sec = np.array([section_of(secs, float(s)) for s in T.s])
    for (i, j) in keys:
        x0, y0 = origin[0] + i * size, origin[1] + j * size
        m = (T.x > x0 - reach) & (T.x < x0 + size + reach) & (T.y > y0 - reach) & (T.y < y0 + size + reach)
        w = {}
        for k in np.unique(row_sec[m]) if m.any() else []:
            cnt = int((row_sec[m] == k).sum())
            for sp, wt in secs[k]["trees"].items():
                w[sp] = w.get(sp, 0.0) + wt * cnt
        if not w:
            w = {"tree_oak": 1.0}
        out[(i, j)] = sorted(w.items(), key=lambda kv: -kv[1])[:top]
    return out


def _pick(rng, weighted):
    names = [n for n, _ in weighted]
    p = np.array([w for _, w in weighted], dtype=float)
    return names[int(rng.choice(len(names), p=p / p.sum()))]


def _make(kit, k, x, y, ground, rng, s, sz=None, yaw=None, g=-1):
    """An Inst of kind `k` at (x, y) on `ground` (a scalar z already sampled by the caller is passed as `ground`)."""
    p = kit[k]
    sz = float(rng.uniform(0.92, 1.12)) if sz is None else sz
    return dict(k=k, x=float(x), y=float(y), z=float(ground - sink_of(k) * s), yaw=float(rng.uniform(0, 2 * math.pi) if yaw is None else yaw), s=float(s), sz=float(sz),
                r=float(p["r"] * s), h=float(p["h"] * s * sz), g=g)


def _foot(ground, x, y, rad):
    """(centre ground, spread of the five heights) of the points centre + 4 at `rad`; None where the ground is missing."""
    xs = np.array([x, x + rad, x - rad, x, x])
    ys = np.array([y, y, y, y + rad, y - rad])
    z = ground(xs, ys)
    if not np.isfinite(z).all():
        return None
    return float(z[0]), float(z.max() - z.min())


# ------------------------------------------------------------------------------------------------------------------------------ scatter
def scatter(F, masks, kit, recipe, ground, rng_for, origin, log=None):
    """The whole scatter in the order of docs/31 (landmark keep-outs are in `masks`): orchard rows, tree clusters with their bush skirts, far trees, the low ring, the
    clear band and the cover tufts, rocks. Returns (insts, stats, occ). `ground(xs, ys)` -> z (NaN off the mesh). Chevrons, sight posts and fences are `furniture`."""
    log = log or (lambda *a: None)
    T, B = F.T, recipe["bands"]
    sections = recipe["sections"]
    occ = Occ(6.0)
    insts = []
    stats = {}
    tile, tile_s = recipe["tile"], recipe["tile_small"]
    near_box = _road_box(T, 75.0)

    def tiles(size, reach):
        keys = set()
        for i in range(int(math.floor((F.x0 - origin[0]) / size)), int(math.floor((F.x1 - origin[0]) / size)) + 1):
            for j in range(int(math.floor((F.y0 - origin[1]) / size)), int(math.floor((F.y1 - origin[1]) / size)) + 1):
                if near_box(origin[0] + i * size, origin[0] + (i + 1) * size, origin[1] + j * size, origin[1] + (j + 1) * size, reach):
                    keys.add((i, j))
        return sorted(keys)

    near_keys = tiles(tile, 70.0)
    small_keys = tiles(tile_s, 140.0)
    spec = tile_species(T, sections, origin, tile, near_keys)
    spec_far = tile_species(T, sections, origin, tile_s, small_keys, reach=80.0)
    noise = Noise(rng_for("noise").integers(1 << 30))

    # ---------------------------------------------------------------- orchard rows
    insts += orchard(F, masks, kit, recipe, ground, rng_for, occ)
    stats["orchard"] = sum(1 for i in insts if i["g"] < -1)

    # ---------------------------------------------------------------- tree clusters
    cl_r, ch_r = B["cluster_r"], B["child_r"]
    centres = []
    gridc = {}
    proto_r = float(np.mean([kit[k]["r"] for k in TREES]))

    def tree_zone(x, y):
        ed = F.sample(masks.ed, x, y)
        return masks.ok(x, y, 4.0, proto_r * 0.9) & (ed >= B["tree"] + 0.35 * proto_r) & (ed < B["far"])
    for (i, j) in near_keys:
        rng = rng_for("clusters", i, j)
        pts = poisson(rng, tree_zone, cl_r, (origin[0] + i * tile, origin[0] + (i + 1) * tile, origin[1] + j * tile, origin[1] + (j + 1) * tile), grid=gridc)
        for (x, y) in pts:
            ed = float(F.sample(masks.ed, x, y))
            score = 0.5 * (noise.fbm(np.array([x]), np.array([y]), 70.0, 3)[0] + 1.0) + 0.45 * (1.0 - float(smoothstep((ed - 12.0) / 40.0))) + 0.25 * rng.random()
            centres.append((score, x, y, (i, j)))
    centres.sort(reverse=True)
    trees, gid = [], 0
    per_tile = {}
    for (score, cx, cy, key) in centres:
        if len(trees) >= B["max_near"]:
            break
        n_in = per_tile[key] = per_tile.get(key, -1) + 1
        rng = rng_for("children", key[0], key[1], n_in)       # seeded by tile and the index in the tile, not by a global counter
        k = _pick(rng, spec[key])
        n = int(rng.integers(B["cluster"][0], B["cluster"][1] + 1))
        rc = 2.4 + 0.75 * n
        got = []
        for _ in range(120):
            if len(got) >= n:
                break
            a, d = rng.uniform(0, 2 * math.pi), rc * math.sqrt(rng.random())
            x, y = cx + d * math.cos(a), cy + d * math.sin(a)
            if any(math.hypot(x - q[0], y - q[1]) < ch_r for q in got):
                continue
            s = float(rng.uniform(0.85, 1.25)) * (1.0 - B["rim_fall"] * min(1.0, d / rc))
            t = _make(kit, k, x, y, 0.0, rng, s, g=gid)
            ed = float(F.sample(masks.ed, x, y))
            if ed < B["tree"] + 0.35 * t["r"] or ed >= B["far"] or not masks.ok(x, y, t["h"], t["r"], slope=B["tree_slope"])[0]:
                continue
            f = _foot(ground, x, y, 0.8 * s)
            if f is None or f[1] > 0.55 * s or not occ.ok(x, y, 0.55 * t["r"] + 0.3):
                continue
            t["z"] = f[0] - sink_of(k) * s
            got.append((x, y, t))
        if len(got) >= B["cluster"][0]:                                 # a cluster (4-8 children) claims its space only when it exists
            for (x, y, t) in got:
                occ.add(x, y, 0.55 * t["r"] + 0.3)
            trees += [q[2] for q in got]
            gid += 1
    stats["near_trees"] = len(trees)
    stats["clusters"] = gid
    insts += trees

    # ---------------------------------------------------------------- bush skirts
    rng = rng_for("skirts")
    bushes = []
    for t in trees:
        if rng.random() > B["skirt"]:
            continue
        a = rng.uniform(0, 2 * math.pi)
        rr = t["r"] * rng.uniform(0.9, 1.4)
        x, y = t["x"] + rr * math.cos(a), t["y"] + rr * math.sin(a)
        key = _tile_of(x, y, origin, tile_s)
        k = recipe["bush_of"](key)
        s = float(rng.uniform(0.9, 1.5))
        b = _make(kit, k, x, y, 0.0, rng, s, g=t["g"])
        if not masks.ok(x, y, b["h"], b["r"])[0]:
            continue
        f = _foot(ground, x, y, 0.6 * s)
        if f is None or f[1] > 0.6 * s or not occ.ok(x, y, 0.5 * b["r"]):
            continue
        b["z"] = f[0] - sink_of(k) * s
        occ.add(x, y, 0.5 * b["r"])
        bushes.append(b)
    stats["skirt_bushes"] = len(bushes)
    insts += bushes

    # ---------------------------------------------------------------- far trees (beyond 60 m: far LODs, thinner)
    far, far_tile = [], {}
    grid_f = {}
    far_zone_ok = lambda x, y: masks.ok(x, y, 5.0, 2.0, slope=0.55) & (F.sample(masks.ed, x, y) >= B["far"]) & (F.sample(masks.d, x, y) < 190.0)
    cand = []
    for (i, j) in small_keys:
        rng = rng_for("far", i, j)
        pts = poisson(rng, far_zone_ok, B["far_r"], (origin[0] + i * tile_s, origin[0] + (i + 1) * tile_s, origin[1] + j * tile_s, origin[1] + (j + 1) * tile_s), grid=grid_f)
        for (x, y) in pts:
            cand.append((float(noise.fbm(np.array([x]), np.array([y]), 90.0, 3)[0]) + 0.6 * rng.random() - 0.0015 * float(F.sample(masks.d, x, y)), x, y, (i, j)))
    cand.sort(reverse=True)
    for (score, x, y, key) in cand:
        if len(far) >= B["max_far"]:
            break
        n_in = far_tile[key] = far_tile.get(key, -1) + 1
        rng = rng_for("farpick", key[0], key[1], n_in)
        k = _pick(rng, spec_far[key]) + "_far"
        s = float(rng.uniform(1.1, 1.7))
        t = _make(kit, k, x, y, 0.0, rng, s, g=-1)
        f = _foot(ground, x, y, 0.9 * s)
        if f is None or f[1] > 0.7 * s or not occ.ok(x, y, 0.5 * t["r"]):
            continue
        t["z"] = f[0] - sink_of(k) * s
        occ.add(x, y, 0.5 * t["r"])
        far.append(t)
    stats["far_trees"] = len(far)
    insts += far

    # ---------------------------------------------------------------- low ring
    low, runs = low_ring(F, masks, kit, recipe, ground, rng_for, occ, origin, spec_flower=recipe["flower_of"])
    stats["low_ring"] = len(low)
    stats.update(runs)
    insts += low

    # ---------------------------------------------------------------- clear band + cover
    cover = cover_tufts(F, masks, kit, recipe, ground, rng_for, occ, origin, trees)
    stats["tufts"] = len(cover)
    insts += cover

    # ---------------------------------------------------------------- rocks
    rocks = place_rocks(F, masks, kit, recipe, ground, rng_for, occ, origin)
    stats["rocks"] = len(rocks)
    insts += rocks
    return insts, stats, occ


def _road_box(T, step=3.0):
    """A function (x0, x1, y0, y1, reach) -> True if a road row lies within `reach` m of the rectangle."""
    r = np.arange(0, T.n, max(1, int(round(step / T.ds))))
    rx, ry = T.x[r], T.y[r]

    def near(x0, x1, y0, y1, reach):
        dx = np.maximum(np.maximum(x0 - rx, rx - x1), 0.0)
        dy = np.maximum(np.maximum(y0 - ry, ry - y1), 0.0)
        return bool((np.hypot(dx, dy) <= reach).any())
    return near


def _at(T, s, lat):
    """World (x, y) of lap distance s at lateral `lat` (+ left) and the row dict (heading in `tx, ty`)."""
    a = T.at(s)
    return a["x"] + a["nx"] * lat, a["y"] + a["ny"] * lat, a


# ------------------------------------------------------------------------------------------------------------------------------ orchard
def orchard(F, masks, kit, recipe, ground, rng_for, occ):
    """Rows of blossom and oak trees from `ORCHARD` (s range, blocks along s, rows 6 m apart from 8 m beyond the wall, 40 m deep, spacing 5.5 m, every third slot of
    a row left empty) on both sides. The blocks leave gaps along s so the skyline proxy holds. Group ids are < -1 (pinned: the skyline thinning removes them last)."""
    O = recipe["orchard"]
    T = F.T
    rng = rng_for("orchard")
    out = []
    gid = -2
    for side in O["sides"]:
        for b0 in np.arange(O["s0"], O["s1"], O["block"] + O["gap"]):
            gid -= 1
            for r in range(O["rows"]):
                kind = "tree_blossom" if (r + (side > 0)) % 2 == 0 else "tree_oak"
                lat_off = O["from"] + O["row"] * r
                slots = int(O["block"] / O["spacing"]) + 1
                for q in range(slots):
                    if (q + r) % 3 == 0:                             # a gap every third slot
                        continue
                    s = b0 + q * O["spacing"] + (0.5 * O["spacing"] if r % 2 else 0.0)
                    if s >= O["s1"] + 4:
                        continue
                    a = T.at(s)
                    wall = a["eL"] if side > 0 else a["eR"]
                    x, y = a["x"] + a["nx"] * side * (wall + lat_off), a["y"] + a["ny"] * side * (wall + lat_off)
                    ed = float(F.sample(masks.ed, x, y))
                    if abs(ed - lat_off) > 1.0:                      # the offset curve folded onto other road
                        continue
                    sc = float(rng.uniform(0.92, 1.05))
                    t = _make(kit, kind, x, y, 0.0, rng, sc, g=gid)
                    if not masks.ok(x, y, t["h"], t["r"], slope=0.5)[0] or not occ.ok(x, y, 0.55 * t["r"] + 0.3):
                        continue
                    f = _foot(ground, x, y, 0.8 * sc)
                    if f is None or f[1] > 0.55 * sc:
                        continue
                    t["z"] = f[0] - sink_of(kind) * sc
                    occ.add(x, y, 0.55 * t["r"] + 0.3)
                    out.append(t)
    return out


# ------------------------------------------------------------------------------------------------------------------------------ low ring
def _bin_share(insts, F, side, which, size=10.0):
    """Fraction of the `size` m lap bins of `side` that hold one of `which` kinds in the 2-6 m band (what the dress test counts)."""
    T = F.T
    nb = int(math.ceil(T.length / size))
    bins = set()
    for p in insts:
        if p["k"] not in which:
            continue
        j, i = F.cell_of(p["x"], p["y"])
        ed = float(F.sample(F.ed, p["x"], p["y"]))
        if F.lat[j, i] * side > 0 and 2.0 <= ed < 6.0:
            bins.add(int(T.s[F.idx[j, i]] // size))
    return len(bins) / nb


def low_ring(F, masks, kit, recipe, ground, rng_for, occ, origin, spec_flower):
    """Runs of bushes and flower tufts 2-6 m beyond the wall (all under 1 m, Poisson 1.5 m) on each side, runs and gaps drawn along s; the gap length is re-fitted until
    the share of 10 m bins holding a low-ring prop is near the target (the dress test wants 25-55 %)."""
    B = recipe["bands"]
    T = F.T
    out, info = [], {}
    for side in (-1, 1):
        gap_mean = B["gap_mean"]
        best = None
        for attempt in range(7):
            rng = rng_for("lowring", side, attempt)
            runs, s = [], float(rng.uniform(0, 30))
            while s < T.length:
                ln = float(rng.uniform(*B["run"]))
                runs.append((s, min(s + ln, T.length)))
                s += ln + max(B["gap_min"], float(rng.uniform(0.6, 1.4)) * gap_mean)
            got = _fill_runs(F, masks, kit, recipe, ground, rng, occ if best is None else _copy_occ(occ), runs, side, origin, spec_flower, attempt)
            share = _bin_share(got, F, side, LOWRING)
            if best is None or abs(share - B["low_target"]) < abs(best[0] - B["low_target"]):
                best = (share, got, runs, occ if attempt == 0 else None)
            if abs(share - B["low_target"]) <= 0.04:
                break
            gap_mean *= 1.0 + 2.2 * (share - B["low_target"])
        share, got, runs, _ = best
        info["low_share_%d" % side] = round(share, 3)
        for p in got:
            occ.add(p["x"], p["y"], 0.5 * p["r"] + 0.2)
        out += got
    return out, info


def _copy_occ(occ):
    o = Occ(occ.cell)
    o.g = {k: list(v) for k, v in occ.g.items()}
    o.rmax = occ.rmax
    return o


def _fill_runs(F, masks, kit, recipe, ground, rng, occ, runs, side, origin, spec_flower, attempt):
    B = recipe["bands"]
    T = F.T
    out = []
    for gi, (s0, s1) in enumerate(runs):
        n = max(8, int((s1 - s0) * 4.0 * 3.4 / 1.5 ** 2 * 0.6))
        ss = rng.uniform(s0, s1, n * 3)
        off = rng.uniform(B["low"][0] + 0.45, B["low"][1] - 0.45, n * 3)
        X, Y = np.empty(len(ss)), np.empty(len(ss))
        for q, (sv, o) in enumerate(zip(ss.tolist(), off.tolist())):
            a = T.at(sv % T.length)
            wall = a["eL"] if side > 0 else a["eR"]
            X[q], Y[q] = a["x"] + a["nx"] * side * (wall + o), a["y"] + a["ny"] * side * (wall + o)
        ed = F.sample(masks.ed, X, Y)
        good = masks.ok(X, Y, 0.9, 0.7) & (ed >= 2.3) & (ed <= 5.7)
        good &= np.abs(ed - (off + 0.0)) < 1.2
        pts = [(x, y) for x, y, g in zip(X.tolist(), Y.tolist(), good.tolist()) if g]
        placed = []
        for (x, y) in pts:
            if any(math.hypot(x - q[0], y - q[1]) < B["low_spacing"] for q in placed):
                continue
            key = _tile_of(x, y, origin, recipe["tile_small"])
            if rng.random() < 0.5:
                k = recipe["bush_of"](key)
                s = float(rng.uniform(0.62, 0.82))
                sz = float(rng.uniform(0.9, 1.0))
            else:
                k = spec_flower(key)
                s = float(rng.uniform(0.8, 1.2))
                sz = float(rng.uniform(0.9, 1.2))
            p = _make(kit, k, x, y, 0.0, rng, s, sz=sz, g=1000 + gi)
            if p["h"] > 0.93 or not occ.ok(x, y, 0.5 * p["r"] + 0.2):
                continue
            f = _foot(ground, x, y, 0.4 * s)
            if f is None or f[1] > 0.5:
                continue
            p["z"] = f[0] - sink_of(k) * s
            placed.append((x, y))
            out.append(p)
    return out


# ------------------------------------------------------------------------------------------------------------------------------ cover, rocks
def cover_tufts(F, masks, kit, recipe, ground, rng_for, occ, origin, trees):
    """Grass tufts: a speckle 0.8-1.9 m beyond the wall (all under 0.28 m: wide and flat), thinner tufts across the low band and a few at the foot of trees. Not in
    the landing zone (the mask keeps them out there too)."""
    B = recipe["bands"]
    T = F.T
    out = []
    grid = {}
    rng = rng_for("cover")
    for side in (-1, 1):
        for (lo, hi, sp, prob) in ((B["clear_tuft"][0], B["clear_tuft"][1], B["clear_tuft_spacing"], 0.85), (2.1, 6.0, B["band_tuft_spacing"], 0.55)):
            ss = rng.uniform(0, T.length, int(T.length * 2.4))
            off = rng.uniform(lo, hi, len(ss))
            X, Y = np.empty(len(ss)), np.empty(len(ss))
            for q, (sv, o) in enumerate(zip(ss.tolist(), off.tolist())):
                a = T.at(sv)
                wall = a["eL"] if side > 0 else a["eR"]
                X[q], Y[q] = a["x"] + a["nx"] * side * (wall + o), a["y"] + a["ny"] * side * (wall + o)
            ed = F.sample(masks.ed, X, Y)
            for q in rng.permutation(len(ss)).tolist():
                if rng.random() > prob:
                    continue
                x, y = float(X[q]), float(Y[q])
                if abs(ed[q] - off[q]) > 1.0:
                    continue
                ci, cj = int(x // sp), int(y // sp)
                if any((a, b) in grid and math.hypot(grid[(a, b)][0] - x, grid[(a, b)][1] - y) < sp for a in range(ci - 1, ci + 2) for b in range(cj - 1, cj + 2)):
                    continue
                s = float(rng.uniform(0.9, 1.25))
                hp = kit["tuft"]["h"]
                sz = 0.255 / (hp * s) if lo < 2.0 else float(rng.uniform(0.7, 1.1))
                p = _make(kit, "tuft", x, y, 0.0, rng, s, sz=sz, g=-1)
                if not masks.ok(x, y, p["h"], p["r"], cover=True)[0] or not occ.ok(x, y, 0.35):
                    continue
                f = _foot(ground, x, y, 0.2)
                if f is None or f[1] > 0.5:
                    continue
                p["z"] = f[0] - sink_of("tuft") * s
                grid[(ci, cj)] = (x, y)
                out.append(p)
    for t in trees:                                                       # a few at the foot of trees
        if rng.random() > B["tree_tuft"]:
            continue
        a = rng.uniform(0, 2 * math.pi)
        rr = t["r"] * rng.uniform(0.9, 1.6)
        x, y = t["x"] + rr * math.cos(a), t["y"] + rr * math.sin(a)
        s = float(rng.uniform(0.9, 1.5))
        p = _make(kit, "tuft", x, y, 0.0, rng, s, sz=float(rng.uniform(0.8, 1.3)), g=-1)
        if not masks.ok(x, y, p["h"], p["r"], cover=True)[0] or not occ.ok(x, y, 0.3):
            continue
        f = _foot(ground, x, y, 0.2)
        if f is None or f[1] > 0.5:
            continue
        p["z"] = f[0] - sink_of("tuft") * s
        out.append(p)
    return out


def place_rocks(F, masks, kit, recipe, ground, rng_for, occ, origin):
    """Rocks on slopes 0.4-0.9 (beyond 8 m from the wall) and at shores (1.5-4 m from the water edge), one kind per 256 m tile."""
    B = recipe["bands"]
    rng = rng_for("rocks")
    out = []
    n = B["rock_tries"]
    X = rng.uniform(F.x0 + 10, F.x1 - 10, n)
    Y = rng.uniform(F.y0 + 10, F.y1 - 10, n)
    ed, sl, sh, d = F.sample(masks.ed, X, Y), F.sample(masks.slope, X, Y), F.sample(masks.shore, X, Y), F.sample(masks.d, X, Y)
    slope_zone = (sl >= 0.4) & (sl <= 0.9) & (ed >= 8.0) & (d < 150.0)
    shore_zone = (sh >= 1.5) & (sh <= 4.0) & (ed >= 8.0)
    pick = (slope_zone & (rng.random(n) < B["rock_slope_p"])) | (shore_zone & (rng.random(n) < B["rock_shore_p"]))
    for q in np.nonzero(pick)[0].tolist():
        x, y = float(X[q]), float(Y[q])
        k = recipe["rock_of"](_tile_of(x, y, origin, recipe["tile_small"]))
        s = float(rng.uniform(1.0, 2.0))
        p = _make(kit, k, x, y, 0.0, rng, s, sz=float(rng.uniform(0.85, 1.15)), g=-1)
        if not masks.ok(x, y, p["h"], p["r"], slope=1.0)[0] or not occ.ok(x, y, 0.6 * p["r"] + 0.3):
            continue
        f = _foot(ground, x, y, 0.7 * s)
        if f is None or f[1] > 0.9 * s:
            continue
        p["z"] = f[0] - sink_of(k) * s
        occ.add(x, y, 0.6 * p["r"] + 0.3)
        out.append(p)
    return out


# ------------------------------------------------------------------------------------------------------------------------------ chevrons, sight posts, fences, bales
def qualifying_corners(T, min_turn=60.0, max_r=45.5):
    """The corners that get chevrons: turn >= 60 degrees and median |R| <= 45.5 m (the dress test finds the same three from the baked samples)."""
    out = []
    for cn in T.corners:
        r = float(np.median(np.abs(T.rad[cn["idx"]])))
        if cn["turn"] >= min_turn and r <= max_r:
            out.append((cn, r))
    return out


def chevrons(F, masks, kit, recipe, ground, rng_for, occ):
    """3-5 chevron boards on the outside of every qualifying corner, at 18-82 % of its s range, 1.1 m beyond the wall, facing the road, tops at 1.8 m."""
    T = F.T
    out = []
    for n, (cn, r) in enumerate(qualifying_corners(T)):
        side = -cn["sign"]
        s0, s1 = cn["s0"], cn["s1"]
        cands = [s0 + (s1 - s0) * f for f in (0.18, 0.34, 0.50, 0.66, 0.82, 0.26, 0.42, 0.58, 0.74)]
        got = []
        for s in cands:
            x, y, a = _at(T, s % T.length, 0.0)
            wall = a["eL"] if side > 0 else a["eR"]
            for dl in (0.0, 0.5, 1.0):
                px, py = a["x"] + a["nx"] * side * (wall + 1.1 + dl), a["y"] + a["ny"] * side * (wall + 1.1 + dl)
                yaw = math.atan2(side * a["ny"], side * a["nx"]) - math.pi / 2
                c = _make(kit, "chevron", px, py, 0.0, rng_for("chev", n, len(got)), 1.0, sz=1.0, yaw=yaw, g=-1)
                if not masks.ok(px, py, c["h"], 0.7, kind="chevron", slope=1.0)[0]:
                    continue
                f = _foot(ground, px, py, 0.6)
                if f is None:
                    continue
                c["z"] = f[0] - sink_of("chevron")
                if any(math.hypot(px - q["x"], py - q["y"]) < 6.0 for q in got):
                    continue
                got.append(c)
                break
            if len(got) == 5:
                break
        out += got[:5]
    return out


def sight_posts(F, masks, kit, recipe, ground, land_s):
    """One gun-sight post on each side at the landing s, 1.2 m beyond the wall."""
    T = F.T
    out = []
    for side in (-1, 1):
        a = T.at(land_s)
        wall = a["eL"] if side > 0 else a["eR"]
        for dl in (0.0, 0.4, 0.8, -0.4):
            x, y = a["x"] + a["nx"] * side * (wall + 1.2 + dl), a["y"] + a["ny"] * side * (wall + 1.2 + dl)
            p = dict(k="sight_post", x=x, y=y, z=0.0, yaw=0.0, s=1.0, sz=1.0, r=kit["sight_post"]["r"], h=kit["sight_post"]["h"], g=-1)
            f = _foot(ground, x, y, 0.3)
            if f is None or not masks.ok(x, y, p["h"], p["r"], kind="sight_post", slope=1.0)[0]:
                continue
            p["z"] = f[0] - sink_of("sight_post")
            out.append(p)
            break
    return out


def fences(F, masks, kit, recipe, ground, occ):
    """Fence runs (`FENCES`: s range, side, offset beyond the wall): panels 2 m apart along the road, >= 10 m beyond the wall; a panel the masks refuse leaves a gap."""
    T = F.T
    out = []
    for (s0, s1, side, off) in recipe["fences"]:
        for s in np.arange(s0, s1, 2.0):
            a = T.at(float(s))
            wall = a["eL"] if side > 0 else a["eR"]
            hd = math.atan2(a["ty"], a["tx"])
            cx, cy = a["x"] + a["nx"] * side * (wall + off), a["y"] + a["ny"] * side * (wall + off)
            x, y = cx - math.cos(hd), cy - math.sin(hd)               # the post is at the panel's local origin; the panel runs 2 m along +x
            p = dict(k="fence_panel", x=x, y=y, z=0.0, yaw=hd, s=1.0, sz=1.0, r=1.0, h=kit["fence_panel"]["h"], g=-1)
            ed = float(F.sample(masks.ed, cx, cy))
            if ed < 10.5 or not masks.ok(cx, cy, p["h"], 1.0, slope=0.8)[0]:
                continue
            f = _foot(ground, cx, cy, 0.9)
            if f is None or f[1] > 0.6:
                continue
            p["z"] = f[0] - sink_of("fence_panel")
            out.append(p)
    return out


def bales(F, masks, kit, recipe, ground, rng_for, occ):
    """Small groups of hay bales (`BALES`: s, side, offset): 3-5 bales within 3 m of the spot."""
    T = F.T
    out = []
    for n, (s, side, off) in enumerate(recipe["bales"]):
        rng = rng_for("bales", n)
        a = T.at(float(s))
        wall = a["eL"] if side > 0 else a["eR"]
        cx, cy = a["x"] + a["nx"] * side * (wall + off), a["y"] + a["ny"] * side * (wall + off)
        got = 0
        for _ in range(30):
            if got >= int(rng.integers(3, 6)):
                break
            x, y = cx + rng.uniform(-3, 3), cy + rng.uniform(-3, 3)
            p = _make(kit, "hay_bale", x, y, 0.0, rng, float(rng.uniform(0.95, 1.1)), sz=1.0, g=-1)
            if not masks.ok(x, y, p["h"], p["r"], slope=0.5)[0] or not occ.ok(x, y, 0.9):
                continue
            f = _foot(ground, x, y, 0.6)
            if f is None or f[1] > 0.5:
                continue
            p["z"] = f[0] - sink_of("hay_bale") * p["s"]
            occ.add(x, y, 0.9)
            out.append(p)
            got += 1
    return out


# ------------------------------------------------------------------------------------------------------------------------------ skyline thinning
def _tree_bins(F, p, side_of=None):
    """(side, 5 m bin) of a tree if it counts for the skyline proxy (a tree 6-30 m beyond the wall), else None."""
    j, i = F.cell_of(p["x"], p["y"])
    ed = float(F.sample(F.ed, p["x"], p["y"]))
    if not (6.0 <= ed <= 30.0):
        return None
    return (1 if F.lat[j, i] > 0 else -1, int(F.T.s[F.idx[j, i]] // 5.0))


def thin_skyline(F, insts, rng, limit=0.62, window=20):
    """Remove whole groups (clusters with their bush skirts, orchard blocks last) of trees until every 100 m window per side has at most `limit` of its 5 m bins holding a tree 6-30 m beyond
    the wall. Returns (kept insts, number of groups removed)."""
    T = F.T
    nb = int(math.ceil(T.length / 5.0))
    trees = [p for p in insts if p["k"].startswith("tree_") and not p["k"].endswith("_far")]
    groups = {}
    for p in trees:
        b = _tree_bins(F, p)
        if b is not None:
            groups.setdefault(p["g"], []).append(b)
    removed = set()
    for side in (-1, 1):
        for _ in range(4000):
            cnt = np.zeros(nb, dtype=int)
            for g, bl in groups.items():
                if g in removed:
                    continue
                for (sd, b) in bl:
                    if sd == side:
                        cnt[min(nb - 1, b)] += 1
            occ = cnt > 0
            c = np.convolve(np.concatenate([occ, occ[:window]]).astype(float), np.ones(window), mode="valid")[:nb] / window
            w = int(np.argmax(c))
            if c[w] <= limit:
                break
            win = set((w + k) % nb for k in range(window))
            cand = [(g, sum(1 for (sd, b) in bl if sd == side and b in win)) for g, bl in groups.items() if g not in removed]
            cand = [(g, n) for g, n in cand if n > 0]
            if not cand:
                break
            free = [q for q in cand if q[0] >= -1] or cand           # pinned (orchard, g < -1) last
            gmax = max(n for _, n in free)
            pick = [g for g, n in free if n >= gmax - 1]
            removed.add(pick[int(rng.integers(len(pick)))])
    keep = [p for p in insts if p["g"] not in removed]
    return keep, len(removed)


def prune(insts, tile_of, min_count=None):
    """Drop the (kind, tile) groups with fewer instances than `min_count[kind]` (default 2): a holder is a draw call, a lone instance would be one too."""
    min_count = min_count or {}
    groups = {}
    for p in insts:
        groups.setdefault((p["k"],) + tuple(tile_of(p["k"], p["x"], p["y"])), []).append(p)
    keep = []
    for (k, i, j), lst in groups.items():
        if len(lst) >= min_count.get(k, 2):
            keep += lst
    return keep


# ------------------------------------------------------------------------------------------------------------------------------ check
def check(insts, masks, kit, recipe=None, ground=None, land_s=None):
    """Every band / ceiling / inner rule on the finished list (vectorised through `Masks.ok`), the fence and chevron rules, the landing sight posts, the low ring share and
    the skyline proxy. Returns a list of messages (empty = fine)."""
    F, T = masks.F, masks.T
    bad = []
    if not insts:
        return ["no instances"]
    by = {}
    for p in insts:
        by.setdefault(p["k"], []).append(p)
    for k, lst in sorted(by.items()):
        x = np.array([p["x"] for p in lst])
        y = np.array([p["y"] for p in lst])
        h = np.array([p["h"] for p in lst])
        r = np.array([p["r"] for p in lst])
        slope = 1.0 if k in ("chevron", "sight_post", "fence_panel") or k.startswith("rock") else (0.55 if k.startswith("tree_") else 0.7)
        ok = masks.ok(x, y, h, r, kind=k if k in ("chevron", "sight_post") else "", cover=bool(kit[k].get("cover")), slope=slope)
        if k.startswith("tree_") and not k.endswith("_far"):
            ed = F.sample(masks.ed, x, y)
            ok &= ed >= 6.0
        if k.endswith("_far"):
            ok &= F.sample(masks.ed, x, y) >= 60.0
        if k == "fence_panel":
            ok &= F.sample(masks.ed, x, y) >= 10.0
        for q in np.nonzero(~ok)[0][:3]:
            bad.append("%s at (%.1f, %.1f) h %.2f r %.2f: ed %.2f, inner %.2f, ceiling %.2f, shore %.2f, slope %.2f" % (
                k, x[q], y[q], h[q], r[q], F.sample(masks.ed, x[q], y[q]), masks._cell(masks.inner, x[q], y[q]), masks._cell(masks.ceiling, x[q], y[q]),
                F.sample(masks.shore, x[q], y[q]), F.sample(masks.slope, x[q], y[q])))
        if (~ok).sum() > 3:
            bad.append("%s: %d placements break the rules" % (k, int((~ok).sum())))
    if recipe is not None:
        B = recipe["bands"]
        for side in (-1, 1):
            share = _bin_share(insts, F, side, LOWRING)
            if not (B["low_min"] <= share <= B["low_max"]):
                bad.append("low ring share on side %d is %.3f, want %.2f-%.2f" % (side, share, B["low_min"], B["low_max"]))
        nb = int(math.ceil(T.length / 5.0))
        for side in (-1, 1):
            occ = np.zeros(nb, dtype=bool)
            for p in insts:
                if p["k"].startswith("tree_"):
                    b = _tree_bins(F, p)
                    if b is not None and b[0] == side:
                        occ[min(nb - 1, b[1])] = True
            c = np.convolve(np.concatenate([occ, occ[:20]]).astype(float), np.ones(20), mode="valid")[:nb] / 20.0
            if c.max() > B["sky_max"]:
                bad.append("skyline: %.0f %% of the 5 m bins on side %d carry a tree in the 100 m from s %.0f" % (100 * c.max(), side, 5.0 * int(np.argmax(c))))
        if land_s is not None:
            for side in (-1, 1):
                if not any(p["k"] == "sight_post" and F.lat[F.cell_of(p["x"], p["y"])] * side > 0 and abs(T.s[F.idx[F.cell_of(p["x"], p["y"])]] - land_s) <= 3.0 for p in insts):
                    bad.append("no sight post within 3 m of the landing on side %d" % side)
    return bad
