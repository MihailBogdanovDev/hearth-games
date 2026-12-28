"""Snaps v2, the street croc (docs/36 §4). Cages only (crew2/cage.py), placed by hand round the shared rig. Numpy only.

A grown man of a croc: small flat head with a long snout, black shades under heavy brows, a crooked grin with gold in it, a toothpick. Wide shoulders in a red leather jacket with
flames up the sleeves, white tank, chains, belt with a plate buckle, wide black cargo trousers stacked on lug-soled shoes, a heavy spiked tail. Kit: 1 = jacket body, 2 = sleeves.
"""
import numpy as np

from crew import shapes
from crew.palette import REGION as R
from crew2.cage import V3, Cage, ball, ring, spike, tube, unit
from crew2.parts import P, X, Y, Z, hands, join, legrow, lerp_rows, open_row, shell_at, tail, vring, yloft
from crew2.weigh import foot_w, sleeve_w, trouser_w

ID = "snaps"
SQUASH = (1.0, 1.0, 1.0)                    # the `Rig` scale in glTF axes (x, up, z)
SWATCH = {
    "skin": "#66853c", "skin2": "#374d2a", "belly": "#dccb8c", "mouth": "#3d0f1a", "nostril": "#1d2a18", "frame": "#15151b", "lens": "#23232e", "glint": "#dfe6f2",
    "jacket": "#b3202c", "sleeve": "#b3202c", "lining": "#3a1218", "rib": "#26232b", "zip": "#cdd2dc", "flame": "#ffab2e", "bone": "#f6ead0", "tank": "#f2efe6", "belt": "#1c1a20", "silver": "#cdd2dc",
    "denim": "#252937", "denim2": "#181b25", "shoe": "#b3202c", "cream": "#efe6d2", "lug": "#1c1b21", "gold": "#f2b52e", "teeth": "#fff6de", "claw": "#2a2a22", "plate": "#2f4423", "pick": "#e8c88a",
}
COLLAR, SLEEVE, PLATE, LACE, FLAME, RIB, BROW, POCKET, CHAIN, EMBLEM = 17, 18, 19, 20, 21, 22, 23, 24, 25, 26
NECK_R = 0.17

TAIL_PATH = [(0, .06, .90), (0, .24, .84), (0, .44, .70), (0, .64, .53), (0, .84, .40), (0, 1.02, .345), (0, 1.17, .37)]
TAIL_R = [.13, .172, .158, .130, .098, .062, .022]
TAIL_KART_SEAT = [(0, .38, .52), (0, .44, .6), (0, .5, .68), (0, .535, .75), (0, .565, .83)]
TAIL_KART_R = [.10, .13, .115, .085, .04]
DEFAULT_SEAT = (0.0, 0.32, 0.35)
TAIL_KART = None
TAIL_N = 6
CHAINS = [("SPR_tail", "DEF-hips", shapes.resample(TAIL_PATH, TAIL_N))]
TAIL_BONES = ["SPR_tail_%d" % i for i in range(1, TAIL_N + 1)]
ANCHORS = dict(crotch_z=0.74)
BUDGET = dict(body=18400, tail=1200, tail_kart=800)
VERIFY = dict(neck_r=NECK_R, toe_reach=(0.310, 0.03), knee_verts=60)


def configure(seat=DEFAULT_SEAT):
    global TAIL_KART
    TAIL_KART = shapes.kart_tail_path(seat, TAIL_KART_SEAT)


# ---------------------------------------------------------------- head
#        y      w     top    bottom   (the bottom line waves: a croc's lip)
UPPER = [(.235, .070, 1.830, 1.720),
         (.205, .135, 1.872, 1.665),
         (.130, .174, 1.900, 1.635),
         (.040, .182, 1.900, 1.645),
         (-.050, .170, 1.880, 1.692),
         (-.130, .142, 1.836, 1.700),
         (-.220, .118, 1.796, 1.686),
         (-.310, .105, 1.774, 1.706),
         (-.400, .102, 1.766, 1.688),
         (-.480, .112, 1.774, 1.704),
         (-.545, .122, 1.796, 1.690),
         (-.600, .108, 1.794, 1.702),
         (-.628, .065, 1.774, 1.722)]
