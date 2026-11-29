"""Silk, the snake (docs/32 §6, brief `hearth-art/characters/cast6_brief.md`): the recipe, last of the six and the first with extra `SPR_` bone chains. Numpy only.

The tall one. A strong 11 cm S-curved neck, thick and widening into the jaw (a snake does not pinch), rises well above the collar to a small WEDGE head: a flat top, widest at
the jaw hinge, an 18 cm snout that tapers in plan and in height, a lower jaw as wide as the upper, a dark mouth line, eyes at the sides (yellow with a vertical slit, a dark rose stripe
through each), round gold glasses with black lenses on the snout bridge in front of the eyes, a forked red tongue. An open black jacket with gold trim, side vents and a long hem
over a gold-patterned shirt, white trousers with deep turn-ups, white and gold high-tops, scaly pale pink hands with gold rings. The tail (2 m, 11 cm thick at the hem) leaves the
back hem of the jacket, drops to the ground and loops behind and outside the left foot (nothing in front of the feet): the biggest shape of the character.
Pale scales `#f2d4d0` with a reticulated pattern: dark rose diamonds `#b5707a` (70 % of a cell, pale net lines between, a pale gap above the belly) on the neck, a dorsal chain over the
cranium and snout, and the tail; a soft pink belly `#e58f94` down the front of the neck, under the jaw and under the tail. (`#b5707a` replaces the brief's `#d99a9e`, which vanished at
broadcast distance in plain: controller-approved.)

The spring chains (Tasks 11-12 give them motion; here they are bones at rest, children of their parent bone): `SPR_neck_1..5` along the S-neck centreline from `DEF-neck`
(a SIBLING of `DEF-head`, never between neck and head) and `SPR_tail_1..10` from the back hem, parent `DEF-hips`. The head shell's neck column (the cylinder round the S-curve
`NECK_PTS`, up to `NECK_COL`) is weighted to the neck chain (`weights.head_spr_w`), fading into `DEF-head` over its top `NECK_BLEND` metres (a long fade shears less while a
clip rotates the head away from a still chain; Task 12 pivots the head about the chain tip), and into `DEF-neck` over its lowest 5 cm; everything above is 100 % `DEF-head`.
The tail shell follows `SPR_tail_*` (`chain_spr_w`); `tail_kart` stays 100 % `DEF-hips` (Ruling 11). Data for Tasks 11-12: the joint heads are the rest pose; glTF carries no bone tails, so the
file stores the rest TIP of each chain in `nodes[SPR_neck_5].extras.sprTip` and `nodes[SPR_tail_10].extras.sprTip` (character space, glTF axes: (x, z, -y) of `NECK_PTS[-1]` / `TAIL_PATH[-1]`).

Simplified against the brief (the references are inspiration, triangles and read distance win): no gold line embroidery on the jacket, the shirt pattern is coarse diamonds,
no nostrils, no scale pattern on the hands or legs (the neck, the head top and the tail carry it), the turn-ups are a plain band, the high-tops have a gold toe cap and ankle band but
no laces, the tongue is a stem and two prongs (3 thin tubes), the eyes are an ellipsoid with a slit and no lids.

World space: z up, the character faces -y, +x = its left (rig T-pose, arms along +-x). Kit (Ruling 6): 1 = the open jacket (body + sleeves), 2 = the gold trim.
"""
import numpy as np

from crew import details as D
from crew import shapes
from crew.palette import REGION as R
from crew.sdfkit import Field, box, cap, ell, plane, poly_prism, seg_dist  # noqa: F401

ID = "silk"
SQUASH = None
TAIL = True
I_J = 0.036                                   # jacket offset from the body (a loose coat)
V3 = lambda *a: np.array(a, float)
R_TCUFF = 17                                  # the trouser turn-ups: an ink line between them and the leg (a recipe may add regions 17..31)

# the S-neck: the SPR_neck_1..5 bone chain follows these six points (rising in z), which are also the axis of the head shell's neck column and its capsules
NECK_PTS = [(0.0, 0.0105, 1.4876), (0.0, -0.045, 1.565), (0.0, -0.105, 1.65), (0.0, -0.095, 1.745), (0.0, -0.025, 1.835), (0.0, 0.005, 1.925)]
NECK_RAD = [0.115, 0.108, 0.10, 0.097, 0.10, 0.11]
NECK_R = 0.155                                # the column radius round the S-curve (the head's jaw and cheeks stay inside it at the top, the weight falls to 0 at its wall)
NECK_COL = 1.875                               # the column top (z): the neck fades into DEF-head up to here; the jaw underside is at about 1.94
NECK_BLEND = 0.09                             # the fade length at the top of the column

