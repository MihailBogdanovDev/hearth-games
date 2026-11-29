"""World bake for the Hilltop Fair generator (docs/31 §4.2, §4.4): the numbers `COLOR_1` carries, computed once with a BVH of everything that stands. Needs mathutils.

Per vertex (smooth parts: the terrain) or per corner (flat parts: landmarks, merged props) the bake writes B = (sun visibility, AO, wind, 1):
  sun visibility  4 rays on a 1.2 degree disc about the sun direction, origin 0.04 m along the normal; the fraction that reaches the sun (1 where the face turns away);
  AO              12 cosine-weighted directions (a fixed Fibonacci set, turned about the normal by a per-vertex angle from `seed_for`), 6 m reach, floor 0.45;
  wind            `kit._wind` (foliage only: 0 up to the trunk top, smoothstep to 1 at the crown).
Occluders are the terrain, every static part and every tree / bush / rock instance expanded (tufts skipped). Moving things (balloons, sails, clouds) never occlude.
GPU-instanced props cannot be baked against the world (one mesh serves every placement): they carry sun = 1 and a self-only AO (`proto_bake`).
`water_colours` (bands + foam) lives here too: the lake and the river carry colour only. Every random angle comes from `common.seed_for`.
"""
import math

import numpy as np
from mathutils.bvhtree import BVHTree

from . import kit
from .common import hexlin, seed_for, smoothstep

SEED = 7
REACH = 2000.0                                  # sun rays run to the edge of the world


def _unit(A):
    return A / np.maximum(np.linalg.norm(A, axis=-1, keepdims=True), 1e-12)


def _tangents(N):
    """(n, 3) unit normals -> two unit vectors that complete a right-handed frame."""
    a = np.where(np.abs(N[:, 2:3]) < 0.9, np.array([[0.0, 0.0, 1.0]]), np.array([[1.0, 0.0, 0.0]]))
    t = _unit(np.cross(a, N))
    return t, np.cross(N, t)


def _hits(bvh, O, D, dist, chunk=200000):
    """bool (n,): does the ray (origin O[i], unit direction D[i]) hit the BVH within `dist`."""
    out = np.zeros(len(O), dtype=bool)
    cast = bvh.ray_cast
    for a in range(0, len(O), chunk):
        ol, dl = O[a:a + chunk].tolist(), D[a:a + chunk].tolist()
        out[a:a + chunk] = [cast(ol[i], dl[i], dist)[0] is not None for i in range(len(ol))]
    return out


def occluders(parts, protos, insts, skip=("tuft",)):
    """BVHTree of the world's static geometry: `parts` (dicts with V (n, 3) world, T (m, 3)), plus every instance in `insts` (dicts k, x, y, z, yaw, s, sz) whose kind
    does not start with one of `skip` (tufts are too small to shade anything). Pass only the instances that are NOT also in `parts` (merged kinds are parts already)."""
    Vs, Ts, off = [], [], 0
    for p in parts:
        V = np.asarray(p["V"], dtype=float)
        Vs.append(V)
        Ts.append(np.asarray(p["T"], dtype=np.int64) + off)
        off += len(V)
    by_kind = {}
    for it in insts:
        if any(it["k"].startswith(s) for s in skip):
            continue
        by_kind.setdefault(it["k"], []).append(it)
    for k, lst in sorted(by_kind.items()):
        q = protos[k]
        V0, T0 = np.asarray(q["V"], dtype=float), np.asarray(q["T"], dtype=np.int64)
        x = np.array([i["x"] for i in lst])[:, None]
        y = np.array([i["y"] for i in lst])[:, None]
        z = np.array([i["z"] for i in lst])[:, None]
        yaw = np.array([i["yaw"] for i in lst])[:, None]
        s = np.array([i["s"] for i in lst])[:, None]
        sz = np.array([i.get("sz", 1.0) for i in lst])[:, None]
        px, py, pz = V0[None, :, 0] * s, V0[None, :, 1] * s, V0[None, :, 2] * s * sz
        cs, sn = np.cos(yaw), np.sin(yaw)
        W = np.stack([px * cs - py * sn + x, px * sn + py * cs + y, pz + z], axis=2)          # (n_inst, n_v, 3)
        n, nv = W.shape[0], W.shape[1]
        Vs.append(W.reshape(-1, 3))
        Ts.append((T0[None, :, :] + (np.arange(n) * nv)[:, None, None] + off).reshape(-1, 3))
        off += n * nv
    V, T = np.concatenate(Vs), np.concatenate(Ts)
    return BVHTree.FromPolygons(V.tolist(), T.tolist(), all_triangles=True)


