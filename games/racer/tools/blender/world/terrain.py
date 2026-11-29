"""Height field of the Hilltop Fair world (docs/31 §3-4, numpy only): the 1 m grid over the track's bounding box (`Field`), the road reference level
(`road_reference`), layered noise + art hills + rim (`hills`), erosion (`erode`), road-safe moulding (`mould`), the windmill mound, lake basin and river
channel (`carve`), and the debug hillshade map (`hillshade_png`). `build` runs them in that order and returns the Field (`F.H`, `F.ref`, `F.water`, ...).

Ported from the look-lab spike (`hearth-art/spike-toon/terrain/terrain_gen.py` `Field` / `thermal` / `hydraulic` / `build` / `hillshade_png`). `Field.base` is the
`base_fn` of track_gen's `Ground`, which blends the road plane (GROUND_DROP under the asphalt, banked) into this field beside the road.
Water: the lake is an ellipse at a fixed level, the river a polyline whose level never rises downstream and which ends at the lake; both carve the field and
are described to the scatter / water mesh by the dicts of `F.water`.
"""
import math
import struct
import time
import zlib

import numpy as np

from .common import Noise, blur, catmull_open, road_frame, smoothstep


class Field:
    """Grid of `cell` m over `bbox` = (x0, x1, y0, y1) (grown to whole 32 m blocks, centred), arrays indexed [j (y), i (x)].
    `idx`, `d`, `lat`, `ed` come from `common.road_frame` (nearest road row of the Track `T`, distance, signed lateral, metres beyond the sim wall).
    `H` is the height, filled by `build`; `ref` the road reference level, `water` the lake / river descriptions, `shore` the signed distance to the nearest water
    edge (< 0 in the water), `wlevel` the water level of that nearest water, `convex` H minus its 6 m blur."""

    def __init__(self, T, bbox, cell=1.0):
        self.T, self.cell = T, float(cell)
        bx0, bx1, by0, by1 = bbox
        blocks_x, blocks_y = int(math.ceil((bx1 - bx0) / 32.0)), int(math.ceil((by1 - by0) / 32.0))
        cx, cy = (bx0 + bx1) / 2.0, (by0 + by1) / 2.0
        self.x0 = float(round(cx - blocks_x * 16.0))
        self.y0 = float(round(cy - blocks_y * 16.0))
        self.nx, self.ny = int(blocks_x * 32 / self.cell) + 1, int(blocks_y * 32 / self.cell) + 1
        gx = self.x0 + np.arange(self.nx) * self.cell
        gy = self.y0 + np.arange(self.ny) * self.cell
        self.X, self.Y = np.meshgrid(gx, gy)
        self.x1, self.y1 = float(gx[-1]), float(gy[-1])
        self.idx, self.d, self.lat, self.ed = road_frame(T, self.X, self.Y)
        self.H = np.zeros_like(self.X)
        self.ref, self.convex = None, None
        self.water = []
        self.shore = np.full_like(self.X, 1e9)
        self.wlevel = np.zeros_like(self.X)

    def cell_of(self, x, y):
        """Nearest grid cell (j, i) of world (x, y) (for the arrays that cannot be interpolated, such as `idx`)."""
        i = np.clip(np.rint((np.asarray(x, dtype=float) - self.x0) / self.cell).astype(int), 0, self.nx - 1)
        j = np.clip(np.rint((np.asarray(y, dtype=float) - self.y0) / self.cell).astype(int), 0, self.ny - 1)
        return j, i

    def sample(self, A, x, y):
        """Vectorised bilinear sample of a field array at world (x, y)."""
        fx, fy = (np.asarray(x, dtype=float) - self.x0) / self.cell, (np.asarray(y, dtype=float) - self.y0) / self.cell
        i = np.clip(np.floor(fx).astype(int), 0, self.nx - 2)
        j = np.clip(np.floor(fy).astype(int), 0, self.ny - 2)
        u, v = np.clip(fx - i, 0, 1), np.clip(fy - j, 0, 1)
        return A[j, i] * (1 - u) * (1 - v) + A[j, i + 1] * u * (1 - v) + A[j + 1, i] * (1 - u) * v + A[j + 1, i + 1] * u * v

    def base(self, x, y):
        """Scalar bilinear height at (x, y): the `base_fn` of track_gen's Ground."""
        return float(self.sample(self.H, x, y))

    def slope(self, H=None):
        """Gradient magnitude (and its components) of H (rise / run)."""
        gy, gx = np.gradient(self.H if H is None else H, self.cell)
        return np.hypot(gx, gy), gx, gy


