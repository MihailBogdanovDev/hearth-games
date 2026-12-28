"""Silk v2, the boss (docs/36 §4f). Cages only (crew2/cage.py), placed by hand round the shared rig. Numpy only.

The snake everybody else works for: a cobra hood spread behind an S of a neck, a broad flat head, half-shut slit eyes behind gold round glasses, two fangs, a forked tongue. Cream
hat with a gold band, a long plum coat to the knee with gold edges, a gold shirt open at the neck, white flared trousers, pointed snakeskin shoes, rings, two metres of banded tail.
Kit: 1 = coat (body and sleeves), 2 = its lapels and cuffs.

Bones: `SPR_neck_1..5` along NECK_PTS (child of DEF-neck, beside DEF-head) and `SPR_tail_1..10`, as v1, so the games' spring settings hold. Neck and hood share one weight rule (`neck_w`).
"""
import numpy as np

from crew import shapes, weights
from crew.palette import REGION as R
from crew2.cage import V3, Cage, ball, ring, spike, tube, unit
from crew2.parts import P, X, Y, Z, brush, eye, hands, join, legrow, lerp_rows, open_row, oval, pad, shell_at, vring, yloft
from crew2.weigh import finger_chain, foot_w, sleeve_w, trouser_w

ID = "silk"
SQUASH = None
SWATCH = {
    "skin": "#e8a2a0", "rose": "#a8465c", "belly": "#f8e2cc", "belly2": "#dcae9c", "hoodin": "#b8566a", "mouth": "#4a0f1e", "tongue": "#e0283c", "eye": "#ffe67a", "pupil": "#141018", "lid": "#b85f6c", "teeth": "#fff6de", "nose": "#6e2a3a",
    "hat": "#efe4cc", "hat2": "#cdbd9c", "gold": "#f2b52e", "coat": "#5a2a6e", "lining": "#2c1238", "edge": "#f2b52e", "trim": "#32143f", "shirt": "#d99a24", "shirt2": "#8a4a14",
    "belt": "#1c1a20", "trousers": "#f1ece2", "trousers2": "#b9b0a6", "shoe": "#7a2438", "sole": "#241820", "claw": "#6e2a3a",
}
SLEEVE, CUFF, BROW, HAT, BAND, HOOD, SPEC, LID, LAPEL, COLLAR = 17, 18, 19, 20, 21, 22, 24, 23, 25, 26

# the S of the neck: the bone chain, and the axis of everything round it (as v1)
NECK_PTS = [(0.0, 0.0105, 1.4876), (0.0, -0.045, 1.565), (0.0, -0.105, 1.65), (0.0, -0.095, 1.745), (0.0, -0.025, 1.835), (0.0, 0.005, 1.925)]
NECK_BONES = ["SPR_neck_%d" % i for i in range(1, 6)]
NECK_R, NECK_COL, NECK_BLEND = .155, 1.875, .09

TAIL_PATH = [(0, .12, .86), (0, .30, .70), (.02, .46, .52), (.06, .56, .34), (.12, .58, .17), (.22, .52, .085), (.34, .40, .075), (.42, .22, .065), (.42, .03, .052), (.36, -.12, .046), (.24, -.20, .04)]
TAIL_R = [.092, .098, .098, .092, .086, .078, .068, .058, .046, .032, .010]
TAIL_KART_SEAT = [(0, .38, .52), (0, .45, .55), (.02, .53, .58), (.07, .60, .60), (.13, .66, .58), (.18, .72, .52), (.20, .80, .50), (.17, .88, .54)]
TAIL_KART_R = [.072, .070, .066, .060, .052, .042, .032, .010]
DEFAULT_SEAT = (0.0, 0.32, 0.35)
TAIL_KART = None
TAIL_BONES = ["SPR_tail_%d" % i for i in range(1, 11)]
CHAINS = [("SPR_neck", "DEF-neck", NECK_PTS), ("SPR_tail", "DEF-hips", TAIL_PATH)]
ANCHORS = dict(crotch_z=0.76)
BUDGET = dict(body=18400, tail=900, tail_kart=700)
VERIFY = dict(neck_r=NECK_R, neck_col=NECK_COL, neck_axis=NECK_PTS, toe_reach=(0.330, 0.03), knee_verts=60)


def configure(seat=DEFAULT_SEAT):
    global TAIL_KART
    TAIL_KART = shapes.kart_tail_path(seat, TAIL_KART_SEAT)


