"""Riot, the hyena (docs/32 §4, brief `hearth-art/characters/cast6_brief.md`): the recipe, first of the six. Numpy only.

Built from the Riot spike geometry (`hearth-art/spike-toon/riot/forms.py`, `details.py`, `sculpt.py`), flat colour, one material. Task 2 fixes the spike's faults: the jaw
(it sat 14.5 cm low, below the head joint) is raised and closed into the muzzle (a closed smirk with two small canines, no gape), the legs are one Field each (mirrored as a mesh, a 2.8 cm slot from the
crotch down, the pelvis a shell of its own) with a kneecap, the boots are slim and short enough for Couch Cup's SHOE_TIP; spots are round blobs. Every face anchor is declared once in `ANCHORS` (the spike repeated the mouth in five files) and read by the head field, the paint regions, the sculpt
grooves and the teeth placement.

World space: z up, the character faces -y, +x = its left (rig T-pose, arms along +-x). Kit (Ruling 6, amended): 1 = jacket body and sleeves, 2 = collar, cuffs and tee (the tee hides under the jacket, so the jacket carries the team colour).
"""
import numpy as np

from crew import details as D
from crew import shapes
from crew.palette import REGION as R
from crew.palette import seed_for
from crew.sdfkit import (Field, box, cap, ell, fbm, gauss, plane, poly_dist, poly_prism, rot, seg_dist, smin, torus, vnoise, worley)  # noqa: F401
from crew.sculpt import groove

ID = "riot"
SQUASH = None
TAIL = True
I_J = 0.024                                   # jacket offset from the body
V3 = lambda *a: np.array(a, float)

ANCHORS = dict(
    lip=(0.0, -0.12, 1.67),                                             # the closed lip seam: height at the front; it curls up toward the cheek (r_head_lip). Spot band and fangs derive from it
    jaw_hinge=(0.10, 0.0, 1.68), jaw_end=(0.062, -0.18, 1.63), jaw_r=(0.056, 0.043), chin=(0.0, -0.215, 1.62), chin_r=(0.05, 0.045, 0.034), under_jaw_z=1.64, under_jaw_r=(0.105, 0.10, 0.045),
    nose=(0.0, -0.283, 1.752), nose_r=(0.036, 0.03, 0.03),
    ear=(0.188, 0.062, 1.985), ear_r=(0.064, 0.036, 0.118), ear_in=(0.187, 0.037, 1.995), ear_in_r=(0.052, 0.024, 0.1), ear_tilt=24,
    shades_z=1.838,
    crotch_z=0.88,                                                      # top of the crotch slot (verify: legs_apart below crotch - 2 cm)
    skull=(0.0, 1.335),                                                 # tee print centre (x, z)
)
LEG = dict(thigh=(0.095, 0.092, 0.076), knee_r=0.076, shin=(0.074, 0.07), flare=0.084, gap=0.028, k=0.03, crotch=ANCHORS["crotch_z"], top=0.96)
SKULL_PROTECT = [(0.0, -0.19, 1.335, 0.085)]          # keeps the tee mesh dense under the skull print, so its outline is round and not a polygon (this shell only)
BX = 0.097                                    # boot centre x
KNEE_Z = 0.5318                               # the rig's knee height (DEF-shin z)
# kept denser by the decimate, beside the rig's joints: rows (x, y, z[, radius]); the ear rims carry the ear shape
ANCHORS["protect"] = [(0.188, 0.062, 2.03, 0.07), (-0.188, 0.062, 2.03, 0.07)]
for _sx in (1, -1):                           # the knee surface (the joint itself is 7.6 cm inside it): front, back, outer, inner
    ANCHORS["protect"] += [(_sx * LEG["thigh"][0], -0.085, KNEE_Z - 0.01), (_sx * LEG["thigh"][0], 0.075, KNEE_Z), (_sx * 0.17, 0.0, KNEE_Z), (_sx * 0.03, 0.0, KNEE_Z)]

