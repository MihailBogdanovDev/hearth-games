"""Christy, the weasel (docs/32 §6, brief `hearth-art/characters/cast6_brief.md`): the recipe, fifth of the six. Numpy only.

A skinny high-strung Jersey wiseguy ARCHETYPE (no actor likeness, no ethnic caricature, no show quotes): a very long thin neck, a long flat head with a dark bandit mask round
the eyes and a pale muzzle and cream throat (so the mouth area stays in the light face colour), slicked-back black hair with a mullet at the nape, heavy slanted brows, weary
half-closed eyes with bags (real geometry: an eyeball, a heavy lid and a bag per eye, rigid `DEF-head`), small round ears, three whiskers per side, a toothpick, a black leather
jacket (lifted to a dark purple-grey so it reads in the racer's untinted Comic look) with wide lapels in a lighter grey-violet, an amber paisley shirt (two-tone blobs, shirt
collar and cuffs), a thin gold chain, a gold pinky ring, dark dress trousers, black dress shoes and a long thin dark tail trailing to the ground.

The long neck: the head shell's neck column runs from the collar to `NECK_COL` (z); inside it the weights blend neck -> head over the whole column (`weights.head_w(col=)`), above
it everything is 100 % `DEF-head`. Head shells are manifold, decimated straight from the 4.2 mm surface (no voxel remesh, as Riot's).

Simplified against the brief (the references are inspiration, triangles and read distance win): no pupils beyond one dark dot, the paisley is plain ellipses (no teardrop tails), the
jacket has no zip or pockets, the tail tip is a flat black, the trousers have no crease, the shoes no laces, the shirt collar is one ring, the tail has no tip colour.

World space: z up, the character faces -y, +x = its left (rig T-pose, arms along +-x). Kit (Ruling 6): 1 = the leather jacket (body + sleeves), 2 = the lapels.
"""
import numpy as np

from crew import details as D
from crew import shapes
from crew.palette import REGION as R
from crew.sdfkit import Field, box, cap, ell, plane, poly_prism, seg_dist  # noqa: F401

ID = "christy"
SQUASH = None
TAIL = True
I_J = 0.028                                   # jacket offset from the body
V3 = lambda *a: np.array(a, float)
HP0, HS, HDZ = V3(0, -.03, 1.85), 1.3, -.10   # the head is drawn 1.3x about the jaw underside and moved down 10 cm (review F1: a shorter neck, a bigger head)


def _S(p):
    """A head-space point of the first design mapped to the final head (scale about HP0, then down)."""
    q = HP0 + HS * (V3(*p) - HP0) + V3(0, 0, HDZ)
    return tuple(float(v) for v in q)


def _R(r):
    return tuple(HS * v for v in r) if hasattr(r, "__len__") else HS * r