def neck_y(z):
    return float(np.interp(z, [p[2] for p in NECK_PTS], [p[1] for p in NECK_PTS]))


def neck_w(V, rig):
    """Neck and hood together: along the spring chain, whole into the head at the top, into DEF-neck at the foot. No wall as in v1's rule: the hood is wider than the neck."""
    top = weights.ss((V[:, 2] - (NECK_COL - NECK_BLEND)) / NECK_BLEND)
    low = 1 - weights.ss((V[:, 2] - rig.head("DEF-neck")[2]) / .05)
    W = weights.chain_spr_w(V, NECK_BONES, rig) * ((1 - top) * (1 - low))[:, None]
    W[:, rig.index["DEF-head"]] += top
    W[:, rig.index["DEF-neck"]] += (1 - top) * low
    return W


# ---------------------------------------------------------------- head
#        y      w     top    bottom
UPPER = [(.090, .070, 2.025, 1.955),
         (.055, .125, 2.050, 1.942),
         (-.010, .164, 2.062, 1.938),
         (-.075, .172, 2.060, 1.940),
         (-.135, .154, 2.046, 1.944),
         (-.195, .126, 2.022, 1.946),
         (-.250, .106, 2.002, 1.947),
         (-.300, .088, 1.990, 1.950),
         (-.332, .058, 1.980, 1.955),
         (-.342, .030, 1.973, 1.960)]
LOWER = [(.060, .090, 1.942, 1.908),
         (.0, .146, 1.944, 1.888),
         (-.070, .156, 1.945, 1.880),
         (-.140, .136, 1.946, 1.882),
         (-.210, .112, 1.946, 1.888),
         (-.270, .092, 1.946, 1.897),
         (-.312, .064, 1.946, 1.910),
         (-.324, .034, 1.946, 1.922)]


def r_mark(Q):
    """Two dark diamonds down the snout. (A stripe through the eyes was tried: at racer size it joined eyes, lids and glasses into one black blot.)"""
    x, y, z = np.abs(Q[:, 0]), Q[:, 1], Q[:, 2]
    d = np.minimum(np.abs(y + .235) + 1.1 * x - .034, np.abs(y + .300) + 1.1 * x - .020)
    return np.where(z > 1.97, d, 9.0)


def smirk(V):
    """His left mouth corner pulls up."""
    x = np.clip((V[:, 0] - .01) / .13, 0, 1)
    k = np.exp(-((V[:, 1] + .16) / .11) ** 2) * np.clip((V[:, 2] - 1.87) / .05, 0, 1) * np.clip((2.02 - V[:, 2]) / .06, 0, 1)
    out = V.copy()
    out[:, 2] += .024 * x * x * (3 - 2 * x) * k
    return out


def head_pieces():
    out = [P("skull", yloft(UPPER, 14, lambda i, j: 0, .45, 2.5).solid(1), ("skin", 0, R["head"]), tags=("head",), spots=[("rose", 0, R["head"], r_mark)]),
           P("jaw", yloft(LOWER, 10, lambda i, j: 0, .55, 2.5).solid(1), ("belly", 0, R["muzzle"]), tags=("head",))]
    dark = Cage()
    dark.loft([ring(12, (0, y, z), X, Z, w, .012, 3, lv=0) for y, w, z in ((.03, .118, 1.943), (-.03, .150, 1.944), (-.09, .156, 1.945), (-.16, .132, 1.946), (-.23, .108, 1.947), (-.29, .086, 1.948), (-.325, .056, 1.950), (-.336, .028, 1.952))], 0)
    out.append(P("mouth", dark.solid(0), ("mouth", 0, R["mouth"]), tags=("head",)))
    fangs = [spike((sx * .070, -.300, 1.957), (sx * .074, -.306, 1.900), .0155, 6, 0, Y, .9).solid(0) for sx in (1, -1)]
    out.append(P("fangs", join(fangs), ("teeth", 0, R["teeth"]), tags=("head",)))
    tg = [tube([(.018, -.300, 1.944), (.022, -.350, 1.940), (.026, -.395, 1.922)], [.013, .013, .012], 6, 0, Z, .6, lv=0).solid(0)]
    tg += [tube([(.026, -.385, 1.925), (.026 + sx * .016, -.425, 1.912), (.026 + sx * .036, -.455, 1.916)], [.0105, .009, .003], 5, 0, Z, .7, lv=0).solid(0) for sx in (1, -1)]
    out.append(P("tongue", join(tg), ("tongue", 0, R["accent"]), tags=("head",)))
    out += eye((.088, -.146, 2.024), .058, (.34, -1, .06), pupil=(.0095, .0270), look=(.05, -.02), lid=(74, 52, 14), sw=("eye", "pupil", "lid"), region=R["head"])
    out += glasses() + hat()
    for p in out:
        p.update(neck_r=NECK_R, neck_col=NECK_COL, neck_axis=NECK_PTS)
        if p["name"] in ("skull", "jaw", "mouth", "fangs"):
            p["warp"] = smirk
    return out + neck()


