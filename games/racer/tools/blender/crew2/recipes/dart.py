"""Dart v2, the fixer (docs/36 §4c). Cages only (crew2/cage.py), placed by hand round the shared rig. Numpy only.

A fat little poison-dart frog who runs the corner: heavy lids over yellow eyes with bar pupils, a grin as wide as the head with a gold grill in it. Hood up, puffer vest over the
hoodie, a gold rope, a bag slung across the belly, wide dark shorts, tube socks in slides. No tail.

SQUASH: the Rig node carries the scale (1.12, 0.8, 1.12), so everything here is authored in FINAL space (what the player sees, 1.49 m tall) and `final()` divides it out after the paint;
only the hands are in the rig's own space. Kit: 1 = vest, 2 = hoodie (sleeves, hood).
"""
import numpy as np

from crew.palette import REGION as R
from crew2.cage import V3, Cage, ball, ring, tube, unit
from crew2.parts import P, X, Y, Z, eye, hands, join, legrow, lerp_rows, open_row, shell_at, vring, yloft
from crew2.weigh import foot_w, sleeve_w, trouser_w

ID = "dart"
SQUASH = (1.12, 0.8, 1.12)
SQ = np.array([1.12, 1.12, 0.8])
SWATCH = {
    "skin": "#f0691f", "spot": "#1d1a22", "pale": "#ffd9a0", "mouth": "#4a0f1c", "lid": "#a83c12", "eye": "#ffe67a", "pupil": "#141018", "pad": "#ffc23a",
    "hoodie": "#b9b4c4", "hoodin": "#4c4658", "vest": "#176f7a", "vest2": "#0e4a54", "lining": "#0c2f38", "gold": "#f2b52e", "bag": "#17151c", "bag2": "#3a3546",
    "shorts": "#2a2634", "shorts2": "#17141d", "sock": "#f3ecdc", "stripe": "#c8313a", "slide": "#17151c", "sole": "#f3ecdc",
}
HOOD, HOODIN, SLEEVE, CUFF, LID, STRAP, BAG, SOCK, SLIDE = 17, 18, 19, 20, 23, 24, 25, 26, 27
NECK_R = .20

TAIL_KART = None
DEFAULT_SEAT = (0.0, 0.32, 0.35)
CHAINS = []
ANCHORS = dict(crotch_z=0.75)
BUDGET = dict(body=20000)
VERIFY = dict(neck="DEF-spine.003", neck_r=NECK_R, jaw_dz=-0.10, toe_reach=(0.262, 0.03), knee_verts=60)


def configure(seat=DEFAULT_SEAT):
    pass


# ---------------------------------------------------------------- head
#        y      w     top    bottom
UPPER = [(.150, .190, 1.375, 1.255),
         (.070, .285, 1.412, 1.250),
         (-.030, .312, 1.420, 1.250),
         (-.120, .298, 1.402, 1.252),
         (-.195, .245, 1.372, 1.256),
         (-.250, .170, 1.342, 1.262),
         (-.278, .085, 1.322, 1.274)]
LOWER = [(.120, .210, 1.246, 1.200),
         (.050, .285, 1.250, 1.186),
         (-.050, .306, 1.252, 1.180),
         (-.140, .284, 1.253, 1.182),
         (-.215, .226, 1.254, 1.190),
         (-.265, .150, 1.255, 1.202),
         (-.290, .072, 1.254, 1.222)]


def grin(V):
    """The mouth corners go up, his left one more: every piece of the mouth bends together."""
    x = np.abs(V[:, 0]) / .30
    k = np.clip((1.40 - V[:, 2]) / .14, 0, 1) * np.clip((.10 - V[:, 1]) / .10, 0, 1)
    out = V.copy()
    out[:, 2] += np.where(V[:, 0] > 0, .062, .034) * np.clip(x, 0, 1.1) ** 2.2 * k
    return out


def r_spots(Q):
    """Black poison-dart blotches on the brow, the cheeks and the back of the head."""
    d = np.full(len(Q), 9.0)
    for x, y, z, a in ((.0, -.150, 1.395, .056), (-.115, -.235, 1.325, .030), (.130, -.228, 1.322, .034), (.285, -.050, 1.335, .048), (-.285, -.070, 1.325, .042)):
        q = (Q - V3(x, y, z)) / V3(1, 1.3, .85)
        d = np.minimum(d, np.linalg.norm(q, axis=1) - a)
    return d