ANCHORS = dict(
    crotch_z=0.88,                                                      # top of the crotch slot (verify: legs_apart below crotch - 2 cm)
    cranium=_S((0.0, -0.03, 1.945)), cranium_r=_R((0.088, 0.105, 0.076)),
    skull_back=_S((0.0, 0.0, 1.93)), skull_back_r=_R((0.082, 0.075, 0.068)),
    snout=(_S((0.0, -0.085, 1.93)), _S((0.0, -0.245, 1.902))), snout_r=_R((0.06, 0.032)), snout_sc=(1, 1, 0.82),
    nose=_S((0.0, -0.262, 1.905)), nose_r=_R((0.026, 0.02, 0.02)),
    chin=_S((0.0, -0.15, 1.874)), chin_r=_R((0.034, 0.075, 0.022)),
    cheek=_S((0.056, -0.06, 1.9)), cheek_r=_R((0.03, 0.055, 0.04)),
    brow=(_S((0.008, -0.108, 1.953)), _S((0.078, -0.075, 1.978))), brow_r=_R(0.016),
    ear=_S((0.082, 0.0, 1.99)), ear_r=_R((0.022, 0.02, 0.03)), ear_in=_S((0.092, -0.002, 1.99)), ear_in_r=_R((0.013, 0.014, 0.02)),
    neck=((0.0, 0.012, 1.45), (0.0, -0.02, 1.76)), neck_r=(0.066, 0.058),
    eye=(_S((0.043, -0.03, 1.935))[0], _S((0.043, -0.03, 1.935))[2]),   # eye centre (x, z): the eyeball, lid and bag are marched onto the face there
    mouth_z=_S((0, -0.03, 1.888))[2],                                   # the lip seam round the snout
    hairline=_S((0, -0.03, 1.965))[2],                                  # hair keeps z > hairline - 0.4 y (high on the forehead, low at the nape)
    pale=(_S((0.0, -0.16, 1.87)), _R((0.065, 0.12, 0.035))),            # the pale muzzle ellipsoid
    paisley=(0.0, 1.30),                                                # centre of the shirt blobs (x, z)
    collar_z=(1.50, 1.595), cuff=(0.715, 0.782),
)
NECK_R = 0.10                                 # neck cylinder radius (the neck field is .05-.06; the base flare .082); weights.NAPE adds 4 cm behind it
NECK_COL = 1.68                               # the neck column top (z): neck -> head blend runs up to here, the head is rigid above (jaw underside 1.75)
LEG = dict(thigh=(0.092, 0.078, 0.064), knee_r=0.062, shin=(0.06, 0.056), flare=0.066, gap=0.03, k=0.03, crotch=ANCHORS["crotch_z"], top=0.96, hem=0.14)   # dress trousers break over the shoe at 14 cm
BX = 0.097                                    # shoe centre x
KNEE_Z = 0.5318                               # the rig's knee height (DEF-shin z)
# kept denser by the decimate, beside the rig's joints: rows (x, y, z[, radius]); shoulders and elbows keep their density for raised-arm poses, the neck column for the bend
ANCHORS["protect"] = [(0.0, 0.005, 1.56, 0.07), (0.0, -0.005, 1.64, 0.06), (0.0, -0.012, 1.72, 0.06), (0.0, -0.08, 1.87, 0.12)]      # the neck column, the cranium and snout
for _sx in (1, -1):
    ANCHORS["protect"] += [(_sx * 0.22, 0.07, 1.44, 0.09), (_sx * 0.47, 0.07, 1.44, 0.085)]
    ANCHORS["protect"] += [(_sx * LEG["thigh"][0], -0.085, KNEE_Z - 0.01), (_sx * LEG["thigh"][0], 0.085, KNEE_Z), (_sx * 0.2, 0.0, KNEE_Z), (_sx * 0.03, 0.0, KNEE_Z)]

# the tail: long and thin, trailing to the ground (path in the y-z plane, x = 0)
TAIL_PATH = [(0, .10, .95), (0, .24, .90), (0, .40, .80), (0, .56, .64), (0, .70, .46), (0, .83, .30), (0, .96, .18), (0, 1.10, .10)]
TAIL_R = [.036, .035, .033, .030, .026, .022, .017, .013]
TAIL_KART_SEAT = [(0, .38, .52), (0, .44, .58), (0, .50, .64), (.03, .56, .66), (.07, .62, .62), (.10, .68, .58), (.12, .72, .62), (.12, .74, .70)]
KS = 1.6 / 1.8
TAIL_KART_R = [r / KS * .9 for r in (.05, .048, .044, .04, .036, .032, .028, .024)]
DEFAULT_SEAT = (0.0, 0.32, 0.35)
TAIL_KART = None                              # set by configure()
REGIONS = []                                  # set by configure()
TAIL_N = 6                                    # SPR_tail_1..N spring bones along the tail (Ruling 11)
CHAINS = [("SPR_tail", "DEF-hips", shapes.resample(TAIL_PATH, TAIL_N))]
TAIL_BONES = ["SPR_tail_%d" % i for i in range(1, TAIL_N + 1)]
BUDGET = dict(body=18500, tail=900, tail_kart=520)       # post-paint counts; the sum stays under the 20,000 cap
VERIFY = dict(neck_r=NECK_R, neck_col=NECK_COL)

GOLD_RING_R = 0.0075                         # pinky ring tube radius
RING_SPOTS = [("f_pinky", 1, .5, .019)]      # (bone name, segment, fraction along it, finger radius there): one ring on the +x pinky
RINGS = []                                   # set by hands_field(rig): (segment head, tail, fraction, radius)

LAPEL = [(.095, 1.52), (.17, 1.515), (.24, 1.465), (.215, 1.40), (.185, 1.28), (.13, 1.10), (.066, 1.0)]      # top at 1.52: above it the front surface of the jacket ends (a ray would hit the back)


def _v_half(z):
    """Half width of the open V front of the jacket at height z (the shirt shows in it)."""
    return .056 + .05 * np.clip((z - .97) / .65, 0, 1)


def _ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _abs_x(P):
    Q = P.copy()
    Q[:, 0] = np.abs(Q[:, 0])
    return Q


def _neck_y(z):
    """y of the neck axis at height z (the neck field leans forward a little)."""
    (a, b) = ANCHORS["neck"]
    t = np.clip((np.asarray(z, float) - a[2]) / (b[2] - a[2]), 0, 1)
    return a[1] + t * (b[1] - a[1])