def glasses():
    """Gold round glasses, slid down the snout in front of the eyes; no lenses, so the eyes stay."""
    ms = []
    n = unit((0, -1, .18))
    v = unit(np.cross(X, n))
    v = v if v[2] > 0 else -v
    t = 2 * np.pi * np.arange(17) / 16
    for sx in (1, -1):
        c = V3(sx * .086, -.262, 2.054)
        ms.append(tube([c + .058 * (np.cos(a) * X + np.sin(a) * v) for a in t], [.0130] * 17, 6, 0, n, 1.0, lv=0).solid(0))
        ms.append(tube([c + V3(sx * .056, .006, .006), (sx * .166, -.170, 2.040), (sx * .182, -.050, 2.030)], [.0110, .0100, .0090], 5, 0, Z, 1.0, lv=0).solid(0))
    ms.append(tube([(-.034, -.264, 2.058), (0, -.270, 2.064), (.034, -.264, 2.058)], [.0125] * 3, 6, 0, Z, 1.0, lv=0).solid(0))
    return [P("glasses", join(ms), ("gold", 0, R["head"]), tags=("head",))]


def hat():
    """A wide-brimmed cream hat, tipped back and to his right, with a gold band."""
    c0, up = V3(-.004, .010, 2.050), unit((-.09, .15, 1))
    u = unit(np.cross(Y, up))
    u = u if u[0] > 0 else -u
    f = np.cross(up, u)
    def rg(k, h, rx, ry, lift=0.0, lv=1):
        r = ring(k, c0 + up * h, u, f, rx, ry, 2.0, lv=lv)
        d = np.abs((r - c0) @ u) / max(rx, 1e-6)
        return r + up * (lift * d ** 2)[:, None]                        # the sides of the brim roll up
    b = Cage()
    b.loft([rg(18, -.006, .140, .140), rg(18, -.010, .215, .190, .012), rg(18, -.002, .272, .222, .050), rg(18, .012, .274, .224, .054), rg(18, .010, .215, .190, .014), rg(18, .012, .140, .140)], 0)
    out = [P("brim", b.solid(1), ("hat", 0, HAT), tags=("head",))]
    k = Cage()
    rows = [(-.004, .158, .164), (.030, .156, .162), (.075, .150, .154), (.112, .138, .140), (.126, .110, .108), (.112, .060, .056)]
    rs = [rg(14, *r) for r in rows]
    rs[3] = rs[3] - up * (.018 * np.exp(-(((rs[3] - c0) @ u) / .05) ** 2))[:, None]        # the pinch
    k.loft(rs, 0)
    out.append(P("crown", k.solid(1), ("hat", 0, HAT + 7), tags=("head",)))
    bd = Cage()
    bd.loft([rg(20, h, w, d, 0, 0) for h, w, d in ((.012, .150, .156), (.012, .166, .172), (.050, .162, .168), (.050, .146, .152))], 0)
    out.append(P("band", bd.solid(0), ("gold", 0, BAND), tags=("head",)))
    return out