def sun_visibility(P, N, bvh, sun, rays=4, cone_deg=1.2, eps=0.04):
    """(n,) fraction of `rays` rays to the sun disc (full angle `cone_deg`) that are not blocked, from P + N * eps; 1 where N . sun <= 0 (the face turns away: the live
    light is zero there anyway)."""
    P, N = np.asarray(P, dtype=float), _unit(np.asarray(N, dtype=float))
    s = np.asarray(sun, dtype=float)
    s = s / np.linalg.norm(s)
    vis = np.ones(len(P))
    lit = (N @ s) > 0.0
    if not lit.any():
        return vis
    u = _unit(np.cross(s, [0.0, 0.0, 1.0]))
    v = np.cross(s, u)
    r = math.tan(math.radians(cone_deg / 2.0)) * 0.75
    ang = 2.0 * math.pi * np.arange(rays) / rays + math.pi / 4.0
    dirs = _unit(s[None, :] + r * (np.cos(ang)[:, None] * u[None, :] + np.sin(ang)[:, None] * v[None, :]))      # (rays, 3)
    idx = np.nonzero(lit)[0]
    O = np.repeat(P[idx] + N[idx] * eps, rays, axis=0)
    D = np.tile(dirs, (len(idx), 1))
    hit = _hits(bvh, O, D, REACH).reshape(len(idx), rays)
    vis[idx] = 1.0 - hit.mean(axis=1)
    return vis


def _fib_hemisphere(n):
    """n cosine-weighted directions about +z: (n, 3), the sines / cosines of a fixed Fibonacci set."""
    i = np.arange(n)
    u = (i + 0.5) / n
    phi = i * 2.399963229728653
    return np.stack([np.sqrt(u) * np.cos(phi), np.sqrt(u) * np.sin(phi), np.sqrt(1.0 - u)], axis=1), phi


def ambient_occlusion(P, N, bvh, rays=12, dist=6.0, eps=0.04, floor=0.45, seed=SEED, gamma=0.75):
    """(n,) ambient occlusion in [floor, 1]: `rays` cosine-weighted directions about N (the Fibonacci set turned about N by an angle per vertex from `seed_for` of the
    position in cm), the fraction that hits something within `dist` m, raised to `gamma` (< 1: a ray or two already reads, 12 rays are coarse), darkens to `floor`."""
    P, N = np.asarray(P, dtype=float), _unit(np.asarray(N, dtype=float))
    n = len(P)
    loc, phi = _fib_hemisphere(rays)
    q = np.round(P * 100.0).astype(np.int64)
    rot = np.array([(seed_for(seed, "ao", int(a), int(b), int(c)) & 0xFFFF) / 65536.0 * 2.0 * math.pi for a, b, c in q])
    t, b = _tangents(N)
    r0 = np.sqrt((np.arange(rays) + 0.5) / rays)
    ph = phi[None, :] + rot[:, None]                                         # (n, rays)
    D = (np.cos(ph)[..., None] * r0[None, :, None] * t[:, None, :] + np.sin(ph)[..., None] * r0[None, :, None] * b[:, None, :]
         + loc[None, :, 2:3] * N[:, None, :])
    O = np.repeat(P + N * eps, rays, axis=0)
    hit = _hits(bvh, O, _unit(D).reshape(-1, 3), dist).reshape(n, rays)
    return floor + (1.0 - floor) * (1.0 - hit.mean(axis=1) ** gamma)


