"""Numpy SDF kit of the crew pipeline (docs/32 §3): primitives, smooth-union `Field`, surface nets, Taubin smoothing, value noise. No bpy.

Ported from the Riot spike (`hearth-art/spike-toon/riot/sdfkit.py`, whole). World space: z up, the character faces -y, +x = its left.
`extract` is the spike `forms.extract`; `sym="mesh"` mirrors the extracted mesh (V*[-1,1,1], faces reversed) instead of the field, so two legs
built as one half each never share a surface across the midline.
"""
import time

import numpy as np

def rot(rx=0, ry=0, rz=0):
    """local->world rotation (degrees), applied X then Y then Z"""
    a, b, c = np.radians([rx, ry, rz])
    Rx = np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
    Ry = np.array([[np.cos(b), 0, np.sin(b)], [0, 1, 0], [-np.sin(b), 0, np.cos(b)]])
    Rz = np.array([[np.cos(c), -np.sin(c), 0], [np.sin(c), np.cos(c), 0], [0, 0, 1]])
    return Rz @ Ry @ Rx

def smin(a, b, k):
    if k <= 0: return np.minimum(a, b)
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * 0.25

def smax(a, b, k): return -smin(-a, -b, k)

# ---- primitives: each returns (fn(P)->d, bbox(lo,hi))
def ell(c, r, R=None):
    c = np.array(c, float); r = np.array(r, float); R = np.eye(3) if R is None else R
    def f(P):
        q = (P - c) @ R
        k0 = np.linalg.norm(q / r, axis=1); k1 = np.linalg.norm(q / (r * r), axis=1)
        return np.where(k1 > 1e-9, k0 * (k0 - 1.0) / np.maximum(k1, 1e-9), -r.min())
    ext = np.abs(R) @ r
    return f, (c - ext, c + ext)

def cap(a, b, ra, rb=None, sc=(1, 1, 1), R=None):
    """round cone a->b; optional elliptical section via local scale sc in frame R (axis along local z of frame if R given else world)"""
    a = np.array(a, float); b = np.array(b, float); rb = ra if rb is None else rb
    ab = b - a; L2 = float(ab @ ab)
    sc = np.array(sc, float)
    def f(P):
        p = P - a
        t = np.clip((p @ ab) / L2, 0, 1)
        q = p - t[:, None] * ab
        if R is not None or not np.allclose(sc, 1):
            Rm = np.eye(3) if R is None else R
            q = (q @ Rm) / sc
            d = np.linalg.norm(q, axis=1) * max(sc)
        else:
            d = np.linalg.norm(q, axis=1)
        return d - (ra + (rb - ra) * t)
    m = max(ra, rb) * max(1.0, sc.max())
    return f, (np.minimum(a, b) - m, np.maximum(a, b) + m)

def box(c, h, R=None, rnd=0.0):
    c = np.array(c, float); h = np.array(h, float); R = np.eye(3) if R is None else R
    def f(P):
        q = np.abs((P - c) @ R) - (h - rnd)
        return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(axis=1), 0) - rnd
    ext = np.abs(R) @ h
    return f, (c - ext, c + ext)

def plane(n, d0):
    """half space: negative where n.p < d0 (inside is behind plane)"""
    n = np.array(n, float); n /= np.linalg.norm(n)
    return (lambda P: P @ n - d0), None

def poly_prism(poly, axis=1, y0=-9, y1=9):
    """2D polygon in (x,z) plane (world), extruded along y in [y0,y1]. Returns approx sdf."""
    poly = np.array(poly, float); n = len(poly)
    def f(P):
        x = P[:, 0]; z = P[:, 2]
        dmin = np.full(len(P), 1e9); inside = np.zeros(len(P), bool)
        for i in range(n):
            a = poly[i]; b = poly[(i + 1) % n]; e = b - a; w = np.stack([x - a[0], z - a[1]], 1)
            t = np.clip((w @ e) / (e @ e), 0, 1); d = np.linalg.norm(w - t[:, None] * e, axis=1)
            dmin = np.minimum(dmin, d)
            c1 = (a[1] <= z) != (b[1] <= z)
            xi = a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1] + 1e-12)
            inside ^= c1 & (x < xi)
        d2 = np.where(inside, -dmin, dmin)
        dy = np.maximum(P[:, 1] - y1, y0 - P[:, 1])
        return np.maximum(d2, dy)
    return f, None

def torus(c, nrm, R0, r0):
    c = np.array(c, float); nrm = np.array(nrm, float); nrm /= np.linalg.norm(nrm)
    def f(P):
        p = P - c; h = p @ nrm; q = p - h[:, None] * nrm
        return np.hypot(np.linalg.norm(q, axis=1) - R0, h) - r0
    return f, (c - R0 - r0, c + R0 + r0)