def head_pieces():
    out = [P("skull", yloft(UPPER, 20, lambda i, j: 0, .30, 2.3).solid(1), ("skin", 0, R["head"]), tags=("head",), spots=[("spot", 0, R["head"], r_spots)]),
           P("jaw", yloft(LOWER, 14, lambda i, j: 0, .62, 2.4).solid(1), ("pale", 0, R["muzzle"]), tags=("head",))]
    dark = Cage()                                                      # the dark of the mouth between the jaws
    dark.loft([ring(14, (0, y, 1.2525), X, Z, w, .016, 3, lv=0) for y, w in ((.03, .270), (-.05, .294), (-.13, .278), (-.20, .228), (-.248, .160), (-.276, .078))], 0)
    out.append(P("mouth", dark.solid(0), ("mouth", 0, R["mouth"]), tags=("head",)))
    ms = []                                                            # the grill: six gold blocks along the front of the mouth, off centre
    for x in (-.075, -.030, .015, .060, .105, .150):
        y = front(x) + .008
        n = unit((x * .9, -.30 + .5 * abs(x), 0))
        t = V3(-n[1], n[0], 0)
        c = Cage()
        c.loft([ring(8, V3(x, y, 1.2535) + n * h, t, Z, w * .0205, w * .0205, 4, lv=0) for h, w in ((-.012, 1), (.010, 1), (.016, .72))], 0)
        ms.append(c.solid(0))
    out.append(P("grill", join(ms), ("gold", 0, R["teeth"]), tags=("head",)))
    ns = [ball((sx * .042, -.262, 1.330), .010, (sx * .3, -1, .4), 6, 3, 0, scale=(1, .7, .5), lv=0).solid(0) for sx in (1, -1)]
    out.append(P("nostrils", join(ns), ("spot", 0, R["mouth"]), tags=("head",)))
    for p in out:
        p["warp"] = grin
    out += eye((.158, -.090, 1.395), .094, (.34, -1, .10), pupil=(.046, .019), look=(.22, -.10), lid=(66, 52, 24), sw=("eye", "pupil", "lid"), region=LID, n=(18, 11, 14), back=.95)
    return out + hood()


def front(x):
    """y of the upper lip at x."""
    ys, ws = [r[0] for r in UPPER][::-1], [r[1] for r in UPPER][::-1]
    return float(np.interp(abs(x), [0] + ws[:6], [-.290] + ys[:6]))


def hood():
    """The hood up: a deep bag round the back of the head with a thick rolled rim; the eyes bulge out over it."""
    #        y     z(mid) w     top   bottom  label
    rows = [(.020, 1.29, .300, .105, .090, 1), (-.055, 1.29, .312, .118, .094, 1), (-.078, 1.29, .334, .140, .102, 0), (-.060, 1.29, .356, .164, .110, 0), (.020, 1.29, .360, .176, .114, 0),
            (.110, 1.285, .335, .172, .112, 0), (.195, 1.275, .270, .140, .100, 0), (.255, 1.262, .165, .086, .070, 0), (.275, 1.255, .070, .038, .036, 0)]
    c = Cage()
    c.loft([ring(14, (0, y, z), X, Z, w, t, 2.2, b) for y, z, w, t, b, _ in rows], lambda i, j: rows[i][5], (1, 0))
    return [P("hood", c.solid(1), {0: ("hoodie", 2, HOOD), 1: ("hoodin", 0, HOODIN)}, tags=("garment",))]


# ---------------------------------------------------------------- body
#         z     y      rx    front  back   (the hoodie; the vest sits outside it)
TORSO = [(.640, .010, .232, .196, .186),
         (.720, .002, .262, .232, .200),
         (.810, -.004, .282, .258, .206),
         (.900, .000, .284, .252, .206),
         (1.000, .010, .272, .222, .204),
         (1.090, .026, .252, .180, .190),
         (1.160, .038, .222, .150, .170),
         (1.215, .044, .180, .128, .145)]


def torso_at(z):
    return lerp_rows(TORSO, z)


def at(deg, z, g):
    """A point `g` outside the hoodie at `deg` from the front, to his left."""
    return shell_at(np.radians(float(deg)), z, *torso_at(z), g)