def neck():
    """The S of the neck with a pale banded front, and the cobra hood spread behind it, a pair of dark eyes on its back."""
    c = Cage()
    rad = lambda z: float(np.interp(z, [1.42, 1.50, 1.62, 1.74, 1.85, 1.96], [.108, .106, .100, .098, .104, .112]))
    zs = (1.42, 1.49, 1.555, 1.62, 1.685, 1.75, 1.815, 1.88, 1.955)
    c.loft([vring(12, (0, neck_y(z), z), rad(z), rad(z) * .98, rad(z) * .98) for z in zs], lambda i, j: (1 if i % 2 else 2) if 1 <= j <= 4 else 0, (0, 0))
    kw = dict(neck_r=NECK_R, neck_col=NECK_COL, neck_axis=NECK_PTS)
    out = [P("neck", c.solid(1), {0: ("skin", 0, R["skin"]), 1: ("belly", 0, R["muzzle"]), 2: ("belly2", 0, R["muzzle"])}, "head_spr", weigh=neck_w, **kw)]
    h = Cage()
    rows = [(1.530, .070, .040), (1.590, .120, .038), (1.660, .180, .034), (1.735, .236, .032), (1.805, .250, .032), (1.865, .214, .034), (1.915, .146, .038), (1.945, .080, .034)]
    h.loft([ring(14, (0, neck_y(z) + .082, z), X, Y, w, t, 2.0) + np.stack([np.zeros(14), -.034 * (np.cos(2 * np.pi * np.arange(14) / 14)) ** 2, np.zeros(14)], 1) for z, w, t in rows], lambda i, j: 1 if j >= 7 else 0, (0, 0))
    def spec(Q):
        """The spectacle mark on the back of the hood, a dark rim inside its front."""
        x, y, z = np.abs(Q[:, 0]), Q[:, 1], Q[:, 2]
        back = y - np.array([neck_y(v) for v in z]) - .082 + .034 * (x / .25) ** 2
        disc = np.hypot(x - .100, (z - 1.800) * .85) - .046
        link = np.maximum(np.abs(z - (1.728 + .5 * x)) - .015, x - .062)
        return np.where(back > 0, np.minimum(disc, link), 9.0)
    return out + [P("hood", h.solid(1), {0: ("skin", 0, HOOD), 1: ("hoodin", 0, HOOD)}, "head_spr", weigh=neck_w, spots=[("rose", 0, SPEC, spec)], **kw)]


# ---------------------------------------------------------------- body
#         z     y     rx    front  back   (the shirt; the coat sits COAT grow outside it)
TORSO = [(.890, .020, .160, .124, .130),
         (.960, .018, .160, .122, .132),
         (1.060, .012, .160, .122, .132),
         (1.160, .008, .172, .130, .136),
         (1.260, .004, .194, .146, .144),
         (1.340, .006, .204, .146, .150),
         (1.410, .012, .188, .128, .146),
         (1.470, .014, .150, .106, .130),
         (1.522, .012, .114, .094, .110),
         (1.565, .010, .088, .082, .090)]


def torso_at(z):
    return lerp_rows(TORSO, z)


def front_y(z, x=0.0, grow=0.0):
    """y of the chest at height z and offset x."""
    y, rx, f, _ = torso_at(z)
    q = max(0.0, 1 - (abs(x) / (rx + grow)) ** 2.2)
    return y - (f + grow) * q ** (1 / 2.2)


#         z     grow  open half angle (deg)
COAT = [(.560, .118, 34), (.578, .124, 34), (.700, .104, 32), (.820, .080, 30), (.920, .058, 28), (1.040, .044, 26), (1.140, .040, 27), (1.240, .040, 29), (1.340, .040, 32), (1.420, .042, 37), (1.475, .042, 46), (1.510, .038, 58)]


def coat_w(V, rig):
    """The skirt of the coat goes with the trouser leg under it (knee and all of the shin put on the thigh), and only the middle of the back hangs from the hips, so a stride opens it
    and no leg comes through it."""
    W = weights.body_w(V, rig, "DEF-neck")
    L = weights.leg_w(V, rig)
    for S in (".L", ".R"):
        for b in ("DEF-shin", "DEF-foot", "DEF-toe"):
            L[:, rig.index["DEF-thigh" + S]] += L[:, rig.index[b + S]]
            L[:, rig.index[b + S]] = 0
    a = weights.ss((np.abs(V[:, 0]) - .006) / .110)[:, None]
    L = L * a
    L[:, rig.index["DEF-hips"]] += 1 - a[:, 0]
    t = weights.ss((1.02 - V[:, 2]) / .14)[:, None]
    return W * (1 - t) + L * t


def on_coat(deg, z, lift=0.0):
    g = lerp_rows(COAT, z)[0]
    return shell_at(np.radians(float(deg)), z, *torso_at(max(z, .89)), g + lift)


