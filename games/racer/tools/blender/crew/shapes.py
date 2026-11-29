"""Part kits of the crew pipeline (docs/32 §3), numpy only. Also `squashed` (a Field authored in final space for a Rig-scaled character, Dart), `bulb_fingers` (long fingers with bulb tips on the finger bones) and `checker` (a paint field). Shapes are placed relative to the rig's bones by the recipes; what lives here is what more than
one character needs. Today: legs (one Field per leg, extracted and mirrored as a mesh), the two-jaw `snout` (Snaps), tails (polyline -> capsules, and the `tail_kart` path from the kart seat) and the clean low-poly garment trim (lapels, hem
band, ported from the spike `trimgeo.py`). Limbs, hands, heads and the other garments join as the characters that need them are rebuilt.
"""
import numpy as np

from crew.details import march
from crew.sdfkit import Field, box, cap, ell, plane


def leg(rig, side, p):
    """One leg as its own Field, on its own side of x = 0 (`side` "L" = +x; the caller extracts it and mirrors the MESH, so no surface ever crosses the midline).
    `p` = dict(thigh=(x, r_top, r_knee), knee_r, shin=(r_knee, r_ankle), flare (hem radius), gap (slot between the legs, m), k (smooth union), crotch (top of
    the slot, m)). The legs are carved by a rounded slot x < gap/2 below the crotch; above it they run into the pelvis, which is a shell of its own. A kneecap
    (an ellipsoid on the front of the knee) keeps a knee shape when the linear blend shrinks the ball. The field is cut at the hem (z .235) and at `p["top"]` (default 1.08 m; the part above the hip hides in the pelvis and the jacket)."""
    sg = 1.0 if side == "L" else -1.0
    S = "." + side
    hip, knee, ank = rig.head("DEF-thigh" + S), rig.head("DEF-shin" + S), rig.head("DEF-foot" + S)
    x0, r0, r1 = p["thigh"]
    x = sg * x0
    k = p["k"]
    kr = p["knee_r"]
    F = Field()
    top = hip[2] + 0.028
    F.add(cap((x, hip[1], top), (x, knee[1], knee[2]), r0, r1), k)                                    # thigh
    F.add(ell((x, knee[1] - 0.01, knee[2]), (kr, kr, kr)), k)                                         # knee ball
    F.add(ell((x, knee[1] - 0.01 - kr + 0.004, knee[2] - 0.02), (0.034, 0.024, 0.04)), 0.02)        # kneecap
    F.add(cap((x, knee[1] + 0.001, knee[2]), (x, ank[1], ank[2]), p["shin"][0], p["shin"][1]), k)     # shin
    F.add(cap((x, ank[1] - 0.004, 0.34), (x, ank[1], 0.12), p["shin"][0], p["flare"]), k)            # bootcut flare
    gap = p["gap"]
    cz = p.get("crotch", 0.88)
    F.sub(box((sg * (gap / 2 - 0.4), 0.03, cz - 0.5), (0.4, 0.4, 0.5), rnd=0.006), 0.018)
    F.cut(plane((0, 0, -1), -p.get("hem", 0.235)), 0.008)                                                           # hem (`p["hem"]`, default 23.5 cm)
    F.cut(plane((0, 0, 1), p.get("top", 1.08)), 0.01)
    F.cut(plane((-sg, 0, 0), -0.006), 0.004)                                                          # never reach the midline (the top hides in the pelvis)
    return F


def tail_field(pts, rad, sc=(1, 1, 0.8), k=0.05):
    """A tail: one round-cone capsule per polyline segment, smooth-unioned (spike forms.tail_field)."""
    F = Field()
    for a, b, ra, rb in zip(pts[:-1], pts[1:], rad[:-1], rad[1:]):
        F.add(cap(a, b, ra, rb, sc=sc), k)
    return F


def resample(pts, n):
    """`n` + 1 points spaced evenly by arc length along the polyline `pts` (the first and last kept): the joints of an `n`-bone spring chain along a modelled tail."""
    P = np.asarray(pts, float)
    d = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    t = np.linspace(0.0, d[-1], n + 1)
    return [tuple(float(np.interp(x, d, P[:, k])) for k in range(3)) for x in t]