# spike forms.py TAIL_PTS / TAIL_R and the kart tail (seat-space waypoints, radii in kart scale)
TAIL_PATH = [(0, .10, .955), (0, .25, .975), (0, .40, .915), (0, .52, .80), (0, .585, .67)]
TAIL_R = [.062, .098, .12, .108, .046]
TAIL_KART_SEAT = [(0, .38, .52), (0, .44, .6), (0, .5, .68), (0, .535, .75), (0, .565, .83)]
KS = 1.6 / 1.8
TAIL_KART_R = [r / KS * .9 for r in (.07, .095, .09, .07, .03)]
DEFAULT_SEAT = (0.0, 0.32, 0.35)
TAIL_KART = None                              # set by configure()
REGIONS = []                                  # set by configure()
TAIL_N = 4                                    # SPR_tail_1..N spring bones along the tail (Ruling 11)
CHAINS = [("SPR_tail", "DEF-hips", shapes.resample(TAIL_PATH, TAIL_N))]
TAIL_BONES = ["SPR_tail_%d" % i for i in range(1, TAIL_N + 1)]
NECK_R = 0.13                                 # neck cylinder radius (the spike neck cap is 0.112-0.118); weights.NAPE adds 4 cm behind the neck for the nape bulge
BUDGET = dict(body=18900, tail=650, tail_kart=450)       # post-paint counts; the sum is the 20,000 cap
VERIFY = dict(neck_r=NECK_R)

LAPEL = [(.058, 1.585), (.19, 1.555), (.238, 1.48), (.195, 1.43), (.178, 1.30), (.125, 1.12), (.04, 1.04)]


# --------------------------------------------------------------------------- fields (spike forms.py, +x side mirrored by the grid)
def torso(F, i, k=0.05):
    F.add(ell((0, .05, .975), (.165 + i, .125 + i, .115 + i)), k)
    F.add(ell((0, .025, 1.10), (.150 + i, .125 + i, .13 + i)), k)
    F.add(ell((0, .0, 1.27), (.215 + i, .165 + i, .15 + i)), k)
    F.add(ell((0, -.015, 1.37), (.262 + i, .19 + i, .165 + i)), k)          # barrel chest
    F.add(ell((0, .035, 1.44), (.315 + i, .15 + i, .105 + i)), k)           # shoulder girdle
    F.add(ell((0, .08, 1.505), (.15 + i, .11 + i, .085 + i)), k)            # trap / hump behind the neck
    F.add(ell((.262, .062, 1.445), (.118 + i, .118 + i, .118 + i)), k)      # deltoid
    F.add(cap((.22, .065, 1.44), (.466, .07, 1.441), .094 + i, .080 + i), k)
    F.add(ell((.34, .075, 1.455), (.098 + i, .09 + i, .085 + i)), k)         # bicep
    F.add(ell((.47, .085, 1.44), (.062 + i, .062 + i, .062 + i)), k)         # elbow
    F.add(cap((.466, .07, 1.441), (.745, .065, 1.441), .078 + i, .058 + i), k)
    F.add(ell((.56, .07, 1.45), (.088 + i, .07 + i, .07 + i)), k)            # forearm belly


def jacket_field():
    F = Field()
    torso(F, I_J)
    F.add(ell((.28, .065, 1.515), (.125, .105, .05)), .04)                 # padded shoulder yoke
    F.add(ell((0, .07, 1.0), (.185, .15, .05)), .04)                        # skirt flare at the hem
    F.cut(plane((0, 0, -1), -0.985), .008)                                  # hem
    F.cut(plane((1, 0, 0), .742), .004)                                     # sleeve end
    F.sub(cap((0, .012, 1.36), (0, 0, 1.95), .128), .012)                   # neck hole
    F.sub(poly_prism([(-.092, 1.62), (.092, 1.62), (.036, .96), (-.036, .96)], y0=-1, y1=-.02), .006)   # open V front
    return F


def jacket_field_outer(i):
    F = Field()
    torso(F, i)
    F.add(ell((0, .07, 1.0), (.185 + i - I_J, .15 + i - I_J, .05)), .04)
    F.cut(plane((0, 0, -1), -.982), .008)
    F.cut(plane((1, 0, 0), .742), .004)
    F.sub(cap((0, .012, 1.36), (0, 0, 1.95), .128), .012)
    F.sub(poly_prism([(-.092, 1.62), (.092, 1.62), (.036, .96), (-.036, .96)], y0=-1, y1=-.02), .006)
    return F


def tee_field():
    F = Field()
    torso(F, .004, .05)
    F.cut(plane((0, 0, -1), -1.0), .004)
    F.cut(plane((0, 0, 1), 1.545), .01)
    F.cut(plane((1, 0, 0), .2), .004)
    F.cut(plane((0, 1, 0), .06), .01)       # front half only
    return F


