"""Quad cages for the crew v2 (docs/36 §2): rings of points placed by hand, bridged into quads, then Catmull-Clark subdivision. Numpy only.

Every cage face carries one integer label (its colour piece), and subdivision keeps it, so a colour border is always an edge loop of the mesh and never crosses a
triangle. Pieces are closed solids; `Cage.solid` turns them outward by signed volume. World space: z up, the character faces -y, +x = its left.
"""
import numpy as np

V3 = lambda *a: np.array(a, float)


def unit(v):
    v = np.asarray(v, float)
    return v / max(float(np.linalg.norm(v)), 1e-12)


def frame(d, up=(0, 0, 1)):
    """Right-handed axes (u, v, d): v is `up` made square to d."""
    d = unit(d)
    v = np.asarray(up, float) - (np.asarray(up, float) @ d) * d
    if np.linalg.norm(v) < 1e-6:
        v = V3(0, 1, 0) - (V3(0, 1, 0) @ d) * d
    v = unit(v)
    return np.cross(v, d), v, d


def swell(k, lv=1):
    """Catmull-Clark pulls a k-gon inside its corners; a ring multiplied by this ends on the radius that was asked for. `lv` 0: the cage is used as it is."""
    return 3.0 / (2.0 + np.cos(2 * np.pi / k)) if lv else 1.0


def ring(k, c, u, v, ru, rv, e=2.0, rv2=None, turn=0.0, lv=1):
    """k points of a superellipse round `c`: `ru` along u, `rv` along +v and `rv2` along -v (default the same), exponent e (2 round, 4 boxy). Point 0 is on +u, going to +v.
    `lv` everywhere in this file: the subdivision the shape is meant for (0 or 1)."""
    t = 2 * np.pi * np.arange(k) / k + turn
    cs, sn = np.cos(t), np.sin(t)
    a = np.sign(cs) * np.abs(cs) ** (2 / e)
    b = np.sign(sn) * np.abs(sn) ** (2 / e)
    s = swell(k, lv)
    r2 = rv if rv2 is None else rv2
    return np.asarray(c, float) + s * (a[:, None] * ru * np.asarray(u, float) + (b * np.where(b >= 0, rv, r2))[:, None] * np.asarray(v, float))


class Cage:
    """Vertices, faces (index lists), a label per face, and sharp edges {(a, b): levels}."""

    def __init__(self):
        self.V, self.F, self.L, self.S = [], [], [], {}

    def add(self, P):
        i = len(self.V)
        self.V += [np.asarray(p, float) for p in P]
        return list(range(i, i + len(P)))

    def face(self, idx, label):
        self.F.append([int(i) for i in idx])
        self.L.append(int(label))

    def bridge(self, a, b, label, closed=True):
        """Quads between two rings of the same length. `label` is an int or label(column)."""
        n = len(a)
        for j in range(n if closed else n - 1):
            j2 = (j + 1) % n
            self.face([a[j], a[j2], b[j2], b[j]], label(j) if callable(label) else label)

    def loft(self, rings, label=0, caps=(0, 0), closed=True):
        """Bridge a list of rings. `label` is an int or label(row, column); `caps` the labels of the end faces (None = open). -> index rings"""
        R = [self.add(r) for r in rings]
        for i in range(len(R) - 1):
            self.bridge(R[i], R[i + 1], (lambda j, i=i: label(i, j)) if callable(label) else label, closed)
        if caps[0] is not None:
            self.face(R[0][::-1], caps[0])
        if caps[1] is not None:
            self.face(R[-1], caps[1])
        return R

    def sharp(self, idx, levels=9, closed=True):
        n = len(idx)
        for j in range(n if closed else n - 1):
            a, b = idx[j], idx[(j + 1) % n]
            self.S[(min(a, b), max(a, b))] = levels

    def solid(self, levels=1, mirror=False):
        """-> dict(V, T, label): subdivided, outward, triangulated. `mirror` adds the x-mirrored copy as its own piece."""
        V, F, L = np.array(self.V), [list(f) for f in self.F], np.array(self.L)
        S = dict(self.S)
        for _ in range(levels):
            V, F, L, S = catmull(V, F, L, S)
        T, tl = triangles(V, F, L)
        if volume(V, T) < 0:
            T = T[:, ::-1]
        if mirror:
            n = len(V)
            V = np.concatenate([V, V * V3(-1, 1, 1)])
            T = np.concatenate([T, T[:, ::-1] + n])
            tl = np.concatenate([tl, tl])
        return dict(V=V, T=T, label=tl)