def road_reference(F, T, sigma=22.0):
    """The road's height as a smooth field: the exact road surface under the road and the bank plane carried across a 1.6 m shoulder beside it, blurred
    by `sigma` m. Hills grow above it; far from the road it is the level the ground starts from."""
    i = F.idx
    zc, bk, hw = T.z[i], T.bank[i], T.hw[i]
    lat = F.lat
    sgn = np.where(lat >= 0, 1.0, -1.0)
    edr = np.abs(lat) - hw                                              # metres beyond the road edge (< 0 under the asphalt)
    z_plane = zc + np.clip(lat, -hw, hw) * np.sin(bk)                   # exact road surface under the road
    z_edge = zc + sgn * (hw + np.clip(edr, 0.0, 1.6)) * np.sin(bk)      # the bank plane carries on across the shoulder
    return blur(np.where(edr < 0, z_plane, z_edge - 0.05), sigma / F.cell)


def hills(F, noise, recipe):
    """Heights ABOVE the reference level: three noise layers (broad swells, rolling, small bumps), a soft floor (gentle swells, no closed basins), the art
    hills `(x, y, height, rx, ry, rot)` and the rim that closes the horizon. `recipe` = fair.TERRAIN."""
    X, Y, nz = F.X, F.Y, recipe["noise"]
    (s1, o1, a1), (s2, o2, a2), (s3, o3, a3) = nz["broad"], nz["rolling"], nz["bumps"]
    n1 = noise.fbm(X, Y, s1, o1)
    n2 = noise.fbm(X + 500, Y - 300, s2, o2, gain=0.45)
    n3 = noise.fbm(X - 200, Y + 800, s3, o3, gain=0.4)
    A = nz["base"] + a1 * n1 + a2 * n2 + a3 * n3
    fl = nz["floor"]
    A = fl + np.log1p(np.exp(np.clip((A - fl) * 1.2, -30, 30))) / 1.2
    for (bx, by, h, rx, ry, rot) in recipe["hills"]:
        c, s_ = math.cos(rot), math.sin(rot)
        u = ((X - bx) * c + (Y - by) * s_) / rx
        v = (-(X - bx) * s_ + (Y - by) * c) / ry
        A = A + h * np.exp(-(u * u + v * v))
    rim = recipe["rim"]
    ex = np.minimum(np.minimum(X - F.x0, F.x1 - X), np.minimum(Y - F.y0, F.y1 - Y))
    A = A + rim["height"] * smoothstep((rim["width"] - ex) / rim["width"]) * (0.8 + 0.4 * (noise.fbm(X, Y, 45.0, 2) * 0.5 + 0.5))
    return A


def shift(A, dy, dx, fill="edge"):
    """np.roll semantics (out[j, i] = A[j - dy, i - dx], |dy|, |dx| <= 1) without the wrap: beyond the field the edge row / column repeats ("edge") or there is nothing
    ("zero": a flux that leaves the field is lost, none comes in). Erosion used np.roll before, which carried material from one edge of the field to the opposite one."""
    ny, nx = A.shape
    P = np.pad(A, 1, mode="edge" if fill == "edge" else "constant")
    return P[1 - dy:1 - dy + ny, 1 - dx:1 - dx + nx]


NB8 = [(-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0), (-1, -1, 1.414), (-1, 1, 1.414), (1, -1, 1.414), (1, 1, 1.414)]


def thermal(H, iters, talus, c=0.5):
    """Thermal erosion: material above the talus slope slides to the lower of the 8 neighbours."""
    for _ in range(iters):
        ex = [np.maximum(0.0, (H - shift(H, dy, dx)) - talus * dist) for dy, dx, dist in NB8]
        tot = sum(ex) + 1e-9
        moved = 0.5 * c * np.maximum.reduce(ex)
        dH = -moved
        for (dy, dx, _), e in zip(NB8, ex):
            dH += shift(moved * e / tot, -dy, -dx, "zero")
        H = H + dH
    return H