def spr_tail(shells, bones):
    """Weights for every `tail` shell follow the spring chain `bones` (rule `chain_spr:SPR_tail`); `tail_kart` and the body stay as they are (Ruling 11)."""
    for sh in shells:
        if sh["node"] == "tail":
            sh["rule"] = "chain_spr:SPR_tail"
            sh["chain"] = list(bones)
    return shells


def kart_tail_path(seat, waypoints, hip=(0.0, 0.05, 0.917), ks=1.6 / 1.8):
    """The `tail_kart` path in character space: kart seat-space waypoints (kart model scale 1.6 against the 1.8 m character) moved so the seat is the
    hips. Returns the points; the radii of that tail are the caller's, divided by `ks` (spike forms.kart_points)."""
    seatp = np.asarray(seat, float) + np.array([0, 0, 0.12])
    hip = np.asarray(hip, float)
    return [hip + (np.asarray(p, float) - seatp) / ks for p in waypoints]


def lapel_mesh(Jn, sg, poly, rows=18, cols=3, z0=1.05, z1=1.58, x_in=None):
    """A lapel plate on the jacket surface `Jn` (a Field): `poly` is its outline in (x, z), `sg` the side (+1 / -1). The top layer lies 7-15 mm over the
    surface, a skirt closes the edge. -> (V, T)."""
    poly = np.array(poly)
    x_in = x_in or (lambda z: 0.036 + 0.056 * np.clip((z - 0.96) / 0.66, 0, 1) + 0.003)

    def x_out(z):
        xs = []
        for a, b in zip(poly, np.roll(poly, -1, 0)):
            if (a[1] - z) * (b[1] - z) < 0:
                xs.append(a[0] + (z - a[1]) * (b[0] - a[0]) / (b[1] - a[1]))
        return max(xs) if xs else None

    top, bot, nrm = [], [], []
    for z in np.linspace(z0, z1, rows):
        xo = x_out(z)
        xi = x_in(z)
        if xo is None or xo - xi < 0.022:
            continue
        rt, rb, rn = [], [], []
        for j in range(cols + 1):
            x = xi + (xo - xi) * j / cols
            p, n = march(Jn, (x, -0.5, z), (0, 1, 0), 0.8)
            if p is None:
                p = np.array([x, -0.2, z])
                n = np.array([0, -1.0, 0])
            rt.append(p + n * (0.007 + 0.008 * j / cols))
            rb.append(p - n * 0.004)
            rn.append(n)
        top.append(rt)
        bot.append(rb)
        nrm.append(rn)
    top = np.array(top)
    bot = np.array(bot)
    nrm = np.array(nrm)
    R = len(top)
    C = cols + 1
    V = np.vstack([top.reshape(-1, 3), bot.reshape(-1, 3)])
    N = np.vstack([nrm.reshape(-1, 3), nrm.reshape(-1, 3)])
    ix = lambda i, j: i * C + j
    bx = lambda i, j: R * C + i * C + j
    T = []
    for i in range(R - 1):
        for j in range(C - 1):
            T += [(ix(i, j), ix(i, j + 1), ix(i + 1, j + 1)), (ix(i, j), ix(i + 1, j + 1), ix(i + 1, j))]
    ctr = top.reshape(-1, 3).mean(0)
    for edge in ([(i, 0) for i in range(R)], [(i, C - 1) for i in range(R)], [(0, j) for j in range(C)], [(R - 1, j) for j in range(C)]):
        for (i0, j0), (i1, j1) in zip(edge[:-1], edge[1:]):
            T += [(ix(i0, j0), ix(i1, j1), bx(i1, j1)), (ix(i0, j0), bx(i1, j1), bx(i0, j0))]
    T = np.array(T)
    P = V[T]
    fn = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
    cen = P.mean(1)
    ref = N[T].mean(1)
    skirt = (T >= R * C).any(1)                       # skirt triangles face away from the plate centre
    ref = np.where(skirt[:, None], cen - ctr, ref)
    flip = (fn * ref).sum(1) < 0
    T[flip] = T[flip][:, ::-1]
    if sg < 0:
        V = V * np.array([-1, 1, 1])
        T = T[:, ::-1]
    return V, T