def head_field():
    A = ANCHORS
    F = Field()
    k = .035
    F.add(cap((0, .02, 1.43), (0, 0.0, 1.70), .112, .118), 0)                                        # neck
    F.add(ell((0, .04, 1.60), (.105, .11, .10)), .05)                                                # nape/throat base
    F.add(ell((0, .045, 1.80), (.18, .172, .152)), k)                                                 # cranium
    F.add(cap((0, -.04, 1.835), (0, -.245, 1.752), .098, .056, sc=(1, 1, .95)), .05)                   # long sloping forehead running into a tapering muzzle
    F.add(cap((0, -.095, 1.862), (.12, -.07, 1.875), .026), .03)                                       # brow stop
    F.add(cap((0, -.095, 1.862), (-.12, -.07, 1.875), .026), .03)
    F.add(ell((.05, -.19, 1.715), (.04, .075, .04)), .03)                                              # upper lip flews
    F.add(ell(A["nose"], (.032, .026, .026)), .012)                                                    # small nose
    F.add(ell((.105, .0, 1.70), (.058, .085, .07)), .045)                                              # cheek
    F.add(ell((.12, -.06, 1.755), (.035, .05, .035)), .04)                                             # cheekbone
    jh, je, jr = A["jaw_hinge"], A["jaw_end"], A["jaw_r"]
    F.add(cap((jh[0], jh[1] + .02, jh[2]), je, jr[0], jr[1]), .03)                                     # heavy lower jaw
    F.add(cap(je, (-je[0], je[1], je[2]), jr[1]), .02)
    F.add(ell(A["chin"], A["chin_r"]), .03)                                                            # chin
    F.add(ell((0, -.03, A["under_jaw_z"]), A["under_jaw_r"]), .05)                                    # under-jaw
    F.add(ell((0, .0, A["lip"][2] - .03), (.1, .05, .07)), .03)                                      # back wall of the cheek
    F.sub(ell((.012, -.308, 1.752), (.0065, .01, .0065)), .004)                                        # small nostrils
    F.sub(ell((-.012, -.308, 1.752), (.0065, .01, .0065)), .004)
    F.cut(plane((0, 0, -1), -1.50), .006)                                                              # the neck ends in a flat cap at 1.50 (inside the collar ring 1.47-1.60): a closed surface
    Rm = rot(0, A["ear_tilt"], 0)
    F.add(ell((.15, .06, 1.915), (.066, .06, .055)), .05)
    F.add(ell((.188, .062, 1.985), A["ear_r"], Rm), .035)                                              # big round ears
    F.sub(ell(A["ear_in"], (.048, .022, .096), Rm), .012)
    return F


def hands_field():
    F = Field()
    k = .012
    F.add(cap((.70, .065, 1.441), (.79, .065, 1.441), .063, .058), k)       # wrist
    F.add(ell((.835, .069, 1.436), (.062, .042, .036)), k)                # palm
    F.add(ell((.80, .05, 1.432), (.05, .035, .034)), k)                    # heel / thenar
    for y, x0, L, r in ((.035, .857, .108, .0165), (.0605, .86, .114, .0175), (.085, .858, .104, .0165), (.108, .848, .088, .0145)):
        F.add(cap((x0, y, 1.44), (x0 + L, y, 1.435), r, r * .86), .008)
    F.add(cap((.775, .032, 1.425), (.80, .014, 1.399), .027, .022), .01)      # thumb
    F.add(cap((.80, .014, 1.399), (.878, -.026, 1.355), .022, .018), .008)
    return F


def pelvis_field():
    F = Field()
    F.add(ell((0, .04, .995), (.185, .128, .12)), .03)                       # crosses the midline; the legs run into it above the crotch
    F.cut(plane((0, 0, 1), 1.08), .01)
    return F


def jeans_field(rig):
    return shapes.leg(rig, "L", LEG)                                         # the +x leg; the mesh is mirrored (sym="mesh")


def _boots_infl(e):
    ex = min(e, .004)
    F = Field()
    k = .03
    F.add(ell((BX, -.05, .07), (.072 + ex, .125 + e, .066 + e)), k)
    F.add(ell((BX, -.12, .058), (.068 + ex, .058 + e, .052 + e)), k)
    F.add(ell((BX, .07, .088), (.072 + ex, .078 + e, .088 + e)), k)
    return F


def boots_field():
    F = _boots_infl(0)
    k = .03
    F.add(cap((BX, .04, .06), (BX, .036, .31), .078, .078), k)
    F.add(ell((BX, .035, .12), (.075, .108, .10)), k)
    F.cut(plane((0, 0, -1), -.012), .006)
    F.cut(plane((0, 0, 1), .30), .006)                                           # the shaft ends inside the jeans leg: a closed top
    return F


def sole_field():
    F = _boots_infl(.011)
    F.cut(plane((0, 0, 1), .043), .008)
    F.cut(plane((0, 0, -1), 0.0), .003)
    return F


def cuff_field():
    F = Field()
    F.add(cap((.655, .065, 1.441), (.752, .065, 1.441), .094), .004)
    F.cut(plane((1, 0, 0), .752), .004)
    F.cut(plane((-1, 0, 0), -.668), .004)
    F.sub(cap((.6, .065, 1.441), (.8, .065, 1.441), .066), .003)
    return F