def hydraulic(H, iters, rain=0.012, Kc=2.2, Ks=0.22, Kd=0.35, Ke=0.04, rain_mask=None):
    """Simple grid hydraulic erosion: water flows to lower neighbours, picks up / drops sediment against a capacity ~ flow."""
    Wt, S = np.zeros_like(H), np.zeros_like(H)
    D4 = [(-1, 0), (1, 0), (0, -1), (0, 1)]
    for _ in range(iters):
        Wt += rain if rain_mask is None else rain * rain_mask
        Tt = H + Wt
        fl = [np.maximum(0.0, Tt - shift(Tt, d[0], d[1])) * 0.25 for d in D4]
        out = sum(fl)
        sc = np.minimum(1.0, Wt / (out + 1e-9))
        fl = [f * sc for f in fl]
        out = out * sc
        cap = Kc * out
        dm = np.where(cap > S, Ks * (cap - S), Kd * (cap - S))
        dm = np.maximum(dm, -S)
        H = H - dm
        S = S + dm
        Win, Sin = np.zeros_like(H), np.zeros_like(H)
        for d, f in zip(D4, fl):
            Win += shift(f, -d[0], -d[1], "zero")
            Sin += shift(S * f / (Wt + 1e-9), -d[0], -d[1], "zero")
        Sout = S * out / (Wt + 1e-9)
        Wt = (Wt - out + Win) * (1 - Ke)
        S = np.maximum(S - Sout + Sin, 0.0)
    return H


def erode(H, recipe, rain_mask):
    """thermal(14, .62) -> hydraulic(60) -> blur(dH, 1.2) clipped +-1.4 (keep the gullies, drop the 1-cell speckle) -> thermal(6, .6). `recipe` = fair.TERRAIN."""
    er = recipe["erosion"]
    H0 = thermal(H, er["thermal"][0], er["thermal"][1])
    Hb = H0
    H0 = hydraulic(H0, er["hydraulic"], rain_mask=rain_mask)
    H0 = Hb + blur(np.clip(H0 - Hb, -1.4, 1.4), 1.2)
    return thermal(H0, er["settle"][0], er["settle"][1])


def mould(F, H, ref, flat=6.0, ease=30.0):
    """Road-safe moulding: H = ref * (1 - W) + H * W, W = smoothstep((ed - flat) / ease): the reference level within `flat` m of the wall, hills growing in over the next `ease` m."""
    W = smoothstep((F.ed - flat) / ease)
    return ref * (1.0 - W) + H * W


# ---------------------------------------------------------------------------------------------- water
def ellipse_sd(x, y, cx, cy, rx, ry):
    """Signed distance (m, first order; < 0 inside) to the axis-aligned ellipse."""
    u, v = (np.asarray(x) - cx) / rx, (np.asarray(y) - cy) / ry
    r = np.hypot(u, v)
    g = np.hypot(u / rx, v / ry) / np.maximum(r, 1e-9)
    return (r - 1.0) / np.maximum(g, 1e-9)


def river_path(pts, step=0.5):
    """The river control points as a smooth polyline resampled every `step` m: (P (n, 2), arc (n,))."""
    P = np.array(catmull_open(pts, 8))
    seg = np.hypot(*np.diff(P, axis=0).T)
    arc = np.concatenate([[0.0], np.cumsum(seg)])
    t = np.arange(0.0, arc[-1], step)
    t = np.append(t, arc[-1])
    return np.stack([np.interp(t, arc, P[:, 0]), np.interp(t, arc, P[:, 1])], axis=1), t


def river_levels(F, H, P, arc, lake_level, margin=1.5, window=25.0, max_fall=0.04):
    """Water level along the river: the smoothed ground along the path minus `margin`, never rising downstream (running minimum), and no higher than a
    descent of `max_fall` m per m that reaches the lake level at the last point (so the river meets the lake without a step)."""
    h = F.sample(H, P[:, 0], P[:, 1])
    k = max(1, int(round(window / max(arc[1] - arc[0], 1e-6))))
    pad = np.pad(h, k, mode="edge")
    hs = np.convolve(pad, np.ones(2 * k + 1) / (2 * k + 1), mode="same")[k:-k]
    lv = np.minimum.accumulate(hs - margin)
    lv = np.minimum(lv, lake_level + max_fall * (arc[-1] - arc))
    return np.maximum(lv, lake_level)