def hem_mesh(Jn, zs=(0.988, 1.012, 1.044), offs=(0.004, 0.0095, 0.0035), N=64, center=(0, 0.05)):
    """A hem band around the jacket surface `Jn`: rings at heights `zs`, each pushed out by `offs`. -> (V, T)."""
    phis = np.radians(np.linspace(15, 345, N))
    V = []
    Nn = []
    for z, o in zip(zs, offs):
        for ph in phis:
            d = np.array([np.sin(ph), -np.cos(ph), 0.0])
            org = np.array([center[0], center[1], z]) + d * 0.45
            p, n = march(Jn, org, -d, 0.6)
            if p is None:
                p = np.array([center[0], center[1], z]) + d * 0.2
                n = d
            V.append(p + n * o)
            Nn.append(n)
    V = np.array(V)
    Nn = np.array(Nn)
    T = []
    for r in range(len(zs) - 1):
        for i in range(N - 1):
            a, b, c, e = r * N + i, r * N + i + 1, (r + 1) * N + i + 1, (r + 1) * N + i
            T += [(a, b, c), (a, c, e)]
    T = np.array(T)
    P = V[T]
    fn = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
    ref = Nn[T].mean(1)
    flip = (fn * ref).sum(1) < 0
    T[flip] = T[flip][:, ::-1]
    return V, T


def snout(F, root, tip, up, lo, flat, k, teeth):
    """A two-jaw snout (Snaps; it runs along y, `seam` interpolates on y only; every parameter is the recipe's): an upper and a lower jaw, each a flattened round cone from `root` to `tip` (points on the axis, x = 0), added to `F`. `up` / `lo` =
    (dz of the jaw axis from the snout axis, radius at the root, radius at the tip); `flat` = the z scale of each section (a croc snout is wide and flat); `k` blends the
    jaws, so the crease between them is the lip seam. Both jaws belong to the head (the caller tags the shell: 100 % `DEF-head`).
    Returns anchors: `seam(y)` -> z of the crease (the mean of the two jaw axes, along the snout), `length` (root to tip, m), `nose` (the top of the tip) and `teeth`: `teeth`
    rays (origin, direction, seam z) hanging from the upper lip on each side of the +x half (x > 0; the caller mirrors), spaced along the snout, plus one at the front."""
    root, tip = np.asarray(root, float), np.asarray(tip, float)
    du, ru0, ru1 = up
    dl, rl0, rl1 = lo
    for dz, r0, r1, fl in ((du, ru0, ru1, flat[0]), (dl, rl0, rl1, flat[1])):
        F.add(cap(root + [0, 0, dz], tip + [0, 0, dz], r0, r1, sc=(1, 1, fl)), k)

    def seam(y):
        t = np.clip((np.asarray(y, float) - root[1]) / (tip[1] - root[1]), 0.0, 1.0)
        return root[2] + 0.5 * (du + dl) + t * (tip[2] - root[2])

    ys = np.linspace(root[1] - 0.03, tip[1] + 0.04, teeth)
    rays = [(np.array([0.5, y, seam(y) + 0.012]), np.array([-1.0, 0.0, 0.0]), float(seam(y))) for y in ys]
    rays.append((np.array([0.024, tip[1] - 0.5, seam(tip[1]) + 0.012]), np.array([0.0, 1.0, 0.0]), float(seam(tip[1]))))
    return dict(seam=seam, length=float(np.linalg.norm(tip - root)), nose=tip + np.array([0.0, 0.0, du + ru1 * flat[0]]), teeth=rays)