def collar_field():
    F = Field()
    F.add(cap((0, .015, 1.47), (0, .0, 1.60), .150, .176, sc=(1, .95, 1)), .01)      # flared standing collar ring, open at the front, higher at the back
    F.sub(cap((0, .015, 1.44), (0, .0, 1.66), .112, .144, sc=(1, .95, 1)), .006)
    F.add(ell((0, .085, 1.58), (.11, .05, .07)), .02)
    F.cut(plane((0, 0, -1), -1.47), .006)
    F.cut(plane((0, 0, 1), 1.655), .004)                                       # the collar top is flat at 1.655 (the extraction box ends at 1.66)
    F.sub(poly_prism([(-.055, 1.7), (.055, 1.7), (.02, 1.5), (-.02, 1.5)], y0=-1, y1=-.04), .01)
    return F


def mane_field():
    F = Field()
    path = [(0, -.08, 1.915), (0, -.02, 1.955), (0, .06, 1.955), (0, .12, 1.89), (0, .16, 1.80), (0, .175, 1.70), (0, .178, 1.675)]
    for a, b, ra, rb in zip(path[:-1], path[1:], [.026] * 4 + [.024, .022], [.026] * 4 + [.022, .02]):   # fused ridge along the head, ending at the collar top (Task 16b: it no longer runs down the jacket)
        F.add(cap(a, b, ra, rb, sc=(.55, 1, 1)), .01)
    spikes = [  # base, dir, length, radius
        ((0, -.075, 1.925), (0, -.45, 1), .105, .027), ((0, -.03, 1.955), (0, -.3, 1), .15, .03), ((0, .02, 1.962), (0, -.1, 1), .17, .03),
        ((0, .065, 1.955), (0, .15, 1), .165, .03), ((0, .105, 1.915), (0, .4, 1), .15, .03), ((0, .14, 1.85), (0, .7, 1), .14, .029),
        ((0, .165, 1.78), (0, 1, .7), .135, .028), ((0, .178, 1.70), (0, 1, .5), .125, .027)]
    for b, d, L, r in spikes:
        b = V3(*b)
        d = V3(*d)
        d /= np.linalg.norm(d)
        F.add(cap(b, b + d * L, r * 1.25, .003, sc=(.62, 1, 1)), .012)
    F.cut(plane((0, 1, 0), .235), .004)                                      # the back spikes end flat at the extraction box (y .24)
    return F


# --------------------------------------------------------------------------- sculpt (spike sculpt_head, the big grooves only)
def sculpt_head(P, N):
    ax = np.abs(P[:, 0])
    Dd = np.zeros(len(P))
    Dd += groove(P, [(0, -.108, 1.866), (.06, -.093, 1.874), (.125, -.07, 1.88)], .02, .007)                       # brow ridge
    Dd += groove(P, [(.02, -.10, 1.818), (.09, -.085, 1.828), (.145, -.045, 1.835)], .017, -.0045)                  # socket under the brow
    Dd += groove(P, [(.04, -.265, 1.728), (.065, -.17, 1.715), (.09, -.1, 1.708), (.108, -.03, 1.70)], .015, -.0055)   # nasolabial (grooves are at least 1.5 cm wide: the mesh edge is 1.5 cm)
    Dd += groove(P, [(.06, -.15, 1.775), (.105, -.09, 1.778), (.125, -.03, 1.77)], .014, .0045)                      # cheekbone plane edge
    return Dd


# --------------------------------------------------------------------------- paint fields (spike paint.py, as signed fields; negative = painted)
def _ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _spots(P, freq, thr, seed):
    """Round blobs as a metric signed distance (m, negative inside): one disc per Worley cell that wins its draw (about 2 cells in 3 stay clean), radius up to
    `thr` cells, no wobble. A distance, so the paint cut follows a round outline instead of a shard."""
    F1, val = worley(P, freq, seed)
    r = thr * _ss(.3, .75, val) * (.55 + .45 * val)
    return (F1 - r) / freq


def _seed(*k):
    return seed_for(ID, *k) % 997 + 1


def _abs_x(P):
    Q = P.copy()
    Q[:, 0] = np.abs(Q[:, 0])
    return Q


def r_head_dorsal(P):
    d = _ss(1.78, 1.9, P[:, 2] + .05 * fbm(P, 6, 2, _seed("dorsal"))) * .6 + _ss(0, .12, P[:, 1]) * .4 * _ss(1.55, 1.65, P[:, 2])          # smooth in z: no hard switch
    return .45 - d


