"""Original prop kit of the Hilltop Fair world (docs/31 §3, original work: no Kenney template is read): the barrier pieces `build_barriers` stands on the
sim wall (`barrier_tpls`), the prop kit (`build_kit`: four tree species with far LODs, bushes, flowers, grass tufts, rocks, hay bale, chevron board, sight post,
fence panel, tyre stack) and the landmarks (`landmark`, `place`). numpy only, except `blob_union` / the rocks (bmesh voxel remesh + decimate: import bpy lazily).

Protos (decisions.md data shape): V local z-up with the lowest vertex at z = 0, C linear albedo per corner (the self-AO is `bake.proto_bake`: B.y = 1 until then), B = (sun 1, ao 1,
wind, 1), plus `dims` [(part, smallest dimension m)], `trunk_top`, `tags` and, for smooth foliage, `N` custom split normals. Ported from the look-lab spike
(`hearth-art/spike-toon/terrain/assets_gen.py`: blob_union, foliage_colours, rocks, tufts).

Barrier pieces are templates in track_gen's format (`{"P" (n,3), "polys" (index lists), "col" (one linear RGB per polygon), "size"}`), x = along the road,
y = thickness (symmetric about 0: the road face is a plane at +-thickness/2, whichever side the piece stands on), z up from 0, bbox centre xy = 0.
    tyre_wall  0.9 x 0.6 m, two hexagonal tyre stacks per 2 m piece (charcoal, yellow / blue bands), 56 triangles
    board      1.0 x 0.3 m, a solid cream panel with a blue stripe on two posts, 14 triangles
    hedge      1.1 x 0.6 m, a clipped hedge with a planar road face and a bevelled crown, 14 triangles
Landmarks are lists of Parts (`dict(name, V (n,3), T (m,3) int, C (m,3,3) linear albedo per corner, B (m,3,4) bake, mat, smooth)`) in a local frame:
base centre at the origin, front = -Y, spanning x. `place` moves them into the world.
"""
import numpy as np

from .common import hexlin, seed_for, smoothstep

#: sRGB palette of the barrier pieces (docs/31 "Barrier style"); no red, no white (those are for kerbs and chevrons only).
BARRIER_PAL = dict(tyre="#2E2D3A", band_a="#FFD23F", band_b="#3FB6D9", board="#F3E7CC", stripe="#3FB6D9", hedge="#2F7A3E", hedge_top="#3E9447")
#: sRGB palette of the start gantry.
GANTRY_PAL = dict(post="#F3E7CC", foot="#3FB6D9", beam="#FFD23F", under="#E8C15A", sign="#3FB6D9")

BAKE_FLAT = (1.0, 1.0, 0.0, 1.0)      # sun visibility, AO, wind, 1: the neutral set (what the moving parts keep: clouds, balloons, sails; `bake.py` bakes the rest)


class _Solid:
    """Polygons of a convex solid with outward winding: `poly` flips a polygon whose normal points at the solid's inside point."""

    def __init__(self, inside):
        self.inside = np.asarray(inside, dtype=float)
        self.pts, self.key, self.polys, self.cols = [], {}, [], []

    def vert(self, p):
        k = tuple(np.round(np.asarray(p, dtype=float), 5))
        if k not in self.key:
            self.key[k] = len(self.pts)
            self.pts.append(k)
        return self.key[k]

    def poly(self, pts, col):
        P = np.asarray(pts, dtype=float)
        n = np.zeros(3)
        for a in range(len(P)):                                   # Newell normal
            p, q = P[a], P[(a + 1) % len(P)]
            n += np.array([(p[1] - q[1]) * (p[2] + q[2]), (p[2] - q[2]) * (p[0] + q[0]), (p[0] - q[0]) * (p[1] + q[1])])
        if np.dot(n, P.mean(axis=0) - self.inside) < 0:
            P = P[::-1]
        self.polys.append([self.vert(p) for p in P])
        self.cols.append(tuple(float(v) for v in col))

    def prism(self, ring, z0, z1, cols, cap=None):
        """Side quads of a closed ring [(x, y)] between z0 and z1 (cols[k] for quad k) and an optional top cap polygon."""
        n = len(ring)
        for k in range(n):
            (x0, y0), (x1, y1) = ring[k], ring[(k + 1) % n]
            self.poly([(x0, y0, z0), (x1, y1, z0), (x1, y1, z1), (x0, y0, z1)], cols[k % len(cols)])
        if cap is not None:
            self.poly([(x, y, z1) for x, y in ring], cap)


def _merge(solids):
    """Several _Solids -> one template dict (track_gen's format), recentred: bbox centre xy = 0, base z = 0."""
    pts, polys, cols = [], [], []
    for s in solids:
        off = len(pts)
        pts += s.pts
        polys += [[v + off for v in q] for q in s.polys]
        cols += s.cols
    P = np.array(pts, dtype=float)
    lo, hi = P.min(axis=0), P.max(axis=0)
    P = P - np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]])
    return dict(P=P, polys=polys, col=cols, size=(float(hi[0] - lo[0]), float(hi[1] - lo[1]), float(hi[2] - lo[2])),
                tris=sum(len(q) - 2 for q in polys))


def _tyre_wall(pal):
    """Two hexagonal tyre stacks (ring angles 30 + 60k deg: a vertex on each road-facing ridge, so the face is exactly the template's y extent)."""
    body, bands = hexlin(pal["tyre"]), (hexlin(pal["band_a"]), hexlin(pal["band_b"]))
    rx, ry, h, hb = 0.55, 0.30, 0.9, 0.6
    solids = []
    for cx, band in ((-0.5, bands[0]), (0.5, bands[1])):
        s = _Solid((cx, 0.0, h / 2))
        ring = [(cx + rx * np.cos(np.radians(30 + 60 * k)), ry * np.sin(np.radians(30 + 60 * k))) for k in range(6)]
        s.prism(ring, 0.0, hb, [body])
        s.prism(ring, hb, h, [band], cap=band)
        solids.append(s)
    return _merge(solids)


def _board(pal):
    """A solid panel (z 0.30..1.00, 2 m x 0.3 m) with a stripe across it, on two posts; the open ends and the underside are left out (a run of boards hides them)."""
    cream, stripe = hexlin(pal["board"]), hexlin(pal["stripe"])
    hx, hy = 1.0, 0.15
    s = _Solid((0.0, 0.0, 0.65))
    for (z0, z1, col) in ((0.30, 0.55, cream), (0.55, 0.75, stripe), (0.75, 1.0, cream)):
        s.poly([(-hx, -hy, z0), (hx, -hy, z0), (hx, -hy, z1), (-hx, -hy, z1)], col)           # the road face (and its mirror, the back, below)
    s.poly([(-hx, hy, 0.30), (hx, hy, 0.30), (hx, hy, 1.0), (-hx, hy, 1.0)], cream)
    s.poly([(-hx, -hy, 1.0), (hx, -hy, 1.0), (hx, hy, 1.0), (-hx, hy, 1.0)], cream)
    posts = _Solid((0.0, 0.0, 0.15))
    for px in (-0.7, 0.7):
        posts.poly([(px - 0.08, -0.12, 0.0), (px + 0.08, -0.12, 0.0), (px + 0.08, -0.12, 0.30), (px - 0.08, -0.12, 0.30)], hexlin("#8A5A3C"))
    return _merge([s, posts])