# --------------------------------------------------------------------------- fields (+x side mirrored by the grid)
def torso(F, i, ih=None, k=0.05):
    """Skinny body: narrow hips, a slim chest and narrow shoulders. `i` inflates the chest and shoulders, `ih` the waist and hips."""
    ih = i if ih is None else ih
    F.add(ell((0, .05, .97), (.14 + ih, .105 + ih, .105 + ih)), k)
    F.add(ell((0, .03, 1.09), (.135 + ih, .105 + ih, .12 + ih)), k)
    F.add(ell((0, .0, 1.26), (.165 + i, .12 + i, .14 + i)), k)
    F.add(ell((0, .01, 1.37), (.195 + i, .13 + i, .12 + i)), k)
    F.add(ell((0, .04, 1.44), (.245 + i, .125 + i, .085 + i)), k)           # shoulder girdle
    F.add(ell((0, .07, 1.50), (.095 + i, .085 + i, .065 + i)), k)           # trap behind the neck


def sleeves(F, i, wrist, k=0.05):
    """Thin arms around the fixed bones (deltoid, upper arm, elbow, forearm); the sleeve gathers a little toward the cuff (`wrist` inflation)."""
    F.add(ell((.215, .065, 1.44), (.07 + i, .07 + i, .07 + i)), k)
    F.add(cap((.20, .065, 1.441), (.466, .07, 1.441), .052 + i, .044 + i), k)
    F.add(ell((.34, .075, 1.45), (.056 + i, .055 + i, .052 + i)), k)          # bicep
    F.add(ell((.47, .07, 1.44), (.044 + i, .044 + i, .044 + i)), k)           # elbow
    F.add(cap((.466, .07, 1.441), (.75, .065, 1.441), .044 + i, .034 + wrist), k)
    F.add(ell((.57, .07, 1.445), (.05 + i, .045 + i, .044 + i)), k)           # forearm belly


def jacket_field():
    F = Field()
    torso(F, I_J, I_J + .004)
    sleeves(F, I_J, .014)
    F.add(ell((.25, .065, 1.505), (.09, .085, .04)), .04)                  # padded shoulder yoke
    F.cut(plane((0, 0, -1), -0.985), .008)                                  # hem
    F.cut(plane((1, 0, 0), .742), .004)                                     # sleeve end
    F.sub(cap((0, .012, 1.36), (0, 0, 1.95), .09), .012)                   # neck hole
    F.sub(poly_prism([(-_v_half(1.62), 1.62), (_v_half(1.62), 1.62), (_v_half(.96), .96), (-_v_half(.96), .96)], y0=-1, y1=-.02), .006)   # open V front
    return F


def shirt_field():
    F = Field()
    torso(F, .004)
    F.cut(plane((0, 0, -1), -1.0), .004)
    F.cut(plane((0, 0, 1), 1.545), .01)
    F.cut(plane((1, 0, 0), .13), .004)                                      # only as wide as the open V (the shirt never shows through the flank)
    F.cut(plane((0, 1, 0), .06), .01)                                       # front half only
    return F


def collar_field():
    """Standing shirt collar ring, open at the front, higher at the back."""
    z0, z1 = ANCHORS["collar_z"]
    F = Field()
    F.add(cap((0, .012, z0), (0, .0, z1), .098, .104, sc=(1, .95, 1)), .01)
    F.sub(cap((0, .012, z0 - .03), (0, .0, z1 + .06), .072, .078, sc=(1, .95, 1)), .006)
    F.cut(plane((0, 0, -1), -z0), .006)
    F.cut(plane((0, 0, 1), z1 + .005), .004)
    F.sub(poly_prism([(-.04, 1.72), (.04, 1.72), (.012, 1.5), (-.012, 1.5)], y0=-1, y1=-.03), .01)
    return F


def cuff_field():
    """The shirt cuffs: a thin ring round the wrist that peeks out of the jacket sleeve."""
    a, b = ANCHORS["cuff"]
    F = Field()
    F.add(cap((a, .067, 1.441), (b, .067, 1.441), .048), .004)
    F.cut(plane((1, 0, 0), b), .004)
    F.cut(plane((-1, 0, 0), -a), .004)
    F.sub(cap((a - .05, .067, 1.441), (b + .05, .067, 1.441), .037), .003)
    return F


