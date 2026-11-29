"""Real-geometry details of the crew pipeline (docs/32 §3): small meshes (studs, spikes, chains, shades, teeth, rings, a toothpick, a cap) placed by
ray-marching the SDFs of the shells they sit on (`scutes`: a row of pyramids along a surface). Numpy only.

Ported from the Riot spike (`hearth-art/spike-toon/riot/details.py`): the mesh helpers `cone, boxm, tube, torus_m` and the ray marcher `march` / `grad` live
here; the placements moved into the recipes (`DETAILS`: functions `fn() -> [Detail]`, anchored on the recipe's `ANCHORS`). A Detail is
`dict(name, mesh=(V, T), swatch, kit, region, tags)`; `group` merges them into one shell per (swatch, kit, region, tags), rule "nearest" (or "head").
"""
import numpy as np


def cone(base, d, L, r, n=4, mat="metal", tilt=0.0):
    base = np.array(base, float); d = np.array(d, float); d /= np.linalg.norm(d)
    ref = np.array([1, 0, 0]) if abs(d[0]) < .9 else np.array([0, 1, 0]); a = np.cross(d, ref); a /= np.linalg.norm(a); b = np.cross(d, a)
    ang = np.arange(n) * 2 * np.pi / n + tilt
    ring = base + r * (np.cos(ang)[:, None] * a + np.sin(ang)[:, None] * b)
    V = np.vstack([ring, base + d * L, base - d * r * .5]); T = [(i, (i + 1) % n, n) for i in range(n)] + [((i + 1) % n, i, n + 1) for i in range(n)]
    return V, np.array(T)

def boxm(c, h, mat="metal"):
    c = np.array(c, float); h = np.array(h, float)
    s = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], float)
    V = c + s * h
    Q = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    T = []
    for q in Q: T += [(q[0], q[1], q[2]), (q[0], q[2], q[3])]
    return V, np.array(T)

def tube(path, r, n=5, link=0.0, period=.012):
    path = np.array(path, float); seg = np.linalg.norm(np.diff(path, axis=0), axis=1); s = np.concatenate([[0], np.cumsum(seg)])
    # resample to ~ 3 per link
    m = max(int(s[-1] / (period / 2)), 4); ss = np.linspace(0, s[-1], m)
    P = np.stack([np.interp(ss, s, path[:, c]) for c in range(3)], 1)
    tang = np.gradient(P, axis=0); tang /= np.linalg.norm(tang, axis=1, keepdims=True)
    V = []; T = []
    for i in range(m):
        t = tang[i]; ref = np.array([0, 1, 0]) if abs(t[1]) < .9 else np.array([1, 0, 0])
        a = np.cross(t, ref); a /= np.linalg.norm(a); b = np.cross(t, a)
        rr = r * (1 + link * np.cos(ss[i] * 2 * np.pi / period))
        ang = np.arange(n) * 2 * np.pi / n
        V.append(P[i] + rr * (np.cos(ang)[:, None] * a + np.sin(ang)[:, None] * b))
    V = np.vstack(V)
    for i in range(m - 1):
        for j in range(n):
            a0 = i * n + j; a1 = i * n + (j + 1) % n
            T += [(a0, a1, a1 + n), (a0, a1 + n, a0 + n)]
    return V, np.array(T)

def torus_m(c, axis, R, r, n=14, m=5):
    c = np.array(c, float); axis = np.array(axis, float); axis /= np.linalg.norm(axis)
    ref = np.array([1, 0, 0]) if abs(axis[0]) < .9 else np.array([0, 1, 0]); a = np.cross(axis, ref); a /= np.linalg.norm(a); b = np.cross(axis, a)
    V = []; T = []
    for i in range(n):
        u = 2 * np.pi * i / n; ctr = c + R * (np.cos(u) * a + np.sin(u) * b); rad = np.cos(u) * a + np.sin(u) * b
        for j in range(m):
            v = 2 * np.pi * j / m; V.append(ctr + r * (np.cos(v) * rad + np.sin(v) * axis))
    for i in range(n):
        for j in range(m):
            a0 = i * m + j; a1 = i * m + (j + 1) % m; b0 = ((i + 1) % n) * m + j; b1 = ((i + 1) % n) * m + (j + 1) % m
            T += [(a0, b0, b1), (a0, b1, a1)]
    return np.array(V), np.array(T)

