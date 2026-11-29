"""Flat colour of the crew pipeline (docs/32 §2-3, Ruling 2): palette regions are signed fields iso-cut on the reduced mesh, every face takes the label of
its centroid, and vertices are split along label boundaries so each vertex (and so each triangle) carries one colour, one `_KIT` and one `_REGION`.
Numpy only.

Order matters: cut after the decimate (before, the cut would be collapsed away). A region is `(swatch, shell_name, fn(P) -> signed distance, kit, region)`:
later regions of a shell paint over earlier ones; the shell's own swatch / kit / region is the base.
"""
import numpy as np

from crew import palette
from crew.sdfkit import vnormals


BISECT = 6


def iso_cut(V, T, fn):
    """Split every triangle that crosses fn = 0. The crossing on each edge is the linear zero refined by `BISECT` bisection steps on the true fn (error below 0.3 mm on a
    2 cm edge), so the cut follows the curve, not the edge midpoints. Sub-triangles are labelled by construction: the lone corner piece takes the side of its corner, the
    two pieces of the quad the opposite side. -> (V2, T2, inside, parent); triangles that do not cross keep their vertices' side."""
    V = np.asarray(V, dtype=float)
    T = np.asarray(T, dtype=np.int64)
    d = np.asarray(fn(V), dtype=float)
    s = d < 0
    cnt = s[T].sum(1)
    mixed = (cnt == 1) | (cnt == 2)
    keep = np.nonzero(~mixed)[0]
    mi = np.nonzero(mixed)[0]
    if not len(mi):
        return V, T, cnt == 3, np.arange(len(T))
    Tm = T[mi]
    lone_in = cnt[mi] == 1                                 # the odd vertex is the inside one
    sv = s[Tm]
    odd = np.where(lone_in[:, None], sv, ~sv).argmax(1)    # position (0..2) of the odd vertex
    r = np.arange(len(Tm))
    L = Tm[r, odd]
    A = Tm[r, (odd + 1) % 3]
    B = Tm[r, (odd + 2) % 3]
    # one new vertex per crossing edge, shared by both faces of the edge
    nv = len(V)
    e0 = np.concatenate([np.minimum(L, A), np.minimum(L, B)])
    e1 = np.concatenate([np.maximum(L, A), np.maximum(L, B)])
    key = e0 * nv + e1
    uk, inv = np.unique(key, return_inverse=True)
    a = uk // nv
    b = uk % nv
    t = d[a] / (d[a] - d[b])
    lo, hi = np.zeros(len(uk)), np.ones(len(uk))             # bisection on the segment a -> b; the sign at lo is the sign at a
    sa = s[a]
    for _ in range(BISECT):
        mid = 0.5 * (lo + hi)
        sm = np.asarray(fn(V[a] + mid[:, None] * (V[b] - V[a]))) < 0
        same = sm == sa
        lo = np.where(same, mid, lo)
        hi = np.where(same, hi, mid)
    t = 0.5 * (lo + hi)
    NV = V[a] + t[:, None] * (V[b] - V[a])
    pLA = nv + inv[:len(Tm)]
    pLB = nv + inv[len(Tm):]
    V2 = np.concatenate([V, NV])
    tri_lone = np.stack([L, pLA, pLB], 1)
    tri_q1 = np.stack([pLA, A, B], 1)
    tri_q2 = np.stack([pLA, B, pLB], 1)
    T2 = np.concatenate([T[keep], tri_lone, tri_q1, tri_q2])
    parent = np.concatenate([keep, mi, mi, mi])
    inside = np.concatenate([cnt[keep] == 3, lone_in, ~lone_in, ~lone_in])
    return V2, T2, inside, parent


def _solid(V, T, eps=1e-12):
    """Mask of the triangles that are not degenerate (repeated corner, or area below eps m^2: a cut through a vertex leaves slivers) nor a repeat of an earlier one."""
    if not len(T):
        return np.zeros(0, bool)
    P = V[T]
    a = 0.5 * np.linalg.norm(np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), axis=1)
    ok = (a > eps) & (T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])
    first = np.zeros(len(T), bool)                                           # and no second face on the same three vertices
    _, idx = np.unique(np.sort(T, axis=1), axis=0, return_index=True)
    first[idx] = True
    return ok & first


MIN_AREA = 150e-6        # m2: a paint island below this is relabelled to its main neighbour
THIN_AREA = 400e-6       # m2: ... and below this when it is thin
THIN_Q = 0.3             # isoperimetric quotient 4 pi A / P^2 under which an island is thin