def body():
    c = Cage()
    rows = [(.655, .015, .190, .160, .150)] + TORSO
    c.loft([vring(16, (0, y, z), rx, f, b, 2.2)[:9] for z, y, rx, f, b in rows], 0, (None, None), closed=False)
    out = [P("hoodie", c.solid(1), ("hoodie", 2, R["under"]), "body", tags=("garment",))]
    b = Cage()                                                         # the ribbed hem that shows under the vest
    b.loft([vring(20, (0, .008, z), w, f, k, 2.2, 0) for z, w, f, k in ((.625, .190, .160, .152), (.612, .232, .200, .190), (.628, .256, .222, .204), (.668, .264, .232, .208), (.690, .240, .210, .190))], 0)
    out.append(P("hem", b.solid(0), ("hoodin", 0, CUFF), "body", tags=("garment",)))
    # the vest: five fat quilted rolls
    lv = [(.668, 0)]
    for z0, z1 in ((.668, .772), (.772, .878), (.878, .984), (.984, 1.088), (1.088, 1.180)):
        h = z1 - z0
        lv += [(z0 + h * .22, 1), (z0 + h * .78, 1), (z1, 0)]
    rows = [(.690, -.010, 21, 0)] + [(z, .074 if q else .034, 20 + 14 * max(0, z - .9) / .28, i) for i, (z, q) in enumerate(lv)] + [(1.165, .0, 36, 0)]
    c = Cage()
    c.loft([open_row(z, g, d, torso_at(z), 14) for z, g, d, _ in rows], lambda i, j: 2 if j in (0, 16) else 1 if j in (1, 15) else 0, (None, None), closed=False)
    out.append(P("vest", c.solid(1), {0: ("vest", 1, R["top"]), 1: ("vest2", 0, R["trim"]), 2: ("lining", 0, R["trim"])}, "body", tags=("garment",)))
    pts = [at(d, z, g) for d, z, g in ((62, 1.150, .055), (48, 1.120, .070), (36, 1.075, .055), (24, 1.030, .030), (8, .990, .022), (-8, .990, .022), (-24, 1.030, .030), (-36, 1.075, .055), (-48, 1.120, .070), (-62, 1.150, .055))]
    out.append(P("rope", tube(pts, [.0165] * 10, 6, 0).solid(1), ("gold", 0, R["metal"]), "nearest_v", tags=("detail",)))
    out.append(P("coin", ball(at(0, .968, .034), .042, (0, -1, .1), 12, 4, 0, scale=(1, 1, .42), lv=0).solid(0), ("gold", 0, R["metal"]), "nearest", tags=("detail",)))
    return out + bag()


def bag():
    """A bag on a strap across the belly: strap from his left shoulder, the bag on his right hip."""
    pts = [at(d, z, .090 if abs(d) > 24 else .060) for d, z in ((112, 1.13), (84, 1.12), (60, 1.06), (38, .985), (18, .925), (0, .880), (-18, .840), (-34, .805))]
    st = tube(pts, [.026] * len(pts), 6, 0, unit((.2, -1, 0)), .45, lv=0).solid(0)
    out = [P("strap", st, ("bag", 0, STRAP), "nearest_v", tags=("detail",))]
    n = unit(at(-46, .775, .10) - at(-46, .775, 0))
    t = unit(np.cross(Z, n))
    q = at(-46, .775, .068)
    c = Cage()
    c.loft([ring(12, q + n * h, t, Z, w * .098, w * .066, 4) for h, w in ((-.02, .90), (.012, 1.0), (.050, 1.0), (.066, .84))], 0)
    out.append(P("bag", c.solid(1), ("bag2", 0, BAG), "nearest", tags=("detail",)))
    z = Cage()
    z.loft([ring(8, q + n * h + Z * .018, t, Z, .070, .0085, 4, lv=0) for h in (.050, .073)], 0)
    out.append(P("zip", z.solid(0), ("gold", 0, R["metal"]), "nearest", tags=("detail",)))
    return out


#            x     ry     rz     label
SLEEVE_R = [(.110, .070, .060, 0), (.140, .108, .088, 0), (.210, .128, .106, 0), (.300, .122, .100, 0), (.400, .114, .094, 0), (.480, .116, .098, 0), (.535, .106, .090, 0), (.640, .112, .094, 0), (.745, .110, .092, 0),
            (.760, .088, .072, 1), (.800, .084, .068, 1), (.832, .082, .066, 1), (.828, .060, .048, 1)]


