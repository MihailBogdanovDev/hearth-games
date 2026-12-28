"""Ringo v2, the flash one (docs/36 §4e). Cages only (crew2/cage.py), placed by hand round the shared rig. Numpy only.

A monkey who sells you a watch and then the time: cream hair swept up in one big wave, a pale heart of a face, sleepy eyes, a wall of teeth with a gold one, a goatee, big ears.
Two-tone tracksuit with a white stripe down the arms and legs, zip half open on a white tee, a gold chain with a gold banana, headphones round the neck, fat high-tops, a long curled
tail. Kit: 1 = jacket body, 2 = sleeves and rib.
"""
import numpy as np

from crew import shapes
from crew.palette import REGION as R
from crew2.cage import V3, Cage, ball, ring, spike, tube, unit
from crew2.parts import P, X, Y, Z, brush, eye, hands, join, legrow, lerp_rows, open_row, oval, pad, shell_at, vring, yloft
from crew2.weigh import finger_chain, foot_w, sleeve_w, trouser_w

ID = "ringo"
SQUASH = None
SWATCH = {
    "fur": "#5e3b2c", "fur2": "#3d2520", "face": "#e8b98c", "mouth": "#4a0f1a", "nose": "#8a5238", "eye": "#fff4d8", "pupil": "#141018", "lid": "#b87a54", "hair": "#ffeec2", "hair2": "#d9b978", "earin": "#d99a78",
    "teeth": "#fff6de", "gold": "#f2b52e", "jacket": "#d8412f", "sleeve": "#2c3560", "stripe": "#f4efe4", "tee": "#efe9dc", "lining": "#1c2140", "track": "#2c3560", "track2": "#1b2140",
    "phones": "#22202a", "phones2": "#38d0c0", "shoe": "#f4efe4", "shoe2": "#d8412f", "sole": "#c9c2b4", "claw": "#3a2018",
}
SLEEVE, CUFF, BROW, GOAT, LID, EAR, PHONE, STRIPE, RIB, HAIR = 17, 18, 19, 20, 23, 21, 22, 24, 25, 26
NECK_R, NECK_COL = .125, 1.69

TAIL_PATH = [(0, .10, .95), (0, .26, .93), (0, .42, .84), (0, .55, .71), (0, .66, .60), (0, .77, .55), (0, .87, .58), (0, .91, .67), (0, .86, .75), (0, .78, .73)]
TAIL_R = [.040, .044, .044, .042, .040, .038, .036, .036, .036, .022]
TAIL_KART_SEAT = [(0, .38, .52), (0, .44, .60), (0, .50, .70), (0.04, .55, .76), (.08, .60, .82), (.12, .62, .88), (.15, .58, .92), (.17, .52, .90), (.16, .50, .85)]
TAIL_KART_R = [.040, .042, .042, .040, .038, .036, .034, .032, .020]
DEFAULT_SEAT = (0.0, 0.32, 0.35)
TAIL_KART = None
TAIL_N = 8
CHAINS = [("SPR_tail", "DEF-hips", shapes.resample(TAIL_PATH, TAIL_N))]
TAIL_BONES = ["SPR_tail_%d" % i for i in range(1, TAIL_N + 1)]
ANCHORS = dict(crotch_z=0.76)
BUDGET = dict(body=18700, tail=700, tail_kart=600)
VERIFY = dict(neck_r=NECK_R, neck_col=NECK_COL, toe_reach=(0.290, 0.03), knee_verts=60)


def configure(seat=DEFAULT_SEAT):
    global TAIL_KART
    TAIL_KART = shapes.kart_tail_path(seat, TAIL_KART_SEAT)


# ---------------------------------------------------------------- head
#        y      w     top    bottom
UPPER = [(.125, .075, 1.880, 1.775),
         (.090, .125, 1.930, 1.738),
         (.030, .150, 1.958, 1.720),
         (-.040, .150, 1.955, 1.720),
         (-.095, .136, 1.925, 1.728),
         (-.135, .124, 1.868, 1.733),
         (-.175, .120, 1.818, 1.735),
         (-.215, .106, 1.800, 1.737),
         (-.240, .074, 1.788, 1.742),
         (-.250, .040, 1.776, 1.750)]
LOWER = [(.070, .085, 1.725, 1.680),
         (.030, .130, 1.722, 1.650),
         (-.050, .134, 1.712, 1.626),
         (-.120, .124, 1.702, 1.612),
         (-.180, .112, 1.698, 1.614),
         (-.218, .088, 1.697, 1.628),
         (-.236, .046, 1.697, 1.652)]