# ---- field composer
class Field:
    def __init__(self):
        self.ops = []   # (mode, fn, bbox, k)
    def add(self, prim, k=0.0): self.ops.append(("u", prim[0], prim[1], k)); return self
    def sub(self, prim, k=0.0): self.ops.append(("s", prim[0], prim[1], k)); return self
    def cut(self, prim, k=0.0): self.ops.append(("i", prim[0], prim[1], k)); return self   # intersect
    def eval_points(self, P):
        F = np.full(len(P), 1e3)
        for m, fn, bb, k in self.ops: F = self._comb(F, fn(P), m, k)
        return F
    @staticmethod
    def _comb(F, d, m, k):
        if m == "u": return smin(F, d, k)
        if m == "s": return smax(F, -d, k)
        return smax(F, d, k)
    def grid(self, lo, hi, h, sym=False):
        """sample on a regular grid; sym: x range [-xmax,xmax] computed on x>=0 and mirrored. Returns F, origin"""
        lo = np.array(lo, float); hi = np.array(hi, float)
        if sym:
            xm = max(abs(lo[0]), abs(hi[0])); nx = int(np.ceil(xm / h)) + 1
            x0 = 0.0
        else:
            nx = int(np.ceil((hi[0] - lo[0]) / h)) + 1; x0 = lo[0]
        ny = int(np.ceil((hi[1] - lo[1]) / h)) + 1; nz = int(np.ceil((hi[2] - lo[2]) / h)) + 1
        F = np.full((nx, ny, nz), 1e3, np.float32)
        org = np.array([x0, lo[1], lo[2]])
        for m, fn, bb, k in self.ops:
            if bb is None: sl = (slice(0, nx), slice(0, ny), slice(0, nz))
            else:
                pad = max(k, 0) * 1.0 + 2 * h
                blo = np.floor((bb[0] - pad - org) / h).astype(int); bhi = np.ceil((bb[1] + pad - org) / h).astype(int) + 1
                if sym:   # primitives are given for the x>=0 side but may straddle 0: allow
                    pass
                blo = np.maximum(blo, 0); bhi = np.minimum(bhi, [nx, ny, nz])
                if np.any(bhi <= blo): continue
                sl = tuple(slice(int(a), int(b)) for a, b in zip(blo, bhi))
            xs = org[0] + h * np.arange(sl[0].start, sl[0].stop); ys = org[1] + h * np.arange(sl[1].start, sl[1].stop); zs = org[2] + h * np.arange(sl[2].start, sl[2].stop)
            P = np.stack(np.meshgrid(xs, ys, zs, indexing="ij"), -1).reshape(-1, 3)
            sub = F[sl]
            d = fn(P).reshape(sub.shape)
            if m == "u" or m == "i" or bb is not None or m == "s":
                F[sl] = self._comb(sub, d, m, k)
        if sym:
            F = np.concatenate([F[:0:-1], F], 0); org = np.array([-(nx - 1) * h, lo[1], lo[2]])
        return F, org

def surface_nets(F, org, h):
    nx, ny, nz = F.shape
    S = F < 0
    c = np.zeros((nx - 1, ny - 1, nz - 1), np.int8)
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1): c += S[dx:nx - 1 + dx, dy:ny - 1 + dy, dz:nz - 1 + dz]
    mixed = (c > 0) & (c < 8)
    idx = np.argwhere(mixed); m = len(idx)
    vid = -np.ones(mixed.shape, np.int64); vid[mixed] = np.arange(m)
    acc = np.zeros((m, 3)); cnt = np.zeros(m)
    offs = [(a, b, cc) for a in (0, 1) for b in (0, 1) for cc in (0, 1)]
    for o1 in offs:
        for ax in range(3):
            if o1[ax] == 1: continue
            o2 = list(o1); o2[ax] = 1; o2 = tuple(o2)
            a = F[idx[:, 0] + o1[0], idx[:, 1] + o1[1], idx[:, 2] + o1[2]].astype(np.float64)
            b = F[idx[:, 0] + o2[0], idx[:, 1] + o2[1], idx[:, 2] + o2[2]].astype(np.float64)
            cr = (a < 0) != (b < 0)
            t = np.where(cr, a / np.where(cr, a - b, 1.0), 0)
            p = np.array(o1, float)[None, :] + t[:, None] * (np.array(o2, float) - np.array(o1, float))[None, :]
            acc += np.where(cr[:, None], p, 0); cnt += cr
    pos = org + (idx + acc / np.maximum(cnt, 1)[:, None]) * h
    faces = []
    for ax, perm in ((0, (0, 1, 2)), (1, (1, 2, 0)), (2, (2, 0, 1))):
        Sp = np.transpose(S, perm); Vp = np.transpose(vid, perm)
        na, nb, nc = Sp.shape
        e = Sp[:-1, 1:-1, 1:-1] != Sp[1:, 1:-1, 1:-1]
        ii, jj, kk = np.nonzero(e)
        jj = jj + 1; kk = kk + 1
        v00 = Vp[ii, jj - 1, kk - 1]; v10 = Vp[ii, jj, kk - 1]; v11 = Vp[ii, jj, kk]; v01 = Vp[ii, jj - 1, kk]
        inside = Sp[ii, jj, kk]
        q = np.stack([v00, v10, v11, v01], 1)
        q = np.where(inside[:, None], q, q[:, ::-1])
        faces.append(q)
    faces = np.concatenate(faces)
    faces = faces[(faces >= 0).all(1)]
    return pos.astype(np.float64), faces

