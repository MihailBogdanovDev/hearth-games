"""Christy v2, the street hustler (docs/36 §4b). Cages only (crew2/cage.py), placed by hand round the shared rig. Numpy only.

A lanky weasel who can get you anything: long pale throat, long sharp snout, black hair slicked back to a flick at the nape, half-shut yellow eyes under thick brows, a curled
moustache, a sly grin with one gold tooth. Camel shearling coat with a fat cream collar and cuffs over an open emerald shirt, gold chain, three gold watches up one sleeve, slim dark
trousers, pointed two-tone shoes, a long tail with a black tip. Kit: 1 = coat body, 2 = sleeves.
"""
import numpy as np

from crew import shapes
from crew.palette import REGION as R
from crew2.cage import V3, Cage, ball, ring, spike, tube, unit
from crew2.parts import P, X, Y, Z, brush, eye, hands, join, legrow, lerp_rows, open_row, shell_at, vring, yloft
from crew2.weigh import finger_chain, foot_w, sleeve_w, trouser_w

ID = "christy"
SQUASH = None
SWATCH = {
    "fur": "#93603f", "fur2": "#2e1810", "band": "#55301f", "mask": "#7a4a30", "pale": "#f0dcae", "mouth": "#3d0f1a", "nose": "#17141a", "eye": "#ffe67a", "pupil": "#141018", "shine": "#ffffff", "earin": "#d99a78",
    "hair": "#1c1a24", "gloss": "#565a78", "coat": "#b8935c", "lining": "#5c3a1e", "fleece": "#f6ead0", "shirt": "#17805c", "shirt2": "#0f5c43", "gold": "#f2b52e", "dial": "#1c1a24",
    "belt": "#1c1a20", "trousers": "#241e30", "trousers2": "#17131f", "cash": "#8fc27a", "shoe": "#17141a", "cream": "#f3e8d0", "teeth": "#fff6de", "claw": "#241812",
}
HAIR, FLEECE, SLEEVE, CUFF, BROW, COLLAR, LID, WATCH, BUTTON, STACHE = 17, 18, 19, 20, 21, 22, 23, 24, 25, 26
NECK_R, NECK_COL = .11, 1.69

TAIL_PATH = [(0, .06, .93), (0, .22, .90), (0, .40, .78), (0, .58, .58), (0, .74, .38), (0, .92, .24), (0, 1.10, .20), (0, 1.25, .27)]
TAIL_R = [.044, .054, .062, .070, .078, .082, .070, .012]
TAIL_KART_SEAT = [(0, .38, .52), (0, .44, .58), (0, .50, .64), (.03, .56, .66), (.07, .62, .62), (.10, .68, .58), (.12, .72, .62), (.12, .74, .70)]
TAIL_KART_R = [.044, .052, .058, .062, .064, .062, .052, .014]
DEFAULT_SEAT = (0.0, 0.32, 0.35)
TAIL_KART = None
TAIL_N = 6
CHAINS = [("SPR_tail", "DEF-hips", shapes.resample(TAIL_PATH, TAIL_N))]
TAIL_BONES = ["SPR_tail_%d" % i for i in range(1, TAIL_N + 1)]
ANCHORS = dict(crotch_z=0.76)
BUDGET = dict(body=18500, tail=800, tail_kart=700)
VERIFY = dict(neck_r=NECK_R, neck_col=NECK_COL, toe_reach=(0.330, 0.03), knee_verts=60)


def configure(seat=DEFAULT_SEAT):
    global TAIL_KART
    TAIL_KART = shapes.kart_tail_path(seat, TAIL_KART_SEAT)


# ---------------------------------------------------------------- head
#        y      w     top    bottom
UPPER = [(.120, .045, 1.850, 1.765),
         (.090, .098, 1.890, 1.735),
         (.030, .128, 1.916, 1.722),
         (-.040, .134, 1.918, 1.728),
         (-.100, .116, 1.896, 1.748),
         (-.160, .086, 1.856, 1.754),
         (-.220, .064, 1.826, 1.750),
         (-.285, .050, 1.810, 1.750),
         (-.340, .041, 1.800, 1.748),
         (-.366, .024, 1.788, 1.758)]