ANCHORS = dict(
    crotch_z=0.88,                                                          # top of the crotch slot (verify: legs_apart below crotch - 2 cm)
    cranium=(0.0, -0.02, 2.00), cranium_r=(0.135, 0.14, 0.075), top_z=2.06,       # the flat top of the wedge: the head field is cut at top_z
    cheek_x=0.115, cheek=(0.02, 1.965), cheek_r=(0.06, 0.07, 0.055),               # the jaw hinges: the widest part of the head (half width 0.175)
    eye=(0.112, -0.09, 2.025), eye_r=0.032, eye_proud=0.015,
    snout_root=(0.0, -0.12, 1.995), snout_tip=(0.0, -0.30, 1.975), snout_up=(0.012, 0.11, 0.05), snout_lo=(-0.022, 0.11, 0.05), snout_flat=(0.55, 0.55), snout_k=0.012,   # 18 cm, both jaws equally wide
    glasses_y=-0.17, glasses_x=0.058, glasses_dz=0.0,   # on the bridge of the snout in front of the eyes; glasses_dz = lens centre above the snout top (Task 16b: sunk onto the bridge, not perched above it)
    neck=NECK_PTS, neck_r=NECK_RAD,
    collar_z=1.5,
    pattern=(0.0, 1.32),                                                    # centre (x, z) of the shirt diamonds
)
LEG = dict(thigh=(0.10, 0.085, 0.095), knee_r=0.10, shin=(0.10, 0.10), flare=0.165, gap=0.034, k=0.03, crotch=ANCHORS["crotch_z"], top=1.0, hem=0.19)   # very wide white trousers
BX = 0.097                                    # shoe centre x
KNEE_Z = 0.5318                               # the rig's knee height (DEF-shin z)
HEM_Z = 0.64                                  # the long hem of the jacket
# kept denser by the decimate, beside the rig's joints: rows (x, y, z[, radius])
ANCHORS["protect"] = [(0.0, p[1], p[2], 0.08) for p in NECK_PTS] + [(0.0, -0.1, 1.98, 0.12)]
for _sx in (1, -1):
    ANCHORS["protect"] += [(_sx * 0.22, 0.07, 1.44, 0.09), (_sx * 0.47, 0.07, 1.44, 0.085)]
    ANCHORS["protect"] += [(_sx * LEG["thigh"][0], -0.085, KNEE_Z - 0.01), (_sx * LEG["thigh"][0], 0.085, KNEE_Z), (_sx * 0.2, 0.0, KNEE_Z), (_sx * 0.03, 0.0, KNEE_Z)]

# the tail (hips space), 2 m long: out of the back hem of the jacket (the first points hide inside it), down to the ground behind, then a big loop BEHIND and OUTSIDE the left foot
# (the rig's +x leg; nothing in front of the feet, the legs swing there) ending beside the left toe. 11 points, 10 bones. The ring is lifted so the underside stays above z 0.005.
TAIL_PATH = [(0, .12, .86), (0, .30, .70), (.02, .46, .52), (.06, .56, .34), (.12, .58, .17), (.22, .52, .085), (.34, .40, .075), (.42, .22, .065), (.42, .03, .052), (.36, -.12, .046), (.24, -.20, .04)]
TAIL_R = [.11, .105, .10, .095, .09, .085, .075, .065, .05, .035, .02]
TAIL_SC = (1, 1, .9)                          # the tail is flattened a little in z
TAIL_KART_SEAT = [(0, .38, .52), (0, .45, .55), (.02, .53, .58), (.07, .60, .60), (.13, .66, .58), (.18, .72, .52), (.20, .80, .50), (.17, .88, .54)]
KS = 1.6 / 1.8
TAIL_KART_R = [r / KS * .9 for r in (.08, .075, .07, .062, .055, .046, .038, .03)]
DEFAULT_SEAT = (0.0, 0.32, 0.35)
TAIL_KART = None                              # set by configure()
REGIONS = []                                  # set by configure()
CHAINS = [("SPR_neck", "DEF-neck", NECK_PTS), ("SPR_tail", "DEF-hips", TAIL_PATH)]
NECK_BONES = ["SPR_neck_%d" % i for i in range(1, len(NECK_PTS))]
TAIL_BONES = ["SPR_tail_%d" % i for i in range(1, len(TAIL_PATH))]
BUDGET = dict(body=17400, tail=2000, tail_kart=500)      # post-paint counts; the sum stays under the 20,000 cap
VERIFY = dict(neck_r=NECK_R, neck_col=NECK_COL, neck_axis=NECK_PTS)

GOLD_RING_R = 0.0072                         # ring tube radius
RING_SPOTS = [("f_index", 1, .5, .019), ("f_ring", 1, .5, .019), ("f_pinky", 1, .5, .019)]   # (bone name, segment, fraction along it, finger radius there): three rings per hand
RINGS = []                                   # set by hands_field(rig): (segment head, tail, fraction, radius)
SNOUT = None                                 # the shapes.snout anchors, set by head_field()