def _tri_normals(V, T):
    return np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])


def vertex_normals(V, T):
    """Area-weighted vertex normals (n, 3); a vertex no triangle uses gets +z."""
    V, T = np.asarray(V, dtype=float), np.asarray(T, dtype=np.int64)
    fn = _tri_normals(V, T)
    N = np.zeros((len(V), 3))
    for k in range(3):
        np.add.at(N, T[:, k], fn)
    ln = np.linalg.norm(N, axis=1, keepdims=True)
    return np.where(ln > 1e-12, N / np.maximum(ln, 1e-12), np.array([[0.0, 0.0, 1.0]]))


PULL_MAX = 0.15                                 # ... but never more than this many metres (a 60 m grandstand roof is not sampled 15 m in)
SHRINK = 0.25                                   # flat faces are sampled this far from each corner towards the face centre (see `_flat_points`)


def _pull(P, c, shrink=SHRINK, cap=PULL_MAX):
    """Points P moved `shrink` of the way to c, but never more than `cap` m."""
    d = c - P
    ln = np.linalg.norm(d, axis=-1, keepdims=True)
    return P + d * np.minimum(shrink, cap / np.maximum(ln, 1e-12))


def _flat_points(V, T, shrink=SHRINK):
    """(m * 3, 3) sample points of a flat mesh's corners, pulled `shrink` of the way to their face's centre, at most `PULL_MAX` m. A box corner sits on the seam where the box meets the beam,
    the floor or its neighbour: sampled exactly there it reads as shadowed (the ray starts inside the neighbour), and a face would run from dark at the seam to lit away from
    it. Pulled in, the corner reads its own face."""
    P = V[T]
    c = P.mean(axis=1, keepdims=True)
    return _pull(P, c, shrink).reshape(-1, 3)


def bake_part(part, bvh, sun, seed=SEED):
    """A copy of `part` (V (n, 3) world, T, smooth, B optional) with B = (sun, AO, wind, 1) from the world BVH. Smooth parts (the terrain): per vertex, vertex normals, B (n, 4);
    flat parts: per corner, face normals, B (m, 3, 4). The wind column is kept from the incoming B when there is one (else 0)."""
    V, T = np.asarray(part["V"], dtype=float), np.asarray(part["T"], dtype=np.int64)
    old = part.get("B")
    out = dict(part)
    if part.get("smooth"):
        used = np.unique(T)
        N = vertex_normals(V, T)[used]
        P = V[used]
        B = np.zeros((len(V), 4))
        B[:, 0], B[:, 1], B[:, 3] = 1.0, 1.0, 1.0
        B[used, 0] = sun_visibility(P, N, bvh, sun)
        B[used, 1] = ambient_occlusion(P, N, bvh, seed=seed)
        if old is not None and np.asarray(old).ndim == 2:
            B[:, 2] = np.asarray(old)[:, 2]
        out["B"] = B
        return out
    fn = _unit(_tri_normals(V, T))
    P = _flat_points(V, T)
    N = np.repeat(fn, 3, axis=0)
    B = np.ones((len(P), 4))
    B[:, 0] = sun_visibility(P, N, bvh, sun)
    B[:, 1] = ambient_occlusion(P, N, bvh, seed=seed)
    B[:, 2] = 0.0
    if old is not None and np.asarray(old).ndim == 3:
        B[:, 2] = np.asarray(old)[..., 2].reshape(-1)
    out["B"] = B.reshape(len(T), 3, 4)
    return out


def wind_weights(proto):
    """(m, 3) wind weight per corner of a Proto: foliage -> `kit._wind` (0 up to the trunk top, smoothstep to 1 at the crown), else 0."""
    T = np.asarray(proto["T"], dtype=np.int64)
    if not proto.get("foliage"):
        return np.zeros((len(T), 3))
    V = np.asarray(proto["V"], dtype=float)
    return kit._wind(V, T, float(V[:, 2].max()), float(proto.get("trunk_top", 0.0)))