def r_head_spots(P):
    zlo = ANCHORS["lip"][2] + .01                                 # spots stay above the jaw (the muzzle region paints over the rest)
    return np.maximum(np.maximum(_spots(P, 11, .36, _seed("head")), zlo - P[:, 2]), -.10 - P[:, 1])      # and behind the muzzle line (y > -.10): none on the forehead and the bridge


def r_head_muzzle(P):
    """The dark muzzle as an intersection of three metric edges (m): behind the nose line, under the brow line, inside the cheek line that widens toward the lips."""
    ax = np.abs(P[:, 0])
    y, z = P[:, 1], P[:, 2]
    return np.maximum(np.maximum(y + .115, z - 1.82), ax + .3 * np.clip(-.2 - y, 0, None) - .125)


def r_head_nose(P):
    A = ANCHORS
    return ell(A["nose"], A["nose_r"])[0](_abs_x(P))


def r_head_nose_hi(P):
    """A glint on the top-front of the black nose, so it reads against the dark muzzle (Task 16b): the nose ellipsoid cut by a small ellipse on its upper front."""
    q = P.copy()
    q[:, 0] = np.abs(q[:, 0])
    glint = np.hypot(np.hypot((q[:, 0] - .0) / .016, (q[:, 1] + .296) / .018), (q[:, 2] - 1.775) / .014) - 1
    return np.maximum(r_head_nose(P), glint * .014)


def _lip_z(P):
    """Height of the closed lip seam: level at the front, curling up toward the cheek (a smirk)."""
    return ANCHORS["lip"][2] + .03 * _ss(-.2, -.03, P[:, 1])


def r_head_lip(P):
    """The lip line: a 1.6 cm band along the seam, from the muzzle front to the muzzle edge (metric: m from the band edge)."""
    return np.maximum(np.abs(P[:, 2] - _lip_z(P)) - .008, np.maximum(P[:, 1] - -.11, -.30 - P[:, 1]))


def r_head_ear_in(P):
    """The dark inside of the ear: the ear cavity's outline projected along the ear's depth axis (a huge y radius), front of the ear only. The old paint ellipsoid hugged the
    cavity surface at a grazing angle, so its cut wandered over the mesh and left ragged tan edges at the ear base (Task 16b)."""
    A = ANCHORS
    q = _abs_x(P)
    return np.maximum(ell(A["ear_in"], (.05, 1.0, .098), rot(0, A["ear_tilt"], 0))[0](q), q[:, 1] - .06)


def r_head_ear_tip(P):
    ear = (P[:, 2] > 1.9) & (np.abs(P[:, 0]) > .09)
    return np.where(ear, .5 - _ss(1.99, 2.07, P[:, 2]), 1.0)


def r_hands_back(P):
    return .895 - np.abs(P[:, 0])


def _skull_shape(P):
    """A cartoon skull: round cranium and a narrower rounded jaw, blended (metric-ish distance, m)."""
    c = ANCHORS["skull"]
    dx, dz = P[:, 0] - c[0], P[:, 2] - c[1]
    cran = (np.hypot(dx / .056, (dz - .014) / .05) - 1) * .05
    qx, qz = np.abs(dx) - (.026 - .01), np.abs(dz + .042) - (.026 - .01)           # rounded box: half 2.6 cm x 2.6 cm, corner radius 1 cm
    jaw = np.hypot(np.maximum(qx, 0), np.maximum(qz, 0)) + np.minimum(np.maximum(qx, qz), 0) - .01
    return smin(cran, jaw, .02)


def r_tee_skull(P):
    return np.maximum(_skull_shape(P), P[:, 1] + .02)


def r_tee_eyes(P):
    c = ANCHORS["skull"]
    dx, dz = P[:, 0] - c[0], P[:, 2] - c[1]
    e = np.hypot(np.abs(dx) - .023, dz - .012) - .0165                                # round eye sockets
    n = (np.hypot(dx / .0075, (dz + .02) / .011) - 1) * .0075
    return np.maximum(np.minimum(e, n), P[:, 1] + .02)


def _path_u(P, path):
    path = np.array(path, float)
    L = np.linalg.norm(np.diff(path, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(L)])
    best = np.full(len(P), 1e9)
    u = np.zeros(len(P))
    for i in range(len(path) - 1):
        d, t = seg_dist(P, path[i], path[i + 1])
        uu = (cum[i] + t * L[i]) / cum[-1]
        upd = d < best
        best = np.where(upd, d, best)
        u = np.where(upd, uu, u)
    return u