def _v_half(z):
    """Half width of the open front of the jacket at height z (the shirt shows in it)."""
    return .056 + .05 * np.clip((z - .97) / .65, 0, 1)


def _ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _abs_x(P):
    Q = P.copy()
    Q[:, 0] = np.abs(Q[:, 0])
    return Q


# --------------------------------------------------------------------------- fields (+x side mirrored by the grid)
def torso(F, i, ih=None, k=0.05):
    """A slim body with no shoulders to speak of: narrow sloping girdle, a long thin chest. `i` inflates the chest, `ih` the waist and hips."""
    ih = i if ih is None else ih
    F.add(ell((0, .05, .97), (.15 + ih, .11 + ih, .105 + ih)), k)
    F.add(ell((0, .03, 1.09), (.14 + ih, .105 + ih, .12 + ih)), k)
    F.add(ell((0, .0, 1.26), (.15 + i, .115 + i, .14 + i)), k)
    F.add(ell((0, .01, 1.37), (.17 + i, .12 + i, .12 + i)), k)
    F.add(ell((0, .04, 1.44), (.20 + i, .115 + i, .08 + i)), k)             # the girdle: narrow and sloping
    F.add(ell((0, .07, 1.50), (.085 + i, .08 + i, .06 + i)), k)             # trap behind the neck


def sleeves(F, i, wrist, k=0.05):
    """Thin arms around the fixed bones (deltoid, upper arm, elbow, forearm); the sleeve gathers a little toward the cuff (`wrist` inflation)."""
    F.add(ell((.215, .065, 1.44), (.07 + i, .07 + i, .07 + i)), k)
    F.add(cap((.20, .065, 1.441), (.466, .07, 1.441), .052 + i, .044 + i), k)
    F.add(ell((.34, .075, 1.45), (.056 + i, .055 + i, .052 + i)), k)
    F.add(ell((.47, .07, 1.44), (.044 + i, .044 + i, .044 + i)), k)
    F.add(cap((.466, .07, 1.441), (.75, .065, 1.441), .044 + i, .034 + wrist), k)
    F.add(ell((.57, .07, 1.445), (.05 + i, .045 + i, .044 + i)), k)


def _neck_hole(F, grow, k=0.012):
    """Subtract the S-neck (grown by `grow`) from a garment field: capsules along the lower neck points."""
    for (a, b, ra, rb) in zip(NECK_PTS[:3], NECK_PTS[1:4], NECK_RAD[:3], NECK_RAD[1:4]):
        F.sub(cap(a, b, ra + grow, rb + grow), k)
    F.sub(cap(NECK_PTS[0], (0.0, NECK_PTS[0][1], 1.36), NECK_RAD[0] + grow), k)


def jacket_field():
    F = Field()
    torso(F, I_J, I_J + .004)
    sleeves(F, I_J, .014)
    F.add(ell((.25, .065, 1.50), (.085, .08, .04)), .04)                    # padded shoulder yoke
    F.add(ell((0, .05, .80), (.27, .18, .30)), .05)                         # the long skirt (total size): covers the trouser tops, which are slim under it
    F.cut(plane((0, 0, -1), -HEM_Z), .008)                                  # the long hem
    for sx in (1, -1):
        F.sub(box((sx * .255, .05, .70), (.05, .012, .10), rnd=.004), .004)  # side vents: a slit through each flank from the hem up to z 0.80
    F.cut(plane((1, 0, 0), .742), .004)                                     # sleeve end
    _neck_hole(F, .03)
    F.sub(poly_prism([(-_v_half(1.62), 1.62), (_v_half(1.62), 1.62), (_v_half(.5), .5), (-_v_half(.5), .5)], y0=-1, y1=-.02), .006)   # open front, collar to hem
    return F


def shirt_field():
    F = Field()
    torso(F, .004, .03)
    F.cut(plane((0, 0, -1), -.95), .004)
    F.cut(plane((0, 0, 1), 1.545), .01)
    F.cut(plane((1, 0, 0), .15), .004)                                      # only as wide as the open front (the shirt never shows through the flank)
    F.cut(plane((0, 1, 0), .06), .01)                                       # front half only
    return F


def cuff_field():
    """The gold jacket cuffs (kit 2): a thin ring round the sleeve end."""
    F = Field()
    F.add(cap((.69, .067, 1.441), (.745, .067, 1.441), .057), .004)
    F.cut(plane((1, 0, 0), .745), .004)
    F.cut(plane((-1, 0, 0), -.69), .004)
    F.sub(cap((.64, .067, 1.441), (.80, .067, 1.441), .043), .003)
    return F