def head_field():
    A = ANCHORS
    F = Field()
    a, b = A["neck"]
    F.add(cap(a, b, *A["neck_r"]), .03)                                                         # the long thin neck
    F.add(ell((0, .035, 1.53), (.082, .07, .06)), .04)                                          # base flare (inside the collar)
    F.add(ell(A["cranium"], A["cranium_r"]), .035)                                              # cranium
    F.add(ell(A["skull_back"], A["skull_back_r"]), .04)                                         # fills the back of the skull (no trough behind the ears)
    F.add(cap(*A["snout"], *A["snout_r"], sc=A["snout_sc"]), .04)                               # the long flat snout
    F.add(ell(A["nose"], A["nose_r"]), .015)                                                    # nose
    F.add(ell(A["chin"], A["chin_r"]), .03)                                                     # chin / jaw underside
    F.add(ell(A["cheek"], A["cheek_r"]), .04)                                                   # cheek
    F.add(cap(A["brow"][0], A["brow"][1], A["brow_r"]), .03)                                    # heavy brow ridge, the inner end lower (a scowl)
    F.add(cap((-A["brow"][0][0], A["brow"][0][1], A["brow"][0][2]), (-A["brow"][1][0], A["brow"][1][1], A["brow"][1][2]), A["brow_r"]), .03)
    F.add(ell(A["ear"], A["ear_r"]), .03)                                                       # small round ears
    F.cut(plane((0, 0, -1), -1.50), .006)                                                       # the neck ends in a flat cap at 1.50 (inside the collar): a closed surface
    return F


def hair_field():
    """Slicked-back hair: a cap on the cranium (hairline high on the forehead, low at the back) and the mullet, a flat tapering ribbon down the nape ending in three points."""
    A = ANCHORS
    F = Field()
    F.add(ell(A["cranium"], tuple(v + .022 for v in A["cranium_r"])), .01)
    F.add(ell(A["skull_back"], tuple(v + .014 for v in A["skull_back_r"])), .02)
    nrm = V3(0, -.4, -1.0)
    hl = A["hairline"]
    F.cut(plane(nrm, -hl / np.linalg.norm(nrm)), .014)                                          # keep z > hairline - .4 y (a soft cut: no ragged edge)
    F.add(cap((.06, -.10, hl + .04), (0, -.115, hl + .046), .012), .01)                         # a rolled front rim along the hairline gives the cut edge thickness
    path = [(0, .075, 1.89), (0, .085, 1.80), (0, .08, 1.71), (0, .07, 1.64)]                   # the mullet: from the occiput down the back of the neck, standing off it
    for p, q, ra, rb in zip(path[:-1], path[1:], (.05, .05, .044), (.05, .044, .034)):
        F.add(cap(p, q, ra, rb, sc=(1, .8, 1)), .02)
    for dx, dz in ((0, -.05), (.034, -.035), (-.034, -.035)):                                   # three points at the end of the mullet, fanned sideways
        F.add(cap((dx * .6, .07, 1.645), (dx, .066, 1.645 + dz), .018, .007, sc=(1, .8, 1)), .008)
    return F


def hands_field(rig):
    """Thin hands: a narrow palm past the cuff, long slim fingers on the finger bones (`shapes.bulb_fingers`) and a thumb. Also sets `RINGS` (the ring spot on the +x hand,
    from the rig bones) for `d_ring`."""
    global RINGS
    F = Field()
    F.add(cap((.70, .065, 1.441), (.80, .065, 1.441), .038, .042), .02)          # wrist (inside the cuff)
    F.add(ell((.858, .068, 1.437), (.072, .052, .04)), .02)                        # palm
    F.add(ell((.812, .05, 1.432), (.05, .042, .036)), .02)                         # heel / thenar
    chains = []
    for fg in ("index", "middle", "ring", "pinky"):
        chains.append([rig.head("DEF-f_%s.0%d.L" % (fg, n)) for n in (1, 2, 3)] + [rig.tail("DEF-f_%s.03.L" % fg)])
    fan = [V3(0, y, 0) for y in (-.03, -.01, .01, .03)]
    shapes.bulb_fingers(F, chains, fan, .019, .0165, .0175, .045, k=.008, lead=.3)
    th = [rig.head("DEF-thumb.0%d.L" % n) for n in (1, 2, 3)] + [rig.tail("DEF-thumb.03.L")]
    shapes.bulb_fingers(F, [th], [V3(-.024, -.012, 0)], .025, .02, .021, .04, k=.012, lead=.3)
    RINGS = []
    for fg, n, t, rad in RING_SPOTS:
        nm = "DEF-%s.0%d.L" % (fg, n)
        RINGS.append((rig.head(nm), rig.tail(nm), t, rad))
    return F


def pelvis_field():
    F = Field()
    F.add(ell((0, .04, .995), (.155, .108, .1)), .03)                          # crosses the midline; the legs run into it above the crotch
    F.cut(plane((0, 0, 1), 1.08), .01)
    return F


