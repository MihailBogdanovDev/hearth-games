"""Riot v2, the muscle (docs/36 §4d). Cages only (crew2/cage.py), placed by hand round the shared rig. Numpy only.

A hyena you do not owe money to: big round ears, a red mohawk, small mad eyes, a scar through one brow and a grin full of teeth in a broad dark muzzle. Bare spotted arms as thick
as legs, a cut-off biker vest with pale worn edges and a skull on the back, a red tee, a spiked collar, one spiked shoulder, studded wrist bands, jeans torn at the knees, heavy boots.
Kit: 1 = vest, 2 = tee.
"""
import numpy as np

from crew import shapes
from crew.palette import REGION as R
from crew2.cage import V3, Cage, ball, ring, spike, tube, unit
from crew2.parts import P, X, Y, Z, brush, eye, hands, join, legrow, lerp_rows, open_row, oval, pad, shell_at, vring, yloft
from crew2.weigh import finger_chain, foot_w, sleeve_w, trouser_w

ID = "riot"
SQUASH = None
SWATCH = {
    "fur": "#b9a47c", "spot": "#5a4030", "muzzle": "#3a2a2c", "mouth": "#5a0f1c", "gum": "#a8324a", "nose": "#141015", "eye": "#fff2b0", "pupil": "#141018", "lid": "#8a6238", "earin": "#5a3a34",
    "hair": "#ee3344", "hair2": "#a81c2c", "scar": "#f2a08c", "teeth": "#fff6de", "vest": "#3d404e", "edge": "#a9aec0", "lining": "#1d1e26", "tee": "#c42a34", "bone": "#f3ecdc", "leather": "#17161c",
    "steel": "#c8cedc", "jeans": "#2b3346", "jeans2": "#1a202e", "tear": "#e9d3a0", "boot": "#1b191f", "boot2": "#3a3742", "sole": "#8d8794", "gold": "#f2b52e", "claw": "#241812",
}
PAD, SPIKES, VEDGE, BAND, BROW, SCAR, LID, COLLAR, EAR, TEAR = 17, 18, 19, 20, 21, 22, 23, 24, 25, 26
NECK_R, NECK_COL = .145, 1.70

TAIL_PATH = [(0, .10, .955), (0, .25, .975), (0, .40, .915), (0, .52, .80), (0, .585, .67)]
TAIL_R = [.050, .078, .098, .094, .014]
TAIL_KART_SEAT = [(0, .38, .52), (0, .44, .6), (0, .5, .68), (0, .535, .75), (0, .565, .83)]
TAIL_KART_R = [.050, .070, .078, .066, .014]
DEFAULT_SEAT = (0.0, 0.32, 0.35)
TAIL_KART = None
TAIL_N = 4
CHAINS = [("SPR_tail", "DEF-hips", shapes.resample(TAIL_PATH, TAIL_N))]
TAIL_BONES = ["SPR_tail_%d" % i for i in range(1, TAIL_N + 1)]
ANCHORS = dict(crotch_z=0.76)
BUDGET = dict(body=18800, tail=600, tail_kart=600)
VERIFY = dict(neck_r=NECK_R, neck_col=NECK_COL, toe_reach=(0.290, 0.03), knee_verts=60)


def configure(seat=DEFAULT_SEAT):
    global TAIL_KART
    TAIL_KART = shapes.kart_tail_path(seat, TAIL_KART_SEAT)


# ---------------------------------------------------------------- head
#        y      w     top    bottom
UPPER = [(.120, .070, 1.870, 1.760),
         (.080, .125, 1.925, 1.730),
         (.010, .156, 1.955, 1.716),
         (-.060, .158, 1.950, 1.718),
         (-.112, .140, 1.915, 1.728),
         (-.160, .118, 1.872, 1.733),
         (-.215, .106, 1.846, 1.734),
         (-.268, .098, 1.832, 1.734),
         (-.305, .080, 1.816, 1.740),
         (-.322, .046, 1.798, 1.752)]