def head_field():
    """The S-neck column and the wedge head: a cranium with a flat top, jaw-hinge cheeks (the widest part), an 18 cm two-jaw snout whose jaws are equally wide (seam = the mouth
    line). The eyes are details (`d_eyes`) placed on the side of this surface."""
    global SNOUT
    A = ANCHORS
    F = Field()
    for a, b, ra, rb in zip(NECK_PTS[:-1], NECK_PTS[1:], NECK_RAD[:-1], NECK_RAD[1:]):
        F.add(cap(a, b, ra, rb), .03)
    F.add(ell((0, .02, 1.50), (.125, .115, .06)), .04)                                          # base flare (inside the jacket neck hole)
    F.add(ell(A["cranium"], A["cranium_r"]), .035)
    for sx in (1, -1):
        F.add(ell((sx * A["cheek_x"], A["cheek"][0], A["cheek"][1]), A["cheek_r"]), .03)       # cheeks / jaw hinge: the wedge is widest at the back
    SNOUT = shapes.snout(F, A["snout_root"], A["snout_tip"], A["snout_up"], A["snout_lo"], A["snout_flat"], A["snout_k"], 2)
    F.cut(plane((0, 0, 1), A["top_z"]), .02)                                                    # the flat top of the wedge
    F.cut(plane((0, 0, -1), -1.45), .006)                                                       # the neck ends in a flat cap at 1.45 (inside the jacket): a closed surface
    return F


def hands_field(rig):
    """Thin scaly hands: a narrow palm past the cuff, long slim fingers on the finger bones (`shapes.bulb_fingers`) and a thumb. Also sets `RINGS` (the ring spots on the +x
    hand, from the rig bones) for `d_rings`."""
    global RINGS
    F = Field()
    F.add(cap((.70, .065, 1.441), (.80, .065, 1.441), .038, .042), .02)
    F.add(ell((.858, .068, 1.437), (.072, .052, .04)), .02)
    F.add(ell((.812, .05, 1.432), (.05, .042, .036)), .02)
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
    F.cut(plane((0, 0, 1), 1.02), .01)
    return F


def trousers_field(rig):
    return shapes.leg(rig, "L", LEG)                                           # the +x leg; the mesh is mirrored (sym="mesh")


def tcuff_field():
    """The turn-up of the +x leg: a band 14.5 cm deep, 1.5-2 cm proud of the trouser (mirrored as a mesh)."""
    x = LEG["thigh"][0]
    F = Field()
    F.add(cap((x, .03, .36), (x, .036, .15), .121, .171), .01)
    F.cut(plane((0, 0, -1), -LEG["hem"]), .004)
    F.cut(plane((0, 0, 1), .335), .004)
    F.cut(plane((-1, 0, 0), -.012), .004)                                      # never reach the midline
    return F


def _shoe_infl(e):
    ex = min(e, .004)
    F = Field()
    k = .03
    F.add(ell((BX, -.075, .052), (.052 + ex, .118 + e, .05 + e)), k)           # the toe box
    F.add(ell((BX, .065, .07), (.054 + ex, .066 + e, .07 + e)), k)             # heel
    return F


def shoes_field():
    F = _shoe_infl(0)
    F.add(cap((BX, .04, .06), (BX, .036, .20), .056, .056), .03)               # the high-top shaft up inside the trouser leg
    F.cut(plane((0, 0, -1), -.012), .006)
    F.cut(plane((0, 0, 1), .20), .006)
    return F


def sole_field():
    F = _shoe_infl(.01)
    F.cut(plane((0, 0, 1), .043), .008)
    F.cut(plane((0, 0, -1), 0.0), .003)
    return F