def _tail_regions(shell_name, path):
    def mid(P):
        return .35 - _ss(.2, .6, _path_u(P, path)) * .7

    def spots(P):
        u = _path_u(P, path)
        return np.maximum(_spots(P, 8, .42, _seed("tail")), np.maximum((.12 - u) * .6, (u - .62) * .6))        # u is the path fraction; the path is about 0.6 m

    def tip(P):
        return .5 - _ss(.6, .74, _path_u(P, path) + .05 * vnoise(P, 60, _seed("tip")))

    return [("fur2", shell_name, mid, 0, R["tail"]), ("spots", shell_name, spots, 0, R["tail"]), ("muzzle", shell_name, tip, 0, R["tail"])]


def configure(seat=DEFAULT_SEAT):
    """Sets the `tail_kart` path from the kart seat and the paint regions (`REGIONS`) that depend on it."""
    global TAIL_KART, REGIONS
    TAIL_KART = shapes.kart_tail_path(seat, TAIL_KART_SEAT)
    REGIONS = [
        ("fur2", "head", r_head_dorsal, 0, R["head"]), ("spots", "head", r_head_spots, 0, R["head"]), ("muzzle", "head", r_head_muzzle, 0, R["muzzle"]),
        ("muzzle", "head", r_head_ear_tip, 0, R["muzzle"]), ("muzzle", "head", r_head_ear_in, 0, R["muzzle"]), ("nose", "head", r_head_nose, 0, R["muzzle"]),
        ("nose_hi", "head", r_head_nose_hi, 0, R["muzzle"]),
        ("mouth", "head", r_head_lip, 0, R["mouth"]),
        ("fur2", "hands", r_hands_back, 0, R["hands"]),
        ("skull", "tee", r_tee_skull, 0, R["under"]), ("boot", "tee", r_tee_eyes, 0, R["under"]),
    ] + _tail_regions("tail", TAIL_PATH) + _tail_regions("tail_kart", TAIL_KART)


# --------------------------------------------------------------------------- shells
def _shell(name, field, box_, h, sym, swatch, region, rule, target, node="body", kit=0, tags=(), sculpt=None, neck_r=None, over=2.5, beautify=False, protect_extra=None):
    sh = dict(name=name, node=node, field=field, mesh=None, sym=sym, swatch=swatch, kit=kit, region=region, rule=rule, bones=None, tags=set(tags),
                target_tris=target, voxel=h, protect=node == "body", box=box_, sculpt=sculpt, over=over, beautify=beautify)
    if neck_r:
        sh["neck_r"] = neck_r
    if protect_extra:
        sh["protect_extra"] = protect_extra
    return sh


def shells(rig):
    return shapes.spr_tail(_shells(rig), TAIL_BONES)


def _shells(rig):
    """The Riot shells, from the spike PIECES table (box, voxel, sym) with the spike tri budgets (tee up for the skull print, tails up for the spots)."""
    kp = TAIL_KART
    lo = np.min(kp, 0) - .15
    hi = np.max(kp, 0) + .15
    return [
        _shell("jacket", jacket_field(), ((-.8, -.3, .9), (.8, .36, 1.66)), .0062, True, "jacket", R["top"], "body", 2400, kit=1, tags=("garment",)),
        _shell("tee", tee_field(), ((-.3, -.3, .95), (.3, .12, 1.6)), .0062, True, "tee", R["under"], "body", 700, kit=2, tags=("garment",), protect_extra=SKULL_PROTECT),
        _shell("head", head_field(), ((-.28, -.34, 1.46), (.28, .26, 2.14)), .0042, True, "fur", R["head"], "head", 6400, tags=("head",), sculpt=sculpt_head, neck_r=NECK_R, over=None, beautify=True),
        _shell("hands", hands_field(), ((-1.0, -.06, 1.32), (1.0, .17, 1.52)), .004, True, "fur", R["hands"], "hands", 900),
        _shell("pelvis", pelvis_field(), ((-.25, -.2, .8), (.25, .28, 1.12)), .0062, True, "jeans", R["legs"], "legs", 200, tags=("legs",)),
        _shell("jeans", jeans_field(rig), ((.0, -.2, .15), (.3, .26, 1.12)), .0058, "mesh", "jeans", R["legs"], "legs", 1400, tags=("legs",)),
        _shell("boots", boots_field(), ((.0, -.3, 0), (.2, .22, .32)), .005, "mesh", "boot", R["shoes"], "legs", 650, tags=("legs", "feet")),
        _shell("sole", sole_field(), ((.0, -.3, -.01), (.2, .22, .06)), .004, "mesh", "sole", R["sole"], "legs", 300, tags=("legs", "feet")),
        _shell("cuffs", cuff_field(), ((-.8, -.2, 1.3), (.8, .3, 1.58)), .0046, True, "trim", R["trim"], "body", 300, kit=2, tags=("garment",)),
        _shell("collar", collar_field(), ((-.22, -.22, 1.44), (.22, .22, 1.66)), .0046, True, "trim", R["trim"], "body", 450, kit=2, tags=("garment",)),
        _shell("hair", mane_field(), ((-.08, -.14, 1.6), (.08, .24, 2.17)), .0035, False, "mane", R["hair"], "head", 450, tags=("head",), neck_r=.27, over=None),      # the mane stops at the collar top (Task 16b)
        _shell("tail", shapes.tail_field([V3(*p) for p in TAIL_PATH], TAIL_R), ((-.2, -.05, .5), (.2, .75, 1.1)), .0055, False, "fur", R["tail"], "hips", 420,
               node="tail"),
        _shell("tail_kart", shapes.tail_field(kp, TAIL_KART_R), (tuple(lo), tuple(hi)), .0055, False, "fur", R["tail"], "hips", 260, node="tail_kart"),
    ]