def river_dist(P, X, Y, chunk=4000):
    """Distance from every (X, Y) to the polyline `P`, and the index of the nearest point."""
    fx, fy = np.asarray(X, dtype=float).ravel(), np.asarray(Y, dtype=float).ravel()
    d = np.empty(len(fx))
    k = np.empty(len(fx), dtype=np.int64)
    for a in range(0, len(fx), chunk):
        dx = fx[a:a + chunk, None] - P[None, :, 0]
        dy = fy[a:a + chunk, None] - P[None, :, 1]
        d2 = dx * dx + dy * dy
        j = np.argmin(d2, axis=1)
        k[a:a + chunk] = j
        d[a:a + chunk] = np.sqrt(d2[np.arange(len(j)), j])
    return d.reshape(np.shape(X)), k.reshape(np.shape(X))


def carve(F, H, recipe, landmarks):
    """The windmill mound, the lake basin and the river channel. `landmarks` = dict(windmill=(x, y), lake=dict(x, y, rx, ry, level, floor), river=[(x, y)...],
    river_hw, river_bed, river_bank). Returns (H, water): `water` is a list of dicts for the water mesh, the scatter masks and the bake:
      lake  : dict(kind="lake", level=float, sd=f(x, y) (m, < 0 inside), centre, rx, ry)
      river : dict(kind="river", level=f(x, y) (nearest path point), sd=f(x, y), polyline=(P (n, 2), level (n,), arc (n,)), hw, bed)
    Everything is cut after the moulding, so the road-safe flat verge is never touched by more than the river crossing."""
    H = H.copy()
    water = []
    X, Y = F.X, F.Y
    for name, h, r in recipe.get("mounds", []):                       # (name, height, radius): a soft dome under a landmark
        mx, my = landmarks[name]
        m = h * smoothstep(1.0 - np.hypot(X - mx, Y - my) / r) * smoothstep((F.ed - 3.0) / 6.0)
        H = H + m
    lk = landmarks["lake"]
    sd = ellipse_sd(X, Y, lk["x"], lk["y"], lk["rx"], lk["ry"])
    level, floor = lk["level"], lk["floor"]
    bed = np.maximum(floor, level + 0.28 * np.minimum(sd, 0.0))      # a beach that shelves 0.28 m per m down to the floor
    bank = level + 0.45 * np.maximum(sd, 0.0)                         # outside the shore the ground rises 0.45 m per m
    prof = np.where(sd < 0, bed, bank)
    lb = level + 0.12 + 0.30 * np.clip(sd, 0.0, 14.0) - 8.0 * (1.0 - smoothstep((14.0 - sd) / 8.0))   # ground beside the lake never sits below the water
    lb = np.where(sd >= 0, lb, -1e9)
    H = np.maximum(np.minimum(H, prof), lb)
    water.append(dict(kind="lake", level=float(level), sd=lambda x, y, lk=lk: ellipse_sd(x, y, lk["x"], lk["y"], lk["rx"], lk["ry"]),
                      centre=(lk["x"], lk["y"]), rx=lk["rx"], ry=lk["ry"], floor=float(floor)))
    P, arc = river_path(landmarks["river"])
    lv = river_levels(F, H, P, arc, level)
    hw, depth, bank_s = landmarks["river_hw"], landmarks["river_bed"], landmarks["river_bank"]
    x0, x1, y0, y1 = P[:, 0].min() - 60, P[:, 0].max() + 60, P[:, 1].min() - 60, P[:, 1].max() + 60
    j0, i0 = F.cell_of(x0, y0)
    j1, i1 = F.cell_of(x1, y1)
    sj, si = slice(j0, j1 + 1), slice(i0, i1 + 1)
    d, k = river_dist(P, X[sj, si], Y[sj, si])
    flat = max(0.0, hw - depth / bank_s)                               # the bed is flat out to here; the bank then climbs to the water edge at hw
    chan = lv[k] - depth + bank_s * np.maximum(d - flat, 0.0)
    H[sj, si] = np.minimum(H[sj, si], chan)
    water.append(dict(kind="river", polyline=(P, lv, arc), hw=float(hw), bed=float(depth),
                      sd=lambda x, y: river_dist(P, x, y)[0] - hw,
                      level=lambda x, y: lv[river_dist(P, x, y)[1]]))
    return H, water