def trousers_field(rig):
    return shapes.leg(rig, "L", LEG)                                           # the +x leg; the mesh is mirrored (sym="mesh")


def _shoe_infl(e):
    ex = min(e, .004)
    F = Field()
    k = .03
    F.add(ell((BX, -.07, .05), (.05 + ex, .12 + e, .047 + e)), k)             # slim vamp, pointed toe
    F.add(ell((BX, .065, .075), (.052 + ex, .062 + e, .075 + e)), k)          # heel
    return F


def shoes_field():
    F = _shoe_infl(0)
    F.add(cap((BX, .04, .06), (BX, .036, .24), .052, .052), .03)               # the dark ankle up inside the trouser leg
    F.cut(plane((0, 0, -1), -.012), .006)
    F.cut(plane((0, 0, 1), .24), .006)
    return F


def sole_field():
    F = _shoe_infl(.01)
    F.cut(plane((0, 0, 1), .043), .008)
    F.cut(plane((0, 0, -1), 0.0), .003)
    return F


# --------------------------------------------------------------------------- paint fields (signed metric distances; negative = painted)
def r_pale(P):
    """The pale muzzle (an ellipsoid on the lower snout and chin) and the long cream throat (a 9 cm strip down the front of the neck), a metric distance on the head surface."""
    Q = _abs_x(P)
    c, r = ANCHORS["pale"]
    m = ell(c, r)[0](Q)
    thr = np.maximum(np.abs(P[:, 0]) - .046, np.maximum(P[:, 1] - (_neck_y(P[:, 2]) - .03), P[:, 2] - 1.765))
    return np.minimum(m, thr)


def r_mask(P):
    """The dark bandit mask: an ellipsoid round each eye and a bar across the bridge of the snout between them (3-D distance; ends before the pale muzzle, 2 cm clear)."""
    A = ANCHORS
    x0, z0 = A["eye"]
    e = ell((x0, -.154, z0), (.054, .0715, .0385))[0](_abs_x(P))                                # 1.3x the first mask plus 6 mm in x and z: it reaches the cheek
    d, _ = seg_dist(P, (-x0, -.16, z0 + .005), (x0, -.16, z0 + .005))
    return np.minimum(e, d - .0234)


def r_brow(P):
    """The heavy dark brows: a 3.4 cm band along the brow ridge (metric distance to the ridge axis)."""
    a, b = ANCHORS["brow"]
    d, _ = seg_dist(_abs_x(P), a, b)
    return d - ANCHORS["brow_r"] - .001


def r_nose(P):
    A = ANCHORS
    return ell(A["nose"], (A["nose_r"][0] + .004, A["nose_r"][1] + .006, A["nose_r"][2] + .004))[0](_abs_x(P))


def r_mouth(P):
    """The lip seam: a 1.2 cm band round the snout at the mouth height, the corners dropping (a permanent scowl), between the nose and the cheek (metric)."""
    ax = np.abs(P[:, 0])
    zl = ANCHORS["mouth_z"] - .0156 * _ss(.02, .065, ax)
    h = .008 * np.sqrt(np.clip(1 - ((P[:, 1] + .212) / .104) ** 2, 0, 1))                  # a lens: thick in the middle, tapering to the ends
    return np.maximum(np.abs(P[:, 2] - zl) - h, ax - .073)


def r_ear_in(P):
    A = ANCHORS
    return ell(A["ear_in"], A["ear_in_r"])[0](_abs_x(P)) - .002


def r_paisley(P):
    """The paisley on the shirt: seven tilted two-tone blobs on the front, only where the open V shows it (metric)."""
    cx, cz = ANCHORS["paisley"]
    d = np.full(len(P), 9.0)
    for dx, dz, rx, rz, a in ((-.035, .20, .036, .024, 40), (.035, .13, .038, .025, -35), (-.035, .05, .038, .025, -40), (.035, -.03, .038, .026, 35),
                              (-.035, -.11, .038, .025, 40), (.03, -.18, .036, .025, -38), (.0, .27, .028, .018, 0)):
        ca, sa = np.cos(np.radians(a)), np.sin(np.radians(a))
        u, v = P[:, 0] - cx - dx, P[:, 2] - cz - dz
        uu, vv = ca * u + sa * v, -sa * u + ca * v
        d = np.minimum(d, (np.hypot(uu / rx, vv / rz) - 1) * min(rx, rz))
    return np.maximum(d, P[:, 1] + .02)