LOWER = [(.070, .070, 1.752, 1.712),
         (.030, .118, 1.762, 1.698),
         (-.050, .116, 1.768, 1.694),
         (-.130, .086, 1.766, 1.700),
         (-.205, .060, 1.760, 1.707),
         (-.275, .045, 1.760, 1.713),
         (-.320, .033, 1.757, 1.722),
         (-.336, .018, 1.754, 1.733)]


def head_pieces():
    out = [P("skull", yloft(UPPER, 14, lambda i, j: 0, .38, 2.2).solid(1), ("fur", 0, R["head"]), tags=("head",),
             spots=[("pale", 0, R["muzzle"], r_pale), ("band", 0, R["head"], r_mask), ("mouth", 0, R["mouth"], r_smile)]),
           P("jaw", yloft(LOWER, 10, lambda i, j: 0, .55, 2.4).solid(1), ("pale", 0, R["muzzle"]), tags=("head",))]
    dark = Cage()                                                      # the dark of the mouth: a thin slab between the jaws
    dark.loft([ring(10, (0, y, z), X, Z, w, .013, 3, lv=0) for y, w, z in ((.0, .104, 1.758), (-.06, .108, 1.758), (-.13, .082, 1.757), (-.21, .060, 1.755), (-.285, .047, 1.753), (-.335, .034, 1.752), (-.350, .020, 1.757))], 0)
    out.append(P("mouth", dark.solid(0), ("mouth", 0, R["mouth"]), tags=("head",)))
    out.append(P("nose", ball((0, -.364, 1.792), .031, Z, 12, 6, 0, scale=(1.05, .85, .80), lv=0).solid(0), ("nose", 0, R["mouth"]), tags=("head",)))
    out += eye(EYE_C, EYE_R, EYE_AX, region=LID) + brows() + hair() + ears() + mouth_bits()
    nk = Cage()                                                        # a long throat, cream in front
    nk.loft([vring(12, (0, y, z), w, f, b) for z, y, w, f, b in ((1.42, .014, .084, .078, .086), (1.50, .010, .080, .076, .084), (1.59, .002, .076, .074, .080), (1.68, -.008, .080, .078, .080), (1.77, -.015, .080, .08, .08))],
            lambda i, j: 1 if 1 <= j <= 4 else 0, (0, 0))
    out.append(P("neck", nk.solid(1), {0: ("fur", 0, R["head"]), 1: ("pale", 0, R["muzzle"])}, tags=("head",)))
    for p in out:
        p.update(neck_r=NECK_R, neck_col=NECK_COL)
        if p["name"] in ("skull", "jaw", "mouth", "teeth", "gold_tooth", "stache"):
            p["warp"] = smirk
    return out


def r_pale(Q):
    """Cream sides of the snout and the cheek: everything under a line that climbs from the nose to the jaw corner."""
    y, z = Q[:, 1], Q[:, 2]
    return np.maximum(z - np.interp(-y, [-.10, -.02, .10, .20, .30, .37], [1.740, 1.798, 1.806, 1.796, 1.788, 1.782]), y - .055)


def r_mask(Q):
    """A dark bandit mask round the eyes, running back under the ears."""
    x, y, z = np.abs(Q[:, 0]), Q[:, 1], Q[:, 2]
    e = np.sqrt(((y + .095) / .092) ** 2 + ((z - 1.842) / .050) ** 2) - 1
    t = np.sqrt(((y - .010) / .080) ** 2 + ((z - 1.822) / .024) ** 2) - 1
    return np.where(x > .030, np.minimum(e * .050, t * .024), .05)