def _hedge(pal):
    """A clipped hedge: pentagon cross-section (y, z) (-0.3, 0) (0.3, 0) (0.3, 0.85) (0, 1.1) (-0.3, 0.85), 2 m long; planar road face z 0..0.85, no underside."""
    side, top = hexlin(pal["hedge"]), hexlin(pal["hedge_top"])
    prof = [(-0.3, 0.0), (0.3, 0.0), (0.3, 0.85), (0.0, 1.1), (-0.3, 0.85)]
    hx = 1.0
    s = _Solid((0.0, 0.0, 0.5))
    for k in range(1, 5):                                                   # the four visible faces: k = 1 (back), 2, 3 (crown), 4 (road side)
        (y0, z0), (y1, z1) = prof[k], prof[(k + 1) % 5]
        s.poly([(-hx, y0, z0), (hx, y0, z0), (hx, y1, z1), (-hx, y1, z1)], side if k in (1, 4) else top)
    for x in (-hx, hx):
        s.poly([(x, y, z) for (y, z) in prof], side)
    return _merge([s])


def barrier_tpls(pal=None):
    """The three hard-edge pieces in track_gen template format (see the module doc): {kind: {"P", "polys", "col", "size"}}."""
    pal = pal or BARRIER_PAL
    return {"tyre_wall": _tyre_wall(pal), "hedge": _hedge(pal), "board": _board(pal)}


# ------------------------------------------------------------------ landmarks
def _box(x0, x1, y0, y1, z0, z1, col, faces="all", fcols=None):
    """An axis box as a Part-like (V, T, C): 8 vertices, 12 triangles, flat colour; `faces` "all", "sides" (no top or bottom) or a list of face indices
    into (-z, +z, -y, +y, -x, +x); `fcols` (6 colours) overrides `col` per face."""
    V = np.array([(x, y, z) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)], dtype=float)
    q = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]   # -z, +z, -y, +y, -x, +x (outward)
    idx = list(range(6)) if faces == "all" else (list(range(2, 6)) if faces == "sides" else list(faces))
    T = np.array([t for k in idx for t in ((q[k][0], q[k][1], q[k][2]), (q[k][0], q[k][2], q[k][3]))], dtype=int)
    if fcols is None:
        C = np.broadcast_to(np.asarray(col, dtype=float), (len(T), 3, 3)).copy()
    else:
        C = np.array([[fcols[k]] * 3 for k in idx for _ in range(2)], dtype=float)
    return V, T, C


def _part(name, boxes):
    V, T, C, off = [], [], [], 0
    for (v, t, c) in boxes:
        V.append(v)
        T.append(t + off)
        C.append(c)
        off += len(v)
    T = np.concatenate(T)
    return dict(name=name, V=np.concatenate(V), T=T, C=np.concatenate(C), B=np.broadcast_to(np.array(BAKE_FLAT), (len(T), 3, 4)).copy(), mat="world_vc", smooth=False)


def gantry(span=20.0, clear=7.5, post=0.7, depth=1.0, pal=None):
    """The start gantry in its local frame: two posts 0.7 m square (cream, a blue foot band) and a yellow beam 1.3 m deep whose underside is `clear` m above
    the base plane, a blue sign band on the front (-Y) face; the posts run 0.6 m below the base plane (into the ground). The outer faces are at +-span/2."""
    pal = pal or GANTRY_PAL
    post_c, foot_c, beam_c, under_c, sign_c = (hexlin(pal[k]) for k in ("post", "foot", "beam", "under", "sign"))
    hx, hd, top = span / 2.0, depth / 2.0, clear + 1.3
    boxes = []
    for sg in (-1, 1):
        x0, x1 = (sg * hx - post, sg * hx) if sg > 0 else (sg * hx, sg * hx + post)
        boxes.append(_box(x0, x1, -post / 2, post / 2, -0.6, 0.6, foot_c, faces="sides"))
        boxes.append(_box(x0, x1, -post / 2, post / 2, 0.6, clear, post_c, faces="sides"))
    boxes.append(_box(-hx, hx, -hd, hd, clear, clear + 0.35, under_c))
    boxes.append(_box(-hx, hx, -hd, hd, clear + 0.35, top, beam_c))
    boxes.append(_box(-hx * 0.6, hx * 0.6, -hd - 0.08, -hd, clear + 0.45, top - 0.15, sign_c))
    return [_part("landmark_gantry", boxes)]



# ------------------------------------------------------------------ triangle-soup helpers (props and landmarks)
#: sRGB palette of the prop kit and landmarks (decisions.md "Bands, palette, sections"); no red and no white anywhere but the chevron board.
KIT_PAL = dict(leaf_hi="#C6EE55", leaf_mid="#5BC24A", leaf_lo="#1F8C63", pine_hi="#6FD66A", pine_lo="#17785F", blossom_hi="#FFC2D6", blossom_mid="#FF8FB3",
               blossom_lo="#E8648F", bush_hi="#8FDB52", bush_lo="#2E9A5A", bush2_hi="#6FD08A", bush2_lo="#1F8F6E", poplar_lo="#2F9E5A", poplar_hi="#B7E85A",
               trunk="#8A5A3C", trunk_dk="#5B3A30", rock_hi="#D8CBD6", rock_lo="#7A6C8E", moss="#8CCB55", grass_hi="#B6E64C", grass_mid="#74CC4A",
               grass_deep="#35A25E", flower_y="#FFE14A", flower_p="#FF6FA5", flower_bush="#FFF2A8", straw="#E8C15A", straw_end="#C99B5F", chev_red="#E03131",
               chev_white="#F4F1E8", chev_back="#7A6C8E", post_wood="#8A5A3C", yellow="#FFD23F", blue="#3FB6D9", cream="#F3E7CC", rust="#B9573A",
               teal="#46C7C0", pink="#FF8FB3", wheat="#E8C15A", navy="#25264F", slate="#7A6C8E", stone="#B8A878", tyre="#2E2D3A")


def _hl(k):
    return hexlin(KIT_PAL[k])


class _M:
    """Triangle soup under construction: `add(V, T, C, tag)` (C one colour, one per triangle (m, 3) or per corner (m, 3, 3))."""

    def __init__(self):
        self.V, self.T, self.C, self.tag, self.n = [], [], [], [], 0

    def add(self, V, T, C, tag=0):
        V, T, C = np.asarray(V, dtype=float), np.asarray(T, dtype=int), np.asarray(C, dtype=float)
        if C.ndim == 1:
            C = np.broadcast_to(C, (len(T), 3, 3))
        elif C.ndim == 2:
            C = np.broadcast_to(C[:, None, :], (len(T), 3, 3))
        self.V.append(V)
        self.T.append(T + self.n)
        self.C.append(C.copy())
        self.tag.append(np.full(len(T), tag, dtype=int))
        self.n += len(V)

    def arrays(self):
        return np.concatenate(self.V), np.concatenate(self.T), np.concatenate(self.C), np.concatenate(self.tag)


def _unit(v):
    v = np.asarray(v, dtype=float)
    return v / max(np.linalg.norm(v), 1e-12)


