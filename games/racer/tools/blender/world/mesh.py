"""Terrain meshing for the Hilltop Fair world (docs/31 §4, numpy only): the adaptive restricted quadtree over the height field (`quadtree`, `triangulate`,
`build_terrain_mesh`: cells of 2 m near the road up to 32 m far away, hanging nodes fanned from the cell centre so there are no cracks), the cull of the
triangles lying wholly under the asphalt (`cull_under_road`) and the split into render tiles (`split_tiles`).

Ported from the look-lab spike (`hearth-art/spike-toon/terrain/terrain_gen.py` `quadtree_leaves` / `triangulate` / `build_mesh`). `split_tiles` cuts a triangle
soup into `TILE`-metre tiles by triangle centroid, with the tiles nobody drives past merged into one far mesh.
"""
import math

import numpy as np

from .common import road_frame


def block_err(H, B):
    """Max |H - bilinear(corners)| over each B x B cell block of the 1 m grid (corners taken from H itself)."""
    nby, nbx = (H.shape[0] - 1) // B, (H.shape[1] - 1) // B
    c00 = H[0:nby * B:B, 0:nbx * B:B]
    c10 = H[0:nby * B:B, B:nbx * B + 1:B]
    c01 = H[B:nby * B + 1:B, 0:nbx * B:B]
    c11 = H[B:nby * B + 1:B, B:nbx * B + 1:B]
    err = np.zeros((nby, nbx))
    for b in range(B + 1):
        for a in range(B + 1):
            if a in (0, B) and b in (0, B):
                continue
            v = H[b:nby * B + b:B, a:nbx * B + a:B]
            u, w = a / B, b / B
            bil = c00 * (1 - u) * (1 - w) + c10 * u * (1 - w) + c01 * (1 - u) * w + c11 * u * w
            err = np.maximum(err, np.abs(v - bil))
    return err


def block_reduce(A, B, fn):
    nby, nbx = (A.shape[0] - 1) // B, (A.shape[1] - 1) // B
    return fn(A[:nby * B, :nbx * B].reshape(nby, B, nbx, B), axis=(1, 3))