LOWER = [(.070, .085, 1.725, 1.675),
         (.030, .136, 1.724, 1.645),
         (-.050, .138, 1.716, 1.622),
         (-.130, .116, 1.706, 1.610),
         (-.200, .100, 1.700, 1.610),
         (-.255, .088, 1.698, 1.618),
         (-.287, .064, 1.698, 1.636),
         (-.300, .032, 1.698, 1.660)]


def stroke(Q, pts, axes=(1, 2)):
    """Distance to a tapering stroke. `pts` = [(a, b, half width), ...] in the plane `axes`."""
    d, q = np.full(len(Q), 9.0), Q[:, list(axes)]
    for (y0, z0, r0), (y1, z1, r1) in zip(pts, pts[1:]):
        a, b = np.array([y0, z0]), np.array([y1, z1])
        t = np.clip((q - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        d = np.minimum(d, np.linalg.norm(q - a - t[:, None] * (b - a), axis=1) - (r0 + (r1 - r0) * t))
    return d


def r_muzzle(Q):
    """The broad dark muzzle, up the bridge of the nose between the eyes."""
    x, y, z = np.abs(Q[:, 0]), Q[:, 1], Q[:, 2]
    return y + .150 - .35 * np.clip(.045 - x, 0, .045) - .30 * np.clip(1.79 - z, 0, .08)


def r_dots(Q):
    """Brown spots on the skull."""
    d = np.full(len(Q), 9.0)
    for x, y, z, a in ((.150, .010, 1.800, .030), (.135, .065, 1.860, .024), (-.150, .005, 1.840, .028), (-.140, .060, 1.785, .024), (.148, -.060, 1.760, .020), (-.150, -.058, 1.765, .022), (.09, .02, 1.945, .024), (-.09, -.01, 1.95, .022)):
        d = np.minimum(d, np.linalg.norm(Q - V3(x, y, z), axis=1) - a)
    return d


def r_corner(Q):
    """The grin runs on up the cheeks."""
    return np.where(np.abs(Q[:, 0]) > .07, stroke(Q, [(-.115, 1.728, .012), (-.070, 1.732, .012), (-.036, 1.752, .010), (-.020, 1.778, .004)]), 9.0)


def smirk(V):
    """His left mouth corner pulls up."""
    x = np.clip((V[:, 0] - .01) / .12, 0, 1)
    k = np.exp(-((V[:, 1] + .13) / .12) ** 2) * np.clip((V[:, 2] - 1.60) / .05, 0, 1) * np.clip((1.84 - V[:, 2]) / .08, 0, 1)
    out = V.copy()
    out[:, 2] += .024 * x * x * (3 - 2 * x) * k
    return out


def head_pieces():
    out = [P("skull", yloft(UPPER, 14, lambda i, j: 0, .42, 2.4).solid(1), ("fur", 0, R["head"]), tags=("head",),
             spots=[("spot", 0, R["head"], r_dots), ("muzzle", 0, R["muzzle"], r_muzzle), ("mouth", 0, R["mouth"], r_corner)]),
           P("jaw", yloft(LOWER, 10, lambda i, j: 0, .55, 2.5).solid(1), ("muzzle", 0, R["muzzle"]), tags=("head",))]
    dark = Cage()
    dark.loft([ring(12, (0, y, z), X, Z, w, .030, 3, lv=0) for y, w, z in ((.0, .120, 1.722), (-.06, .130, 1.720), (-.13, .108, 1.718), (-.20, .092, 1.717), (-.255, .082, 1.717), (-.285, .058, 1.718), (-.298, .030, 1.720))], 0)
    out.append(P("mouth", dark.solid(0), ("mouth", 0, R["mouth"]), tags=("head",)))
    out.append(P("nose", ball((0, -.318, 1.812), .040, Z, 12, 6, 0, scale=(1.15, .80, .78), lv=0).solid(0), ("nose", 0, R["mouth"]), tags=("head",)))
    ms = []
    for y, up, lo, r in ((-.296, .022, 0, .0115), (-.262, .046, .020, .0145), (-.222, .024, .030, .0130), (-.180, .024, .022, .0130), (-.138, .022, .020, .0125)):
        w = lerp_rows(UPPER, y)[0]
        wl = lerp_rows(LOWER, y)[0]
        for sx in (1, -1):
            ms.append(spike((sx * (w - .012), y, 1.742), (sx * (w - .008), y - .003, 1.734 - up), r, 5, 0, Y, .8).solid(0))
            if lo:
                ms.append(spike((sx * (wl - .010), y + .020, 1.694), (sx * (wl - .004), y + .018, 1.702 + lo), r * .85, 5, 0, Y, .8).solid(0))
    for x in (-.026, .026):
        ms.append(spike((x, -.306, 1.744), (x, -.312, 1.714), .0115, 5, 0, X, .9).solid(0))
    out.append(P("teeth", join(ms), ("teeth", 0, R["teeth"]), tags=("head",)))
    nk = Cage()
    nk.loft([vring(12, (0, y, z), w, f, b) for z, y, w, f, b in ((1.42, .014, .120, .100, .110), (1.52, .008, .116, .100, .110), (1.62, -.004, .112, .100, .104), (1.74, -.012, .108, .10, .10))], 0, (0, 0))
    out.append(P("neck", nk.solid(1), ("fur", 0, R["head"]), tags=("head",)))
    out += eye((.076, -.122, 1.868), .046, (.40, -1, .06), pupil=(.0125, .0150), look=(.12, -.06), lid=(66, 42, 18), sw=("eye", "pupil", "lid"), region=LID)
    out += brows() + ears() + mohawk()
    for p in out:
        p.update(neck_r=NECK_R, neck_col=NECK_COL)
        if p["name"] in ("skull", "jaw", "mouth", "teeth"):
            p["warp"] = smirk
    return out


def brows():
    """Heavy fur brows; the left one is cut by the scar."""
    ms = [tube([(sx * .018, -.178, 1.892), (sx * .056, -.178, 1.912), (sx * .098, -.142, 1.936), (sx * .132, -.090, 1.938)], [.013, .021, .019, .007], 6, 0, Z, .85).solid(1) for sx in (1, -1)]
    sc = [tube([(.050, -.136, 1.962), (.066, -.186, 1.930), (.076, -.190, 1.900)], [.005, .0095, .005], 5, 0, Y, .7, lv=0).solid(0), tube([(.094, -.168, 1.832), (.104, -.150, 1.800), (.108, -.138, 1.772)], [.008, .0095, .004], 5, 0, Y, .7, lv=0).solid(0)]
    return [P("brows", join(ms), ("spot", 0, BROW), tags=("head",)), P("scar", join(sc), ("scar", 0, SCAR), tags=("head",))]


def ears():
    c, ax = V3(.150, .040, 1.995), unit((.42, -.88, .16))
    up = (.38, .0, 1)
    out = [P("ears", ball(c, .088, ax, 14, 7, 0, up, scale=(.88, 1.12, .34), lv=0).solid(0, True), ("fur", 0, EAR), tags=("head",)),
           P("ear_in", ball(c + ax * .017, .064, ax, 14, 5, 0, up, scale=(.84, 1.14, .26), lv=0).solid(0, True), ("earin", 0, R["muzzle"]), tags=("head",))]
    ms = []
    for dx, dz in ((.052, .012), (.052, .052)):                         # two steel rings in his left ear
        t = 2 * np.pi * np.arange(9) / 8
        q = c + V3(dx + .012, .012, dz)
        ms.append(tube([q + .020 * (np.cos(a) * unit((.8, .1, .6)) + np.sin(a) * unit((-.2, 1, .2))) for a in t], [.007] * 9, 5, 0, lv=0).solid(0))
    return out + [P("ear_rings", join(ms), ("steel", 0, R["metal"]), tags=("head",))]


def mohawk():
    """A comb of fat flat spikes from the forehead to the nape, dark at the root."""
    ms = []
    for y, z, dy, h, r in ((-.098, 1.905, -.45, .125, .044), (-.040, 1.940, -.05, .170, .050), (.028, 1.940, .42, .175, .050), (.086, 1.895, 1.0, .150, .046), (.112, 1.815, 2.3, .115, .038)):
        d = unit((0, dy, 1))
        m = spike(V3(0, y, z) - d * .030, V3(0, y, z) + d * h, r, 8, 0, X, 1.0).solid(0)
        m["V"][:, 0] *= .78
        ms.append(m)
    base = tube([(0, -.128, 1.892), (0, -.080, 1.938), (0, -.010, 1.962), (0, .060, 1.938), (0, .108, 1.880), (0, .124, 1.800), (0, .112, 1.740)], [.010, .024, .028, .028, .026, .022, .008], 8, 0, X, 1.0).solid(1)
    return [P("mohawk", join(ms), ("hair", 0, R["hair"]), tags=("head",)), P("hair_root", base, ("hair2", 0, R["accent"]), tags=("head",))]


# ---------------------------------------------------------------- body
#         z      y     rx    front  back
TORSO = [(.880, .020, .150, .118, .126),
         (.960, .016, .152, .118, .128),
         (1.060, .010, .162, .124, .134),
         (1.160, .002, .194, .146, .144),
         (1.260, -.006, .234, .172, .154),
         (1.340, -.002, .252, .176, .162),
         (1.410, .008, .238, .152, .162),
         (1.470, .014, .188, .122, .148),
         (1.530, .014, .126, .104, .118)]


def torso_at(z):
    return lerp_rows(TORSO, z)


def at(deg, z, g):
    return shell_at(np.radians(float(deg)), z, *torso_at(z), g)


def skull(zc, size, dg, g):
    """A skull print on the cloth at `dg` from the front: head and jaw in bone, eyes and nose as dark patches on top. -> (bone, dark)"""
    fn = lambda a, b, l: at(dg + np.degrees(a / .20), zc + b, g + l)
    k = size
    bone = [pad(fn, oval(0, .020 * k, .062 * k, .052 * k, 14), .006), pad(fn, [(-.036 * k, -.012 * k), (-.034 * k, -.066 * k), (.034 * k, -.066 * k), (.036 * k, -.012 * k)], .005)]
    dark = [pad(fn, oval(sx * .027 * k, .012 * k, .0185 * k, .0200 * k, 8), .011, 0) for sx in (1, -1)] + [pad(fn, [(-.010 * k, -.026 * k), (.010 * k, -.026 * k), (0, -.008 * k)], .011, 0)]
    dark += [pad(fn, [(x * k - .0035 * k, -.064 * k), (x * k + .0035 * k, -.064 * k), (x * k + .0035 * k, -.040 * k), (x * k - .0035 * k, -.040 * k)], .010, 0) for x in (-.014, .014)]
    return bone, dark


VEST = [(.900, .030, 26, 1), (.922, .040, 26, 1), (.940, .038, 27, 0), (1.140, .034, 30, 0), (1.240, .032, 33, 0), (1.340, .032, 37, 0), (1.420, .034, 44, 0), (1.480, .034, 54, 0), (1.520, .030, 66, 0)]


def body():
    c = Cage()
    rows = [(.890, .016, .120, .095, .105)] + TORSO
    c.loft([vring(20, (0, y, z), rx, f, b - .03, 2.2)[:11] * V3(1, 1, 1) for z, y, rx, f, b in rows], 0, (None, None), closed=False)
    out = [P("tee", c.solid(1), ("tee", 2, R["under"]), "body", tags=("garment",))]
    c = Cage()
    n, m = 14, 18
    rows = [(VEST[0][0] + .025, -.004) + VEST[0][2:]] + VEST + [(1.500, -.004, 66, 0)]
    c.loft([open_row(z, g, d, torso_at(z), n) for z, g, d, _ in rows], lambda i, j: 2 if j in (0, m - 2) else 1 if rows[i][3] or j in (1, m - 3) else 0, (None, None), closed=False)
    out.append(P("vest", c.solid(1), {0: ("vest", 1, R["top"]), 1: ("edge", 0, VEDGE), 2: ("lining", 0, R["trim"])}, "body", tags=("garment",)))
    b1, d1 = skull(1.225, 1.05, 0, .002)
    b2, d2 = skull(1.270, 1.75, 180, .034)
    out += [P("skull_print", join(b1 + b2), ("bone", 0, R["accent"]), "nearest_v", tags=("detail",)), P("skull_eyes", join(d1 + d2), ("leather", 0, R["accent"] + 13), "nearest_v", tags=("detail",))]
    b = Cage()
    b.loft([vring(16, (0, .018, z), w, f, k, 2.2, 0) for z, w, f, k in ((.878, .150, .115, .125), (.882, .174, .137, .146), (.928, .174, .137, .146), (.932, .150, .115, .125))], 0)
    out.append(P("belt", b.solid(0), ("leather", 0, R["trim"]), "body", tags=("garment",)))
    k = Cage()
    k.loft([ring(12, (0, y, .905), X, Z, w, h, 4, lv=0) for y, w, h in ((-.112, .040, .032), (-.136, .040, .032), (-.142, .030, .022))], 0)
    out.append(P("buckle", k.solid(0), ("steel", 0, R["metal"]), "nearest", tags=("detail",)))
    pts = [at(26, .905, .034), at(34, .850, .040), at(50, .815, .050), at(70, .825, .050), at(84, .900, .034)]
    out.append(P("hip_chain", tube(pts, [.0115] * 5, 6, 0, lv=0).solid(0), ("steel", 0, R["metal"]), "rigid:DEF-hips", tags=("detail",)))
    return out + collar()


def collar():
    """A dog collar with steel spikes round the neck."""
    c = Cage()
    rows = ((1.548, .118, .108, .112), (1.548, .134, .124, .126), (1.602, .132, .122, .122), (1.602, .112, .104, .106))
    c.loft([vring(18, (0, .004, z), w, f, b, 2.0, 0) for z, w, f, b in rows], 0)
    out = [P("collar", c.solid(0), ("leather", 0, COLLAR), "body", tags=("garment",))]
    ms = []
    for dg in (0, 38, 76, 116, -38, -76, -116):
        a = np.radians(dg)
        d = V3(np.sin(a), -np.cos(a), 0)
        q = V3(d[0] * .130, .004 + d[1] * .121, 1.575)
        ms.append(spike(q - d * .008, q + d * .048, .017, 6, 0, Z).solid(0))
    return out + [P("collar_spikes", join(ms), ("steel", 0, R["metal"]), "nearest", tags=("detail",))]


#        x     ry     rz     z
ARM = [(.105, .070, .070, 1.430), (.145, .108, .108, 1.436), (.205, .134, .136, 1.443), (.265, .128, .130, 1.446), (.320, .110, .112, 1.445), (.375, .116, .122, 1.449), (.430, .100, .102, 1.443), (.478, .086, .086, 1.440),
       (.535, .104, .106, 1.442), (.660, .076, .074, 1.440), (.715, .062, .058, 1.439), (.738, .046, .042, 1.439)]


def r_arm(Q):
    d = np.full(len(Q), 9.0)
    for x, a, r in ((.215, 95, .034), (.270, 40, .026), (.290, 150, .028), (.365, 80, .028), (.385, 170, .024), (.350, -20, .024), (.540, 70, .028), (.560, 160, .024), (.600, 20, .020), (.225, 200, .030)):
        ry, rz, z = lerp_rows(ARM, x)[:3]
        t = np.radians(a)
        c = V3(x, .066 - np.cos(t) * ry, z + np.sin(t) * rz)
        d = np.minimum(d, np.linalg.norm(np.abs(Q) * V3(1, 0, 0) + Q * V3(0, 1, 1) - c, axis=1) - r)
    return d


def at_point(x, y, z):
    """The arm's own weights at one point, for a whole rigid piece."""
    return lambda V, rig: np.repeat(sleeve_w(np.array([[x, y, z]], float), rig), len(V), 0)


def arms():
    c = Cage()
    c.loft([ring(10, (x, .066, z), -Y, Z, ry, rz, 2.0) for x, ry, rz, z in ARM], 0, (0, 0))
    out = [P("arm", c.solid(1, True), ("fur", 0, R["skin"]), "sleeve", weigh=sleeve_w, spots=[("spot", 0, R["skin"], r_arm)])]
    w = Cage()
    w.loft([ring(14, (x, .066, 1.440), -Y, Z, r + .004, r, 2.0, lv=0) for x, r in ((.622, .078), (.622, .100), (.698, .088), (.698, .060))], 0)
    out.append(P("band", w.solid(0, True), ("leather", 0, BAND), "sleeve", tags=("detail",), weigh=sleeve_w))
    ms = []
    for a in (20, 65, 110, 155):
        t = np.radians(a)
        d = V3(0, -np.cos(t), np.sin(t))
        q = V3(.660, .066, 1.440) + d * .094
        ms.append(spike(q - d * .008, q + d * .036, .017, 6, 0, X).solid(0))
        ms.append(dict(V=ms[-1]["V"] * V3(-1, 1, 1), T=ms[-1]["T"][:, ::-1], label=ms[-1]["label"]))
    out.append(P("band_spikes", join(ms), ("steel", 0, R["metal"]), "sleeve", tags=("detail",), weigh=sleeve_w))
    # one shoulder in leather and steel, his left
    fn = at_point(.235, .066, 1.50)
    ax = unit((.45, -.05, 1))
    c0 = V3(.215, .062, 1.450)
    cap = Cage()
    rs = []
    u, v = unit(np.cross(Y, ax)), Y
    for th, r in ((78, .138), (80, .158), (60, .164), (34, .164), (12, .164)):
        a = np.radians(th)
        t = 2 * np.pi * np.arange(12) / 12
        rs.append(c0 + ax * np.cos(a) * r + np.sin(a) * r * (np.cos(t)[:, None] * u + np.sin(t)[:, None] * v))
    cap.loft(rs, 0, (None, 0))
    out.append(P("pad", cap.solid(1), ("leather", 0, PAD), "sleeve", tags=("detail",), weigh=fn))
    ms = []
    for th, ph, h, r in ((0, 0, .105, .028), (40, 10, .095, .026), (42, 130, .085, .025), (42, -110, .085, .025), (68, 60, .070, .022), (66, -45, .070, .022)):
        a, b = np.radians(th), np.radians(ph)
        d = ax * np.cos(a) + np.sin(a) * (np.cos(b) * u + np.sin(b) * v)
        ms.append(spike(c0 + d * .152, c0 + d * (.160 + h), r, 7, 0, Y).solid(0))
    out.append(P("pad_spikes", join(ms), ("steel", 0, SPIKES), "sleeve", tags=("detail",), weigh=fn))
    return out


#        z     x     y     inside outside front back  label
JEANS = [(.925, .078, .018, .060, .078, .114, .124, 0), (.850, .098, .014, .082, .094, .130, .136, 0), (.720, .108, .008, .090, .098, .126, .130, 0), (.555, .108, .000, .079, .084, .106, .102, 0), (.500, .108, .000, .078, .082, .104, .102, 0),
         (.430, .108, .006, .074, .080, .094, .106, 0), (.300, .108, .012, .068, .072, .084, .102, 0), (.215, .108, .012, .066, .070, .082, .094, 0), (.225, .108, .012, .050, .054, .064, .074, 1)]


def r_tears(Q):
    """Both knees gone, a slash on his right thigh."""
    x, y, z = Q[:, 0], Q[:, 1], Q[:, 2]
    ax = np.abs(x) - .110
    k = (np.sqrt((ax / .052) ** 2 + ((z - .530) / .040) ** 2) - 1) * .040 + .006 * np.sin(z * 260)
    s = (np.sqrt(((x + .125) / .040) ** 2 + ((z - .690 - .3 * (x + .125)) / .015) ** 2) - 1) * .015
    return np.where(y < -.02, np.minimum(k, s), 9.0)


def legs():
    pv = Cage()
    pv.loft([vring(16, (0, .016, z), w, f, b, 2.3, 0) for z, w, f, b in ((.765, .060, .058, .070), (.785, .110, .092, .106), (.830, .158, .114, .130), (.890, .168, .128, .142), (.925, .160, .124, .136))], 0)
    out = [P("pelvis", pv.solid(0), ("jeans", 0, R["legs"]), "legs", tags=("legs",))]
    c = Cage()
    c.loft([legrow(*r[:7]) for r in JEANS], lambda i, j: JEANS[i + 1][7], (0, 1))
    out.append(P("jeans", c.solid(1, True), {0: ("jeans", 0, R["legs"]), 1: ("jeans2", 0, R["legs"])}, "legs", tags=("legs",), weigh=trouser_w, spots=[("tear", 0, TEAR, r_tears)]))
    return out + boots()


BX = .110


def boots():
    out = []
    c = Cage()
    c.loft([vring(20, (BX, -.035, z), w, f, b, 2.7, 0) for z, w, f, b in ((.000, .080, .206, .138), (.008, .090, .218, .150), (.044, .090, .218, .150), (.050, .080, .206, .138))], 0)
    out.append(P("sole", c.solid(0, True), ("sole", 0, R["sole"]), "legs", tags=("legs", "feet"), weigh=foot_w))
    rows = [(.040, -.035, .076, .200, .134, 0), (.080, -.035, .084, .206, .138, 0), (.122, -.026, .080, .168, .128, 0), (.160, -.006, .078, .112, .116, 0), (.220, .010, .080, .096, .108, 0), (.312, .012, .090, .104, .118, 1), (.330, .012, .086, .100, .114, 1), (.322, .012, .070, .084, .096, 1)]
    c = Cage()
    c.loft([vring(12, (BX, y, z), w, f, b, 2.4) for z, y, w, f, b, _ in rows], lambda i, j: rows[i + 1][5], (0, 1))
    out.append(P("boot", c.solid(1, True), {0: ("boot", 0, R["shoes"]), 1: ("boot2", 0, R["shoes"])}, "legs", tags=("legs", "feet"), weigh=foot_w,
                 spots=[("steel", 0, R["metal"], lambda Q: Q[:, 1] + .168 - .30 * (Q[:, 2] - .05))]))                 # steel toe
    s = Cage()
    s.loft([vring(12, (BX, .002, z), w, f, b, 2.4, 0) for z, w, f, b in ((.176, .078, .104, .108), (.178, .091, .118, .122), (.212, .092, .110, .120), (.214, .078, .094, .106))], 0)
    out.append(P("boot_strap", s.solid(0, True), ("boot2", 0, BAND), "legs", tags=("legs", "feet"), weigh=foot_w))
    k = Cage()
    k.loft([ring(8, (BX + .020, y, .195), X, Z, w, h, 4, lv=0) for y, w, h in ((-.095, .024, .021), (-.124, .024, .021), (-.128, .016, .013))], 0)
    out.append(P("boot_buckle", k.solid(0, True), ("steel", 0, R["metal"]), "legs", tags=("legs", "feet"), weigh=foot_w))
    return out


def pieces(rig):
    out = head_pieces() + body() + arms() + hands("fur", "claw", 1.02, (1.14, 1.22, 1.24)) + legs()
    kw = dict(sw=("fur", "muzzle"), tip=3, k=8)
    return out + brush("tail", TAIL_PATH, TAIL_R, TAIL_BONES, 9, **kw) + brush("tail_kart", TAIL_KART, TAIL_KART_R, None, 9, **kw)