def catmull(V, F, L, S):
    """One Catmull-Clark step on mixed faces; open edges and the edges in S are creases."""
    nv = len(V)
    size = np.array([len(f) for f in F])
    fi = np.repeat(np.arange(len(F)), size)
    a = np.concatenate([np.array(f) for f in F])
    b = np.concatenate([np.roll(f, -1) for f in F])
    fp = np.zeros((len(F), 3))
    np.add.at(fp, fi, V[a])
    fp /= size[:, None]
    lo, hi = np.minimum(a, b), np.maximum(a, b)
    key, ei = np.unique(lo * nv + hi, return_inverse=True)
    e0, e1 = key // nv, key % nv
    cnt = np.bincount(ei)
    assert cnt.max() <= 2, "cage edge with %d faces" % cnt.max()
    mid = 0.5 * (V[e0] + V[e1])
    fs = np.zeros((len(key), 3))
    np.add.at(fs, ei, fp[fi])
    sh = np.array([S.get((int(x), int(y)), 0) for x, y in zip(e0, e1)])
    crease = (cnt == 1) | (sh > 0)
    ep = np.where(crease[:, None], mid, (V[e0] + V[e1] + fs) / 4)
    n = np.bincount(a, minlength=nv).astype(float)
    Fm = np.zeros((nv, 3))
    np.add.at(Fm, a, fp[fi])
    Fm /= np.maximum(n, 1)[:, None]
    ne = np.bincount(np.concatenate([e0, e1]), minlength=nv).astype(float)
    Rm = np.zeros((nv, 3))
    np.add.at(Rm, e0, mid)
    np.add.at(Rm, e1, mid)
    Rm /= np.maximum(ne, 1)[:, None]
    nn = np.maximum(n, 1)[:, None]
    vp = (Fm + 2 * Rm + (nn - 3) * V) / nn
    cn = np.bincount(np.concatenate([e0[crease], e1[crease]]), minlength=nv)
    cs = np.zeros((nv, 3))
    np.add.at(cs, e0[crease], V[e1[crease]])
    np.add.at(cs, e1[crease], V[e0[crease]])
    vp = np.where((cn == 2)[:, None], (6 * V + cs) / 8, vp)
    vp = np.where((cn > 2)[:, None], V, vp)
    NV = np.concatenate([vp, ep, fp])
    start = np.concatenate([[0], np.cumsum(size)])
    NF = []
    for f in range(len(F)):
        s, m = start[f], size[f]
        for i in range(m):
            NF.append([int(a[s + i]), nv + int(ei[s + i]), nv + len(key) + f, nv + int(ei[s + (i - 1) % m])])
    NS = {}
    for e in np.nonzero(sh > 1)[0]:
        for v in (int(e0[e]), int(e1[e])):
            NS[(v, nv + int(e))] = int(sh[e]) - 1
    return NV, NF, np.repeat(L, size), NS


def triangles(V, F, L):
    """Quads split along the shorter diagonal, larger faces fanned from their centre-most corner order."""
    T, tl = [], []
    for f, l in zip(F, L):
        if len(f) == 4:
            a, b, c, d = f
            if np.linalg.norm(V[a] - V[c]) <= np.linalg.norm(V[b] - V[d]) + 1e-9:
                T += [[a, b, c], [a, c, d]]
            else:
                T += [[a, b, d], [b, c, d]]
            tl += [l, l]
        else:
            for i in range(1, len(f) - 1):
                T.append([f[0], f[i], f[i + 1]])
                tl.append(l)
    return np.array(T, np.int64), np.array(tl, np.int64)