def quadtree(F, H, thr, imp, near=11.0):
    """Leaf sizes S[j, i] (in 2 m min-cells: 1 = 2 m ... 16 = 32 m) covering each min-cell of the 1 m grid. A block splits when its interpolation error exceeds
    `thr` x its mean importance `imp` (>= 1 loosens the tolerance), and always while any of it is within `near` m of the wall (so the cells beside the road are
    <= 2 m and the ground cannot cut through the road ribbon). Then 2:1 balanced."""
    ncy, ncx = (H.shape[0] - 1) // 2, (H.shape[1] - 1) // 2
    S = np.full((ncy, ncx), 16, dtype=np.int32)
    for B in (32, 16, 8, 4):
        k = B // 2
        err = block_err(H, B)
        ed_min = block_reduce(F.ed, B, np.min)
        imp_b = block_reduce(imp, B, np.mean)
        need = (err > thr * imp_b) | (ed_min < near)
        origin = S[::k, ::k][:err.shape[0], :err.shape[1]]
        do = need & (origin == k)
        if do.any():
            mask = np.repeat(np.repeat(do, k, axis=0), k, axis=1)
            S[:mask.shape[0], :mask.shape[1]][mask] = k // 2
    changed = True
    while changed:                                                        # 2:1 balance
        changed = False
        P = np.pad(S, 1, constant_values=64)
        nb = np.minimum.reduce([P[:-2, 1:-1], P[2:, 1:-1], P[1:-1, :-2], P[1:-1, 2:]])
        for k in (16, 8, 4):
            cond = (S == k) & (nb < k // 2)
            if cond.any():
                blk = cond.reshape(ncy // k, k, ncx // k, k).any(axis=(1, 3))
                mask = np.repeat(np.repeat(blk, k, axis=0), k, axis=1) & (S == k)
                S[mask] = k // 2
                changed = True
    return S


def triangulate(F, H, S):
    """Restricted-quadtree triangulation: a leaf with no finer neighbour is two triangles (cut along the diagonal that follows the surface), a leaf next to finer
    ones is a fan from its centre over the hanging nodes. Returns (Vg (n, 3): grid i, j, H; Tri (m, 3) int), triangles counter-clockwise seen from above."""
    ncy, ncx = S.shape
    vid, V, tris = {}, [], []

    def vert(i, j):
        r = vid.get((i, j))
        if r is None:
            r = len(V)
            vid[(i, j)] = r
            V.append((i, j, H[j, i]))
        return r

    for k in (16, 8, 4, 2, 1):
        def finer(cj, ci):
            return 0 <= cj < ncy and 0 <= ci < ncx and S[cj, ci] < k
        js, is_ = np.nonzero(S[::k, ::k] == k)
        for bj, bi in zip(js.tolist(), is_.tolist()):
            cj, ci = bj * k, bi * k                                       # min-cell origin of the leaf
            i0, j0, m = ci * 2, cj * 2, k * 2
            poly = [(i0, j0)]
            if finer(cj - 1, ci):
                poly.append((i0 + m // 2, j0))
            poly.append((i0 + m, j0))
            if finer(cj, ci + k):
                poly.append((i0 + m, j0 + m // 2))
            poly.append((i0 + m, j0 + m))
            if finer(cj + k, ci):
                poly.append((i0 + m // 2, j0 + m))
            poly.append((i0, j0 + m))
            if finer(cj, ci - 1):
                poly.append((i0, j0 + m // 2))
            if len(poly) == 4:
                a, b, c, d = (vert(*p) for p in poly)
                zm = H[j0 + m // 2, i0 + m // 2]
                if abs(zm - (V[a][2] + V[c][2]) / 2) <= abs(zm - (V[b][2] + V[d][2]) / 2):
                    tris += [(a, b, c), (a, c, d)]
                else:
                    tris += [(a, b, d), (b, c, d)]
            else:
                cvx = vert(i0 + m // 2, j0 + m // 2)
                ids = [vert(*p) for p in poly]
                for q in range(len(ids)):
                    tris.append((cvx, ids[q], ids[(q + 1) % len(ids)]))
    return np.array(V, dtype=float), np.array(tris, dtype=np.int64)


def build_terrain_mesh(F, hfn, target_tris, log=None):
    """Bisect the error threshold so the adaptive mesh lands just under `target_tris` (within 4 %), then set every vertex height to `hfn(x, y)` (track_gen's
    `c.gnd.h`: the road plane beside the road easing into the field). The far ground tolerates more error (importance grows with the distance from the wall).
    Returns (V (n, 3) world, Tri (m, 3) int)."""
    log = log or (lambda *a: None)
    H = F.H
    imp = 1.0 + np.clip((F.ed - 15.0) / 55.0, 0, 3.0) ** 1.2 * 1.6
    lo, hi, best = 0.01, 3.0, None
    for _ in range(12):
        thr = math.sqrt(lo * hi)
        S = quadtree(F, H, thr, imp)
        Vg, Tri = triangulate(F, H, S)
        nt = len(Tri)
        log("  quadtree thr %.3f -> %d tris" % (thr, nt))
        if nt <= target_tris and (best is None or nt > len(best[1])):
            best = (Vg, Tri, thr)
        if target_tris * 0.96 <= nt <= target_tris:
            break
        if nt > target_tris:
            lo = thr
        else:
            hi = thr
    if best is None:
        raise RuntimeError("terrain mesh: no error threshold gives <= %d triangles" % target_tris)
    Vg, Tri, thr = best
    x, y = F.x0 + Vg[:, 0] * F.cell, F.y0 + Vg[:, 1] * F.cell
    z = np.array([hfn(float(a), float(b)) for a, b in zip(x, y)])
    return np.stack([x, y, z], axis=1), Tri


def cull_under_road(V, Tri, T):
    """Drop the triangles wholly under the asphalt (|lateral| < half width - 1 m at all three vertices): nobody sees them. Returns the kept triangles. Under a bridge deck
    (T.bridges, 1.5 m of guard each end) the ground is kept: it is the river bed seen from the banks, and a hole there would show the sky through the water."""
    V, Tri = np.asarray(V, dtype=float), np.asarray(Tri, dtype=int)
    idx, _, lat, _ = road_frame(T, V[:, 0], V[:, 1])
    under = np.abs(lat) < T.hw[idx] - 1.0
    for (a, b, _) in getattr(T, "bridges", []) or []:
        under &= ~((T.s[idx] >= a - 1.5) & (T.s[idx] <= b + 1.5))
    return Tri[~under[Tri].all(axis=1)]


def split_tiles(V, Tri, tile, origin, is_far, index=False):
    """{(i, j): (V, Tri)} by triangle centroid, tile (i, j) = floor((centroid - origin) / tile); every tile for which `is_far(i, j)` is true goes into
    the single entry "far" instead. Each part has its own compact vertex array (shared vertices stay shared inside a part, tile edges are duplicated).
    With `index=True` each entry is (V, Tri, used): `used` = the rows of the input V the part's vertices came from (to carry per-vertex data across)."""
    V, Tri = np.asarray(V, dtype=float), np.asarray(Tri, dtype=int)
    cen = V[Tri].mean(axis=1)
    ti = np.floor((cen[:, 0] - origin[0]) / tile).astype(int)
    tj = np.floor((cen[:, 1] - origin[1]) / tile).astype(int)
    groups = {}
    for k in range(len(Tri)):
        key = (int(ti[k]), int(tj[k]))
        groups.setdefault("far" if is_far(*key) else key, []).append(k)
    out = {}
    for key, ks in groups.items():
        T = Tri[ks]
        used, inv = np.unique(T.ravel(), return_inverse=True)
        out[key] = (V[used], inv.reshape(-1, 3)) + ((used,) if index else ())
    return out


def height_sampler(F, V, Tri, cell=1.0):
    """`ground(xs, ys)` -> z: the height of the triangle soup (V (n, 3), Tri (m, 3)) at any point, NaN where no triangle covers it. Exact: the ground the props stand on is
    the rendered surface, not the field it was cut from. A 1 m grid lists the triangles whose bounding box touches each cell (CSR by cell key); a query tests the
    barycentric coordinates of the candidates of its cell."""
    V, Tri = np.asarray(V, dtype=float), np.asarray(Tri, dtype=np.int64)
    P = V[Tri]
    x0, y0 = F.x0, F.y0
    nx = int(math.ceil((F.x1 - F.x0) / cell)) + 2
    ny = int(math.ceil((F.y1 - F.y0) / cell)) + 2
    i0 = np.clip(np.floor((P[..., 0].min(axis=1) - x0) / cell).astype(np.int64), 0, nx - 1)
    i1 = np.clip(np.floor((P[..., 0].max(axis=1) - x0) / cell).astype(np.int64), 0, nx - 1)
    j0 = np.clip(np.floor((P[..., 1].min(axis=1) - y0) / cell).astype(np.int64), 0, ny - 1)
    j1 = np.clip(np.floor((P[..., 1].max(axis=1) - y0) / cell).astype(np.int64), 0, ny - 1)
    wi, wj = i1 - i0 + 1, j1 - j0 + 1
    cnt = wi * wj
    tri_rep = np.repeat(np.arange(len(Tri)), cnt)
    within = np.arange(int(cnt.sum())) - np.repeat(np.cumsum(cnt) - cnt, cnt)
    ci = i0[tri_rep] + within % wi[tri_rep]
    cj = j0[tri_rep] + within // wi[tri_rep]
    keys = cj * nx + ci
    order = np.argsort(keys, kind="stable")
    keys_s, tri_s = keys[order], tri_rep[order]
    d = (P[:, 1, 1] - P[:, 2, 1]) * (P[:, 0, 0] - P[:, 2, 0]) + (P[:, 2, 0] - P[:, 1, 0]) * (P[:, 0, 1] - P[:, 2, 1])
    d = np.where(np.abs(d) < 1e-12, 1e-12, d)

    def ground(xs, ys):
        xs, ys = np.asarray(xs, dtype=float), np.asarray(ys, dtype=float)
        sh = xs.shape
        xs, ys = xs.ravel(), ys.ravel()
        ci = np.floor((xs - x0) / cell).astype(np.int64)
        cj = np.floor((ys - y0) / cell).astype(np.int64)
        inside = (ci >= 0) & (ci < nx) & (cj >= 0) & (cj < ny)
        k = np.where(inside, cj * nx + ci, -1)
        lo, hi = np.searchsorted(keys_s, k, "left"), np.searchsorted(keys_s, k, "right")
        out = np.full(len(xs), np.nan)
        done = np.zeros(len(xs), dtype=bool)
        for t in range(int((hi - lo).max()) if len(xs) else 0):
            act = (~done) & (lo + t < hi)
            if not act.any():
                break
            q = np.nonzero(act)[0]
            tid = tri_s[lo[q] + t]
            Pt = P[tid]
            u = ((Pt[:, 1, 1] - Pt[:, 2, 1]) * (xs[q] - Pt[:, 2, 0]) + (Pt[:, 2, 0] - Pt[:, 1, 0]) * (ys[q] - Pt[:, 2, 1])) / d[tid]
            v = ((Pt[:, 2, 1] - Pt[:, 0, 1]) * (xs[q] - Pt[:, 2, 0]) + (Pt[:, 0, 0] - Pt[:, 2, 0]) * (ys[q] - Pt[:, 2, 1])) / d[tid]
            w = 1.0 - u - v
            hit = (u >= -1e-7) & (v >= -1e-7) & (w >= -1e-7)
            z = u * Pt[:, 0, 2] + v * Pt[:, 1, 2] + w * Pt[:, 2, 2]
            out[q[hit]] = z[hit]
            done[q[hit]] = True
        return out.reshape(sh)
    return ground