def _frame(axis, ref=None):
    """Right-handed unit frame (ex, ey, ez = axis)."""
    ez = _unit(axis)
    if ref is None:
        ref = (1.0, 0.0, 0.0) if abs(ez[2]) > 0.95 else (0.0, 0.0, 1.0)
    ref = np.asarray(ref, dtype=float)
    ex = ref - ez * float(np.dot(ref, ez))
    if np.linalg.norm(ex) < 1e-6:
        ex = np.array([1.0, 0.0, 0.0]) if abs(ez[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
    ex = _unit(ex)
    return ex, np.cross(ez, ex), ez


_ID = (np.array([1.0, 0.0, 0.0]), np.array([0.0, 1.0, 0.0]), np.array([0.0, 0.0, 1.0]))


def _xf(V, c, f):
    V = np.asarray(V, dtype=float)
    ex, ey, ez = f
    return np.asarray(c, dtype=float) + V[:, 0:1] * ex + V[:, 1:2] * ey + V[:, 2:3] * ez


def _obox(m, c, f, hx, hy, hz, col, faces="all", fcols=None):
    """A box of half-extents (hx, hy, hz) along the frame f = (ex, ey, ez) centred at c."""
    V, T, C = _box(-hx, hx, -hy, hy, -hz, hz, col, faces, fcols)
    m.add(_xf(V, c, f), T, C)


def _seg(m, p0, p1, w, h, col, ref=(0.0, 1.0, 0.0), faces="all"):
    """A beam from p0 to p1, cross-section w x h (w along `ref` projected perpendicular to the beam, h along the third axis)."""
    p0, p1 = np.asarray(p0, dtype=float), np.asarray(p1, dtype=float)
    f = _frame(p1 - p0, ref)
    _obox(m, (p0 + p1) / 2, f, w / 2, h / 2, np.linalg.norm(p1 - p0) / 2, col, faces)


def _frust(m, c, axis, z0, z1, r0, r1, seg, col, caps=(False, False), rot=0.0, sidecols=None, tag=0):
    """A (tapered) cylinder along `axis` from local z0 to z1 (r1 = 0: a cone), `seg` sides, outward winding; caps = (bottom, top)."""
    a = rot + 2 * np.pi * np.arange(seg) / seg
    V = [(r0 * np.cos(t), r0 * np.sin(t), z0) for t in a]
    apex = r1 <= 1e-9
    V += [(0.0, 0.0, z1)] if apex else [(r1 * np.cos(t), r1 * np.sin(t), z1) for t in a]
    T, C = [], []
    for k in range(seg):
        j = (k + 1) % seg
        col_k = col if sidecols is None else sidecols[k % len(sidecols)]
        if apex:
            T.append((k, j, seg))
            C.append(col_k)
        else:
            T += [(k, j, seg + j), (k, seg + j, seg + k)]
            C += [col_k, col_k]
    if caps[0]:
        V.append((0.0, 0.0, z0))
        ci = len(V) - 1
        for k in range(seg):
            T.append((ci, (k + 1) % seg, k))
            C.append(col)
    if caps[1] and not apex:
        V.append((0.0, 0.0, z1))
        ci = len(V) - 1
        for k in range(seg):
            T.append((ci, seg + k, seg + (k + 1) % seg))
            C.append(col)
    m.add(_xf(V, c, _frame(axis)), T, np.asarray(C, dtype=float), tag)


def _orient_out(V, T, centre):
    """Winding of every triangle turned to face away from `centre` (a convex or blob-like solid)."""
    n = _fnormals(V, T)
    flip = ((V[T].mean(axis=1) - centre) * n).sum(axis=1) < 0
    T = T.copy()
    T[flip] = T[flip][:, [0, 2, 1]]
    return T


def _orient_vol(V, T):
    """All triangles flipped if the closed mesh's signed volume is negative (trusts Blender's consistent winding)."""
    P = V[T]
    vol = float(np.einsum("ij,ij->i", P[:, 0], np.cross(P[:, 1], P[:, 2])).sum())
    return T if vol >= 0 else T[:, [0, 2, 1]]


def _fnormals(V, T):
    n = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def _ramp3(t, lo, mid, hi):
    t = np.asarray(t)[..., None]
    return np.where(t < 0.5, lo + (mid - lo) * (t * 2), mid + (hi - mid) * ((t - 0.5) * 2))


# ------------------------------------------------------------------ blobs (ported from hearth-art/spike-toon/terrain/assets_gen.py)
def blob_union(blobs, voxel, target_tris, sub=3):
    """Ellipsoids (cx, cy, cz, rx, ry, rz) -> voxel-remeshed union -> collapse-decimated to at most `target_tris`. Returns V, T. Needs bpy."""
    import bmesh
    import bpy
    from mathutils import Matrix
    bm = bmesh.new()
    for (cx, cy, cz, rx, ry, rz) in blobs:
        bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1.0, matrix=Matrix.Translation((cx, cy, cz)) @ Matrix.Diagonal((rx, ry, rz, 1.0)))
    me = bpy.data.meshes.new("blob")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new("blob", me)
    bpy.context.scene.collection.objects.link(obj)
    rm = obj.modifiers.new("rm", "REMESH")
    rm.mode, rm.voxel_size, rm.use_smooth_shade = "VOXEL", voxel, False

    def evaluate():
        bpy.context.view_layer.update()
        ev = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        emesh = ev.to_mesh()
        emesh.calc_loop_triangles()
        V = np.array([v.co[:] for v in emesh.vertices], dtype=float).reshape(-1, 3)
        T = np.array([t.vertices[:] for t in emesh.loop_triangles], dtype=np.int64).reshape(-1, 3)
        ev.to_mesh_clear()
        return V, T
    V, T = evaluate()
    n0 = len(T)
    dec = obj.modifiers.new("dec", "DECIMATE")
    dec.decimate_type, dec.use_collapse_triangulate = "COLLAPSE", True
    ratio = min(1.0, target_tris / max(n0, 1))
    for _ in range(14):
        dec.ratio = ratio
        V, T = evaluate()
        if len(T) <= target_tris:
            break
        ratio *= 0.92
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(me)
    keep = np.unique(T)                                              # drop vertices the decimation orphaned
    remap = np.full(len(V), -1)
    remap[keep] = np.arange(len(keep))
    return V[keep], remap[T]


def foliage_colours(V, T, blobs, lo, mid, hi, zmin, zmax):
    """Per-corner albedo of a blob foliage mass (port of the spike's): a hue drift up the crown (lo -> mid -> hi), per-blob value steps so the
    clumps read as lobes. No light-to-dark ramp and no up-facing lift (the live sun and the self-AO shade it). Albedo only: the self-AO goes to the bake's B.y (`bake.proto_bake`)."""
    P = V[T]
    cen = np.array([[b[0], b[1], b[2]] for b in blobs])
    bi = ((P[:, :, None, :] - cen[None, None, :, :]) ** 2).sum(-1).argmin(-1)
    rz = np.array([b[5] for b in blobs])[bi]
    bz = np.array([b[2] + b[5] for b in blobs])[bi]
    t = np.clip((P[..., 2] - zmin) / (zmax - zmin), 0, 1)
    lobe = np.clip((P[..., 2] - (bz - 2.0 * rz)) / (2.0 * rz), 0, 1)
    tt = np.clip(0.5 + 0.12 * (t - 0.5) + 0.08 * (lobe - 0.5), 0, 1)       # a faint hue drift up the crown (0.4-0.6 of the ramp), not a light-to-dark one: the self-AO and the live sun do the darkening
    tt = np.round(tt * 4.0) / 4.0 * 0.55 + tt * 0.45
    return _ramp3(tt, lo, mid, hi)


def canopy_normals(V, T, blobs, centre):
    """Custom split normals of a canopy: the ellipsoid normal of the nearest blob blended with the direction out of the whole crown, so adjacent facets shade
    as one smooth mass and the Comic ink draws a silhouette, not facets. Returns (m, 3, 3)."""
    P = V[T]
    cen = np.array([[b[0], b[1], b[2]] for b in blobs])
    rad = np.array([[b[3], b[4], b[5]] for b in blobs])
    bi = ((P[:, :, None, :] - cen[None, None, :, :]) ** 2).sum(-1).argmin(-1)
    ne = (P - cen[bi]) / rad[bi] ** 2
    ne /= np.maximum(np.linalg.norm(ne, axis=-1, keepdims=True), 1e-9)
    nr = P - np.asarray(centre, dtype=float)
    nr /= np.maximum(np.linalg.norm(nr, axis=-1, keepdims=True), 1e-9)
    n = 0.65 * ne + 0.35 * nr
    return n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)