def squashed(S):
    """A `Field` class whose primitives are authored in the FINAL (squashed) space of a character that carries a `Rig` scale `S` (Dart: 1.12, 0.8, 1.12): every primitive
    and plane is evaluated at `P * S`, its bounding box divided by `S`, so the extracted mesh is the model pre-compensated for the squash (it renders at the authored
    size once the Rig scale is applied). Distances are not metric in model space (a factor of 0.8 to 1.12); smooth-union radii and the zero set are what the recipe
    authors. `S` is required (no default): the recipe passes its own SQUASH."""
    S = np.asarray(S, float)
    assert S.shape == (3,) and (S > 0).all(), "squashed: S = three positive scales"

    def wrap(prim):
        f, bb = prim
        return (lambda P: f(np.asarray(P, float) * S)), (None if bb is None else (np.asarray(bb[0]) / S, np.asarray(bb[1]) / S))

    class SquashField(Field):
        def add(self, prim, k=0.0):
            return super().add(wrap(prim), k)

        def sub(self, prim, k=0.0):
            return super().sub(wrap(prim), k)

        def cut(self, prim, k=0.0):
            return super().cut(wrap(prim), k)

    SquashField.S = S
    return SquashField


def bulb_fingers(F, chains, fan, r0, r1, bulb, ext, k=0.008, lead=0.35):
    """Long fingers with round bulb tips, built ON the finger bones (Dart's hands): `chains` = one polyline per digit, the head of its first bone to the tail of its
    last (in the space of `F`; the recipe takes them from the rig), so the capsules follow the bones. Each finger runs on past its last tail by `ext` along the last
    bone's direction plus the lateral offset `fan[i]` (the fingers spread out so the bulbs do not merge), tapering from radius `r0` to `r1`, and ends in a sphere of
    radius `bulb` whose centre is `lead * bulb` beyond the end. Returns (bulb centres, segments): the centres are for the paint, each segment `(last bone tail, bulb centre, shaft radius, bulb radius)` is the run the digit's weights follow (`weights.bulb_w`: a bulb nearer a neighbouring bone than its own, because of the fan, still follows its own `.03`). The bulbs lie ext + |fan| + lead * bulb past the last bone tail (about 11 cm for a fanned outer finger); `weights.finger_w` takes the NEAREST segment (a Gaussian shifted by the nearest distance, never underflowing), which is the last bone, so the bulbs follow it."""
    tips, segs = [], []
    for pts, fv in zip(chains, fan):
        p = [np.asarray(q, float) for q in pts]
        d = p[-1] - p[-2]
        d /= np.linalg.norm(d)
        end = p[-1] + d * ext + np.asarray(fv, float)
        path = p + [end]
        n = len(path) - 1
        for i, (a, b) in enumerate(zip(path[:-1], path[1:])):
            F.add(cap(a, b, r0 + (r1 - r0) * i / n, r0 + (r1 - r0) * (i + 1) / n), k)
        e = end - p[-1]
        e = e / max(np.linalg.norm(e), 1e-9)
        c = end + e * bulb * lead
        F.add(ell(c, (bulb,) * 3), k)
        tips.append(c)
        segs.append((p[-1], c, r1, bulb))
    return tips, segs


def checker(u, v, su, sv):
    """A checkerboard as a METRIC signed field for the paint iso-cut: the distance (m, in the units of `u`, `v`) to the nearest cell edge, negative on the odd squares
    (painted), positive on the even ones, zero on every edge. `u` and `v` are lengths (a curved surface passes its arc length, never an angle) and `su`, `sv` the cell
    sizes in the same unit. Keep the cells large (3 cm and more): each edge the cut crosses adds triangles, and a paint island under 1.5 cm2 is relabelled."""
    u, v = np.asarray(u, float), np.asarray(v, float)
    fu, fv = u / su, v / sv
    du = np.minimum(fu - np.floor(fu), np.ceil(fu) - fu) * su
    dv = np.minimum(fv - np.floor(fv), np.ceil(fv) - fv) * sv
    odd = (np.floor(fu).astype(np.int64) + np.floor(fv).astype(np.int64)) % 2 == 1
    return np.where(odd, -1.0, 1.0) * np.minimum(du, dv)