def sleeves():
    c = Cage()
    c.loft([ring(10, (x, .074, 1.150), -Y, Z, ry, rz, 2.0) for x, ry, rz, _ in SLEEVE_R], lambda i, j: SLEEVE_R[i + 1][3], (0, 1))
    return [P("sleeve", c.solid(1, True), {0: ("hoodie", 2, SLEEVE), 1: ("hoodin", 0, CUFF)}, "sleeve", tags=("garment",), weigh=sleeve_w)]


#           z     x     y     in    out   front  back  label
SHORTS = [(.765, .095, .012, .060, .120, .150, .150, 0), (.680, .124, .008, .098, .146, .164, .168, 0), (.570, .134, .004, .114, .148, .158, .162, 0), (.475, .136, .000, .116, .148, .154, .158, 0), (.440, .137, .000, .117, .149, .154, .158, 0), (.400, .137, .000, .117, .149, .154, .158, 0),
          (.330, .139, .004, .119, .158, .164, .168, 0), (.345, .139, .004, .092, .128, .134, .138, 1)]


def legs():
    pv = Cage()
    pv.loft([vring(16, (0, .010, z), w, f, b, 2.3, 0) for z, w, f, b in ((.612, .070, .075, .085), (.632, .130, .118, .125), (.680, .200, .150, .155), (.750, .215, .165, .168), (.790, .200, .150, .155))], 0)
    out = [P("pelvis", pv.solid(0), ("shorts", 0, R["legs"]), "legs", tags=("legs",))]
    c = Cage()
    c.loft([legrow(*r[:7]) for r in SHORTS], lambda i, j: SHORTS[i + 1][7], (0, 1))
    out.append(P("shorts", c.solid(1, True), {0: ("shorts", 0, R["legs"]), 1: ("shorts2", 0, R["legs"])}, "legs", tags=("legs",), weigh=trouser_w))
    rows = [(.430, .058, 0), (.330, .062, 0), (.290, .066, 0), (.272, .067, 1), (.250, .067, 0), (.232, .066, 1), (.210, .065, 0), (.150, .060, 0), (.090, .064, 0)]
    c = Cage()
    c.loft([vring(12, (.112, .008, z), r, r * 1.08, r * 1.12, 2.0, 0) for z, r, _ in rows], lambda i, j: rows[i][2], (0, 0))
    out.append(P("sock", c.solid(0, True), {0: ("sock", 0, SOCK), 1: ("stripe", 0, SOCK)}, "legs", tags=("legs",), weigh=trouser_w))
    return out + shoes()


SX = .116


def shoes():
    out = []
    c = Cage()
    c.loft([vring(20, (SX, -.045, z), w, f, b, 2.6, 0) for z, w, f, b in ((.000, .078, .192, .146), (.008, .086, .202, .154), (.036, .086, .202, .154), (.042, .078, .192, .146))], 0)
    out.append(P("sole", c.solid(0, True), ("sole", 0, R["sole"]), "legs", tags=("legs", "feet"), weigh=foot_w))
    c = Cage()
    c.loft([vring(12, (SX, y, z), w, f, b, 2.3) for z, y, w, f, b in ((.036, -.035, .062, .160, .120), (.064, -.035, .070, .168, .126), (.090, -.022, .066, .140, .112), (.112, .000, .060, .080, .080), (.150, .008, .056, .058, .066))], 0)
    out.append(P("foot", c.solid(1, True), ("sock", 0, SOCK), "legs", tags=("legs", "feet"), weigh=foot_w))
    c = Cage()
    c.loft([ring(12, (SX, y, z), X, Z, w, h, 2.8) for y, z, w, h in ((-.060, .060, .066, .040), (-.052, .062, .088, .062), (-.100, .058, .090, .056), (-.158, .052, .086, .044), (-.152, .052, .064, .028))], 0)
    out.append(P("slide", c.solid(1, True), ("slide", 0, SLIDE), "legs", tags=("legs", "feet"), weigh=foot_w))
    return out


def final(p):
    """Final space -> the rig's space (the Rig node scales it back), after the paint and the piece's own bend."""
    fn = p.get("warp")
    p["warp"] = (lambda V: fn(V) / SQ) if fn else (lambda V: V / SQ)
    return p


def pieces(rig):
    out = [final(p) for p in head_pieces() + body() + sleeves() + legs()]
    return out + hands("skin", "pad", .86, (1.0, 1.02, 1.36), bulb=.047)