def _tail_tip(path, shell_name):
    """The black tip of a weasel tail: everything within 9 cm of the last segments of the path (metric)."""
    pts = [np.asarray(p, float) for p in path[-3:]]

    def tip(P):
        d = np.full(len(P), 9.0)
        for a, b in zip(pts[:-1], pts[1:]):
            d = np.minimum(d, seg_dist(P, a, b)[0])
        return d - .06
    return ("hair", shell_name, tip, 0, R["tail"])


def configure(seat=DEFAULT_SEAT):
    """Sets the `tail_kart` path from the kart seat and the paint regions (`REGIONS`)."""
    global TAIL_KART, REGIONS
    TAIL_KART = shapes.kart_tail_path(seat, TAIL_KART_SEAT)
    REGIONS = [
        ("throat", "head", r_pale, 0, R["muzzle"]), ("mask", "head", r_mask, 0, R["eyes"]), ("hair", "head", r_brow, 0, R["hair"]), ("nose", "head", r_nose, 0, R["mouth"]),
        ("mouth", "head", r_mouth, 0, R["mouth"]), ("earin", "head", r_ear_in, 0, R["muzzle"]),
        ("shirt2", "shirt", r_paisley, 0, R["under"]),
        _tail_tip(TAIL_PATH, "tail"), _tail_tip(TAIL_KART, "tail_kart"),
    ]


# --------------------------------------------------------------------------- shells
def _shell(name, field, box_, h, sym, swatch, region, rule, target, node="body", kit=0, tags=(), neck_r=None, neck_col=None, over=2.5, beautify=False, island=1.0, weld=False):
    sh = dict(name=name, node=node, field=field, mesh=None, sym=sym, swatch=swatch, kit=kit, region=region, rule=rule, bones=None, tags=set(tags),
              target_tris=target, voxel=h, protect=node == "body", box=box_, sculpt=None, over=over, beautify=beautify, island=island, weld=weld)
    if neck_r:
        sh["neck_r"] = neck_r
    if neck_col:
        sh["neck_col"] = neck_col
    return sh


def shells(rig):
    return shapes.spr_tail(_shells(rig), TAIL_BONES)


def _shells(rig):
    """The Christy shells; targets are the pre-paint counts (the paint cuts add on the head)."""
    kp = TAIL_KART
    lo = np.min(kp, 0) - .15
    hi = np.max(kp, 0) + .15
    hf = hands_field(rig)
    return [
        _shell("jacket", jacket_field(), ((-.8, -.34, .93), (.8, .36, 1.66)), .0062, True, "jacket", R["top"], "body", 2600, kit=1, tags=("garment",)),
        _shell("shirt", shirt_field(), ((-.3, -.3, .95), (.3, .12, 1.6)), .0062, True, "shirt", R["under"], "body", 520, tags=("garment",)),
        _shell("head", head_field(), ((-.19, -.40, 1.46), (.19, .24, 2.08)), .0042, True, "fur", R["head"], "head", 5500, tags=("head",), neck_r=NECK_R, neck_col=NECK_COL, over=None, beautify=True, island=2.0, weld=True),
        _shell("hair", hair_field(), ((-.17, -.24, 1.58), (.17, .26, 2.06)), .0032, True, "hair", R["hair"], "head", 1900, tags=("head",), neck_r=NECK_R, neck_col=NECK_COL, over=None),
        _shell("hands", hf, ((-1.20, -.14, 1.24), (1.20, .24, 1.64)), .004, True, "fur", R["hands"], "hands", 1700),
        _shell("pelvis", pelvis_field(), ((-.25, -.2, .8), (.25, .28, 1.12)), .0062, True, "trousers", R["legs"], "legs", 220, tags=("legs",)),
        _shell("trousers", trousers_field(rig), ((.0, -.25, .06), (.3, .26, 1.12)), .0058, "mesh", "trousers", R["legs"], "legs", 1500, tags=("legs",)),
        _shell("shoes", shoes_field(), ((.0, -.3, 0), (.2, .22, .32)), .005, "mesh", "shoe", R["shoes"], "legs", 650, tags=("legs", "feet")),
        _shell("sole", sole_field(), ((.0, -.3, -.01), (.2, .22, .06)), .004, "mesh", "sole", R["sole"], "legs", 300, tags=("legs", "feet")),
        _shell("cuffs", cuff_field(), ((-.8, -.2, 1.3), (.8, .3, 1.58)), .0046, True, "shirt", R["under"], "body", 300, tags=("garment",)),
        _shell("collar", collar_field(), ((-.22, -.22, 1.44), (.22, .22, 1.7)), .0046, True, "shirt2", R["under"], "body", 380, tags=("garment",)),
        _shell("tail", shapes.tail_field([V3(*p) for p in TAIL_PATH], TAIL_R, k=.004), ((-.12, -.05, .0), (.12, 1.25, 1.05)), .0036, False, "fur2", R["tail"], "hips", 820, node="tail"),
        _shell("tail_kart", shapes.tail_field(kp, TAIL_KART_R, k=.004), (tuple(lo), tuple(hi)), .0045, False, "fur2", R["tail"], "hips", 420, node="tail_kart"),
    ]