def shore_fields(F, water):
    """F.shore (signed distance to the nearest water edge, < 0 in the water; 1e9 far from any) and F.wlevel (that water's level) on the grid."""
    shore = np.full_like(F.X, 1e9)
    wl = np.zeros_like(F.X)
    for w in water:
        if w["kind"] == "lake":
            sd, lv = w["sd"](F.X, F.Y), w["level"]
        else:
            P, lvl, _ = w["polyline"]
            d, k = river_dist(P, F.X, F.Y)
            sd, lv = d - w["hw"], lvl[k]
        use = sd < shore
        shore = np.where(use, sd, shore)
        wl = np.where(use, lv, wl)
    return shore, wl


def build(T, bbox, recipe, seed, landmarks, log=None):
    """The whole field: reference level -> hills -> erosion -> moulding -> mound, lake, river. Returns the Field (H, ref, convex, water, shore, wlevel)."""
    log = log or (lambda *a: None)
    t0 = time.time()
    F = Field(T, bbox, recipe.get("cell", 1.0))
    ref = road_reference(F, T)
    noise = Noise(seed)
    H0 = ref + hills(F, noise, recipe)
    t = time.time()
    slope0 = np.hypot(*np.gradient(blur(H0, 1.5), F.cell))
    H0 = erode(H0, recipe, smoothstep((F.ed - 8.0) / 20.0) * smoothstep((slope0 - 0.08) / 0.2))
    log("terrain: erosion %.1fs" % (time.time() - t))
    mo = recipe["mould"]
    H = mould(F, H0, ref, mo["flat"], mo["ease"])
    H, water = carve(F, H, recipe, landmarks)
    F.H, F.ref, F.water = H, ref, water
    F.shore, F.wlevel = shore_fields(F, water)
    F.convex = H - blur(H, 6.0)
    log("terrain: field %d x %d cells, height %.1f..%.1f m, %.1fs" % (F.nx, F.ny, H.min(), H.max(), time.time() - t0))
    return F


# ---------------------------------------------------------------------------------------------- debug map
def save_png(path, rgb):
    """Write an (h, w, 3) uint8 array as a PNG (no PIL)."""
    rgb = np.ascontiguousarray(np.asarray(rgb, dtype=np.uint8))
    h, w, _ = rgb.shape
    raw = b"".join(b"\x00" + rgb[y].tobytes() for y in range(h))

    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def hillshade_png(F, path, sun, extra=(), scale=1):
    """Debug map (north up, `scale` px per metre / 1): hillshade of F.H with steep faces in rock tones, water in blue, the road as red dots and `extra` points
    [(x, y, (r, g, b))] as small squares. `sun` = unit vector towards the sun (sim axes)."""
    H = F.H
    sl, gx, gy = F.slope(H)
    nz = 1.0 / np.sqrt(1 + gx * gx + gy * gy)
    ndl = np.clip(0.55 + 1.6 * (-gx * nz * sun[0] - gy * nz * sun[1] + nz * sun[2] - sun[2]), 0, 1)
    lo, hi = np.percentile(H, [1, 99])
    h = np.clip((H - lo) / (hi - lo), 0, 1)
    rgb = np.stack([0.25 + 0.5 * h, 0.35 + 0.5 * (1 - 0.4 * h), 0.25 + 0.2 * h], -1) * (0.35 + 0.75 * ndl[..., None])
    rock = smoothstep((sl - 0.5) / 0.5)[..., None]
    rgb = rgb * (1 - rock) + np.array([0.7, 0.55, 0.5]) * (0.4 + 0.6 * ndl[..., None]) * rock
    wet = (F.shore < 0)[..., None]
    rgb = np.where(wet, np.array([0.15, 0.5, 0.85]) * (0.7 + 0.3 * ndl[..., None]), rgb)
    img = rgb.copy()
    T = F.T
    for xx, yy in zip(T.x[::4], T.y[::4]):
        i, j = int((xx - F.x0) / F.cell), int((yy - F.y0) / F.cell)
        img[max(0, j - 2):j + 3, max(0, i - 2):i + 3] = (0.95, 0.1, 0.1)
    for (xx, yy, col) in extra:
        i, j = int((xx - F.x0) / F.cell), int((yy - F.y0) / F.cell)
        img[max(0, j - 2):j + 3, max(0, i - 2):i + 3] = col
    img = img[::-1]
    if scale != 1:
        img = img[::scale, ::scale] if scale > 1 else np.kron(img, np.ones((int(round(1 / scale)),) * 2 + (1,)))
    save_png(path, np.clip(img * 255, 0, 255))
