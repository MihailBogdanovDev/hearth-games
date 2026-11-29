"""Surface -> game mesh, per shell (docs/32 §3). Needs bpy. Quads from the surface nets become triangles; a Remesh VOXEL pass at
`voxel = sqrt(area / (over * target / 2))` evens the topology, then a Decimate (collapse) down to the shell's triangle target, with a protect vertex group
(the rig joints and the recipe's ANCHORS["protect"] points: eyes, ear rims, knees) so those stay denser. Everything runs on evaluated copies: `modifier_apply` needs a UI context that `-b` does not have.
QuadriFlow is dropped (it fails by design on these shapes).

The surface nets are not manifold everywhere (thin spots: the head, the hands, the boots, the collar and the mane have non-manifold edges), and the voxel
remesh of such a mesh loses most of its area (Riot's head came back with 840 of 9,250 triangles). A remesh that does not land within [0.7, 1.6] x
the wanted triangle count, or whose bounding box shrinks by more than 5 % on any axis, is discarded and the shell is decimated straight from the surface (the spike's own path).
"""
import bmesh
import bpy
import numpy as np

FACTOR = 6.0
OVER = 2.5


def to_tris(F):
    F = np.asarray(F, dtype=np.int64)
    if F.shape[1] == 3:
        return F
    return np.concatenate([F[:, [0, 1, 2]], F[:, [0, 2, 3]]])


def area(V, T):
    P = V[T]
    return 0.5 * float(np.linalg.norm(np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), axis=1).sum())


def _obj(name, V, T):
    me = bpy.data.meshes.new(name)
    me.from_pydata(np.asarray(V, float).tolist(), [], np.asarray(T).tolist())
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _drop(ob):
    me = ob.data
    bpy.data.objects.remove(ob)
    if me.users == 0:
        bpy.data.meshes.remove(me)


def _evaluated(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    return bpy.data.meshes.new_from_object(ob.evaluated_get(dg))


def _arrays(me):
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.verts.ensure_lookup_table()
    V = np.array([v.co[:] for v in bm.verts], dtype=float).reshape(-1, 3)
    T = np.array([[v.index for v in f.verts] for f in bm.faces], dtype=np.int64).reshape(-1, 3)
    bm.free()
    return V, T


def remesh(V, T, voxel, name="shell"):
    """Voxel remesh on an evaluated copy -> (V2, T2) triangles."""
    ob = _obj(name, V, T)
    try:
        mod = ob.modifiers.new("remesh", "REMESH")
        mod.mode = "VOXEL"
        mod.voxel_size = float(voxel)
        mod.adaptivity = 0.0
        me = _evaluated(ob)
        out = _arrays(me)
        bpy.data.meshes.remove(me)
        return out
    finally:
        _drop(ob)


def decimate(V, T, target, protect=None, sym=False, radius=0.06, name="shell"):
    """Collapse decimate to `target` triangles; `protect` points keep a higher density (weight falls off over `radius`)."""
    ob = _obj(name, V, T)
    try:
        mod = ob.modifiers.new("decimate", "DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = min(1.0, target / max(len(T), 1))
        mod.use_collapse_triangulate = True
        if sym:
            mod.use_symmetry = True
            mod.symmetry_axis = "X"
        if protect is not None and len(protect):
            co = np.asarray(V, float)
            w = np.zeros(len(co))
            for p in np.asarray(protect, float):             # rows (x, y, z) or (x, y, z, radius)
                r = p[3] if len(p) > 3 else radius
                w = np.maximum(w, np.exp(-(np.linalg.norm(co - p[:3], axis=1) / r) ** 2))
            vg = ob.vertex_groups.new(name="keep")
            for i in np.nonzero(w > 0.02)[0]:
                vg.add([int(i)], float(w[i]), "REPLACE")
            mod.vertex_group = "keep"
            mod.invert_vertex_group = True            # the group marks where decimation happens: protected vertices (weight 1) are inverted to 0
            mod.vertex_group_factor = FACTOR
        me = _evaluated(ob)
        out = _arrays(me)
        bpy.data.meshes.remove(me)
        return out
    finally:
        _drop(ob)


def beautify(V, T, name="shell"):
    """Edge flips toward well-shaped triangles (bmesh beautify, by angle): removes the needle triangles a collapse leaves. Same vertices and triangle count."""
    me = bpy.data.meshes.new(name)
    me.from_pydata(np.asarray(V, float).tolist(), [], np.asarray(T).tolist())
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.beautify_fill(bm, faces=bm.faces[:], edges=bm.edges[:], method="ANGLE")
    bm.verts.ensure_lookup_table()
    V2 = np.array([v.co[:] for v in bm.verts], dtype=float).reshape(-1, 3)
    T2 = np.array([[v.index for v in f.verts] for f in bm.faces], dtype=np.int64).reshape(-1, 3)
    bm.free()
    bpy.data.meshes.remove(me)
    return V2, T2


def unfold(V, T, passes=3, thresh=-0.3, name="shell"):
    """Pull out the folded triangles a collapse can leave: a face whose normal opposes two or more of its neighbours' (a dark notch in a flat-shaded close-up). The vertices
    of such faces move to the mean of their neighbours, up to `passes` times, until none is left. Prints the folded count before and after. Numpy only. -> V2 (same triangles)."""
    V = np.array(V, float)
    T = np.asarray(T, dtype=np.int64)
    nt, nv = len(T), len(V)
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]])
    fid = np.tile(np.arange(nt), 3)
    key = np.minimum(e[:, 0], e[:, 1]) * nv + np.maximum(e[:, 0], e[:, 1])
    order = np.argsort(key, kind="stable")
    ks, fs = key[order], fid[order]
    pair = np.nonzero(ks[1:] == ks[:-1])[0]
    f0, f1 = fs[pair], fs[pair + 1]
    a = np.concatenate([e[:, 0], e[:, 1]])
    b = np.concatenate([e[:, 1], e[:, 0]])
    first = None
    for it in range(passes + 1):
        P = V[T]
        n = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-18)
        opp = (n[f0] * n[f1]).sum(1) < thresh
        cnt = np.zeros(nt, int)
        np.add.at(cnt, f0[opp], 1)
        np.add.at(cnt, f1[opp], 1)
        bad = cnt >= 2
        if first is None:
            first = int(bad.sum())
        if not bad.any() or it == passes:
            break
        vs = np.unique(T[bad])
        s = np.zeros_like(V)
        c = np.zeros(nv)
        np.add.at(s, a, V[b])
        np.add.at(c, a, 1.0)
        V[vs] = s[vs] / np.maximum(c[vs], 1)[:, None]
    print("  %-12s unfold: %d folded faces, %d left" % (name, first, int(bad.sum())), flush=True)
    return V