# --------------------------------------------------------------------------- details (placed on the surface by marching the fields; WARNING on every fallback)
_FIELDS = {}


def _fields():
    if not _FIELDS:
        _FIELDS.update(Jn=jacket_field(), Sn=shirt_field(), H=head_field())
    return _FIELDS


def _hit(F, o, d, what, tmax=1.2):
    p, n = D.march(F, o, d, tmax)
    if p is None:
        print("WARNING: %s: no surface at %s, fallback point" % (what, np.round(o, 3).tolist()))
        return np.asarray(o, float) + np.asarray(d, float) * .3, -np.asarray(d, float)
    return p, n


def _ellipsoid(c, tx, ty, nu, ru, rv, rn, nl=8, nr=5):
    """A closed ellipsoid mesh (nl segments round, nr rings pole to pole) with semi-axes ru, rv, rn along tx, ty, nu. -> (V, T)."""
    V = [c + nu * rn]
    for j in range(1, nr):
        th = np.pi * j / nr
        for i in range(nl):
            ph = 2 * np.pi * i / nl
            V.append(c + np.sin(th) * (np.cos(ph) * ru * tx + np.sin(ph) * rv * ty) + np.cos(th) * rn * nu)
    V.append(c - nu * rn)
    T = []
    for i in range(nl):
        j = (i + 1) % nl
        T.append((0, 1 + i, 1 + j))
    for r in range(nr - 2):
        for i in range(nl):
            j = (i + 1) % nl
            a, b, c2, d = 1 + r * nl + i, 1 + r * nl + j, 1 + (r + 1) * nl + j, 1 + (r + 1) * nl + i
            T += [(a, d, c2), (a, c2, b)]
    last = len(V) - 1
    for i in range(nl):
        j = (i + 1) % nl
        T.append((last, 1 + (nr - 2) * nl + j, 1 + (nr - 2) * nl + i))
    return np.array(V), np.array(T)


def _frame(n):
    """Tangent frame (tx outward, ty up) of the face at the normal n."""
    n = np.asarray(n, float) / np.linalg.norm(n)
    ty = V3(0, 0, 1) - n * n[2]
    ty /= np.linalg.norm(ty)
    return np.cross(ty, n), ty, n


def d_eyes():
    """Half-closed weary eyes with bags, real geometry on the face at the eye anchor: a cream eyeball half sunk in the face, a heavy dark lid over its upper part, a dot of pupil
    low in the slit and a bag (a flat dark pad) under it. Rigid `DEF-head` (tag head)."""
    H = _fields()["H"]
    x0, z0 = ANCHORS["eye"]
    p, n = _hit(H, (x0, -.6, z0), (0, 1, 0), "eye")
    tx, ty, nu = _frame(n)
    th = np.radians(16)                                                  # the lid and brow tilt: the inner end lower (angry)
    tx2, ty2 = tx * np.cos(th) + ty * np.sin(th), -tx * np.sin(th) + ty * np.cos(th)
    k = HS                                                               # the eyes scale with the head
    ball = _ellipsoid(p + nu * .0015 * k, tx, ty, nu, .0155 * k, .011 * k, .0085 * k)
    lid = _ellipsoid(p + nu * .0004 * k + ty2 * .010 * k, tx2, ty2, nu, .0185 * k, .0135 * k, .0062 * k)   # Task 16b: shallower, so the far lid no longer shows past the snout in the three-quarter view
    bag = _ellipsoid(p + nu * .0012 * k - ty * .0135 * k, tx, ty, nu, .0165 * k, .0042 * k, .0055 * k)
    pc = p + nu * (.0015 + .0073) * k - tx * .002 * k - ty * .0055 * k
    pupil = _ellipsoid(pc, tx, ty, nu, .0052 * k, .004 * k, .0035 * k, 6, 4)
    out = []
    q = [_hit(H, (x, -.6, z), (0, 1, 0), "brow") for x, z in (_S((.012, -.03, 1.964))[::2], _S((.042, -.03, 1.976))[::2], _S((.075, -.03, 1.99))[::2])]
    bp = [pp + nn / np.linalg.norm(nn) * .009 for pp, nn in q]
    bm = D.tube(bp, .0124, 5, period=.4)
    out += [D.detail("brow", bm, "hair", 0, R["hair"], ("head",)), D.detail("brow", (bm[0] * V3(-1, 1, 1), bm[1][:, ::-1]), "hair", 0, R["hair"], ("head",))]
    for m, sw, rg in ((ball, "eye", R["eyes"]), (lid, "mask", R["head"]), (bag, "bag", R["head"]), (pupil, "pupil", R["accent"])):
        out.append(D.detail("eye", m, sw, 0, rg, ("head",)))
        out.append(D.detail("eye", (m[0] * V3(-1, 1, 1), m[1][:, ::-1]), sw, 0, rg, ("head",)))
    return out