def volume(V, T):
    """Signed volume about the piece's own middle, so an open shell (a garment front) still tells its outside."""
    P = V[T] - V.mean(0)
    return float(np.einsum("ij,ij->i", P[:, 0], np.cross(P[:, 1], P[:, 2])).sum() / 6)


# ---------------------------------------------------------------- ready shapes (each returns a Cage)
def tube(path, radii, k=8, label=0, up=(0, 0, 1), flat=1.0, caps=(0, 0), e=2.0, lv=1):
    """A tube along a polyline. `radii` per point; `flat` scales the radius along the `up` side; `label` int or label(row, column)."""
    P = [np.asarray(p, float) for p in path]
    c = Cage()
    R = []
    for i, p in enumerate(P):
        d = unit(P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)])
        u, v, _ = frame(d, up)
        R.append(ring(k, p, u, v, radii[i], radii[i] * flat, e, lv=lv))
    c.loft(R, label, caps)
    return c


def capsule(a, b, ra, rb, k=8, label=0, mid=1, up=(0, 0, 1), flat=1.0, tip=0.72, lv=1):
    """A round-ended limb from a to b with `mid` rings between; the ends sit `tip` radii past a and b."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = unit(b - a)
    pts = [a - d * ra * tip, a - d * ra * 0.35] + [a + (b - a) * t for t in np.linspace(0, 1, mid + 2)] + [b + d * rb * 0.35, b + d * rb * tip]
    rad = [ra * 0.55, ra * 0.92] + [ra + (rb - ra) * t for t in np.linspace(0, 1, mid + 2)] + [rb * 0.92, rb * 0.55]
    return tube(pts, rad, k, label, up, flat, (label, label) if not callable(label) else (0, 0), lv=lv)


def ball(c0, r, axis=(0, 0, 1), k=10, rows=5, label=0, up=(0, 0, 1), scale=(1, 1, 1), lv=1):
    """A sphere (or ellipsoid: `scale` in the u, v, axis frame) with its poles on `axis`. label(row, column): row 0 is the cap at +axis."""
    u, v, d = frame(axis, up)
    lab = label if callable(label) else (lambda i, j: label)
    c = Cage()
    R = []
    for i in range(1, rows):
        th = np.pi * i / rows
        s = np.sin(th) * r
        t = 2 * np.pi * np.arange(k) / k
        R.append(np.asarray(c0, float) + swell(k, lv) * (np.cos(t)[:, None] * s * scale[0] * u + np.sin(t)[:, None] * s * scale[1] * v) + np.cos(th) * r * (1.04 if lv else 1.0) * scale[2] * d)
    c.loft(R, lambda i, j: lab(i + 1, j), (lab(0, 0), lab(rows, 0)))
    return c


def spike(base, tip, r, k=6, label=0, up=(0, 0, 1), flat=1.0, bend=(0, 0, 0)):
    """A smooth cone (tooth, claw): base ring, a waist, a point. Meant for solid(0)."""
    base, tip = np.asarray(base, float), np.asarray(tip, float)
    u, v, _ = frame(tip - base, up)
    c = Cage()
    t = 2 * np.pi * np.arange(k) / k
    R = []
    for s, w in ((0, 1.0), (0.45, 0.72), (0.8, 0.34)):
        R.append(base + (tip - base) * s + np.asarray(bend, float) * s * (1 - s) * 4 + r * w * (np.cos(t)[:, None] * u + np.sin(t)[:, None] * flat * v))
    I = c.loft(R, label, (label, None))
    p = c.add([tip])[0]
    for j in range(k):
        c.face([I[-1][j], I[-1][(j + 1) % k], p], label)
    return c