def _wind(V, T, h, trunk_top):
    """Wind weight per corner: 0 at and below the trunk top, smoothstep up to 1 at the crown (bake.wind_weights uses the same rule)."""
    Z = V[T][..., 2]
    return smoothstep((Z - trunk_top) / max(h - trunk_top, 1e-6))


def _proto(name, M, mat, foliage=False, smooth=False, sink=0.0, dims=(), trunk_top=0.0, N=None, lod_of=None, hard=False, cover=False, lift=False):
    """A Proto (decisions.md data shape plus `dims` = [(part, smallest dimension m)], `trunk_top`, `N` custom split normals): built with its base at z = 0 (`lift=True` for the organic bushes and rocks: shifted so the lowest vertex is z = 0)."""
    V, T, C, tag = M.arrays()
    V = V.copy()
    if lift:
        V[:, 2] -= V[:, 2].min()
    h = float(V[:, 2].max())
    r = float(np.hypot(V[:, 0], V[:, 1]).max())
    wind = _wind(V, T, h, trunk_top) if foliage else np.zeros((len(T), 3))
    B = np.stack([np.ones((len(T), 3)), np.ones((len(T), 3)), wind, np.ones((len(T), 3))], axis=2)
    p = dict(name=name, V=V, T=T, C=C, B=B, mat=mat, smooth=smooth, h=h, r=r, sink=float(sink), hard=hard, cover=cover, foliage=foliage, lod_of=lod_of,
             dims=[(a, float(b)) for a, b in dims], trunk_top=float(trunk_top), tags=tag)
    if N is not None:
        p["N"] = N
    return p


# ------------------------------------------------------------------ trees and bushes
def _foliage(name, blobs, voxel, target, lo, mid, hi, zr, trunk=None, flowers=None, sub=3, sink=0.0, lod_of=None, hard=False):
    """A blob foliage proto (tree or bush): `blobs` -> union -> decimated to `target`; `trunk` = dict(r0, r1, z1, seg, off) a capless frustum from z = 0;
    `flowers` = [(x, y, z)] little tetrahedra in `flowers` colour = (hex-key). Smooth, with canopy normals. Wind 0 up to the trunk top."""
    V, T = blob_union(blobs, voxel, target, sub)
    cz = float(np.mean([b[2] for b in blobs]))
    M = _M()
    T = _orient_vol(V, T)
    M.add(V, T, foliage_colours(V, T, blobs, lo, mid, hi, zr[0], zr[1]), tag=0)
    centre = np.array([np.mean([b[0] for b in blobs]), np.mean([b[1] for b in blobs]), cz])
    dims = [("canopy lobe", 2.0 * min(min(b[3], b[4], b[5]) for b in blobs))]
    tt = 0.0
    if trunk:
        t = _M()
        _frust(t, (trunk["off"][0], trunk["off"][1], 0.0), (0, 0, 1), 0.0, trunk["z1"], trunk["r0"], trunk["r1"], trunk["seg"], np.zeros(3), tag=1)
        tV, tT, _, _ = t.arrays()
        tT = _orient_out(tV, tT, np.array([trunk["off"][0], trunk["off"][1], trunk["z1"] / 2]))
        tz = np.clip(tV[tT][..., 2] / trunk["z1"], 0, 1)[..., None]
        tc = (_hl("trunk_dk") + (_hl("trunk") - _hl("trunk_dk")) * (0.5 + 0.2 * (tz - 0.5))) * trunk.get("dark", 1.0)      # one bark colour (the dark foot is the self-AO's job)
        M.add(tV, tT, tc, tag=1)
        tt = trunk["z1"]
        dims.append(("trunk", 2.0 * trunk["r1"]))
    if flowers:
        fc = hexlin(KIT_PAL[flowers[1]])
        for (fx, fy, fz) in flowers[0]:
            fv = np.array([[0, 0, 0.2], [0.13, 0, -0.03], [-0.065, 0.113, -0.03], [-0.065, -0.113, -0.03]]) + [fx, fy, fz]
            ft = _orient_out(fv, np.array([[0, 1, 2], [0, 2, 3], [0, 3, 1], [1, 3, 2]]), fv.mean(axis=0))
            M.add(fv, ft, fc, tag=2)
        dims.append(("flower", 0.19))
    V, T, C, tag = M.arrays()
    n = np.where((tag == 0)[:, None, None], canopy_normals(V, T, blobs, centre), _fnormals(V, T)[:, None, :])
    z0 = V[:, 2].min()
    p = _proto(name, M, "world_vc_foliage", True, True, sink, dims, trunk_top=(tt if trunk else 0.12), N=n, lod_of=lod_of, hard=hard, lift=not trunk)
    return p


def _tree_specs():
    """The four species: name -> (blobs, trunk, colour keys, z range of the gradient, caps (full target, far target), voxel (full, far))."""
    L = lambda k: _hl(k)
    return dict(
        tree_oak=dict(blobs=[(0, 0, 3.15, 1.55, 1.5, 1.2), (1.05, 0.25, 2.65, 1.1, 1.0, 0.95), (-0.95, -0.3, 2.75, 1.15, 1.1, 1.0), (0.25, -0.95, 2.55, 1.0, 0.95, 0.85),
                             (-0.1, 0.55, 4.0, 1.0, 1.0, 0.9)],
                      trunk=dict(r0=0.4, r1=0.2, z1=2.3, seg=5, off=(0, 0)), cols=(L("leaf_lo"), L("leaf_mid"), L("leaf_hi")), zr=(1.4, 5.0), tgt=(122, 48), vox=(0.13, 0.3)),
        tree_pine=dict(blobs=[(0, 0, 1.7, 1.5, 1.5, 0.85), (0.1, 0, 2.75, 1.2, 1.2, 0.8), (-0.05, 0.05, 3.7, 0.9, 0.9, 0.8), (0, 0, 4.55, 0.55, 0.55, 0.85)],
                       trunk=dict(r0=0.28, r1=0.2, z1=1.5, seg=5, off=(0, 0), dark=0.8), cols=(L("pine_lo"), L("leaf_mid") * 0.85, L("pine_hi")), zr=(0.9, 5.4), tgt=(115, 40), vox=(0.12, 0.3)),
        tree_blossom=dict(blobs=[(0, 0, 2.6, 1.7, 1.6, 1.0), (1.35, 0.3, 2.3, 1.05, 1.0, 0.8), (-1.25, -0.2, 2.35, 1.1, 1.05, 0.85), (0.1, 1.0, 2.75, 1.0, 0.95, 0.8),
                                  (-0.2, -1.0, 2.5, 0.95, 0.9, 0.8)],
                          trunk=dict(r0=0.3, r1=0.2, z1=2.1, seg=5, off=(0.15, 0.0), dark=0.85), cols=(L("blossom_lo"), L("blossom_mid"), L("blossom_hi")), zr=(1.4, 3.8),
                          tgt=(122, 48), vox=(0.13, 0.3)),
        tree_poplar=dict(blobs=[(0, 0, 3.0, 0.85, 0.85, 1.5), (0.05, 0, 4.6, 0.8, 0.8, 1.5), (-0.05, 0, 6.1, 0.65, 0.65, 1.3), (0, 0, 7.3, 0.4, 0.4, 1.0)],
                         trunk=dict(r0=0.3, r1=0.2, z1=1.9, seg=5, off=(0, 0)), cols=(L("poplar_lo"), L("leaf_mid"), L("poplar_hi")), zr=(1.4, 8.3), tgt=(86, 30), vox=(0.13, 0.3)))