def d_whiskers():
    """Three whiskers per side: 4-sided cream tubes (r 4.5 mm) fanned out of the snout side (up, level, down), drooping a little, rigid `DEF-head`. (Dropped if they ever cost > 300 tris.)"""
    H = _fields()["H"]
    out = []
    for z, dz in ((_S((0, -.03, 1.915))[2], .35), (_S((0, -.03, 1.90))[2], 0.0), (_S((0, -.03, 1.885))[2], -.3)):
        p, n = _hit(H, (.5, _S((0, -.17, 1.9))[1], z), (-1, 0, 0), "whisker", .6)
        d = V3(1, -.38, dz)
        d /= np.linalg.norm(d)
        pts = [p - d * .005, p + d * .055 + V3(0, 0, -.005), p + d * .11 + V3(0, 0, -.017)]
        V, T = D.tube(pts, .0052, 4, period=.4)
        out.append(D.detail("whisker", (V, T), "whisker", 0, R["accent"], ("head",)))
        out.append(D.detail("whisker", (V * V3(-1, 1, 1), T[:, ::-1]), "whisker", 0, R["accent"], ("head",)))
    return out


def d_toothpick():
    """The toothpick: a 5-sided pale tube out of the mouth corner (+x side), pointing forward and a little up and out. Rigid `DEF-head`."""
    H = _fields()["H"]
    p, n = _hit(H, (.5, _S((0, -.15, 1.9))[1], ANCHORS["mouth_z"] - .005), (-1, 0, 0), "toothpick", .6)
    d = V3(.3, -1, .12)
    d /= np.linalg.norm(d)
    pts = [p - d * .007, p + d * .055 + V3(0, 0, .004), p + d * .115 + V3(0, 0, .01)]
    return [D.detail("toothpick", D.tube(pts, .0078, 5, period=.4), "pick", 0, R["accent"], ("head",))]


def d_lapels():
    """The wide lapels (kit 2): a plate over each side of the open V front, laid on the jacket surface by marching."""
    Jn = _fields()["Jn"]
    return [D.detail("lapel", shapes.lapel_mesh(Jn, sg, LAPEL, x_in=lambda z: _v_half(z) + .003), "lapels", 2, R["trim"], orient=False) for sg in (1, -1)]


def d_chain():
    """The thin gold chain: a loop from the collar sides down the shirt front (marched onto the shirt), 7 mm rope, 5 sides."""
    Sn = _fields()["Sn"]
    X, Z, ofs = [-.07, -.074, -.058, -.03, 0.0, .03, .058, .074, .07], [1.53, 1.47, 1.415, 1.375, 1.36, 1.375, 1.415, 1.47, 1.53], .012
    pts = []
    for x, z in zip(X, Z):
        p, n = _hit(Sn, (x, -.5, z), (0, 1, 0), "chain")
        pts.append(p + n * ofs)
    pts = np.array(pts)
    t = np.linspace(0, 1, len(pts))
    tt = np.linspace(0, 1, 40)
    dense = np.stack([np.polyval(np.polyfit(t, pts[:, c], 5), tt) for c in range(3)], 1)
    return [D.detail("chain", D.tube(dense, .0065, 5, link=.25, period=.04), "gold", 0, R["metal"])]


def d_ring():
    """The gold pinky ring on the +x hand (a rigid island on the finger segment)."""
    assert RINGS, "d_ring: hands_field(rig) must run first (shells() does)"
    (a, b, t, rr) = RINGS[0]
    c = a + (b - a) * t
    ax = (b - a) / np.linalg.norm(b - a)
    return [D.detail("ring", D.torus_m(c, ax, rr + .004, GOLD_RING_R, 10, 4), "gold", 0, R["metal"])]


DETAILS = [d_eyes, d_whiskers, d_toothpick, d_lapels, d_chain, d_ring]

configure()