LOWER = [(.120, .100, 1.690, 1.628),
         (.065, .172, 1.712, 1.600),
         (-.040, .176, 1.716, 1.594),
         (-.130, .142, 1.708, 1.598),
         (-.220, .112, 1.694, 1.604),
         (-.310, .098, 1.708, 1.610),
         (-.400, .094, 1.692, 1.612),
         (-.480, .102, 1.704, 1.616),
         (-.550, .100, 1.694, 1.622),
         (-.590, .062, 1.698, 1.645)]


def head_pieces():
    out = []
    up = yloft(UPPER, 12, lambda i, j: 0, .36, 2.5)
    out.append(P("skull", up.solid(1), ("skin", 0, R["head"]), tags=("head",), spots=[("skin2", 0, R["head"], r_back), ("mouth", 0, R["mouth"], r_smile)]))
    lo = yloft(LOWER, 10, lambda i, j: 0, .55, 2.6)
    out.append(P("jaw", lo.solid(1), ("belly", 0, R["muzzle"]), tags=("head",)))
    dark = Cage()                                                      # the dark of the mouth: a thin slab between the jaws
    dark.loft([ring(12, (0, y, z), X, Z, w, .017, 3, lv=0) for y, w, z in ((.02, .160, 1.714), (-.05, .166, 1.710), (-.13, .136, 1.704), (-.22, .108, 1.691), (-.31, .096, 1.706), (-.40, .092, 1.690), (-.48, .102, 1.704), (-.55, .106, 1.692), (-.592, .075, 1.704))], 0)
    out.append(P("mouth", dark.solid(0), ("mouth", 0, R["mouth"]), tags=("head",)))
    out.append(P("nose", ball((.052, -.560, 1.790), .042, (0, 0, 1), 18, 6, 0, scale=(1, 1.25, .8), lv=0).solid(0, True), ("skin2", 0, R["head"]), tags=("head",),
                 spots=[("nostril", 0, R["mouth"], lambda Q: np.linalg.norm((np.stack([np.abs(Q[:, 0]) - .064, Q[:, 1] + .592, Q[:, 2] - 1.810], 1)) / V3(1.2, 1, 1), axis=1) - .020)]))
    out += brows() + shades() + teeth() + scutes()
    out.append(P("toothpick", tube([(-.060, -.500, 1.700), (-.140, -.585, 1.712), (-.196, -.646, 1.730)], [.0135, .0135, .008], 5, 0, lv=0).solid(0), ("pick", 0, R["accent"]), tags=("head",)))
    nk = Cage()                                                        # a bull neck: skin behind, pale throat in front
    nk.loft([vring(12, (0, y, z), w, f, b) for z, y, w, f, b in ((1.40, .014, .150, .118, .128), (1.48, .012, .150, .126, .136), (1.57, .010, .150, .136, .142), (1.68, .02, .15, .13, .14))],
            lambda i, j: 1 if 1 <= j <= 4 else 0, (0, 0))
    out.append(P("neck", nk.solid(1), {0: ("skin", 0, R["head"]), 1: ("belly", 0, R["muzzle"])}, tags=("head",), neck_r=NECK_R))
    for p in out:
        if p["name"] in ("skull", "jaw", "mouth", "teeth", "gold_teeth"):
            p["warp"] = smirk
    return out