def proto_bake(proto, seed=SEED):
    """A copy of `proto` with B = (1, self-AO, wind, 1): sun is always 1 (a GPU-instanced mesh is lit live; the bake knows nothing of where it stands), the AO is the
    prop against itself only. Smooth protos (canopies) take one value per vertex from the averaged corner normals, so the exporter keeps their shared vertices."""
    V, T = np.asarray(proto["V"], dtype=float), np.asarray(proto["T"], dtype=np.int64)
    bvh = BVHTree.FromPolygons(V.tolist(), T.tolist(), all_triangles=True)
    if proto.get("smooth"):
        used = np.unique(T)
        Nc = proto.get("N")
        if Nc is not None:
            Nc = np.asarray(Nc, dtype=float)
            Nv = np.zeros((len(V), 3))
            for k in range(3):
                np.add.at(Nv, T[:, k], Nc[:, k, :] if Nc.ndim == 3 else Nc[T[:, k]])
            Nv = np.where(np.linalg.norm(Nv, axis=1, keepdims=True) > 1e-9, _unit(Nv), vertex_normals(V, T))
        else:
            Nv = vertex_normals(V, T)
        ao = np.ones(len(V))
        ao[used] = ambient_occlusion(V[used], Nv[used], bvh, seed=seed)
        AO = ao[T]
    else:
        fn = _unit(_tri_normals(V, T))
        AO = ambient_occlusion(_flat_points(V, T), np.repeat(fn, 3, axis=0), bvh, seed=seed).reshape(len(T), 3)
    B = np.stack([np.ones((len(T), 3)), AO, wind_weights(proto), np.ones((len(T), 3))], axis=2)
    out = dict(proto)
    out["B"] = B
    return out


def bake_loops(me, matrix, bvh, sun, seed=SEED):
    """Bake a Blender mesh in place (flat shading: face normals per corner, its `Bake` colour attribute): used for the ramps, which only exist after the world is built.
    `matrix` = the object's world matrix (4x4 list of lists)."""
    nl = len(me.loops)
    co = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    M = np.array(matrix, dtype=float)
    co = co @ M[:3, :3].T + M[:3, 3]
    lv = np.zeros(nl, dtype=np.int64)
    me.loops.foreach_get("vertex_index", lv)
    start = np.zeros(len(me.polygons), dtype=np.int64)
    me.polygons.foreach_get("loop_start", start)
    poly_of = np.repeat(np.arange(len(start)), np.diff(np.append(start, nl)))
    pn = np.zeros(len(start) * 3)
    me.polygons.foreach_get("normal", pn)
    pn = _unit(pn.reshape(-1, 3) @ M[:3, :3].T)
    P, N = co[lv], pn[poly_of]
    cen = np.add.reduceat(P, start, axis=0) / np.diff(np.append(start, nl))[:, None]
    P = _pull(P, cen[poly_of])                    # as `_flat_points`
    B = np.ones((nl, 4))
    B[:, 0] = sun_visibility(P, N, bvh, sun)
    B[:, 1] = ambient_occlusion(P, N, bvh, seed=seed)
    B[:, 2] = 0.0
    return B


def water_colours(V, shore_sd, pal, foam=3.0):
    """Water vertex colours (linear (n, 3)): shallow blending into deep from 6 to 14 m in from the shore, and foam in the first `foam` m (full foam within 0.3 * foam of the
    shore, outside it too). `shore_sd` = signed distance to the shore (m, < 0 inside); V is the vertex array (kept for the signature: the colour is a function of the distance)."""
    din = -np.asarray(shore_sd, dtype=float)
    deep, shallow, fo = (hexlin(pal[k]) for k in ("water_deep", "water_shallow", "water_foam"))
    t = smoothstep((din - 6.0) / 8.0)[:, None]
    col = shallow[None, :] * (1.0 - t) + deep[None, :] * t
    f = (1.0 - smoothstep((din - 0.3 * foam) / (0.7 * foam)))[:, None]
    return col * (1.0 - f) + fo[None, :] * f