def coat():
    c = Cage()
    n, m = 14, 18
    rows = [(COAT[0][0] + .030, COAT[0][1] - .030, COAT[0][2])] + COAT + [(COAT[-1][0] - .02, COAT[-1][1] - .036, COAT[-1][2])]
    c.loft([open_row(z, g, d, torso_at(max(z, .89)), n) for z, g, d in rows], lambda i, j: 2 if j in (0, m - 2) else 1 if i == 1 or j in (1, m - 3) else 0, (None, None), closed=False)
    out = [P("coat", c.solid(1), {0: ("coat", 1, R["top"]), 1: ("edge", 0, LAPEL + 3), 2: ("lining", 0, R["trim"])}, "body", tags=("garment",), weigh=coat_w)]
    half = [(27.5, 1.080, .004, .012), (29, 1.170, .012, .036), (32, 1.260, .018, .056), (36, 1.350, .022, .070), (43, 1.420, .022, .072), (58, 1.475, .018, .066), (88, 1.520, .000, .058), (126, 1.535, .000, .056)]
    pts = [V3(*on_coat(d, min(z, 1.50), l)[:2], z) for d, z, l, _ in half]
    pts = pts + [V3(0, on_coat(180, 1.50)[1], 1.538)] + [p * V3(-1, 1, 1) for p in pts[::-1]]
    rr = [r for *_, r in half]
    out.append(P("lapels", tube(pts, rr + [.056] + rr[::-1], 7, 0, Z, .55).solid(1), ("trim", 2, LAPEL), "body", tags=("garment",)))
    return out


def shirt():
    c = Cage()
    rows = [(.890, .014, .130, .100, .110)] + TORSO
    c.loft([vring(16, (0, y, z), rx, f, b, 2.2)[:9] for z, y, rx, f, b in rows], 0, (None, None), closed=False)
    out = [P("shirt", c.solid(1), ("shirt", 0, R["under"]), "body", tags=("garment",), spots=[("belly", 0, R["muzzle"], lambda Q: np.abs(Q[:, 0]) - .42 * (Q[:, 2] - 1.300))])]
    fn = lambda a, b, l: V3(a, front_y(b, abs(a), l), b)
    d = [pad(fn, [(x, z - .036), (x + .024, z), (x, z + .036), (x - .024, z)], .006) for x in (-.040, .040) for z in (1.000, 1.090, 1.180)] + [pad(fn, [(0, z - .036), (.024, z), (0, z + .036), (-.024, z)], .006) for z in (1.045, 1.135, 1.225)]
    out.append(P("diamonds", join(d), ("shirt2", 0, SPEC), "nearest_v", tags=("detail",)))
    b = Cage()
    b.loft([vring(16, (0, .018, z), w, f, bk, 2.2, 0) for z, w, f, bk in ((.878, .150, .115, .125), (.882, .172, .137, .146), (.930, .172, .137, .146), (.934, .150, .115, .125))], 0)
    out.append(P("belt", b.solid(0), ("belt", 0, R["accent"]), "body", tags=("garment",)))
    k = Cage()
    k.loft([ring(12, (0, y, .906), X, Z, w, h, 2, lv=0) for y, w, h in ((-.112, .044, .036), (-.136, .044, .036), (-.146, .030, .024))], 0)
    out.append(P("buckle", k.solid(0), ("gold", 0, R["metal"]), "nearest", tags=("detail",)))
    return out


#            x     ry     rz     z     label
SLEEVE_R = [(.090, .056, .058, 1.434, 0), (.118, .092, .096, 1.434, 0), (.180, .114, .120, 1.440, 0), (.260, .102, .106, 1.440, 0), (.350, .092, .094, 1.440, 0), (.425, .096, .098, 1.440, 0),
            (.490, .090, .094, 1.438, 0), (.620, .104, .112, 1.432, 0), (.632, .118, .126, 1.430, 1), (.720, .134, .144, 1.424, 1), (.724, .118, .126, 1.426, 1), (.690, .080, .084, 1.434, 2)]


def sleeves():
    c = Cage()
    c.loft([ring(10, (x, .066, z), -Y, Z, ry, rz, 2.0) for x, ry, rz, z, _ in SLEEVE_R], lambda i, j: SLEEVE_R[i + 1][4], (0, 2))
    return [P("sleeve", c.solid(1, True), {0: ("coat", 1, SLEEVE), 1: ("trim", 2, CUFF), 2: ("lining", 0, R["trim"])}, "sleeve", tags=("garment",), weigh=sleeve_w)]