def grad(F, p, e=.002):
    g = np.array([[F.eval_points(np.array([p + d * e]))[0] - F.eval_points(np.array([p - d * e]))[0]] for d in np.eye(3)]).ravel()
    return g / (np.linalg.norm(g) + 1e-12)

def march(F, o, d, tmax, n=400):
    """first point along o + t d where field goes from + to - ; returns point, outward normal"""
    o = np.array(o, float); d = np.array(d, float); d /= np.linalg.norm(d)
    ts = np.linspace(0, tmax, n); f = F.eval_points(o + ts[:, None] * d)
    idx = np.nonzero((f[:-1] > 0) & (f[1:] <= 0))[0]
    if not len(idx): return None, None
    i = idx[0]; lo, hi = ts[i], ts[i + 1]
    for _ in range(18):
        mid = .5 * (lo + hi)
        if F.eval_points(np.array([o + mid * d]))[0] > 0: lo = mid
        else: hi = mid
    p = o + lo * d
    return p, grad(F, p)

def detail(name, mesh, swatch, kit=0, region=13, tags=(), orient=True):
    """A Detail record. `orient`: flip the winding of a (nearly) closed mesh whose signed volume is negative, so normals point out."""
    V, T = np.asarray(mesh[0], float), np.asarray(mesh[1], int)
    if orient and len(T):
        P = V[T]
        if (P[:, 0] * np.cross(P[:, 1], P[:, 2])).sum() < 0:
            T = T[:, ::-1].copy()
    mesh = (V, T)
    return dict(name=name, mesh=mesh, swatch=swatch, kit=kit, region=region, tags=set(tags))


def group(details, node="body"):
    """Merge Details into shells, one per (swatch, kit, region, tags): rule "head" when tagged `head`, "nearest_v" when tagged `flex` (a cord that bends with the cloth: weights per vertex, no island average), else "nearest". Mesh shells are not reduced."""
    buckets = {}
    for d in details:
        key = (d["swatch"], d["kit"], d["region"], tuple(sorted(d["tags"])))
        buckets.setdefault(key, []).append(d)
    shells = []
    for (sw, kit, reg, tags), ds in sorted(buckets.items()):
        V, T, off = [], [], 0
        for d in ds:
            v, t = d["mesh"]
            V.append(np.asarray(v, float))
            T.append(np.asarray(t, int) + off)
            off += len(v)
        shells.append(dict(name="det_%s_%d_%d" % (sw, kit, reg), node=node, field=None, mesh=(np.concatenate(V), np.concatenate(T)), sym=False, swatch=sw, kit=kit,
                           region=reg, rule="head" if "head" in tags else ("nearest_v" if "flex" in tags else "nearest"), bones=None, tags=set(tags) | {"detail"}, target_tris=None, voxel=None, protect=False))
    return shells


def scutes(F, origins, ray, tmax, L, r, n=4, sink=0.004, lean=0.0):
    """A row of small pyramids standing on the surface of the Field `F` (Snaps' tail, a croc's back): one per origin, found by marching from `origin` along `ray`
    (no hit: skipped). `L`, `r`: length and base radius, one value or one per origin (a row that tapers). `lean` tilts each pyramid toward +y (backward along the
    tail). -> (V, T), empty arrays when nothing was hit."""
    org = np.asarray(origins, float)
    Ls = np.broadcast_to(np.asarray(L, float), (len(org),))
    rs = np.broadcast_to(np.asarray(r, float), (len(org),))
    Vs, Ts, off = [], [], 0
    for o, l, rr in zip(org, Ls, rs):
        p, nn = march(F, o, ray, tmax)
        if p is None:
            continue
        V, T = cone(p - nn * sink, nn + np.array([0.0, lean, 0.0]), float(l), float(rr), n)
        Vs.append(V)
        Ts.append(T + off)
        off += len(V)
    if not Vs:
        return np.zeros((0, 3)), np.zeros((0, 3), dtype=np.int64)
    return np.concatenate(Vs), np.concatenate(Ts)