def clean_islands(V, T, lab, scale=1.0):
    """Relabel every connected paint island (faces of one label joined across edges) to the label that shares the most boundary length with it when its area is
    under MIN_AREA x `scale` (a shell may ask for a bigger one: `shell["island"]`), or under THIN_AREA x `scale` and thin (4 pi A / P^2 < THIN_Q). Those are the dashes and stars a spot smaller than two edges leaves. -> new label array."""
    nf = len(T)
    if not nf:
        return lab
    P = V[T]
    area = 0.5 * np.linalg.norm(np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), axis=1)
    ea = np.concatenate([T[:, 0], T[:, 1], T[:, 2]])
    eb = np.concatenate([T[:, 1], T[:, 2], T[:, 0]])
    ef = np.concatenate([np.arange(nf)] * 3)
    lo, hi = np.minimum(ea, eb), np.maximum(ea, eb)
    key = lo * len(V) + hi
    order = np.argsort(key, kind="stable")
    ks, fs = key[order], ef[order]
    same = ks[:-1] == ks[1:]
    f1, f2 = fs[:-1][same], fs[1:][same]                      # the two faces of each interior edge
    elen = np.linalg.norm(V[hi[order]] - V[lo[order]], axis=1)[:-1][same]
    comp = np.arange(nf)
    joined = lab[f1] == lab[f2]
    a, b = f1[joined], f2[joined]
    for _ in range(4000):
        m = np.minimum(comp[a], comp[b])
        new = comp.copy()
        np.minimum.at(new, a, m)
        np.minimum.at(new, b, m)
        for _j in range(4):
            new = new[new]
        if (new == comp).all():
            break
        comp = new
    uc, ci = np.unique(comp, return_inverse=True)
    A = np.bincount(ci, weights=area)
    cut = ~joined                                             # edges between two labels
    Pm = np.bincount(ci[f1[cut]], weights=elen[cut], minlength=len(uc)) + np.bincount(ci[f2[cut]], weights=elen[cut], minlength=len(uc))
    q = 4 * np.pi * A / np.maximum(Pm, 1e-12) ** 2
    small = (A < MIN_AREA * scale) | ((A < THIN_AREA * scale) & (q < THIN_Q))
    out = lab.copy()
    for k in np.nonzero(small & (Pm > 0))[0]:
        e = cut & ((ci[f1] == k) | (ci[f2] == k))
        tally = {}
        for x, y, w in zip(f1[e], f2[e], elen[e]):
            o = y if ci[x] == k else x
            tally[lab[o]] = tally.get(lab[o], 0.0) + w
        out[ci == k] = max(tally, key=tally.get)
    return out


def paint_shell(V, T, base, regions, island=1.0):
    """One shell -> dict(V, T, N, col, kit, region) with split vertices. `base` = (swatch, kit, region), `regions` = [(swatch, kit, region, fn)] in paint
    order (the cast palette of the character is applied by the caller through `sw`: swatch -> linear rgb)."""
    V = np.asarray(V, dtype=float)
    T = np.asarray(T, dtype=np.int64)
    lab = np.full(len(T), -1, dtype=np.int64)
    for k, (sw, kit, reg, fn) in enumerate(regions):
        V, T, inside, parent = iso_cut(V, T, fn)
        lab = np.where(inside, k, lab[parent])
    keep = _solid(V, T)
    T, lab = T[keep], lab[keep]
    lab = clean_islands(V, T, lab, island)
    N = vnormals(V, T) if len(T) else np.zeros_like(V)
    return dict(V=V, T=T, N=N, label=lab)


def split_labels(P, labels, kit_of, region_of, rgb_of):
    """Split vertices along label boundaries. `P` = dict(V, T, N, label) from paint_shell; `kit_of`, `region_of`, `rgb_of` map label -> value.
    -> dict(V, T, N, col (n,3), kit (n,), region (n,))."""
    V, T, N, lab = P["V"], P["T"], P["N"], P["label"]
    ul = np.unique(lab)
    li = np.searchsorted(ul, lab)
    key = T * len(ul) + li[:, None]
    uk, inv = np.unique(key.ravel(), return_inverse=True)
    old = uk // len(ul)
    vl = ul[uk % len(ul)]
    return dict(V=V[old], T=inv.reshape(T.shape), N=N[old],
                col=np.array([rgb_of(int(l)) for l in vl]).reshape(-1, 3), kit=np.array([kit_of(int(l)) for l in vl], dtype=float),
                region=np.array([region_of(int(l)) for l in vl], dtype=float))


def paint(V, T, shell, regions, swatches):
    """Convenience: paint one shell. `swatches` = the character's CAST dict. Region labels are the indices into `regions`, -1 the shell's base."""
    P = paint_shell(V, T, (shell["swatch"], shell["kit"], shell["region"]), [(r[0], r[3], r[4], r[2]) for r in regions], shell.get("island", 1.0))
    sw = lambda l: palette.lin(swatches[shell["swatch"] if l < 0 else regions[l][0]])
    kit = lambda l: shell["kit"] if l < 0 else regions[l][3]
    reg = lambda l: shell["region"] if l < 0 else regions[l][4]
    return split_labels(P, P["label"], kit, reg, sw)