# --------------------------------------------------------------------------- details (spike details.run_details, moved behind ANCHORS)
_FIELDS = {}


def _fields():
    if not _FIELDS:
        _FIELDS.update(Jn=jacket_field_outer(I_J), Jl=jacket_field_outer(I_J + .0125), Tn=tee_field(), col=collar_field(), H=head_field())
    return _FIELDS


def d_studs():
    f = _fields()
    Jn, Jl = f["Jn"], f["Jl"]
    out = []
    k = 0
    lap = [(.205, 1.455), (.19, 1.395), (.172, 1.335), (.155, 1.27), (.13, 1.2), (.105, 1.13)]
    panel = [(.215, 1.185), (.255, 1.185), (.215, 1.145), (.255, 1.145), (.215, 1.105), (.255, 1.105), (.18, 1.215)]
    for sg in (1, -1):                                              # alternating silver / red pyramids on the lapels
        for (x, z) in lap:
            p, n = D.march(Jl, (sg * x, -.5, z), (0, 1, 0), .8)
            if p is None:
                continue
            out.append(D.detail("stud", D.cone(p - n * .003, n, .021, .0145, 4), "stud" if k % 2 else "metal", 0, R["accent"] if k % 2 else R["metal"]))
            k += 1
    for (x, z) in panel:                                            # lower chest panel (the wearer's right only, as the spike)
        p, n = D.march(Jn, (-x, -.5, z), (0, 1, 0), .8)
        if p is not None:
            out.append(D.detail("stud", D.cone(p - n * .003, n, .021, .0145, 4), "stud" if k % 2 else "metal", 0, R["accent"] if k % 2 else R["metal"]))
            k += 1
    for (x, z) in [(.19, 1.12), (.225, 1.12), (.19, 1.08), (.225, 1.08)]:
        p, n = D.march(Jn, (x, -.5, z), (0, 1, 0), .8)
        if p is not None:
            out.append(D.detail("stud", D.cone(p - n * .003, n, .02, .0135, 4), "metal", 0, R["metal"]))
    return out


def d_spikes():
    Jn = _fields()["Jn"]
    out = []
    for sg in (1, -1):
        for x, L, r in ((.20, .085, .0175), (.265, .07, .0155), (.33, .055, .0135)):          # shoulder spikes
            p, n = D.march(Jn, (sg * x, .065, 1.9), (0, 0, -1), .6)
            if p is None:
                continue
            d = n + np.array([sg * .45, 0, 0])
            out.append(D.detail("spike", D.cone(p - n * .006, d, L, r, 5), "metal", 0, R["metal"]))
        for x in (.38, .45):                                                                   # upper-arm spikes
            p, n = D.march(Jn, (sg * x, .07, 1.7), (0, 0, -1), .6)
            if p is not None:
                out.append(D.detail("spike", D.cone(p - n * .004, n, .04, .0125, 4), "metal", 0, R["metal"]))
    return out


def d_collar_spikes():
    col = _fields()["col"]
    out = []
    for a in np.radians(np.linspace(-130, 130, 9)):
        d = np.array([np.sin(a), np.cos(a), 0.0])
        o = np.array([0, .01, 1.56]) + d * .3
        p, n = D.march(col, o, -d, .3)
        if p is not None:
            out.append(D.detail("cspike", D.cone(p - n * .003, n + np.array([0, 0, .5]), .03, .0095, 4), "metal", 0, R["metal"]))
    return out