def stroke(Q, pts, axes=(1, 2)):
    """Distance to a tapering stroke. `pts` = [(a, b, half width), ...] in the plane `axes`."""
    d, q = np.full(len(Q), 9.0), Q[:, list(axes)]
    for (y0, z0, r0), (y1, z1, r1) in zip(pts, pts[1:]):
        a, b = np.array([y0, z0]), np.array([y1, z1])
        t = np.clip((q - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        d = np.minimum(d, np.linalg.norm(q - a - t[:, None] * (b - a), axis=1) - (r0 + (r1 - r0) * t))
    return d


def r_face(Q):
    """The pale heart: two lobes round the eyes and the whole muzzle."""
    x, y, z = np.abs(Q[:, 0]), Q[:, 1], Q[:, 2]
    eyes = np.hypot(x - .060, z - 1.862) - .062
    muz = (np.sqrt((x / .150) ** 2 + ((z - 1.765) / .068) ** 2) - 1) * .068
    return np.maximum(np.minimum(eyes, muz), y + .040)


def r_corner(Q):
    """The grin runs on up the cheeks."""
    return np.where(np.abs(Q[:, 0]) > .08, stroke(Q, [(-.125, 1.728, .012), (-.090, 1.732, .012), (-.062, 1.752, .010), (-.048, 1.776, .004)]), 9.0)


def smirk(V):
    """His left mouth corner pulls up."""
    x = np.clip((V[:, 0] - .01) / .12, 0, 1)
    k = np.exp(-((V[:, 1] + .15) / .11) ** 2) * np.clip((V[:, 2] - 1.60) / .05, 0, 1) * np.clip((1.84 - V[:, 2]) / .08, 0, 1)
    out = V.copy()
    out[:, 2] += .022 * x * x * (3 - 2 * x) * k
    return out


def head_pieces():
    out = [P("skull", yloft(UPPER, 14, lambda i, j: 0, .42, 2.4).solid(1), ("fur", 0, R["head"]), tags=("head",), spots=[("face", 0, R["muzzle"], r_face), ("mouth", 0, R["mouth"], r_corner)]),
           P("jaw", yloft(LOWER, 10, lambda i, j: 0, .55, 2.5).solid(1), ("face", 0, R["muzzle"]), tags=("head",))]
    dark = Cage()
    dark.loft([ring(12, (0, y, 1.717), X, Z, w, .030, 3, lv=0) for y, w in ((.0, .112), (-.06, .126), (-.13, .112), (-.18, .100), (-.212, .076), (-.226, .040))], 0)
    out.append(P("mouth", dark.solid(0), ("mouth", 0, R["mouth"]), tags=("head",)))
    ms, gold = [], []
    for n, a in enumerate(np.radians((-80, -56, -33.5, -11, 11, 33.5, 56, 80))):       # a wall of square teeth, one of them gold
        d, t = V3(np.sin(a), -np.cos(a), 0), V3(np.cos(a), np.sin(a), 0)
        q = V3(.092 * np.sin(a), -.150 - .076 * np.cos(a), 1.719)
        c = Cage()
        c.loft([ring(6, q + d * o, t, Z, w, h, 5, turn=np.pi / 6, lv=0) for o, w, h in ((-.012, .0205, .027), (.004, .0205, .027), (.010, .0160, .022))], 0)
        (gold if n == 5 else ms).append(c.solid(0))
    out += [P("teeth", join(ms), ("teeth", 0, R["teeth"]), tags=("head",)), P("gold_tooth", join(gold), ("gold", 0, R["metal"]), tags=("head",))]
    out.append(P("nose", ball((0, -.236, 1.806), .034, Z, 12, 6, 0, scale=(1.35, .80, .62), lv=0).solid(0), ("nose", 0, R["mouth"]), tags=("head",)))
    g = tube([(0, -.200, 1.668), (0, -.226, 1.644), (0, -.236, 1.616), (0, -.234, 1.590)], [.040, .038, .026, .004], 8, 0, X, 1.0).solid(1)
    out.append(P("goatee", g, ("hair", 0, GOAT), tags=("head",)))
    nk = Cage()
    nk.loft([vring(12, (0, y, z), w, f, b) for z, y, w, f, b in ((1.42, .014, .096, .086, .094), (1.52, .008, .092, .084, .090), (1.62, -.002, .090, .084, .086), (1.74, -.010, .090, .088, .088))], 0, (0, 0))
    out.append(P("neck", nk.solid(1), ("fur", 0, R["head"]), tags=("head",)))
    out += eye((.060, -.112, 1.866), .050, (.24, -1, .04), pupil=(.0145, .0170), look=(.10, -.06), lid=(74, 58, 12), sw=("eye", "pupil", "lid"), region=LID)
    out += brows() + ears() + hair()
    for p in out:
        p.update(neck_r=NECK_R, neck_col=NECK_COL)
        if p["name"] in ("skull", "jaw", "mouth", "teeth", "gold_tooth", "nose"):
            p["warp"] = smirk
    return out


def brows():
    """One flat, one cocked."""
    ms = [tube([(sx * .020, -.166, 1.912 + u * .2), (sx * .058, -.166, 1.926 + u), (sx * .100, -.138, 1.930 + u), (sx * .126, -.098, 1.916 + u * .6)], [.010, .016, .014, .005], 6, 0, Z, .85).solid(1) for sx, u in ((1, .016), (-1, 0.0))]
    return [P("brows", join(ms), ("fur2", 0, BROW), tags=("head",))]


def ears():
    c, ax = V3(.176, .020, 1.835), unit((.50, -.86, .05))
    out = [P("ears", ball(c, .080, ax, 14, 7, 0, scale=(.95, 1.05, .34), lv=0).solid(0, True), ("fur", 0, EAR), tags=("head",)),
           P("ear_in", ball(c + ax * .016, .056, ax, 14, 5, 0, scale=(.92, 1.06, .28), lv=0).solid(0, True), ("earin", 0, R["muzzle"]), tags=("head",))]
    out.append(P("stud", ball(c + V3(.018, -.030, -.066), .020, ax, 8, 5, 0, lv=0).solid(0), ("gold", 0, R["metal"]), tags=("head",)))
    return out


def hair():
    """One wave from the hairline up and back over the crown, built of fat locks; it leans to his left."""
    cap = Cage()
    cap.loft([ring(12, (0, y, z), X, Z, w, h, 2.2) for y, z, w, h in ((-.118, 1.915, .070, .018), (-.095, 1.925, .118, .040), (-.030, 1.925, .144, .062), (.040, 1.915, .150, .070), (.100, 1.870, .134, .080), (.135, 1.815, .100, .066), (.150, 1.780, .040, .030))], 0)
    out = [P("hair_cap", cap.solid(1), ("hair2", 0, HAIR + 1), tags=("head",))]
    ms = []
    #         x      y      z     lean  length radius: the front row stands up off the forehead, then everything falls back and to his left
    for x, y0, z0, s, l, r in ((-.098, -.070, 1.925, .5, .78, .040), (-.052, -.104, 1.935, .8, 1.08, .050), (.006, -.112, 1.940, 1.0, 1.28, .056), (.066, -.098, 1.935, 1.2, 1.12, .052), (.108, -.060, 1.920, 1.5, .84, .042),
                               (-.062, .000, 1.955, .6, .84, .050), (.012, -.010, 1.965, .9, .96, .054), (.084, .010, 1.950, 1.3, .84, .048), (-.070, .080, 1.900, .3, .66, .046), (.006, .090, 1.910, .7, .74, .050), (.080, .085, 1.895, 1.1, .66, .046)):
        k = .050 * s * l
        pts = [(x, y0 + .010, z0 - .030), (x + k * .15, y0 - .022 * l, z0 + .040 * l), (x + k * .55, y0 - .006 * l, z0 + .092 * l), (x + k * 1.15, y0 + .060 * l, z0 + .118 * l), (x + k * 1.75, y0 + .130 * l, z0 + .100 * l), (x + k * 2.2, y0 + .190 * l, z0 + .058 * l)]
        ms.append(tube(pts, [r * .85, r * 1.05, r * 1.10, r * .92, r * .55, .003], 8, 0, X, 1.0, lv=0).solid(0))
    out.append(P("hair", join(ms), ("hair", 0, HAIR), tags=("head",)))
    return out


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


JACKET = [(.880, .034, 5, 1), (.892, .060, 5, 1), (.930, .058, 5, 1), (.944, .062, 5, 0), (1.040, .066, 6, 0), (1.140, .058, 8, 0), (1.240, .050, 13, 0), (1.340, .044, 22, 0), (1.420, .042, 32, 0), (1.475, .042, 44, 0), (1.510, .040, 55, 0)]


def on_jacket(deg, z, lift=0.0):
    g = lerp_rows([r[:3] for r in JACKET], z)[0]
    return shell_at(np.radians(float(deg)), z, *torso_at(z), g + lift)


def body():
    c = Cage()
    rows = [(.890, .014, .130, .100, .110)] + TORSO
    c.loft([vring(16, (0, y, z), rx, f, b, 2.2)[:9] for z, y, rx, f, b in rows], 0, (None, None), closed=False)
    out = [P("tee", c.solid(1), ("tee", 0, R["under"]), "body", tags=("garment",))]
    c = Cage()
    n, m = 14, 18
    rows = [(JACKET[0][0] + .030, 0.0) + JACKET[0][2:]] + JACKET + [(JACKET[-1][0] - .02, 0.0) + JACKET[-1][2:]]
    c.loft([open_row(z, g, d, torso_at(z), n) for z, g, d, _ in rows], lambda i, j: 2 if j in (0, m - 2) else 1 if rows[i][3] else 0, (None, None), closed=False)
    out.append(P("jacket", c.solid(1), {0: ("jacket", 1, R["top"]), 1: ("sleeve", 2, RIB), 2: ("lining", 0, R["trim"])}, "body", tags=("garment",)))
    half = [(8.5, 1.140, .004, .015), (14, 1.240, .008, .024), (23, 1.330, .014, .036), (34, 1.405, .018, .044), (50, 1.465, .016, .048), (84, 1.515, .000, .050), (126, 1.525, .000, .050)]     # the stand collar, folded out
    pts = [V3(*on_jacket(d, min(z, 1.50), l)[:2], z) for d, z, l, _ in half]
    pts = pts + [V3(0, on_jacket(180, 1.50)[1], 1.525)] + [p * V3(-1, 1, 1) for p in pts[::-1]]
    rr = [r for *_, r in half]
    out.append(P("collar", tube(pts, rr + [.050] + rr[::-1], 7, 0, Z, .75).solid(1), ("sleeve", 2, RIB), "body", tags=("garment",)))
    zp = [on_jacket(0, z, .002) for z in (.890, .960, 1.040, 1.130)]
    out.append(P("zip", tube(zp, [.013] * 4, 6, 0, X, 1.0, lv=0).solid(0), ("stripe", 0, STRIPE), "nearest_v", tags=("detail",)))
    return out + phones() + chain()


def phones():
    """Big headphones hung round the neck."""
    t = np.linspace(-.62 * np.pi, .62 * np.pi, 13)
    band = tube([(.176 * np.sin(a), .030 + .150 * np.cos(a), 1.590 - .022 * np.cos(a)) for a in t], [.020] * 13, 6, 0, Z, .8, lv=0).solid(0)
    a, b = [], []
    for sx in (1, -1):
        ax = unit((sx * .52, -1, .22))
        c = V3(sx * .148, -.072, 1.560)
        a.append(ball(c, .066, ax, 14, 6, 0, scale=(1, 1, .52), lv=0).solid(0))
        b.append(ball(c + ax * .022, .046, ax, 14, 4, 0, scale=(1, 1, .42), lv=0).solid(0))
    return [P("phones", join([band] + a), ("phones", 0, PHONE), "body", tags=("garment",)), P("phones_light", join(b), ("phones2", 0, PHONE + 6), "body", tags=("garment",))]


def chain():
    """A fat gold chain and a gold banana."""
    pts = []
    for a in np.linspace(0, np.pi, 13):
        x = .078 * np.cos(a)
        z = 1.500 - .190 * np.sin(a) ** 1.3
        pts.append((x, front_y(z, abs(x), .014), z))
    out = [P("chain", tube(pts, [.0130] * 13, 6, 0, lv=0).solid(0), ("gold", 0, R["metal"]), "nearest_v", tags=("detail",))]
    y = front_y(1.27, 0, .022)
    b = tube([(.014, y, 1.300), (-.012, y - .004, 1.272), (-.018, y - .006, 1.236), (-.004, y - .006, 1.202), (.028, y, 1.178)], [.007, .020, .026, .021, .006], 8, 0, (0, -1, 0), .8, lv=0).solid(0)
    return out + [P("banana", b, ("gold", 0, R["metal"]), "nearest", tags=("detail",))]


#            x     ry     rz     z     label
SLEEVE_R = [(.090, .060, .060, 1.434, 0), (.118, .096, .098, 1.432, 0), (.185, .122, .124, 1.436, 0), (.265, .112, .114, 1.440, 0), (.360, .100, .102, 1.440, 0), (.440, .104, .106, 1.440, 0),
            (.500, .100, .102, 1.438, 0), (.590, .102, .104, 1.436, 0), (.655, .094, .096, 1.438, 0), (.672, .072, .074, 1.440, 1), (.735, .070, .072, 1.440, 1), (.732, .052, .054, 1.440, 1)]


def sleeves():
    c = Cage()
    c.loft([ring(12, (x, .066, z), -Y, Z, ry, rz, 2.0) for x, ry, rz, z, _ in SLEEVE_R], lambda i, j: 1 if SLEEVE_R[i + 1][4] else 2 if j in (2, 3) else 0, (0, 1))
    return [P("sleeve", c.solid(1, True), {0: ("sleeve", 2, SLEEVE), 1: ("jacket", 1, CUFF), 2: ("stripe", 0, STRIPE)}, "sleeve", tags=("garment",), weigh=sleeve_w)]


#        z     x     y     inside outside front back  label
TROUSER = [(.925, .078, .018, .060, .078, .112, .122, 0), (.850, .098, .014, .082, .094, .128, .134, 0), (.720, .110, .008, .092, .102, .128, .132, 0), (.580, .112, .002, .086, .094, .116, .116, 0), (.515, .112, .000, .085, .093, .114, .114, 0),
           (.440, .112, .004, .084, .092, .110, .114, 0), (.300, .110, .010, .082, .090, .106, .116, 0), (.235, .110, .012, .078, .086, .100, .108, 0), (.215, .110, .012, .060, .064, .076, .084, 1), (.160, .110, .012, .058, .062, .074, .082, 1)]


def legs():
    pv = Cage()
    pv.loft([vring(16, (0, .016, z), w, f, b, 2.3, 0) for z, w, f, b in ((.765, .060, .058, .070), (.785, .110, .092, .106), (.830, .158, .114, .130), (.890, .168, .128, .142), (.925, .160, .124, .136))], 0)
    out = [P("pelvis", pv.solid(0), ("track", 0, R["legs"]), "legs", tags=("legs",))]
    c = Cage()
    c.loft([legrow(*r[:7]) for r in TROUSER], lambda i, j: 1 if TROUSER[i + 1][7] else 2 if j in (0, 11) else 0, (0, 1))
    out.append(P("track", c.solid(1, True), {0: ("track", 0, R["legs"]), 1: ("track2", 0, R["legs"]), 2: ("stripe", 0, STRIPE)}, "legs", tags=("legs",), weigh=trouser_w))
    return out + shoes()


BX = .110


def shoes():
    out = []
    c = Cage()
    c.loft([vring(20, (BX, -.035, z), w, f, b, 2.6, 0) for z, w, f, b in ((.000, .084, .208, .140), (.010, .096, .224, .156), (.052, .094, .222, .154), (.060, .082, .208, .140))], 0)
    out.append(P("sole", c.solid(0, True), ("sole", 0, R["sole"]), "legs", tags=("legs", "feet"), weigh=foot_w))
    rows = [(.046, -.035, .080, .204, .136), (.090, -.034, .088, .210, .142), (.128, -.024, .083, .164, .130), (.205, .010, .080, .098, .110), (.232, .012, .084, .104, .114), (.226, .012, .064, .082, .092)]
    c = Cage()
    c.loft([vring(12, (BX, y, z), w, f, b, 2.4) for z, y, w, f, b in rows], 0, (0, 0))
    out.append(P("shoe", c.solid(1, True), ("shoe", 0, R["shoes"]), "legs", tags=("legs", "feet"), weigh=foot_w,
                 spots=[("shoe2", 0, R["shoes"], lambda Q: np.minimum(Q[:, 1] + .176 - .35 * (Q[:, 2] - .05), .058 - Q[:, 1]))]))
    s = Cage()
    s.loft([ring(12, (BX, y, z), X, V3(0, -.55, 1), w, h, 3, lv=0) for y, z, w, h in ((-.075, .140, .082, .030), (-.128, .152, .072, .034), (-.140, .152, .060, .024))], 0)
    out.append(P("shoe_strap", s.solid(0, True), ("track2", 0, CUFF + 11), "legs", tags=("legs", "feet"), weigh=foot_w))
    return out


def rings():
    out = []
    for f, x in (("f_middle", .915), ("f_index", .905)):
        z, y = 1.439, {"f_middle": .066, "f_index": .020}[f]
        c = Cage()
        c.loft([ring(10, (x + d, y, z), -Y, Z, r, r, 2.0, lv=0) for d, r in ((0, .026), (0, .038), (.026, .038), (.026, .026))], 0)
        out.append(P("ring_" + f, c.solid(0, True), ("gold", 0, R["metal"]), "hands", weigh=finger_chain(f)))
    return out[:1]


def pieces(rig):
    out = head_pieces() + body() + sleeves() + hands("face", "claw", .92, (1.16, 1.10, 1.12)) + rings() + legs()
    kw = dict(sw=("fur", "hair2"), tip=3, k=7)
    return out + brush("tail", TAIL_PATH, TAIL_R, TAIL_BONES, 13, **kw) + brush("tail_kart", TAIL_KART, TAIL_KART_R, None, 11, **kw)