def _tree(name, spec, far):
    t = dict(spec["trunk"])
    if far:
        t["seg"] = 4
    lo, mid, hi = spec["cols"]
    return _foliage(name + ("_far" if far else ""), spec["blobs"], spec["vox"][1 if far else 0], spec["tgt"][1 if far else 0], lo, mid, hi, spec["zr"], trunk=t,
                    sub=2 if far else 3, sink=0.0, lod_of=name if far else None, hard=True)


def _bushes():
    a = _foliage("bush_a", [(0, 0, 0.5, 0.8, 0.7, 0.55), (0.6, 0.2, 0.4, 0.55, 0.5, 0.42), (-0.55, -0.15, 0.42, 0.55, 0.5, 0.42)], 0.085, 52, _hl("bush_lo"),
                 (_hl("bush_lo") + _hl("bush_hi")) / 2, _hl("bush_hi"), (0.0, 1.1), sub=2, sink=0.05)
    fl = [(0.1, 0.1, 0.98), (-0.45, 0.0, 0.8), (0.55, 0.15, 0.8), (0.0, -0.45, 0.75)]
    b = _foliage("bush_b", [(0, 0, 0.45, 0.75, 0.7, 0.5), (0.5, -0.2, 0.38, 0.5, 0.45, 0.38), (-0.5, 0.25, 0.4, 0.5, 0.48, 0.4)], 0.085, 48, _hl("bush2_lo"),
                 (_hl("bush2_lo") + _hl("bush2_hi")) / 2, _hl("bush2_hi"), (0.0, 1.1), flowers=(fl, "flower_bush"), sub=2, sink=0.05)
    return a, b


# ------------------------------------------------------------------ rocks and tufts
def _rock(name, specs, rng, moss=True):
    """Jittered icospheres with a flattened floor (faces on the floor dropped), merged; rock palette, moss on up-facing faces. world_vc, flat shaded."""
    import bmesh
    parts, dims = [], []
    for (cx, cy, cz, sx, sy, sz, sub, jit, flat) in specs:
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1.0)
        for v in bm.verts:
            k = 1.0 + rng.uniform(-jit, jit)
            v.co.x *= k * sx
            v.co.y *= k * sy
            v.co.z *= k * sz
            if v.co.z < -flat * sz:
                v.co.z = -flat * sz
        V = np.array([v.co[:] for v in bm.verts])
        T = np.array([[lp.vert.index for lp in f.loops] for f in bm.faces])
        bm.free()
        V = V + [cx, cy, cz]
        floor = cz - flat * sz
        T = T[~(V[T][..., 2] <= floor + 1e-6).all(axis=1)]            # the underside never shows
        parts.append((V, T))
        dims.append(float((V.max(axis=0) - V.min(axis=0)).min()))
    M = _M()
    allv = np.concatenate([p[0] for p in parts])
    zlo, zhi = allv[:, 2].min(), allv[:, 2].max()
    for V, T in parts:
        n = _fnormals(V, T)
        t = np.clip((V[T][..., 2] - zlo) / max(zhi - zlo, 1e-3), 0, 1)
        base = _hl("rock_lo") + (_hl("rock_hi") - _hl("rock_lo")) * (0.5 + 0.3 * (t - 0.5))[..., None]            # no facing-up lift: the live sun and the self-AO shade the rock
        if moss:
            mm = smoothstep((n[:, 2] - 0.55) / 0.3)[:, None, None]
            base = base * (1 - mm) + _hl("moss") * 0.95 * mm
        M.add(V, T, base)
    return M, dims


def _tuft(rng, blades, flowers=None, tipcol=None):
    """Single-triangle grass blades (0.15 m wide at the foot, 0.38-0.66 m tall, double sided at runtime), optional three-triangle flower heads."""
    Vl, Tl, tag = [], [], []
    for k in range(blades):
        a = 2 * np.pi * k / blades + rng.uniform(-0.3, 0.3)
        h, lean, w = rng.uniform(0.38, 0.66), rng.uniform(0.12, 0.3), 0.075
        ca, sa = np.cos(a), np.sin(a)
        o = len(Vl)
        Vl += [(0.06 * ca + w * sa, 0.06 * sa - w * ca, 0.0), (0.06 * ca - w * sa, 0.06 * sa + w * ca, 0.0), ((0.06 + lean) * ca, (0.06 + lean) * sa, h)]
        Tl.append((o, o + 1, o + 2))
        tag.append(0)
    for (fx, fy, fz) in (flowers or []):
        o = len(Vl)
        Vl += [(fx, fy, fz + 0.16), (fx + 0.09, fy, fz), (fx - 0.045, fy + 0.078, fz), (fx - 0.045, fy - 0.078, fz)]
        Tl += [(o, o + 1, o + 2), (o, o + 2, o + 3), (o, o + 3, o + 1)]
        tag += [1, 1, 1]
    V, T, tag = np.array(Vl), np.array(Tl, dtype=np.int64), np.array(tag)
    t = np.clip(V[T][..., 2] / 0.65, 0, 1)
    C = _ramp3(t, _hl("grass_deep") * 0.7, _hl("grass_mid"), _hl("grass_hi") * 1.05)
    if flowers:
        C = np.where((tag == 1)[:, None, None], tipcol, C)
    M = _M()
    M.add(V, T, C)
    return M


# ------------------------------------------------------------------ edges and furniture
def _hay_bale():
    """A rolled bale as a hexagonal drum 1.2 m long lying on a flat face (24 triangles), straw sides, darker ends."""
    m = _M()
    _frust(m, (0.0, 0.0, 0.55 * np.cos(np.radians(30.0))), (1, 0, 0), -0.6, 0.6, 0.55, 0.55, 6, _hl("straw_end"), caps=(True, True), rot=np.radians(30.0), sidecols=[_hl("straw")])
    return m


def _chevron():
    """One chevron board: a 1.2 x 0.9 m red panel with a white arrow (top at 1.8 m, panel centre 1.35 m) on a 0.14 m post, a slate back; faces -Y. 14 triangles."""
    red, white, back, wood = _hl("chev_red"), _hl("chev_white"), _hl("chev_back"), _hl("post_wood")
    m = _M()
    hx, z0, z1 = 0.6, 0.9, 1.8
    m.add([(-hx, 0, z0), (hx, 0, z0), (hx, 0, z1), (-hx, 0, z1)], [(0, 1, 2), (0, 2, 3)], red)
    P = [(-0.40, 0.78), (-0.15, 0.78), (0.35, 0.45), (-0.15, 0.12), (-0.40, 0.12), (0.10, 0.45)]
    m.add([(u, -0.012, z0 + v) for u, v in P], [(0, 2, 1), (0, 5, 2), (5, 3, 2), (5, 4, 3)], white)
    m.add([(-hx, 0.012, z0), (-hx, 0.012, z1), (hx, 0.012, z1), (hx, 0.012, z0)], [(0, 1, 2), (0, 2, 3)], back)
    V, T, C = _box(-0.07, 0.07, 0.03, 0.17, 0.0, 1.5, wood, faces=[3, 4, 5])
    m.add(V, T, C)
    return m


def _sight_post():
    """A 2.4 m triangular post (0.18 m inscribed width), yellow / blue / yellow bands, yellow cap. 21 triangles."""
    m = _M()
    for (z0, z1, col) in ((0.0, 0.8, "yellow"), (0.8, 1.6, "blue"), (1.6, 2.4, "yellow")):
        _frust(m, (0, 0, 0), (0, 0, 1), z0, z1, 0.12, 0.12, 3, _hl(col), caps=(False, col == "yellow" and z0 > 1.0), rot=np.radians(90.0))
    return m