#        z     x     y     inside outside front back  label
TROUSER = [(.925, .078, .018, .060, .078, .112, .122, 0), (.850, .096, .014, .080, .090, .124, .130, 0), (.720, .106, .008, .086, .092, .116, .122, 0), (.580, .108, .002, .078, .082, .102, .104, 0), (.515, .108, .000, .077, .081, .100, .102, 0),
           (.440, .110, .004, .078, .084, .100, .106, 0), (.280, .114, .008, .088, .108, .124, .136, 0), (.120, .118, .010, .094, .134, .150, .160, 0), (.085, .118, .010, .094, .138, .154, .164, 0), (.100, .118, .010, .074, .100, .116, .126, 1)]


def legs():
    pv = Cage()
    pv.loft([vring(16, (0, .016, z), w, f, b, 2.3, 0) for z, w, f, b in ((.765, .060, .058, .070), (.785, .110, .092, .106), (.830, .156, .112, .128), (.890, .166, .126, .140), (.925, .160, .124, .136))], 0)
    out = [P("pelvis", pv.solid(0), ("trousers", 0, R["legs"]), "legs", tags=("legs",))]
    c = Cage()
    c.loft([legrow(*r[:7]) for r in TROUSER], lambda i, j: TROUSER[i + 1][7], (0, 1))
    out.append(P("trousers", c.solid(1, True), {0: ("trousers", 0, R["legs"]), 1: ("trousers2", 0, R["legs"])}, "legs", tags=("legs",), weigh=trouser_w))
    return out + shoes()


SHOE_X = .112


def _point(r):
    """Draw the front of a shoe ring in to a point that turns up a little."""
    s = np.clip((-.02 - r[:, 1]) / .27, 0, 1)
    r = r.copy()
    r[:, 0] = SHOE_X + (r[:, 0] - SHOE_X) * (1 - .62 * s ** 1.5)
    r[:, 2] += .022 * s ** 3
    return r


def shoes():
    out = []
    c = Cage()
    c.loft([_point(vring(20, (SHOE_X, -.03, z), w, f, b, 2.4, 0)) for z, w, f, b in ((.000, .074, .248, .130), (.010, .082, .262, .140), (.030, .082, .262, .140), (.036, .074, .250, .132))], 0)
    out.append(P("sole", c.solid(0, True), ("sole", 0, R["sole"]), "legs", tags=("legs", "feet"), weigh=foot_w))
    rows = [(.026, -.03, .070, .242, .126), (.056, -.03, .078, .248, .130), (.086, -.024, .075, .202, .124), (.122, -.002, .066, .118, .102), (.185, .014, .058, .062, .076)]
    c = Cage()
    c.loft([_point(vring(12, (SHOE_X, y, z), w, f, b, 2.3)) for z, y, w, f, b in rows], 0, (0, 0))
    out.append(P("shoe", c.solid(1, True), ("shoe", 0, R["shoes"]), "legs", tags=("legs", "feet"), weigh=foot_w, spots=[("gold", 0, R["metal"], lambda Q: Q[:, 1] + .210 - .25 * (Q[:, 2] - .05))]))
    return out


def rings():
    out = []
    for f, x, y in (("f_middle", .915, .066),):
        c = Cage()
        c.loft([ring(10, (x + d, y, 1.439), -Y, Z, r, r, 2.0, lv=0) for d, r in ((0, .026), (0, .037), (.026, .037), (.026, .026))], 0)
        out.append(P("ring", c.solid(0, True), ("gold", 0, R["metal"]), "hands", weigh=finger_chain(f)))
    return out


def tail(node, path, rad, n, chain=None):
    """Dark bands over the back, a pale belly."""
    p = np.array(path, float)
    seg = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    ss = np.linspace(0, seg[-1], n)
    c = tube([tuple(np.interp(s, seg, p[:, k]) for k in range(3)) for s in ss], [float(np.interp(s, seg, rad)) for s in ss], 8, lambda i, j: 2 if j in (3, 4) else 1 if i % 2 else 0, X, 1.0, (0, 0))
    kw = dict(rule="hips") if chain is None else dict(rule="chain_spr:SPR_tail", chain=chain)
    return [P(node, c.solid(1), {0: ("skin", 0, R["tail"]), 1: ("rose", 0, R["tail"]), 2: ("belly", 0, R["tail"])}, node=node, **kw)]


def pieces(rig):
    out = head_pieces() + shirt() + coat() + sleeves() + hands("skin", "claw", .84, (1.12, 1.04, 1.06)) + rings() + legs()
    return out + tail("tail", TAIL_PATH, TAIL_R, 14, TAIL_BONES) + tail("tail_kart", TAIL_KART, TAIL_KART_R, 11)