def r_smile(Q):
    """The mouth line runs on up the cheeks: a tapering stroke, seen from the side (y, z)."""
    d = np.full(len(Q), 9.0)
    pts = [(-.105, 1.757, .010), (-.060, 1.757, .011), (-.026, 1.772, .009), (-.010, 1.795, .004)]
    for (y0, z0, r0), (y1, z1, r1) in zip(pts, pts[1:]):
        a, b = np.array([y0, z0]), np.array([y1, z1])
        q = Q[:, 1:3]
        t = np.clip((q - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        d = np.minimum(d, np.linalg.norm(q - a - t[:, None] * (b - a), axis=1) - (r0 + (r1 - r0) * t))
    return np.where(np.abs(Q[:, 0]) > .06, d, 9.0)


def smirk(V):
    """His left mouth corner pulls up: every piece of the snout bends together."""
    x = np.clip((V[:, 0] - .01) / .10, 0, 1)
    y = np.exp(-((V[:, 1] + .13) / .11) ** 2)
    z = np.clip((V[:, 2] - 1.68) / .05, 0, 1) * np.clip((1.84 - V[:, 2]) / .07, 0, 1)
    out = V.copy()
    out[:, 2] += .030 * x * x * (3 - 2 * x) * y * z
    return out


EYE_C, EYE_R = V3(.069, -.108, 1.842), .054
EYE_AX = (.50, -1, .10)


def brows():
    """Two thick black wedges slanting down to the snout, one cocked higher."""
    ms = []
    for sx, up in ((1, .012), (-1, 0.0)):
        pts = [(sx * .020, -.168, 1.888 + up * .2), (sx * .054, -.168, 1.904 + up * .6), (sx * .096, -.134, 1.922 + up), (sx * .128, -.082, 1.922 + up)]
        ms.append(tube(pts, [.011, .015, .014, .005], 6, 0, Z, .85).solid(1))
    return [P("brows", join(ms), ("hair", 0, BROW), tags=("head",))]


def hair():
    """Slicked back in ridges from a widow's peak, down the back of the head to a flick at the nape."""
    #        y      z      width  height
    path = [(-.128, 1.898, .022, .010), (-.108, 1.902, .070, .024), (-.045, 1.902, .118, .050), (.030, 1.890, .136, .066), (.092, 1.848, .128, .066), (.132, 1.784, .104, .052), (.152, 1.718, .078, .038), (.172, 1.662, .054, .026), (.212, 1.622, .020, .012)]
    c, rs, k = Cage(), [], 18
    for i, (y, z, w, h) in enumerate(path):
        a, b = path[max(i - 1, 0)], path[min(i + 1, len(path) - 1)]
        d = unit((0, b[0] - a[0], b[1] - a[1]))
        v = np.cross(d, X)
        v = v if v @ V3(0, .5, 1) > 0 else -v
        r = ring(k, (0, y, z), X, v, w, h, 2.2)
        m = 1 + (.035 if 0 < i < 8 else 0) * np.where(np.arange(k) % 2, 1, -1)
        rs.append(V3(0, y, z) + (r - V3(0, y, z)) * m[:, None])
    c.loft(rs, lambda i, j: 1 if (j == 3 and 1 <= i <= 3) or (j == 6 and i == 2) else 0)          # two wet streaks over the crown
    return [P("hair", c.solid(1), {0: ("hair", 0, HAIR), 1: ("gloss", 0, HAIR)}, tags=("head",))]


def ears():
    """Small round ears standing off the hair, a gold hoop in his left one."""
    c = V3(.134, .012, 1.916)
    ax = unit((.75, -.75, .15))
    out = [P("ears", ball(c, .045, ax, 14, 7, 0, scale=(1, 1, .50), lv=0).solid(0, True), ("fur", 0, R["head"]), tags=("head",)),
           P("ear_in", ball(c + ax * .014, .029, ax, 12, 4, 0, scale=(1, 1, .50), lv=0).solid(0, True), ("earin", 0, R["muzzle"]), tags=("head",))]
    t = 2 * np.pi * np.arange(11) / 10
    q = c + V3(.022, -.004, -.050)
    out.append(P("hoop", tube([q + .024 * (np.cos(a) * unit((.6, .8, 0)) + np.sin(a) * Z) for a in t], [.0085] * 11, 5, 0, lv=0).solid(0), ("gold", 0, R["metal"]), tags=("head",)))
    return out


def mouth_bits():
    """Two fangs a side, one of them gold; a pencil moustache combed out along the lip."""
    ups, golds = [], []
    for n, (y, h, r) in enumerate(((-.318, .026, .014), (-.215, .030, .016))):
        w, _, b = lerp_rows(UPPER, y)
        for sx in (1, -1):
            m = spike((sx * (w - .010), y, b + .012), (sx * (w - .004), y - .002, b - h), r, 5, 0, Y, .85).solid(0)
            (golds if (n == 1 and sx > 0) else ups).append(m)
    st = []
    for sx in (1, -1):
        pts = [(sx * .006, -.366, 1.767), (sx * .030, -.360, 1.768), (sx * .058, -.340, 1.767), (sx * .084, -.312, 1.774), (sx * .100, -.290, 1.792)]
        st.append(tube(pts, [.008, .0115, .0105, .008, .003], 6, 0, Z, .9, lv=0).solid(0))
    return [P("teeth", join(ups), ("teeth", 0, R["teeth"]), tags=("head",)), P("gold_tooth", join(golds), ("gold", 0, R["metal"]), tags=("head",)),
            P("stache", join(st), ("hair", 0, STACHE), tags=("head",))]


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


#         z     grow  open half angle (deg)  label (1 = the fleece roll at the hem)
COAT = [(.880, .040, 27, 1), (.905, .072, 27, 1), (.938, .070, 27, 1), (.952, .050, 27, 0), (1.040, .050, 27, 0), (1.140, .044, 28, 0), (1.240, .040, 30, 0), (1.340, .040, 33, 0), (1.420, .040, 38, 0), (1.470, .040, 46, 0), (1.505, .036, 56, 0)]


def on_coat(deg, z, lift=0.0):
    """A point on the coat at `deg` from the front, to his left."""
    g = lerp_rows([r[:3] for r in COAT], z)[0]
    return shell_at(np.radians(float(deg)), z, *torso_at(z), g + lift)


def coat():
    c = Cage()
    n, m = 14, 18
    rows = [(COAT[0][0] + .030, COAT[0][1] - .036) + COAT[0][2:]] + COAT + [(COAT[-1][0] - .02, COAT[-1][1] - .036) + COAT[-1][2:]]
    c.loft([open_row(z, g, d, torso_at(z), n) for z, g, d, _ in rows], lambda i, j: 2 if j in (0, m - 2) else 1 if rows[i][3] or j in (1, 2, m - 4, m - 3) else 0, (None, None), closed=False)
    out = [P("coat", c.solid(1), {0: ("coat", 1, R["top"]), 1: ("fleece", 0, FLEECE), 2: ("lining", 0, R["under"])}, "body", tags=("garment",))]
    # the shearling collar: one fat lumpy roll, down both fronts and round the neck
    pts, rr = [], []
    half = [(31, 1.235, .000, .026), (33, 1.290, .014, .046), (37, 1.350, .022, .056), (44, 1.410, .026, .062), (58, 1.468, .024, .064), (86, 1.522, .000, .062), (126, 1.530, .004, .062)]
    for i, (dg, z, lift, r) in enumerate(half):
        q = on_coat(dg, min(z, 1.50), lift)
        pts.append(V3(q[0], q[1], z))
        rr.append(r * (1.07 if i % 2 else .95))
    pts = pts + [V3(0, on_coat(180, 1.50, .006)[1], 1.528)] + [p * V3(-1, 1, 1) for p in pts[::-1]]
    rr = rr + [.064] + rr[::-1]
    out.append(P("fleece", tube(pts, rr, 9, 0, Z, .82).solid(1), ("fleece", 0, COLLAR), "body", tags=("garment",)))
    return out


def pocket():
    """A patch pocket on each front of the coat; notes stick out of the right one."""
    def slab(sx, dg, z0, z1, out0, out1, tilt=0.0):
        a, b = dg - 11, dg + 11
        c = Cage()
        q = [(a, z0), ((a + b) / 2, z0 - .006), (b, z0), (b + tilt, z1), ((a + b) / 2 + tilt, z1), (a + tilt, z1)]
        c.loft([[on_coat(d, min(z, 1.2), l) * V3(sx, 1, 1) for d, z in q] for l in (out0, out1)], 0)
        return c.solid(0)
    out = [P("pockets", join([slab(sx, 60, .995, 1.110, -.01, .036) for sx in (1, -1)]), ("coat", 1, BUTTON + 4), "nearest", tags=("detail",)),
           P("flaps", join([slab(sx, 60, 1.085, 1.120, -.01, .045) for sx in (1,)]), ("lining", 0, BUTTON + 5), "nearest", tags=("detail",)),
           P("cash", join([slab(-1, 57 + 5 * i, 1.08, 1.165 + .016 * (i % 2), -.006 + .010 * i, .004 + .010 * i, 5 * (i - 1)) for i in range(3)]), ("cash", 0, LID), "nearest", tags=("detail",))]
    return out


def shirt():
    c = Cage()                                                         # the front half only: the coat covers the rest; open to the breastbone
    rows = [(.890, .014, .130, .100, .110)] + TORSO
    c.loft([vring(16, (0, y, z), rx, f, b, 2.2)[:9] for z, y, rx, f, b in rows], 0, (None, None), closed=False)
    out = [P("shirt", c.solid(1), ("shirt", 0, R["under"]), "body", tags=("garment",), spots=[("pale", 0, R["muzzle"], lambda Q: np.abs(Q[:, 0]) - .40 * (Q[:, 2] - 1.245))])]
    ms = []                                                             # the big pointed collar, folded out flat on the chest
    for sx in (1, -1):
        g = lambda x, z, l: V3(sx * x, front_y(z, min(x, .13), 0) - l, z)
        rows = [[(.066, 1.528, .006), (.108, 1.532, .060), (.142, 1.528, .086)], [(.072, 1.470, .012), (.122, 1.462, .082), (.170, 1.448, .092)], [(.078, 1.425, .014), (.132, 1.398, .096), (.186, 1.372, .086)]]
        c = Cage()
        c.loft([[g(x, z, l - .012) for x, z, l in q] + [g(x, z, l + .012) for x, z, l in q[::-1]] for q in rows], 0)
        ms.append(c.solid(0))
    out.append(P("shirt_collar", join(ms), ("shirt", 0, COLLAR + 7), "body", tags=("garment",)))
    b = Cage()
    b.loft([vring(16, (0, .018, z), w, f, bk, 2.2, 0) for z, w, f, bk in ((.878, .150, .115, .125), (.882, .172, .137, .146), (.926, .172, .137, .146), (.930, .150, .115, .125))], 0)
    out.append(P("belt", b.solid(0), ("belt", 0, R["trim"]), "body", tags=("garment",)))
    k = Cage()
    k.loft([ring(12, (0, y, .904), X, Z, w, h, 4, lv=0) for y, w, h in ((-.112, .036, .030), (-.134, .036, .030), (-.140, .028, .022))], 0)
    out.append(P("buckle", k.solid(0), ("gold", 0, R["metal"]), "nearest", tags=("detail",)))
    return out


#            x     ry     rz     z     label
SLEEVE_R = [(.090, .056, .056, 1.434, 0), (.118, .090, .090, 1.430, 0), (.180, .112, .112, 1.432, 0), (.260, .102, .104, 1.438, 0), (.350, .092, .094, 1.440, 0), (.425, .096, .098, 1.440, 0),
            (.478, .088, .090, 1.440, 0), (.650, .088, .090, 1.440, 0), (.662, .108, .110, 1.440, 1), (.700, .114, .116, 1.440, 1), (.738, .100, .102, 1.440, 1), (.735, .070, .072, 1.440, 1)]


def sleeves():
    c = Cage()
    c.loft([ring(10, (x, .066, z), -Y, Z, ry, rz, 2.0) for x, ry, rz, z, _ in SLEEVE_R], lambda i, j: 1 if SLEEVE_R[i + 1][4] else 0, (0, 1))
    out = [P("sleeve", c.solid(1, True), {0: ("coat", 2, SLEEVE), 1: ("fleece", 0, CUFF)}, "sleeve", tags=("garment",), weigh=sleeve_w)]
    st, dl = [], []                                                     # three gold watches up his left sleeve, dials on the outside of the arm
    for x in (.522, .572, .622):
        ry, rz, z = lerp_rows(SLEEVE_R, x)[:3]
        s = Cage()
        s.loft([ring(14, (x + dx, .066, z), -Y, Z, ry + g, rz + g, 2.0, lv=0) for dx, g in ((-.013, -.006), (-.013, .008), (.013, .008), (.013, -.006))], 0)
        st.append(s.solid(0))
        up = unit((0, -.45, 1))
        q = V3(x, .066, z) + up * (rz + .006)
        st.append(ball(q, .031, up, 12, 4, 0, scale=(1, 1, .55), lv=0).solid(0))
        dl.append(ball(q + up * .010, .021, up, 10, 3, 0, scale=(1, 1, .45), lv=0).solid(0))
    out.append(P("watches", join(st), ("gold", 0, WATCH), "sleeve", tags=("detail",), weigh=sleeve_w))
    out.append(P("dials", join(dl), ("cream", 0, WATCH + 5), "sleeve", tags=("detail",), weigh=sleeve_w))
    return out


#        z     x     y     inside outside front back  label
TROUSER = [(.925, .078, .018, .060, .078, .112, .122, 0), (.850, .096, .014, .080, .090, .124, .130, 0), (.720, .106, .008, .086, .092, .118, .124, 0), (.580, .107, .002, .078, .082, .104, .106, 0), (.515, .107, .000, .077, .081, .102, .104, 0),
           (.440, .107, .004, .074, .078, .096, .102, 0), (.190, .108, .012, .078, .084, .102, .112, 0), (.150, .108, .012, .074, .078, .096, .106, 0), (.105, .108, .012, .084, .092, .112, .118, 0), (.120, .108, .012, .062, .068, .084, .090, 1)]


def legs():
    pv = Cage()
    pv.loft([vring(16, (0, .016, z), w, f, b, 2.3, 0) for z, w, f, b in ((.765, .060, .058, .070), (.785, .110, .092, .106), (.830, .156, .112, .128), (.890, .166, .126, .140), (.925, .160, .124, .136))], 0)
    out = [P("pelvis", pv.solid(0), ("trousers", 0, R["legs"]), "legs", tags=("legs",))]
    c = Cage()
    c.loft([legrow(*r[:7]) for r in TROUSER], lambda i, j: TROUSER[i + 1][7], (0, 1))
    out.append(P("trousers", c.solid(1, True), {0: ("trousers", 0, R["legs"]), 1: ("trousers2", 0, R["legs"])}, "legs", tags=("legs",), weigh=trouser_w))
    return out + shoes()


SHOE_X = .110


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
    c.loft([_point(vring(20, (SHOE_X, -.03, z), w, f, b, 2.4, 0)) for z, w, f, b in ((.000, .072, .246, .130), (.010, .080, .260, .140), (.030, .080, .260, .140), (.036, .072, .248, .132))], 0)
    out.append(P("sole", c.solid(0, True), ("trousers2", 0, R["sole"]), "legs", tags=("legs", "feet"), weigh=foot_w))
    rows = [(.026, -.03, .068, .240, .126), (.056, -.03, .076, .246, .130), (.084, -.024, .073, .200, .124), (.118, -.002, .065, .118, .102), (.185, .014, .058, .062, .076)]
    c = Cage()
    c.loft([_point(vring(12, (SHOE_X, y, z), w, f, b, 2.3)) for z, y, w, f, b in rows], lambda i, j: 0, (0, 0))
    out.append(P("shoe", c.solid(1, True), ("cream", 0, R["shoes"]), "legs", tags=("legs", "feet"), weigh=foot_w,
                 spots=[("shoe", 0, R["shoes"], lambda Q: np.minimum(Q[:, 1] + .168 - .25 * (Q[:, 2] - .05), .050 - Q[:, 1]))]))      # black toe cap and heel, cream between
    return out


def necklace():
    pts = []
    for a in np.linspace(0, np.pi, 15):
        x = .070 * np.cos(a)
        z = 1.500 - .165 * np.sin(a) ** 1.3
        pts.append((x, front_y(z, abs(x), .013), z))
    out = [P("chain", tube(pts, [.0105] * 15, 6, 0, lv=0).solid(0), ("gold", 0, R["metal"]), "nearest_v", tags=("detail",))]
    y = front_y(1.315, 0, .018)
    out.append(P("coin", ball((0, y, 1.312), .034, (0, -1, .1), 12, 4, 0, scale=(1, 1, .40), lv=0).solid(0), ("gold", 0, R["metal"]), "nearest", tags=("detail",)))
    return out


def ring_band():
    """A fat gold ring on the middle finger of each hand."""
    c = Cage()
    c.loft([ring(10, (x, .066, 1.439), -Y, Z, r, r, 2.0, lv=0) for x, r in ((.915, .028), (.915, .038), (.940, .038), (.940, .028))], 0)
    m = c.solid(0, True)
    return [P("ring", m, ("gold", 0, R["metal"]), "hands", weigh=finger_chain("f_middle"))]


def pieces(rig):
    out = head_pieces() + shirt() + coat() + pocket() + sleeves() + hands("fur2", "claw", .86, (1.12, 1.08, 1.10)) + ring_band() + legs() + necklace()
    return out + brush("tail", TAIL_PATH, TAIL_R, TAIL_BONES, 11) + brush("tail_kart", TAIL_KART, TAIL_KART_R)