def _fence_panel():
    """A 2 m fence panel: two solid 0.14 m rails (cream, three faces each) through a 0.16 m blue post at the left end. 20 triangles. Runs along +x from the post."""
    m = _M()
    for z in (0.45, 0.85):
        V, T, C = _box(0.0, 2.0, -0.07, 0.07, z, z + 0.2, _hl("cream"), faces=[1, 2, 3])
        m.add(V, T, C)
    V, T, C = _box(-0.08, 0.08, -0.08, 0.08, 0.0, 1.2, _hl("blue"), faces="sides")
    m.add(V, T, C)
    return m


def _tyre_stack():
    """Three stacked tyres (5-sided drums 0.3 m tall, r 0.55), charcoal with a yellow middle band, turned against each other. 35 triangles."""
    m = _M()
    for k, (col, rot) in enumerate((("tyre", 0.0), ("yellow", 0.6), ("tyre", 1.2))):
        _frust(m, (0, 0, 0), (0, 0, 1), 0.3 * k, 0.3 * (k + 1), 0.55, 0.55, 5, _hl(col), caps=(False, k == 2), rot=rot)
    return m


def build_kit(seed=7):
    """The prop kit: {name: Proto} (see the module doc). Trees come with a far LOD each (`<name>_far`, `lod_of` = the full proto)."""
    out = {}
    for name, spec in _tree_specs().items():
        out[name] = _tree(name, spec, False)
        out[name + "_far"] = _tree(name, spec, True)
    a, b = _bushes()
    out["bush_a"], out["bush_b"] = a, b
    rng = np.random.default_rng(seed_for(seed, "kit", "rocks"))
    M, d = _rock("rock_boulder", [(0, 0, 0.0, 1.0, 0.85, 0.72, 2, 0.16, 0.55)], rng)
    out["rock_boulder"] = _proto("rock_boulder", M, "world_vc", sink=0.18, dims=[("rock", min(d))], hard=True, lift=True)
    M, d = _rock("rock_cluster", [(0, 0, 0.0, 0.9, 0.8, 0.62, 2, 0.15, 0.35), (1.1, 0.35, -0.05, 0.5, 0.45, 0.4, 1, 0.12, 0.3), (-0.85, 0.55, -0.1, 0.42, 0.4, 0.34, 1, 0.12, 0.3)], rng)
    out["rock_cluster"] = _proto("rock_cluster", M, "world_vc", sink=0.18, dims=[("rock", min(d))], hard=True, lift=True)
    rng = np.random.default_rng(seed_for(seed, "kit", "tufts"))
    tuft_dims = [("blade foot", 0.15)]
    out["tuft"] = _proto("tuft", _tuft(rng, 6), "world_vc_foliage", True, False, 0.0, tuft_dims, cover=True)
    out["tuft_flower_y"] = _proto("tuft_flower_y", _tuft(rng, 5, [(0.12, 0.05, 0.42), (-0.1, 0.12, 0.34), (0.0, -0.14, 0.38)], _hl("flower_y")), "world_vc_foliage",
                                  True, False, 0.0, tuft_dims + [("flower", 0.135)], cover=True)
    out["tuft_flower_p"] = _proto("tuft_flower_p", _tuft(rng, 5, [(0.1, -0.06, 0.4), (-0.12, 0.05, 0.36), (0.04, 0.14, 0.31)], _hl("flower_p")), "world_vc_foliage",
                                  True, False, 0.0, tuft_dims + [("flower", 0.135)], cover=True)
    out["hay_bale"] = _proto("hay_bale", _hay_bale(), "world_vc", dims=[("bale", 0.95)], hard=True)
    out["chevron"] = _proto("chevron", _chevron(), "world_vc", dims=[("board", 0.9), ("post", 0.14)])
    out["sight_post"] = _proto("sight_post", _sight_post(), "world_vc", dims=[("post", 0.18)])
    out["fence_panel"] = _proto("fence_panel", _fence_panel(), "world_vc", dims=[("rail", 0.14), ("post", 0.16)], hard=True)
    out["tyre_stack"] = _proto("tyre_stack", _tyre_stack(), "world_vc", dims=[("tyre", 0.3)], hard=True)
    return out


# ------------------------------------------------------------------ landmarks
def _lpart(name, m, **extra):
    V, T, C, _ = m.arrays()
    return dict(name=name, V=V, T=T, C=C, B=np.broadcast_to(np.array(BAKE_FLAT), (len(T), 3, 4)).copy(), mat="world_vc", smooth=False, **extra)


def _roof(m, x0, x1, y0, y1, ymid, zeave, zridge, col, gable_col=None, ridge_along_x=True):
    """A gable roof (two slope quads, topside only) over [x0, x1] x [y0, y1] with the ridge at ymid, plus gable triangles at both x ends if `gable_col`."""
    V = [(x0, y0, zeave), (x1, y0, zeave), (x1, ymid, zridge), (x0, ymid, zridge), (x0, y1, zeave), (x1, y1, zeave)]
    m.add(V, [(0, 1, 2), (0, 2, 3), (3, 2, 5), (3, 5, 4)], col)
    if gable_col is not None:
        m.add([(x0, y0, zeave), (x0, ymid, zridge), (x0, y1, zeave)], [(0, 1, 2)], gable_col)
        m.add([(x1, y0, zeave), (x1, y1, zeave), (x1, ymid, zridge)], [(0, 1, 2)], gable_col)


def windmill(hub=24.0, blade=11.0, tower_r=4.0):
    """The windmill: a cream tower on a stone foot (base radius `tower_r`), a rust cap, blue roof, door and windows, and the sails as their own part
    `windmill_sails` (pivot at the hub: (0, -3.75, hub); the blades lie in the XZ plane, so the runtime turns them about local Z once the hub empty faces -Y).
    The sails' vertices are in the landmark's frame; subtract `pivot` to put them under the `windmill_hub` empty. Do not run the sails through `place` with a yaw (it would bake the yaw into
    the vertices and the runtime spin would wobble): put the empty at place(pivot) with the yaw and parent the (V - pivot) mesh to it."""
    m = _M()
    cream, stone, rust, blue, navy, wood = (_hl(k) for k in ("cream", "stone", "rust", "blue", "navy", "post_wood"))
    _frust(m, (0, 0, 0), (0, 0, 1), -0.5, 1.5, tower_r, tower_r - 0.15, 8, stone, caps=(False, False), rot=np.radians(22.5))
    _frust(m, (0, 0, 0), (0, 0, 1), 1.5, 16.0, tower_r - 0.15, 2.8, 8, cream, rot=np.radians(22.5))
    _frust(m, (0, 0, 0), (0, 0, 1), 16.0, 16.6, 3.5, 3.5, 8, _hl("wheat"), caps=(False, True), rot=np.radians(22.5))
    _frust(m, (0, 0, 0), (0, 0, 1), 16.6, 21.0, 2.8, 2.6, 8, rust, rot=np.radians(22.5))
    _frust(m, (0, 0, 0), (0, 0, 1), 21.0, 26.0, 3.1, 0.0, 8, blue, rot=np.radians(22.5))
    _obox(m, (0, -3.58, 1.15), _ID, 0.7, 0.22, 1.15, wood)                       # door
    def rad(z):
        return 3.85 + (2.8 - 3.85) * (z - 1.5) / 14.5 if z < 16.0 else 2.8 + (2.6 - 2.8) * (z - 16.6) / 4.4
    for z in (8.0, 12.5, 18.5):                                                                              # windows on the flat front face
        _obox(m, (0, -0.924 * rad(z) - 0.04, z), _ID, 0.5, 0.15, 0.6, navy)
    _obox(m, (0, -2.1, hub), _frame((0, 1, 0), (1, 0, 0)), 0.45, 0.45, 1.55, wood)                           # axle, from inside the roof to the hub
    s = _M()
    piv = np.array([0.0, -3.75, hub])
    s.add(*_obox_arrays(piv, _frame((0, 1, 0), (1, 0, 0)), 0.9, 0.9, 0.55, _hl("yellow")))
    for k in range(4):
        ph = np.radians(45 + 90 * k)
        d = np.array([np.cos(ph), 0.0, np.sin(ph)])
        p = np.array([-np.sin(ph), 0.0, np.cos(ph)])
        _seg(s, piv + d * 0.8, piv + d * (blade - 0.01), 0.3, 0.3, _hl("slate"), ref=(0, 1, 0))
        col = _hl("yellow") if k % 2 == 0 else _hl("blue")
        a, b = piv + d * 2.0 + p * 0.15 + np.array([0, -0.12, 0]), piv + d * 10.2 + p * 0.15 + np.array([0, -0.12, 0])
        _seg(s, a + p * 1.0, b + p * 1.0, 0.14, 2.0, col, ref=(0, 1, 0))
    return [_lpart("landmark_windmill", m), _lpart("windmill_sails", s, pivot=tuple(piv), own=True)]