def r_smile(Q):
    """The mouth line runs on up the cheeks: a tapering stroke, seen from the side (y, z)."""
    d = np.full(len(Q), 9.0)
    pts = [(-.080, 1.704, .013), (-.030, 1.704, .015), (.010, 1.722, .012), (.032, 1.752, .006)]
    for (y0, z0, r0), (y1, z1, r1) in zip(pts, pts[1:]):
        a, b = np.array([y0, z0]), np.array([y1, z1])
        q = Q[:, 1:3]
        t = np.clip((q - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        d = np.minimum(d, np.linalg.norm(q - a - t[:, None] * (b - a), axis=1) - (r0 + (r1 - r0) * t))
    return np.where(np.abs(Q[:, 0]) > .09, d, 9.0)


def smirk(V):
    """His left mouth corner (the gold side) pulls up: every piece of the snout bends together."""
    x = np.clip((V[:, 0] - .02) / .14, 0, 1)
    y = np.exp(-((V[:, 1] + .10) / .17) ** 2)
    z = np.clip((V[:, 2] - 1.56) / .06, 0, 1) * np.clip((1.84 - V[:, 2]) / .12, 0, 1)
    out = V.copy()
    out[:, 2] += .046 * x * x * (3 - 2 * x) * y * z
    return out


def r_back(Q):
    """The dark back of a croc runs down over the skull and the snout, with a ragged edge and a few blotches on the cheek."""
    y, z = Q[:, 1], Q[:, 2]
    line = np.interp(-y, [-.235, -.13, .05, .13, .30, .48, .63], [1.770, 1.800, 1.808, 1.790, 1.748, 1.752, 1.764])
    d = line + .011 * np.sin(y * 41) + .006 * np.sin(y * 83 + 1) - z
    for y0, z0, r in ((.125, 1.752, .021), (.070, 1.776, .014), (.165, 1.715, .015)):
        d = np.minimum(d, np.hypot(y - y0, z - z0) - r)
    return d


def brows():
    """Two heavy ridges slanting down to the middle: the scowl over the shades."""
    c = Cage()
    c.loft([ring(6, p, unit((1, -.25, 0)), Z, w, h, 2.2) for p, w, h in (((.050, -.118, 1.868), .022, .014), ((.082, -.102, 1.880), .046, .024), ((.112, -.045, 1.892), .052, .029), ((.120, .030, 1.888), .042, .026), ((.112, .085, 1.880), .020, .016))], 0)
    return [P("brows", c.solid(1, True), ("skin2", 0, BROW), tags=("head",))]


LENS_C, LENS_TOP, LENS_BOT = 1.840, .043, .056


def _lens(grow, y0, y1, dz=0.0):
    """One lens (his left): a wide teardrop, the top edge level and the lower one swept to the outside, wrapped back round the face."""
    k = 20
    t = 2 * np.pi * np.arange(k) / k
    cx, hw = .097, .076 + grow
    x = cx + hw * np.sign(np.cos(t)) * np.abs(np.cos(t)) ** .8
    s = np.sin(t)
    up = np.sign(s) * np.abs(s) ** .7 * np.where(s > 0, LENS_TOP + grow, LENS_BOT + grow)
    up = up * np.where(s < 0, .82 + .30 * np.cos(t), 1) + .16 * (x - cx)           # outer end up: angry
    c = Cage()
    c.loft([np.stack([x, y + 3.2 * x * x + .20 * up, LENS_C + dz + up], 1) for y in (y1, y0)], 0)
    return c


def shades():
    out = [P("frame", _lens(.011, -.176, -.140).solid(0, True), ("frame", 0, R["accent"]), tags=("head",)),
           P("lens", _lens(.0, -.182, -.150).solid(0, True), ("lens", 0, R["eyes"]), tags=("head",))]
    g = []                                                              # two slanted glints a lens, on the same side of the picture
    for sx in (1, -1):
        for x0, w in ((.070, .011), (.096, .005)):
            x0 = x0 if sx > 0 else .176 - x0
            c = Cage()
            pt = lambda x, u: (sx * x, -.1845 + 3.2 * x * x + .20 * u, LENS_C + u + .16 * (x - .088))
            q = [(x0 - w - sx * .010, -.020), (x0 + w - sx * .010, -.020), (x0 + w + sx * .010, .022), (x0 - w + sx * .010, .022)]
            c.loft([[pt(*a) for a in q], [np.add(pt(*a), (0, .006, 0)) for a in q]], 0)
            g.append(c.solid(0))
    out.append(P("glint", join(g), ("glint", 0, R["teeth"]), tags=("head",)))
    arms = [tube([(.170, -.078, 1.852), (.184, -.020, 1.850), (.184, .050, 1.842), (.176, .110, 1.828)], [.012, .012, .011, .008], 6, 0, Z, 1.5, lv=0).solid(0, True),
            tube([(-.030, -.176, 1.845), (0, -.182, 1.850), (.030, -.176, 1.845)], [.010] * 3, 6, 0, lv=0).solid(0)]
    out.append(P("arms", join(arms), ("frame", 0, R["accent"]), tags=("head",)))
    return out


def teeth():
    """Few, uneven, blunt pegs outside the lip, so they still read at football size; two of them gold."""
    ups, golds, lows = [], [], []
    for n, (y, h, r) in enumerate(((-.590, .044, .023), (-.535, .068, .030), (-.392, .064, .029), (-.232, .060, .028), (-.120, .046, .024))):
        w, _, b = lerp_rows(UPPER, y)
        x = w - (.040 if n == 0 else .014)
        for sx in (1, -1):
            m = spike((sx * x, y, b + .020), (sx * (x + .006), y - .002, b - h), r, 5, 0, Y, .85).solid(0)
            (golds if (n in (2, 3) and sx > 0) else ups).append(m)
    for y, h, r in ((-.464, .046, .025), (-.312, .046, .025), (-.176, .036, .021)):
        w, t, _ = lerp_rows(LOWER, y)
        for sx in (1, -1):
            lows.append(spike((sx * (w - .020), y, t - .030), (sx * (w + .016), y, t + h), r, 5, 0, Y, .85).solid(0))
    return [P("teeth", join(ups + lows), ("teeth", 0, R["teeth"]), tags=("head",)), P("gold_teeth", join(golds), ("gold", 0, R["metal"]), tags=("head",))]


def scutes():
    """Two rows of spikes from the brows down the back of the head."""
    ms = []
    for y, z, x, h, r, back in ((.075, 1.888, .062, .040, .026, .5), (.130, 1.884, .070, .052, .030, .8), (.180, 1.862, .070, .056, .030, 1.2), (.215, 1.815, .062, .052, .028, 2.2), (.226, 1.758, .054, .044, .025, 4.0)):
        d = unit((.25, back, 1))
        ms.append(spike(V3(x, y, z) - d * .014, V3(x, y, z) + d * h, r, 5, 0, X, 1.0).solid(0, True))
    return [P("scutes", join(ms), ("plate", 0, PLATE), tags=("head",))]


# ---------------------------------------------------------------- body
#         z     y     rx    front  back   (the tank; the jacket sits JACKET grow outside it)
TORSO = [(.930, .014, .198, .172, .166),
         (.980, .012, .204, .180, .168),
         (1.060, .008, .212, .186, .170),
         (1.160, .004, .230, .200, .178),
         (1.260, .002, .250, .218, .188),
         (1.340, .004, .254, .212, .188),
         (1.410, .010, .230, .176, .174),
         (1.470, .014, .186, .144, .152),
         (1.525, .014, .152, .128, .138)]


def torso_at(z):
    return lerp_rows(TORSO, z)


def front_y(z, x=0.0, grow=0.0):
    """y of the chest at height z and offset x."""
    y, rx, f, _ = torso_at(z)
    q = max(0.0, 1 - (abs(x) / (rx + grow)) ** 2.2)
    return y - (f + grow) * q ** (1 / 2.2)


#           z     grow  open half angle (deg)  label      cropped and boxy, blousing over the waistband
JACKET = [(.968, .030, 31, 1), (1.004, .042, 31, 1), (1.022, .036, 31, 0), (1.066, .070, 31, 0), (1.160, .062, 32, 0), (1.260, .050, 33, 0), (1.350, .044, 35, 0), (1.425, .040, 39, 0), (1.472, .038, 44, 0), (1.505, .034, 50, 0)]


def on_jacket(deg, z, lift=0.0):
    """A point on the jacket at `deg` from the front, to his left."""
    g = lerp_rows([r[:3] for r in JACKET], z)[0]
    return shell_at(np.radians(float(deg)), z, *torso_at(z), g + lift)


def jacket():
    c = Cage()
    n = 14
    m = n + 4
    rows = [(JACKET[0][0] + .030, JACKET[0][1] - .036) + JACKET[0][2:]] + JACKET + [(JACKET[-1][0] - .02, JACKET[-1][1] - .036) + JACKET[-1][2:]]
    lab = lambda i, j: 2 if j in (0, m - 2) else 3 if j in (1, 2, m - 4, m - 3) else 1 if rows[i][3] else 0
    c.loft([open_row(z, g, d, torso_at(z), n) for z, g, d, _ in rows], lab, (None, None), closed=False)
    out = [P("jacket", c.solid(1), {0: ("jacket", 1, R["top"]), 1: ("rib", 0, RIB), 2: ("lining", 0, R["under"]), 3: ("zip", 0, R["metal"])}, "body", tags=("garment",))]
    zp = []                                                             # a slanted zip pocket on each front
    for sx in (1, -1):
        pts = [on_jacket(d, z, .002) * V3(sx, 1, 1) for d, z in ((62, 1.075), (57, 1.115), (52, 1.155), (47, 1.195))]
        zp.append(tube(pts, [.0085] * 4, 5, 0, lv=0).solid(0))
    out.append(P("zips", join(zp), ("zip", 0, R["metal"]), "nearest_v", tags=("detail",)))
    # the collar: up round the neck, folded over, two long points in front
    c = Cage()
    rs = []
    for d in np.linspace(-1, 1, 11):
        p = np.radians(180 + 142 * d)
        front = np.clip((abs(d) - .50) / .50, 0, 1)
        side = np.exp(-((abs(d) - .60) / .22) ** 2)
        a = V3(.156 * np.sin(p), .014 - .138 * np.cos(p), 1.582 - .070 * front)
        z = 1.468 + .072 * side - .072 * front ** 1.6
        b = on_jacket(np.degrees(p) - np.sign(d) * 6 * front, min(z, 1.50), .020) * V3(1, 1, 0) + V3(0, 0, z)
        u = unit(b - a)
        nr = unit(np.cross(u, V3(np.cos(p), np.sin(p), 0)))
        rs.append(ring(6, (a + b) / 2, u, nr, np.linalg.norm(b - a) / 2, .015, 2.6))
    c.loft(rs, 0)
    out.append(P("collar", c.solid(1), ("jacket", 1, COLLAR), "body", tags=("garment",)))
    return out


def tank():
    c = Cage()                                                         # the front half only: the jacket covers the rest
    rows = [(.930, .014, .170, .150, .150)] + TORSO
    c.loft([vring(16, (0, y, z), rx, f, b, 2.2)[:9] for z, y, rx, f, b in rows], 0, (None, None), closed=False)
    out = [P("tank", c.solid(1), ("tank", 0, R["under"]), "body", tags=("garment",),
             spots=[("belly", 0, R["skin"], lambda Q: 1.372 + 6.5 * Q[:, 0] ** 2 - Q[:, 2])])]   # the bare chest in the scoop of the neck
    b = Cage()
    b.loft([vring(16, (0, .012, z), w, f, bk, 2.2, 0) for z, w, f, bk in ((.918, .196, .172, .164), (.922, .222, .200, .186), (.968, .222, .202, .186), (.972, .196, .172, .164))], 0)
    out.append(P("belt", b.solid(0), ("belt", 0, R["trim"]), "body", tags=("garment",)))
    k = Cage()
    k.loft([ring(12, (0, y, .945), X, Z, w, h, 2.6, lv=0) for y, w, h in ((-.175, .062, .044), (-.202, .062, .044), (-.210, .050, .034), (-.203, .042, .026))], lambda i, j: 0, (0, 1))
    out.append(P("buckle", k.solid(0), {0: ("silver", 0, R["metal"]), 1: ("gold", 0, R["metal"])}, "nearest", tags=("detail",)))
    return out


#            x     ry     rz     z     label      thick leather that bunches at the elbow and the cuff
SLEEVE_R = [(.095, .066, .066, 1.434, 0), (.125, .106, .104, 1.424, 0), (.185, .140, .136, 1.428, 0), (.265, .134, .136, 1.436, 0), (.380, .115, .117, 1.440, 0), (.430, .123, .125, 1.440, 0),
            (.478, .112, .114, 1.440, 0), (.535, .136, .140, 1.437, 0), (.588, .119, .122, 1.438, 0), (.638, .127, .130, 1.438, 0), (.672, .086, .088, 1.440, 1), (.722, .086, .088, 1.440, 1), (.735, .070, .072, 1.440, 1)]


def sleeves():
    c = Cage()
    c.loft([ring(10, (x, .066, z), -Y, Z, ry, rz, 2.0) for x, ry, rz, z, _ in SLEEVE_R], lambda i, j: SLEEVE_R[i][4], (0, 1))
    out = [P("sleeve", c.solid(1, True), {0: ("sleeve", 2, SLEEVE), 1: ("rib", 0, RIB)}, "sleeve", tags=("garment",), weigh=sleeve_w)]

    def on(x, deg, lift=.001):
        ry, rz, z = lerp_rows(SLEEVE_R, x)[:3]
        return V3(x, .066 - (ry + lift) * np.cos(np.radians(deg)), z + (rz + lift) * np.sin(np.radians(deg)))
    ms = []                                                             # flames licking up from the cuff; 90 deg = the outside of a hanging arm
    for d0, x1, sway, r in ((90, .215, 13, .028), (47, .345, -12, .024), (133, .325, 12, .024), (6, .455, -9, .020), (174, .445, 9, .020)):
        q = [((.655 + (x1 - .655) * s), d0 + sway * np.sin(5.0 * s) * (.4 + s), r * (1 - s) ** .7 * (1 + .5 * np.sin(np.pi * min(1, s * 1.7))) + .0015) for s in np.linspace(0, 1, 9)]
        c = Cage()                                                      # each tongue lies on the sleeve: its rings run round the arm, the rims sunk in the leather
        c.loft([[on(x, d + np.degrees(k * w / .125), h) for k, h in ((-1.1, -.014), (-.75, .014), (.75, .014), (1.1, -.014))] for x, d, w in q], 0)
        ms.append(c.solid(0, True))
    out.append(P("flames", join(ms), ("flame", 0, FLAME), "sleeve", tags=("detail",), weigh=sleeve_w))
    return out


#        z     x     y     inside outside front back  label     wide cargo trousers; from the knee down the cloth stacks in rolls
TROUSER = [(.945, .105, .012, .085, .090, .150, .150, 0), (.860, .130, .010, .118, .124, .174, .170, 0), (.710, .153, .004, .136, .144, .175, .171, 0), (.560, .157, .000, .140, .148, .172, .168, 0), (.505, .157, .002, .138, .146, .168, .170, 0),
           (.450, .157, .004, .138, .144, .164, .172, 0), (.372, .157, .006, .143, .158, .182, .186, 0), (.322, .156, .010, .130, .138, .158, .170, 0), (.258, .157, .012, .144, .164, .190, .192, 0), (.212, .156, .012, .134, .144, .168, .176, 0),
           (.150, .157, .012, .144, .164, .196, .194, 0), (.116, .157, .012, .140, .158, .188, .188, 0), (.136, .155, .012, .110, .115, .140, .140, 1)]


def legs():
    out = []
    pv = Cage()
    pv.loft([vring(16, (0, .012, z), w, f, b, 2.3, 0) for z, w, f, b in ((.722, .10, .110, .115), (.745, .175, .165, .164), (.800, .222, .184, .180), (.880, .226, .186, .180), (.945, .212, .188, .176))], 0)
    out.append(P("pelvis", pv.solid(0), ("denim", 0, R["legs"]), "legs", tags=("legs",)))
    c = Cage()
    c.loft([legrow(*r[:7]) for r in TROUSER], lambda i, j: TROUSER[i + 1][7], (0, 1))
    out.append(P("trousers", c.solid(1, True), {0: ("denim", 0, R["legs"]), 1: ("denim2", 0, R["legs"])}, "legs", tags=("legs",), weigh=trouser_w))
    ps = []                                                             # a cargo pocket on each thigh with its flap
    for zc, hz, hy, x0, x1 in ((.628, .072, .084, .255, .322), (.694, .027, .092, .255, .334)):
        k = Cage()
        k.loft([ring(12, (x, .002, zc), Z, Y, hz * s, hy * s, 5, lv=0) for x, s in ((x0, 1), (x1 - .010, 1), (x1, .90))], 0)
        for v in k.V:
            v[0] -= 2.4 * (v[1] - .002) ** 2
        ps.append(k.solid(0, True))
    out.append(P("pocket", ps[0], ("denim", 0, POCKET), "legs", tags=("legs",), weigh=trouser_w))
    out.append(P("flap", ps[1], ("denim2", 0, POCKET + 3), "legs", tags=("legs",), weigh=trouser_w))
    pts = []                                                            # the wallet chain, from the belt round the hip to the back pocket
    for a, t in zip(np.radians(np.linspace(12, 150, 15)), np.linspace(0, 1, 15)):
        z = .925 - .165 * np.sin(np.pi * t) ** .8
        x, y, _, ro, f, b, _ = lerp_rows(TROUSER[:5], z)
        w = np.array([np.sin(a), -np.cos(a)])
        q = np.sign(w) * np.abs(w) ** (2 / 2.3) * [ro + .017, (f if w[1] < 0 else b) + .017]
        pts.append((x + q[0], y + q[1], z))
    out.append(P("wallet_chain", tube(pts, [.0075 if i % 2 else .0165 for i in range(15)], 6, 0, lv=0).solid(0), ("silver", 0, CHAIN), "legs", tags=("detail",), weigh=trouser_w))
    return out + shoes()


def shoes():
    out = []
    cx = .142
    sole = Cage()
    sole.loft([vring(20, (cx, -.045, z), w, f, b, 2.5, 0) for z, w, f, b in ((.000, .112, .220, .180), (.012, .124, .236, .194), (.046, .126, .238, .196), (.048, .117, .228, .186), (.078, .117, .228, .186), (.086, .108, .216, .176))], lambda i, j: 0 if i < 3 else 1, (0, 1))
    out.append(P("sole", sole.solid(0, True), {0: ("lug", 0, R["sole"]), 1: ("cream", 0, RIB)}, "legs", tags=("legs", "feet"), weigh=foot_w))
    #        z     y      w     front  back
    rows = [(.060, -.045, .098, .200, .166), (.100, -.045, .114, .220, .180), (.128, -.045, .113, .214, .178), (.160, -.024, .108, .160, .160), (.215, .016, .096, .100, .116), (.245, .022, .098, .100, .108), (.240, .022, .080, .082, .090)]
    c = Cage()
    c.loft([vring(12, (cx, y, z), w, f, b, 2.35) for z, y, w, f, b in rows], lambda i, j: 2 if i >= 4 else 1 if i < 2 and 1 < j < 4 else 0, (0, 2))
    out.append(P("shoe", c.solid(1, True), {0: ("shoe", 0, R["shoes"]), 1: ("cream", 0, RIB), 2: ("lug", 0, R["shoes"])}, "legs", tags=("legs", "feet"), weigh=foot_w))
    lc = []
    for y, z, w in ((-.168, .168, .058), (-.128, .196, .055)):
        lc.append(tube([(cx - w, y + .030, z - .016), (cx - w * .5, y, z), (cx + w * .5, y, z), (cx + w, y + .030, z - .016)], [.012, .015, .015, .012], 6, 0, lv=0).solid(0, True))
    out.append(P("laces", join(lc), ("cream", 0, LACE), "legs", tags=("legs", "feet"), weigh=foot_w))
    return out


def emblem():
    """A set of open jaws across the back of the jacket: what whoever drives or runs behind him sees."""
    def on(x, z, lift=.0):
        g = lerp_rows([k[:3] for k in JACKET], z)[0] + lift
        y, rx, _, b = torso_at(z)
        return V3(x, y + (b + g) * (1 - (abs(x) / (rx + g)) ** 2.2) ** (1 / 2.2), z)
    ms = []
    top = lambda x: 1.325 - 3.0 * x * x
    low = lambda x: 1.130 + 3.0 * x * x
    for f, xs, h in ((top, (-.125, -.077, -.026, .026, .077, .125), -.072), (low, (-.102, -.052, 0, .052, .102), .066)):
        ms.append(tube([on(x, f(x) + (.008 if h < 0 else -.008)) for x in np.linspace(-.150, .150, 9)], [.006] + [.0135] * 7 + [.006], 6, 0, Y, .6, lv=0).solid(0))
        for x in xs:
            k = 1 - 14 * x * x
            ms.append(spike(on(x, f(x)), on(x * .94, f(x) + h * k, .004), .025, 6, 0, Y, .35).solid(0))
    return [P("emblem", join(ms), ("bone", 0, EMBLEM), "nearest_v", tags=("detail",))]


def necklaces():
    """A thick silver chain, a thin gold one below it with a croc tooth."""
    out = []
    for name, sw, hw, top, drop, r, n in (("chain", "silver", .112, 1.500, .120, (.0185, .0085), 17), ("chain2", "gold", .104, 1.492, .205, (.0095, .0095), 11)):
        pts = []
        for a in np.linspace(0, np.pi, n):
            x = hw * np.cos(a)
            z = top - drop * np.sin(a) ** 1.3
            pts.append((x, front_y(z, abs(x), .014), z))
        out.append(P(name, tube(pts, [r[i % 2] for i in range(n)], 6, 0, lv=0).solid(0), (sw, 0, R["metal"] if sw == "gold" else CHAIN), "nearest_v", tags=("detail",)))
    y = front_y(1.27, 0, .022)
    out.append(P("fang", spike((0, y, 1.292), (.010, y - .004, 1.205), .022, 8, 0, Y, .8).solid(0), ("teeth", 0, R["teeth"]), "nearest", tags=("detail",)))
    out.append(P("fang_cap", ball((0, y, 1.292), .025, Z, 8, 4, 0, lv=0).solid(0), ("gold", 0, R["metal"]), "nearest", tags=("detail",)))
    return out


def pieces(rig):
    out = head_pieces() + tank() + jacket() + sleeves() + hands() + legs() + necklaces() + emblem()
    out += tail("tail", TAIL_PATH, TAIL_R, [(.20, .085, .060), (.30, .090, .062), (.40, .088, .060), (.50, .082, .055), (.60, .072, .048), (.69, .062, .042), (.78, .052, .036), (.86, .042, .029), (.93, .030, .022)], TAIL_BONES, n=9)
    out += tail("tail_kart", TAIL_KART, TAIL_KART_R, [(.25, .06, .05), (.45, .06, .05), (.65, .05, .04), (.83, .035, .03)], n=7)
    return out