# --------------------------------------------------------------------------- paint fields (signed metric distances; negative = painted)
def _seg_frame(P, pts, rad, ref):
    """Frame of each point of P round a polyline of capsules: (s arc length along the path, a arc length round it (angle x local radius; 0 on the side of `ref`, +-pi opposite),
    r local radius). `ref` is the direction the angle starts from, made perpendicular to the segment."""
    A = np.asarray(pts, float)
    Rr_ = np.asarray(rad, float)
    seg = np.linalg.norm(np.diff(A, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    n = len(P)
    best = np.full(n, 9.0)
    S = np.zeros(n)
    C = np.zeros((n, 3))
    Rr = np.zeros(n)
    AX = np.zeros((n, 3))
    for i, (a, b) in enumerate(zip(A[:-1], A[1:])):
        ab = b - a
        t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)
        c = a + t[:, None] * ab
        d = np.linalg.norm(P - c, axis=1)
        upd = d < best
        best = np.where(upd, d, best)
        S = np.where(upd, cum[i] + t * seg[i], S)
        C[upd] = c[upd]
        Rr = np.where(upd, Rr_[i] + t * (Rr_[i + 1] - Rr_[i]), Rr)
        AX[upd] = ab / np.linalg.norm(ab)
    ref = np.asarray(ref, float)
    up = ref[None, :] - AX * (AX @ ref)[:, None]
    up /= np.maximum(np.linalg.norm(up, axis=1, keepdims=True), 1e-9)
    side = np.cross(AX, up)
    d = P - C
    ang = np.arctan2((d * side).sum(1), (d * up).sum(1))
    return S, ang * Rr, Rr


def _net(u, v, cell, frac=0.7):
    """The reticulated pattern: separate diamonds (a lattice rotated 45 degrees, cells of side `cell`), each `frac` of its cell wide, pale net lines between; metric (m), negative
    inside a diamond."""
    r2 = np.sqrt(0.5)
    fu = (u + v) * r2 / cell
    fv = (u - v) * r2 / cell
    cu, cv = np.abs(fu - np.floor(fu) - 0.5), np.abs(fv - np.floor(fv) - 0.5)
    return (np.maximum(cu, cv) - frac / 2) * cell


BELLY_ANG = 2.65                                # the belly is the underside of a tube: |angle| beyond this many radians (the front of the neck: the reference is the back)
BELLY_GAP = 0.25                                # the diamonds stop this many radians short of the belly: a pale gap


def _neck_frame(P):
    return _seg_frame(P, NECK_PTS, NECK_RAD, (0.0, 1.0, 0.0))


def r_neck_belly(P):
    """The pink belly: a strip down the front of the neck (|angle| > BELLY_ANG from the back) and the underside of the lower jaw."""
    s, a, r = _neck_frame(P)
    neck = np.maximum((BELLY_ANG - np.abs(a / np.maximum(r, 1e-3))) * r, P[:, 2] - (NECK_COL + 0.02))
    seam = SNOUT["seam"](P[:, 1]) - 0.004
    jaw = np.maximum(np.maximum(np.maximum(P[:, 2] - seam, P[:, 1] - (-0.04)), np.abs(P[:, 0]) - 0.12), (NECK_COL + 0.01) - P[:, 2])
    return np.minimum(neck, jaw)


def r_neck_scales(P):
    """Reticulated diamonds on the neck, from the collar to the jaw (8 cm cells, 70 % wide), a pale gap short of the belly."""
    s, a, r = _neck_frame(P)
    ck = _net(a, s, 0.08)
    inside = np.maximum(np.abs(a / np.maximum(r, 1e-3)) - (BELLY_ANG - BELLY_GAP), np.maximum(1.52 - P[:, 2], P[:, 2] - NECK_COL - 0.03))      # only on the sides and back, z 1.52 up to the jaw
    return np.maximum(ck, inside)


DORSAL_Y = [-0.265 + 0.07 * k for k in range(5)]   # centres (y) of the dorsal diamonds over the snout and the cranium


def r_dorsal(P):
    """One chain of five diamonds (7.6 cm long, 8 cm wide) along the top of the snout and the cranium."""
    d = np.full(len(P), 9.0)
    for yc in DORSAL_Y:
        d = np.minimum(d, ((np.abs(P[:, 0]) / 0.04 + np.abs(P[:, 1] - yc) / 0.038) - 1.0) * 0.03)
    return np.maximum(d, 1.975 - P[:, 2])


def r_eye_stripe(P):
    """The dark rose stripe from the snout tip along the side of the head, through the eye, to the jaw hinge (a 1.4 cm band, metric)."""
    Q = _abs_x(P)
    pts = [V3(0.05, -0.29, 2.0), V3(0.085, -0.16, 2.015), V3(*ANCHORS["eye"][:1], ANCHORS["eye"][1], ANCHORS["eye"][2]), V3(0.14, 0.04, 2.0)]
    d = np.full(len(P), 9.0)
    for a, b in zip(pts[:-1], pts[1:]):
        d = np.minimum(d, seg_dist(Q, a, b)[0])
    return d - 0.007


def _tail_regions(shell_name, path, rad, diamonds=True):
    ref = (0.0, 0.0, 1.0)

    def belly(P):
        s, a, r = _seg_frame(P, path, rad, ref)
        return (BELLY_ANG - np.abs(a / np.maximum(r, 1e-3))) * r

    def scales(P):
        s, a, r = _seg_frame(P, path, rad, ref)
        return np.maximum(_net(a, s, 0.16), np.abs(a / np.maximum(r, 1e-3)) - (BELLY_ANG - BELLY_GAP))

    return ([("skin2", shell_name, scales, 0, R["tail"])] if diamonds else []) + [("belly", shell_name, belly, 0, R["tail"])]


def r_shirt(P):
    """Gold diamonds on the shirt where the open front shows it (5 cm cells)."""
    cx, cz = ANCHORS["pattern"]
    ck = shapes.checker((P[:, 0] - cx + P[:, 2] - cz) * np.sqrt(0.5), (P[:, 0] - cx - P[:, 2] + cz) * np.sqrt(0.5), 0.05, 0.05)
    gate = np.maximum(np.maximum(np.abs(P[:, 0]) - .115, P[:, 1] + .02), np.maximum(1.0 - P[:, 2], P[:, 2] - 1.56))
    return np.maximum(ck, gate)


def r_toe(P):
    """The gold toe cap: the front of the shoe below the laces (y < -0.10 ahead of the ankle, z < 0.085)."""
    return np.maximum(P[:, 1] + 0.10, P[:, 2] - 0.085)


def r_ankle(P):
    """The gold ankle band of the high-top."""
    return np.maximum(0.155 - P[:, 2], P[:, 2] - 0.2)


def configure(seat=DEFAULT_SEAT):
    """Sets the `tail_kart` path from the kart seat and the paint regions (`REGIONS`)."""
    global TAIL_KART, REGIONS
    TAIL_KART = shapes.kart_tail_path(seat, TAIL_KART_SEAT)
    head_field()                                                    # sets SNOUT (the mouth seam) for the paint fields
    REGIONS = [
        ("skin2", "head", r_neck_scales, 0, R["head"]), ("skin2", "head", r_dorsal, 0, R["head"]), ("belly", "head", r_neck_belly, 0, R["head"]),
        ("skin2", "head", r_eye_stripe, 0, R["head"]),
        ("shirt2", "shirt", r_shirt, 0, R["under"]),
        ("gold", "shoes", r_toe, 0, R["accent"]), ("gold", "shoes", r_ankle, 0, R["accent"]),
    ] + _tail_regions("tail", TAIL_PATH, TAIL_R) + _tail_regions("tail_kart", TAIL_KART, TAIL_KART_R, diamonds=False)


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
    """The Silk shells; targets are the pre-paint counts (the paint cuts add on the head, the tails and the shirt)."""
    kp = TAIL_KART
    lo = np.min(kp, 0) - .15
    hi = np.max(kp, 0) + .15
    hf = hands_field(rig)
    head = _shell("head", head_field(), ((-.27, -.46, 1.44), (.27, .22, 2.12)), .0044, True, "skin", R["head"], "head_spr", 4500, tags=("head",), neck_r=NECK_R, neck_col=NECK_COL, over=None, beautify=True, island=2.0, weld=True)
    head["neck_axis"] = NECK_PTS
    head["chain"] = NECK_BONES
    head["blend"] = NECK_BLEND
    tail = _shell("tail", shapes.tail_field([V3(*p) for p in TAIL_PATH], TAIL_R, sc=TAIL_SC, k=.004), ((-.20, -.40, .0), (.62, .80, 1.0)), .005, False, "skin", R["tail"], "chain_spr:SPR_tail", 700, node="tail")
    tail["chain"] = TAIL_BONES
    return [
        _shell("jacket", jacket_field(), ((-.8, -.34, .6), (.8, .36, 1.66)), .0062, True, "jacket", R["top"], "body", 2450, kit=1, tags=("garment",)),
        _shell("shirt", shirt_field(), ((-.3, -.3, .92), (.3, .12, 1.6)), .0062, True, "shirt", R["under"], "body", 520, tags=("garment",)),
        head,
        _shell("hands", hf, ((-1.20, -.14, 1.24), (1.20, .24, 1.64)), .0042, True, "skin", R["hands"], "hands", 1450),
        _shell("pelvis", pelvis_field(), ((-.27, -.2, .8), (.27, .28, 1.08)), .0062, True, "trousers", R["legs"], "legs", 220, tags=("legs",)),
        _shell("trousers", trousers_field(rig), ((.0, -.30, .15), (.32, .30, 1.04)), .0058, "mesh", "trousers", R["legs"], "legs", 1300, tags=("legs",)),
        _shell("tcuffs", tcuff_field(), ((.0, -.30, .17), (.34, .30, .36)), .0052, "mesh", "cuff", R_TCUFF, "legs", 360, tags=("legs",)),
        _shell("shoes", shoes_field(), ((.0, -.3, 0), (.2, .22, .22)), .005, "mesh", "shoe", R["shoes"], "legs", 650, tags=("legs", "feet")),
        _shell("sole", sole_field(), ((.0, -.3, -.01), (.2, .22, .06)), .004, "mesh", "sole", R["sole"], "legs", 300, tags=("legs", "feet")),
        _shell("cuffs", cuff_field(), ((-.8, -.2, 1.3), (.8, .3, 1.58)), .0046, True, "trim", R["trim"], "body", 300, kit=2, tags=("garment",)),
        tail,
        _shell("tail_kart", shapes.tail_field(kp, TAIL_KART_R, sc=TAIL_SC, k=.004), (tuple(lo), tuple(hi)), .0045, False, "skin", R["tail"], "hips", 340, node="tail_kart"),
    ]


# --------------------------------------------------------------------------- details (placed on the surface by marching the fields; WARNING on every fallback)
_FIELDS = {}


def _fields():
    if not _FIELDS:
        _FIELDS.update(Jn=jacket_field(), H=head_field())
    return _FIELDS


def _mirror(V, T):
    return V * V3(-1, 1, 1), T[:, ::-1]


def _prism(c, nu, rx, ry, th, n=16):
    """A flat n-gon prism (a lens or a frame plate) centred at c, its axis nu, radii rx (across) and ry (up the plate), thickness th. -> (V, T), 4 n triangles."""
    nu = np.asarray(nu, float) / np.linalg.norm(nu)
    tx = V3(1, 0, 0) - nu * nu[0]
    tx /= np.linalg.norm(tx)
    ty = np.cross(nu, tx)
    a = np.arange(n) * 2 * np.pi / n
    ring = np.cos(a)[:, None] * rx * tx + np.sin(a)[:, None] * ry * ty
    V = np.vstack([c + ring + nu * th / 2, c + ring - nu * th / 2, [c + nu * th / 2], [c - nu * th / 2]])
    T = []
    for i in range(n):
        j = (i + 1) % n
        T += [(i, j, n + j), (i, n + j, n + i), (i, 2 * n, j), (n + i, n + j, 2 * n + 1)]
    return V, np.array(T)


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


def d_eyes():
    """The eyes at the sides of the head: a yellow ball (r 3.2 cm) standing 1.5 cm proud of the head surface, a black vertical slit pupil on its outer side. Rigid `DEF-head`."""
    H = _fields()["H"]
    ex, ey, ez = ANCHORS["eye"]
    p, n = D.march(H, (ex + 0.3, ey, ez), (-1, 0, 0), .6)
    if p is None:
        print("WARNING: eyes: no head side surface at y %.2f z %.2f, fallback point" % (ey, ez))
        p, n = V3(ex, ey, ez), V3(1, 0, 0)
    n = n / np.linalg.norm(n)
    ty = V3(0, 0, 1) - n * n[2]
    ty /= np.linalg.norm(ty)
    tx = np.cross(ty, n)
    r = ANCHORS["eye_r"]
    c = p + n * (r - ANCHORS["eye_proud"])
    ball = _ellipsoid(c, tx, ty, n, r, r, r, 8, 5)
    slit = _ellipsoid(c + n * r * 0.93, tx, ty, n, 0.0045, 0.015, 0.0055, 6, 4)
    out = []
    for m, sw in ((ball, "eyeball"), (slit, "slit")):
        out.append(D.detail("eye", m, sw, 0, R["eyes"], ("head",)))
        Vm, Tm = _mirror(*m)
        out.append(D.detail("eye", (Vm, Tm), sw, 0, R["eyes"], ("head",)))
    return out


def d_glasses():
    """Round gold glasses with black lenses on the bridge of the snout, in front of the eyes: a 16-gon gold frame plate and a smaller black lens plate in front of it per eye, facing
    forward (normal (0, -.96, .28)), a bridge tube between the lenses and an arm from each frame back above the eye to the jaw hinge. 7 parts."""
    H = _fields()["H"]
    out = []
    ys, x0 = ANCHORS["glasses_y"], ANCHORS["glasses_x"]
    p, n = D.march(H, (x0, ys, 2.4), (0, 0, -1), .8)
    if p is None:
        print("WARNING: glasses: no snout surface at x %.2f y %.2f, skipped" % (x0, ys))
        return out
    nu = V3(0, -.96, .28)
    nu /= np.linalg.norm(nu)
    c = V3(x0, ys, p[2] + ANCHORS["glasses_dz"])
    fr = _prism(c - nu * .004, nu, .040, .040, .012)
    ln = _prism(c + nu * .004, nu, .033, .033, .011)
    a0 = c + V3(.04, .004, 0)
    a1 = V3(.135, 0.0, 2.035)
    mid = V3(.118, ANCHORS["eye"][1], ANCHORS["eye"][2] + .05)                  # above the eye
    arm = D.tube([a0, a0 + (mid - a0) * .5, mid, mid + (a1 - mid) * .5, a1], .0055, 4, period=.08)
    for V, T, sw, rg in ((*fr, "frame", R["metal"]), (*ln, "lens", R["eyes"]), (*arm, "frame", R["metal"])):
        out.append(D.detail("glasses", (V, T), sw, 0, rg, ("head",)))
        Vm, Tm = _mirror(V, T)
        out.append(D.detail("glasses", (Vm, Tm), sw, 0, rg, ("head",)))
    bridge = D.tube([V3(-x0 + .03, ys - .01, c[2] + .004), V3(0, ys - .016, c[2] + .014), V3(x0 - .03, ys - .01, c[2] + .004)], .0055, 4, period=.02)
    out.append(D.detail("bridge", bridge, "frame", 0, R["metal"], ("head",)))
    return out


def d_mouth():
    """The dark mouth line (a paint band this thin vanishes on the coarse mesh): a 4-sided tube r 3.5 mm along the snout seam on each side, from the tip to the jaw hinge
    (y +0.03), curling up 1 cm at the back, marched onto the head surface. Rigid `DEF-head`."""
    H = _fields()["H"]
    out = []
    ys = np.linspace(ANCHORS["snout_tip"][1] + .008, 0.03, 8)
    pts = []
    for y in ys:
        z = float(SNOUT["seam"](np.array([y]))[0]) + .01 * float(_ss(-0.05, 0.03, y))
        p, n = D.march(H, (.5, y, z), (-1, 0, 0), .7)
        if p is None:
            print("WARNING: mouth line: no head surface at y %.3f z %.3f, fallback point" % (y, z))
            p, n = V3(.1, y, z), V3(1, 0, 0)
        pts.append(p + n / np.linalg.norm(n) * .0015)
    V, T = D.tube(pts, .0035, 4, period=.08)
    out.append(D.detail("mouth", (V, T), "mouth", 0, R["mouth"], ("head",), orient=False))
    Vm, Tm = _mirror(V, T)
    out.append(D.detail("mouth", (Vm, Tm), "mouth", 0, R["mouth"], ("head",), orient=False))
    return out


def d_tongue():
    """The forked tongue: a short stem out of the mouth tip, two prongs (4-sided red tubes, r 5 mm). Rigid `DEF-head`."""
    tip = V3(*ANCHORS["snout_tip"])
    z = float(SNOUT["seam"](tip[1])) - .002
    stem = [V3(0, tip[1] + .03, z), V3(0, tip[1] - .06, z - .006), V3(0, tip[1] - .12, z - .008)]
    out = [D.detail("tongue", D.tube(stem, .0065, 4, period=.03), "tongue", 0, R["mouth"], ("head",), orient=False)]
    f0 = stem[-1]
    for sx in (1, -1):
        pr = [f0, f0 + V3(sx * .018, -.04, -.004), f0 + V3(sx * .04, -.075, -.006)]
        out.append(D.detail("tongue", D.tube(pr, .0058, 4, period=.03), "tongue", 0, R["mouth"], ("head",), orient=False))
    return out


def d_trim():
    """The gold trim of the jacket (kit 2): a band down each front edge of the open front (a plate laid on the jacket by marching) and a hem band; both flex with the jacket."""
    Jn = _fields()["Jn"]
    out = []
    zb = HEM_Z + .035                                                           # the front strips end above the hem band
    poly = [(_v_half(1.54) + .002, 1.54), (_v_half(1.54) + .04, 1.54), (_v_half(zb) + .04, zb), (_v_half(zb) + .002, zb)]
    for sg in (1, -1):
        out.append(D.detail("trim", shapes.lapel_mesh(Jn, sg, poly, rows=26, cols=2, z0=zb, z1=1.54, x_in=lambda z: _v_half(z) + .003), "trim", 2, R["trim"], ("flex",), orient=False))
    z = HEM_Z
    V, T = shapes.hem_mesh(Jn, zs=(z + .003, z + .027, z + .06), offs=(.004, .0095, .0035), center=(0, .05))
    gap = (V[:, 1] < 0.0) & (np.abs(V[:, 0]) < _v_half(z) + .012)               # open at the front: no band across the open front
    keep = ~gap[T].any(1)
    out.append(D.detail("hem", (V, T[keep]), "trim", 2, R["trim"], ("flex",), orient=False))
    return out


def d_rings():
    """Gold rings on three fingers of each hand (rigid islands on the finger segments; the -x hand is the mirror)."""
    assert RINGS, "d_rings: hands_field(rig) must run first (shells() does)"
    out = []
    for (a, b, t, rr) in RINGS:
        c = a + (b - a) * t
        ax = (b - a) / np.linalg.norm(b - a)
        V, T = D.torus_m(c, ax, rr + .004, GOLD_RING_R, 8, 4)
        out.append(D.detail("ring", (V, T), "gold", 0, R["metal"]))
        Vm, Tm = _mirror(V, T)
        out.append(D.detail("ring", (Vm, Tm), "gold", 0, R["metal"]))
    return out


DETAILS = [d_eyes, d_glasses, d_mouth, d_tongue, d_trim, d_rings]

configure()