def weld(V, T, eps=1e-5, name="shell"):
    """Merge vertices closer than `eps` (the x = 0 seam of a symmetric decimate can leave two copies of a vertex, a crack the shading shows) and drop the triangles that
    collapse. Prints how many were merged. -> (V2, T2). Numpy only."""
    V = np.asarray(V, float)
    key = np.rint(V / eps).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    merged = len(V) - len(first)
    print("  %-12s weld: %d vertices merged" % (name, merged), flush=True)
    if not merged:
        return V, T
    T2 = inv[np.asarray(T)]
    ok = (T2[:, 0] != T2[:, 1]) & (T2[:, 1] != T2[:, 2]) & (T2[:, 0] != T2[:, 2])
    used = np.unique(T2[ok])
    remap = np.full(len(first), -1)
    remap[used] = np.arange(len(used))
    return V[first][used], remap[T2[ok]]


def reduce(V, F, target, protect=None, over=OVER, sym=False, radius=0.06, name="shell"):
    """(V, F) -> (V2, T2, method) near `target` triangles; method is "remesh" or "decimate". `over` = how many times the target the voxel pass keeps before the
    decimate (None: decimate only); `protect`: points (n, 3) kept denser; `sym`: symmetric decimate about x = 0."""
    V = np.asarray(V, float)
    T = to_tris(F)
    method = "decimate"
    if over:
        want = over * target
        V1, T1 = remesh(V, T, np.sqrt(area(V, T) / (want / 2.0)), name)
        ext0, ext1 = np.ptp(V, axis=0), np.ptp(V1, axis=0) if len(V1) else np.zeros(3)
        if 0.7 * want <= len(T1) <= 1.6 * want and (ext1 >= 0.95 * ext0).all():      # right size, and no axis shrunk by more than 5 % (a lost thin part)
            V, T, method = V1, T1, "remesh"
    V2, T2 = decimate(V, T, target, protect, sym, radius, name)
    if sym and len(T2) > 1.15 * target:               # the symmetric collapse stalls on a mesh that is not mirror-exact: plain decimate then
        V2, T2 = decimate(V, T, target, protect, False, radius, name)
        method += "+nosym"
    return V2, T2, method