def d_chains():
    f = _fields()
    X, Z, ofs = [-.12, -.11, -.075, -.03, .03, .075, .11, .12], [1.57, 1.42, 1.3, 1.22, 1.22, 1.3, 1.42, 1.57], .018
    pts = []
    for x, z in zip(X, Z):
        p, n = D.march(f["Jl"] if abs(x) > .09 else f["Tn"], (x, -.5, z), (0, 1, 0), .8)
        if p is None:
            p = np.array([x, -.2, z])
            n = np.array([0, -1., 0])
        pts.append(p + n * ofs)
    pts = np.array(pts)
    t = np.linspace(0, 1, len(pts))
    tt = np.linspace(0, 1, 70)
    dense = np.stack([np.polyval(np.polyfit(t, pts[:, c], 5), tt) for c in range(3)], 1)
    return [D.detail("chain", D.tube(dense, .0058, 4, link=.2, period=.028), "metal", 0, R["metal"])]


def d_trim():
    Jn = _fields()["Jn"]
    out = []
    for sg in (1, -1):
        out.append(D.detail("lapel", shapes.lapel_mesh(Jn, sg, LAPEL), "trim", 0, R["trim"], orient=False))
    out.append(D.detail("hem", shapes.hem_mesh(Jn), "trim", 0, R["trim"], orient=False))
    return out


def d_shades():
    H = _fields()["H"]
    z0 = ANCHORS["shades_z"]
    out = []
    yf = 0.0
    for sg in (1, -1):
        p, n = D.march(H, (sg * .07, -.5, z0), (0, 1, 0), .8)
        if p is None:
            print("WARNING: shades: no head surface at x = %.2f, skipped" % (sg * .07))
            continue
        yf = p[1]
        fc = V3(sg * .07, yf - .006, z0)
        out.append(D.detail("frame", D.boxm(fc, (.053, .009, .04)), "shades", 0, R["accent"], ("head",)))
        out.append(D.detail("lens", D.boxm(fc + V3(0, -.004, 0), (.043, .0085, .031)), "lens", 0, R["eyes"], ("head",)))
        out.append(D.detail("arm", D.tube([V3(sg * .118, yf + .012, z0 + .002), V3(sg * .16, yf + .09, z0 + .004), V3(sg * .175, .06, z0 + .008)], .0058, 5),
                            "shades", 0, R["accent"], ("head",)))
    if out:
        out.append(D.detail("bridge", D.boxm(V3(0, yf - .01, z0 + .008), (.02, .008, .007)), "shades", 0, R["accent"], ("head",)))
    return out


def d_teeth():
    """The two small upper canines of a closed smirk. Each grows from the upper lip at the seam, hangs over the lower lip, and is pushed outward from the surface in
    3 mm steps until no vertex below the seam is inside the head field: fully outside, never in the jaw."""
    H = _fields()["H"]
    zs = ANCHORS["lip"][2]
    out = []
    for sg in (1, -1):                                         # the head field is the +x half (the grid mirrors it): build the +x fang, mirror the mesh
        x = .05
        p, n = D.march(H, (x, -.5, zs + .012), (0, 1, 0), .8)          # the upper lip surface at the fang base, just above the seam
        if p is None:
            print("WARNING: fang: no head surface at x = %.2f, skipped" % x)
            continue
        h = np.array([n[0], n[1], 0.0])
        h /= max(np.linalg.norm(h), 1e-9)
        for step in range(12):
            base = p + h * (-.002 + .003 * step)                  # starts a little inside the lip, then steps outward
            base[2] = zs + .012
            V, T = D.cone(base, (h[0] * .12, h[1] * .12, -1.0), .024, .0125, 5)
            below = V[V[:, 2] < zs - .004]
            if not len(below) or H.eval_points(below).min() > .0005:
                break
        if sg < 0:
            V, T = V * np.array([-1.0, 1.0, 1.0]), T[:, ::-1]
        out.append(D.detail("fangU", (V, T), "teeth", 0, R["teeth"], ("head",)))
    return out


def d_rings():
    H = _fields()["H"]
    A = ANCHORS
    Rm = rot(0, A["ear_tilt"], 0)
    out = []
    for ang in (55, 22):
        a = np.radians(ang)
        c = V3(*A["ear"])
        d = Rm @ V3(np.sin(a), 0, np.cos(a))
        p, n = D.march(H, c + d * .2, -d, .25)
        if p is None:
            continue
        tang = np.cross(d, V3(0, 1, 0))
        out.append(D.detail("ring", D.torus_m(p - d * .002, tang, .0125, .0033, 14, 5), "metal", 0, R["metal"], ("head",)))
    return out


DETAILS = [d_studs, d_spikes, d_collar_spikes, d_chains, d_trim, d_shades, d_teeth, d_rings]

configure()