def adjacency(nv, faces):
    f = faces; n = f.shape[1]
    a = np.concatenate([f[:, i] for i in range(n)]); b = np.concatenate([f[:, (i + 1) % n] for i in range(n)])
    return np.concatenate([a, b]), np.concatenate([b, a])

def smooth_taubin(V, faces, it=3, lam=0.5, mu=-0.53):
    a, b = adjacency(len(V), faces); deg = np.bincount(a, minlength=len(V)).astype(float)[:, None]
    for _ in range(it):
        for s in (lam, mu):
            avg = np.stack([np.bincount(a, weights=V[b, c], minlength=len(V)) for c in range(3)], 1) / np.maximum(deg, 1)
            V = V + s * (avg - V)
    return V

def vnormals(V, faces):
    N = np.zeros_like(V)
    p = V[faces]
    fn = np.cross(p[:, 2] - p[:, 0], p[:, 3 % faces.shape[1]] - p[:, 1]) if faces.shape[1] == 4 else np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    for i in range(faces.shape[1]): np.add.at(N, faces[:, i], fn)
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)

def prune_small(V, faces, min_frac=0.03):
    """drop tiny disconnected islands"""
    nv = len(V); a, b = adjacency(nv, faces)
    lab = np.arange(nv)
    for _ in range(400):
        new = lab.copy(); np.minimum.at(new, a, lab[b])
        for _j in range(6): new = new[new]
        if (new == lab).all(): break
        lab = new
    u, inv, cnt = np.unique(lab, return_inverse=True, return_counts=True)
    keep = cnt[inv] >= max(400, min_frac * cnt.max())
    remap = -np.ones(nv, np.int64); remap[keep] = np.arange(keep.sum())
    fk = keep[faces].all(1)
    return V[keep], remap[faces[fk]]

# ---- noise
def _hash(ix, iy, iz, seed):
    h = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791) ^ (seed * 2654435761)
    h = (h ^ (h >> 13)) * 1274126177
    h = h ^ (h >> 16)
    return (h & 0xFFFFFF).astype(np.float64) / float(0xFFFFFF)

def vnoise(P, freq, seed=0):
    q = P * freq; i = np.floor(q).astype(np.int64); f = q - i; f = f * f * (3 - 2 * f)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (f[:, 0] if dx else 1 - f[:, 0]) * (f[:, 1] if dy else 1 - f[:, 1]) * (f[:, 2] if dz else 1 - f[:, 2])
                out = out + w * _hash(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return out * 2 - 1

def fbm(P, freq, octs=3, seed=0):
    s = 0; a = 1.0; tot = 0
    for o in range(octs):
        s = s + a * vnoise(P, freq * (2 ** o), seed + o); tot += a; a *= 0.5
    return s / tot

def worley(P, freq, seed=0):
    """returns F1 distance (cell units) and random value of nearest cell point"""
    q = P * freq; i = np.floor(q).astype(np.int64)
    best = np.full(len(P), 9.0); val = np.zeros(len(P))
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                cx, cy, cz = i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz
                px = cx + _hash(cx, cy, cz, seed + 11); py = cy + _hash(cx, cy, cz, seed + 23); pz = cz + _hash(cx, cy, cz, seed + 37)
                d = np.sqrt((px - q[:, 0]) ** 2 + (py - q[:, 1]) ** 2 + (pz - q[:, 2]) ** 2)
                upd = d < best; best = np.where(upd, d, best); val = np.where(upd, _hash(cx, cy, cz, seed + 51), val)
    return best, val

def gauss(d, r): return np.exp(-(d / r) ** 2)

def seg_dist(P, a, b):
    a = np.array(a, float); b = np.array(b, float); ab = b - a
    t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(P - (a + t[:, None] * ab), axis=1), t

def poly_dist(P, pts):
    d = np.full(len(P), 1e9)
    for a, b in zip(pts[:-1], pts[1:]): d = np.minimum(d, seg_dist(P, a, b)[0])
    return d

# ---- extraction (spike forms.extract)
def extract(F, lo, hi, h, sym, smooth_it=3, name="", quiet=True):
    """Field -> (V, quads): grid, surface nets, drop tiny islands, Taubin. `sym`: False | True (field mirrored in x, x>=0 evaluated) | "mesh"
    (the field is one half; the extracted mesh is mirrored: V*[-1,1,1], face winding reversed, no shared vertices across x = 0)."""
    t = time.time()
    G, org = F.grid(lo, hi, h, sym=(sym is True))
    V, Q = surface_nets(G, org, h)
    V, Q = prune_small(V, Q)
    V = smooth_taubin(V, Q, it=smooth_it)
    if sym == "mesh":
        V = np.concatenate([V, V * np.array([-1.0, 1.0, 1.0])])
        Q = np.concatenate([Q, Q[:, ::-1] + (len(V) // 2)])
    if not quiet:
        print("  %-10s grid %s -> %d verts %d quads (%.1fs)" % (name, G.shape, len(V), len(Q), time.time() - t), flush=True)
    return V, Q