def _obox_arrays(c, f, hx, hy, hz, col):
    V, T, C = _box(-hx, hx, -hy, hy, -hz, hz, col)
    return _xf(V, c, f), T, C


def ferris_wheel(radius=16.0, axle=19.0, cabins=12):
    """The Ferris wheel: its plane is XZ (it stands parallel to the straight), axle at height `axle`, a rim of 24 beams, eight spokes, `cabins` hanging gondolas
    in five colours, two A-frames of two legs each. Front = -Y. All solid beams (>= 0.4 m)."""
    m = _M()
    yellow, blue, cream = _hl("yellow"), _hl("blue"), _hl("cream")
    ax = np.array([0.0, 0.0, axle])
    n = 24
    for k in range(n):
        a0, a1 = 2 * np.pi * k / n, 2 * np.pi * (k + 1) / n
        p0 = ax + radius * np.array([np.cos(a0), 0, np.sin(a0)])
        p1 = ax + radius * np.array([np.cos(a1), 0, np.sin(a1)])
        _seg(m, p0, p1, 1.2, 0.7, yellow if k % 2 == 0 else cream, ref=(0, 1, 0))
    for k in range(8):
        a = 2 * np.pi * k / 8 + np.pi / 8
        _seg(m, ax + 1.0 * np.array([np.cos(a), 0, np.sin(a)]), ax + (radius - 0.3) * np.array([np.cos(a), 0, np.sin(a)]), 0.7, 0.5, cream, ref=(0, 1, 0))
    _frust(m, ax + np.array([0, -1.0, 0]), (0, 1, 0), 0.0, 2.0, 1.6, 1.6, 10, blue, caps=(True, True))
    cols = [yellow, blue, _hl("pink"), _hl("teal"), _hl("wheat")]
    for k in range(cabins):
        a = 2 * np.pi * k / cabins
        rim = ax + radius * np.array([np.cos(a), 0, np.sin(a)])
        top = rim - np.array([0, 0, 0.8])
        _seg(m, rim, top, 0.4, 0.4, _hl("slate"), ref=(0, 1, 0))
        _obox(m, top - np.array([0, 0, 0.8]), _ID, 1.0, 0.75, 0.8, cols[k % len(cols)], fcols=[cols[k % len(cols)]] * 6)
    for sg in (-1, 1):
        for sx in (-1, 1):
            _seg(m, (sx * 9.0, sg * 1.7, 0.0), (sx * 0.5, sg * 1.2, axle), 0.9, 0.9, blue, ref=(0, 1, 0))
        _seg(m, (-9.0, sg * 1.7, 0.4), (9.0, sg * 1.7, 0.4), 0.8, 0.8, _hl("slate"), ref=(0, 1, 0))
        _seg(m, (-5.0, sg * 1.45, 5.5), (5.0, sg * 1.45, 5.5), 0.6, 0.6, _hl("slate"), ref=(0, 1, 0))
    _obox(m, (0, 0.0, 0.2), _ID, 10.0, 1.9, 0.2, _hl("stone"))
    return [_lpart("landmark_ferris", m)]


def water_tower(top=18.0):
    """The water tower: a blue tank with a yellow band on four thick legs, ring beams, a yellow cone cap whose tip is at `top`."""
    m = _M()
    blue, yellow, cream, slate = _hl("blue"), _hl("yellow"), _hl("cream"), _hl("slate")
    for sx in (-1, 1):
        for sy in (-1, 1):
            _seg(m, (sx * 2.6, sy * 2.6, -0.3), (sx * 1.84, sy * 1.84, 11.9), 0.7, 0.7, cream, ref=(0, 1, 0))
    for z, k in ((4.0, 2.6 - 0.7 * 4.3 / 11.3), (8.0, 2.6 - 0.7 * 8.3 / 11.3)):
        for a, b in (((-k, -k), (k, -k)), ((k, -k), (k, k)), ((k, k), (-k, k)), ((-k, k), (-k, -k))):
            _seg(m, (a[0], a[1], z), (b[0], b[1], z), 0.4, 0.4, slate, ref=(0, 0, 1))
    _frust(m, (0, 0, 0), (0, 0, 1), 10.8, 12.0, 1.4, 3.2, 12, slate)
    _frust(m, (0, 0, 0), (0, 0, 1), 12.0, 16.0, 3.2, 3.2, 12, blue, sidecols=[blue], rot=np.radians(15.0))
    _frust(m, (0, 0, 0), (0, 0, 1), 13.4, 14.4, 3.25, 3.25, 12, yellow, rot=np.radians(15.0))
    _frust(m, (0, 0, 0), (0, 0, 1), 16.0, top, 3.4, 0.0, 12, yellow, rot=np.radians(15.0))
    return [_lpart("landmark_water_tower", m)]


def grandstand(width=60.0, tiers=8, height=9.0):
    """The grandstand: `tiers` seating steps in 5 coloured sections (one colour per section, the same on every tier; cream treads, section-coloured risers), a back wall, seven posts and a flat roof (top at `height`). Spans x +-width/2; front = -Y."""
    m = _M()
    cols = [_hl(k) for k in ("yellow", "blue", "teal", "pink", "wheat")]
    cream, slate = _hl("cream"), _hl("slate")
    hw, sec = width / 2, 5
    step_d, rise = 1.3, 0.75
    y0 = -6.0
    for k in range(tiers):
        ya, yb = y0 + step_d * k, y0 + step_d * (k + 1)
        for s in range(sec):
            xa, xb = -hw + width * s / sec, -hw + width * (s + 1) / sec
            col = cols[s % len(cols)]
            faces = [1, 2] + ([4] if s == 0 else []) + ([5] if s == sec - 1 else []) + ([3] if k == tiers - 1 else [])
            V, T, C = _box(xa, xb, ya, yb, 0.0, rise * (k + 1), cream, faces=faces, fcols=[cream, cream, col, cream, col, col])
            m.add(V, T, C)
    yb = y0 + step_d * tiers
    V, T, C = _box(-hw, hw, yb, yb + 0.5, 0.0, 8.2, cream, faces=[0, 2, 3, 4, 5])
    m.add(V, T, C)
    roof_top = height
    for x in np.linspace(-hw + 0.25, hw - 0.25, 7):
        V, T, C = _box(x - 0.25, x + 0.25, -5.5, -5.0, 0.0, 7.9, _hl("blue"), faces="sides")
        m.add(V, T, C)
    V, T, C = _box(-hw, hw, -7.0, yb + 0.5, 7.9, roof_top, _hl("yellow"), fcols=[slate, _hl("yellow"), _hl("blue"), cream, _hl("blue"), _hl("blue")])
    m.add(V, T, C)
    return [_lpart("landmark_grandstand", m)]


def barn(w=14.0, d=9.0, ridge=9.0):
    """The barn: rust walls with cream corner boards, a slate gable roof (ridge along x), a big brown door with a cream frame and cross braces on the front
    (-Y) and a loft hatch. Footprint w x d, ridge `ridge` m."""
    m = _M()
    rust, cream, slate, wood = _hl("rust"), _hl("cream"), _hl("slate"), _hl("post_wood")
    hw, hd, eave, ov = w / 2, d / 2, 5.25, 0.2
    wall = eave + (ridge - eave) * ov / (hd + ov)                      # the wall top meets the roof slope exactly at y = +-hd
    V, T, C = _box(-hw, hw, -hd, hd, -0.3, wall, rust, faces="sides")
    m.add(V, T, C)
    _roof(m, -hw - ov, hw + ov, -hd - ov, hd + ov, 0.0, eave, ridge, slate)
    m.add([(-hw, -hd, wall), (-hw, 0, ridge), (-hw, hd, wall)], [(0, 1, 2)], rust)
    m.add([(hw, -hd, wall), (hw, hd, wall), (hw, 0, ridge)], [(0, 1, 2)], rust)
    for sx in (-1, 1):
        for sy in (-1, 1):
            V, T, C = _box(sx * (hw - 0.05) - 0.2, sx * (hw - 0.05) + 0.2, sy * (hd - 0.05) - 0.2, sy * (hd - 0.05) + 0.2, -0.3, wall - 0.2, cream, faces="sides")
            m.add(V, T, C)
    fy = -hd - 0.05
    f = _ID
    _obox(m, (0, fy, 2.0), f, 2.5, 0.12, 2.0, wood, faces=[2, 4, 5, 1])
    for sx in (-1, 1):
        _obox(m, (sx * 2.65, fy - 0.03, 2.0), f, 0.15, 0.14, 2.15, cream)
    _obox(m, (0, fy - 0.03, 4.15), f, 2.8, 0.14, 0.15, cream)
    _seg(m, (-2.4, fy - 0.12, 0.1), (2.4, fy - 0.12, 3.9), 0.14, 0.25, cream, ref=(0, 1, 0))
    _seg(m, (2.4, fy - 0.12, 0.1), (-2.4, fy - 0.12, 3.9), 0.14, 0.25, cream, ref=(0, 1, 0))
    _obox(m, (0, fy - 0.01, 6.6), f, 0.9, 0.12, 0.9, wood)
    _obox(m, (0, fy - 0.1, 6.6), f, 1.05, 0.14, 0.15, cream)
    return [_lpart("landmark_barn", m)]


def boathouse(w=8.0, d=6.0, ridge=4.5):
    """The boathouse (8 x 6 x 4.5 m, front = -Y, the lake side): cream walls on a blue plinth, a teal gable roof, a wide dark boat door and two windows."""
    m = _M()
    cream, blue, teal, wood, navy = _hl("cream"), _hl("blue"), _hl("teal"), _hl("post_wood"), _hl("navy")
    hw, hd, wall, t = w / 2, d / 2, 3.0, 0.14
    V, T, C = _box(-hw, hw, -hd + t, hd, 0.0, wall, cream, faces="sides")
    m.add(V, T, C)
    _roof(m, -hw, hw, -hd, hd, 0.0, wall, ridge, teal, gable_col=cream)
    f = _ID
    _obox(m, (0, -hd + t / 2, 0.45), f, hw, t / 2, 0.45, blue, faces=[2, 4, 5, 1])
    _obox(m, (0, -hd + t / 2, 1.75), f, 1.5, t / 2, 1.15, wood, faces=[2, 4, 5, 1])
    for sx in (-2.8, 2.8):
        _obox(m, (sx, -hd + t / 2, 1.9), f, 0.55, t / 2, 0.55, navy, faces=[2, 4, 5, 1])
    return [_lpart("landmark_boathouse", m)]


def balloon(idx=0, scale=1.0):
    """A hot-air balloon (its own object `balloon_<idx>`, pivot / origin at the basket): twelve coloured gores on an ellipsoid envelope (5 x 6.4 m radii at
    scale 1), a skirt, a wooden basket and four 0.14 m ropes."""
    pals = [("yellow", "blue"), ("pink", "teal"), ("wheat", "blue")][idx % 3]
    cols = [_hl(k) for k in pals]
    m = _M()
    R, RZ, cz = 5.0 * scale, 6.4 * scale, 9.5 * scale
    el = np.arcsin(np.linspace(-0.62, 1.0, 7))
    g = 12
    V, T, C = [], [], []
    for r_i, e in enumerate(el):
        for k in range(g):
            a = 2 * np.pi * k / g
            V.append((R * np.cos(e) * np.cos(a), R * np.cos(e) * np.sin(a), cz + RZ * np.sin(e)))
    for r_i in range(len(el) - 1):
        for k in range(g):
            j = (k + 1) % g
            a0, a1 = r_i * g + k, r_i * g + j
            b0, b1 = (r_i + 1) * g + k, (r_i + 1) * g + j
            c = cols[k % len(cols)]
            if r_i == len(el) - 2:
                T.append((a0, a1, b0))
                C.append(c)
            else:
                T += [(a0, a1, b1), (a0, b1, b0)]
                C += [c, c]
    m.add(V, T, np.asarray(C), tag=0)
    _frust(m, (0, 0, 0), (0, 0, 1), 3.9 * scale, cz - 0.62 * RZ, 1.1 * scale, R * np.cos(np.arcsin(-0.62)), 12, cols[0])
    V, T, C = _box(-0.8 * scale, 0.8 * scale, -0.8 * scale, 0.8 * scale, 0.0, 1.1 * scale, _hl("post_wood"))
    m.add(V, T, C)
    for sx in (-1, 1):
        for sy in (-1, 1):
            _seg(m, (0.7 * scale * sx, 0.7 * scale * sy, 1.1 * scale), (0.95 * scale * sx, 0.95 * scale * sy, 3.95 * scale), 0.14, 0.14, _hl("navy"), ref=(0, 0, 1))
    return [_lpart("balloon_%d" % idx, m, pivot=(0.0, 0.0, 0.0), own=True)]


LANDMARKS = {"gantry": gantry, "windmill": windmill, "ferris_wheel": ferris_wheel, "water_tower": water_tower, "grandstand": grandstand, "barn": barn,
             "boathouse": boathouse, "balloon": balloon}


def landmark(name, **kw):
    """A landmark's Parts in the local frame (base centre at the origin, front = -Y). Names: gantry, windmill (body + `windmill_sails` with a `pivot`),
    ferris_wheel, water_tower, grandstand, barn, boathouse, balloon (idx 0..2: own part `balloon_<idx>`, pivot = the basket at the origin).
    Parts with `own=True` become their own scene objects (animated); `pivot` is where their empty goes."""
    return LANDMARKS[name](**kw)


def place(parts, x, y, z, yaw, s=1.0):
    """Parts moved into the world: scaled by `s`, turned `yaw` radians about +z (local +x -> (cos yaw, sin yaw)), then moved to (x, y, z). A `pivot` moves with them."""
    c, sn = np.cos(yaw), np.sin(yaw)

    def mv(V):
        V = np.asarray(V, dtype=float) * s
        return np.stack([V[:, 0] * c - V[:, 1] * sn + x, V[:, 0] * sn + V[:, 1] * c + y, V[:, 2] + z], axis=1)
    out = []
    for p in parts:
        q = dict(p, V=mv(p["V"]))
        if "pivot" in p:
            q["pivot"] = tuple(mv([p["pivot"]])[0])
        out.append(q)
    return out
