"""Snaps, the crocodile (docs/32 §6, brief `hearth-art/characters/cast6_brief.md`): the recipe, second of the six. Numpy only.

A pear: narrow shoulders, a heavy belly and wide hips, a long flat two-jaw snout (both jaws bone `DEF-head`, `shapes.snout`) with a row of small teeth hanging over the
lip and one gold tooth, a red cap worn tilted, tortoise-shell sunglasses low on the snout, a red hoodie with a thick hood behind the neck and drawstrings, an open
varsity jacket, a silver chain and pendant, baggy knee shorts with bare scaly shins (a skin shin shell), red high-tops on white soles and a thick tail with a row of
scutes (`details.scutes`). The head and the cap are decimated straight from the 4.2 mm surface (a voxel remesh destroys a face), as Riot's.

Simplified against the brief (the references are inspiration, triangles and read distance win): the eyes are painted amber bumps with a painted slit, the scales are
dark blotches (no scale geometry on the body), the jacket has no rib collar or buttons, the hoodie has no pocket, the shin scales are blotches.

World space: z up, the character faces -y, +x = its left (rig T-pose, arms along +-x). Kit (Ruling 6): 1 = varsity jacket body and sleeves, 2 = the shoulder panels
(cuffs and hem stay the palette red).
"""
import numpy as np

from crew import details as D
from crew import shapes
from crew.palette import REGION as R
from crew.palette import seed_for
from crew.sdfkit import Field, box, cap, ell, fbm, plane, poly_prism, rot, worley  # noqa: F401

ID = "snaps"
SQUASH = None
TAIL = True
I_H = 0.008                                   # hoodie offset from the body
I_J = 0.036                                   # jacket offset (baggy varsity)
V3 = lambda *a: np.array(a, float)
HOOD, PANEL, SCUTE = 17, 18, 19               # regions added to the cast table (17..31 are free)

ANCHORS = dict(
    crotch_z=0.80,                                                      # top of the crotch slot (verify: legs_apart below crotch - 2 cm)
    cranium=(0.0, 0.045, 1.78), cranium_r=(0.17, 0.17, 0.125),
    eye=(0.14, -0.05, 1.775), eye_r=0.040,
    snout_root=(0.0, -0.08, 1.74), snout_tip=(0.0, -0.46, 1.725),
    throat=(0.0, -0.03, 1.655), throat_r=(0.105, 0.115, 0.05),
    snout_up=(0.03, 0.11, 0.062), snout_lo=(-0.04, 0.088, 0.047), snout_flat=(0.72, 0.52), snout_k=0.015, snout_teeth=7,   # shapes.snout: jaw axes dz, radii root/tip, z scale, blend, teeth per side
    jaw_floor_z=1.60,
    cap_z=1.84,                                                        # the cap rim plane through x = 0, y = 0
    gold_tooth=3,                                                       # index of the gold tooth in the +x row
    hem_z=0.99, hoodie_hem_z=0.93,
)
LEG = dict(x=0.095, thigh=0.135, flare=0.145, gap=0.03, k=0.03, hem=0.45, crotch=ANCHORS["crotch_z"], top=1.0)
BX = 0.102                                    # shoe centre x
KNEE_Z = 0.5318                               # the rig's knee height (DEF-shin z)
NECK_R = 0.14                                 # neck cylinder radius; weights.NAPE adds 4 cm behind the neck for the nape bulge
# kept denser by the decimate, beside the rig's joints: rows (x, y, z[, radius])
ANCHORS["protect"] = [(0.0, -0.46, 1.74, 0.06), (0.125, -0.05, 1.835, 0.05), (-0.125, -0.05, 1.835, 0.05)]
for _sx in (1, -1):                           # the knee surface
    ANCHORS["protect"] += [(_sx * LEG["x"], -0.12, KNEE_Z), (_sx * LEG["x"], 0.12, KNEE_Z), (_sx * 0.22, 0.0, KNEE_Z), (_sx * 0.03, 0.0, KNEE_Z)]

TAIL_PATH = [(0, .10, .95), (0, .27, .93), (0, .46, .84), (0, .64, .69), (0, .76, .52)]
TAIL_R = [.10, .15, .13, .095, .04]
TAIL_KART_SEAT = [(0, .38, .52), (0, .44, .6), (0, .5, .68), (0, .535, .75), (0, .565, .83)]
KS = 1.6 / 1.8
TAIL_KART_R = [r / KS * .9 for r in (.09, .12, .11, .085, .04)]
DEFAULT_SEAT = (0.0, 0.32, 0.35)
TAIL_KART = None                              # set by configure()
REGIONS = []                                  # set by configure()
TAIL_N = 6                                    # SPR_tail_1..N spring bones along the tail (Ruling 11)
CHAINS = [("SPR_tail", "DEF-hips", shapes.resample(TAIL_PATH, TAIL_N))]
TAIL_BONES = ["SPR_tail_%d" % i for i in range(1, TAIL_N + 1)]
BUDGET = dict(body=18500, tail=900, tail_kart=600)      # post-paint counts; the sum is the 20,000 cap
# Neck cylinder radius .14 for a .12-.125 neck field: weights.neck_membership fades over the inner 2 cm, so the neck surface keeps about 0.75 neck weight; the throat
# front (y -.145) and the jaws (above the column top, DEF-head z + .051) stay outside it and so 100 % DEF-head. (Same reasoning as Riot .13 for a .115 neck.)
VERIFY = dict(neck_r=NECK_R)

SNOUT = None                                  # the shapes.snout anchors, set by head_field()


# --------------------------------------------------------------------------- fields (+x side mirrored by the grid)
def torso(F, i, k=0.05):
    """The pear: wide hips and a heavy belly under narrow shoulders."""
    F.add(ell((0, .065, .985), (.255 + i, .205 + i, .17 + i)), k)          # hips / rump
    F.add(ell((0, -.02, 1.10), (.265 + i, .235 + i, .20 + i)), k)          # belly
    F.add(ell((0, .0, 1.27), (.225 + i, .185 + i, .16 + i)), k)
    F.add(ell((0, .0, 1.38), (.235 + i, .17 + i, .14 + i)), k)             # chest
    F.add(ell((0, .03, 1.45), (.255 + i, .15 + i, .095 + i)), k)           # shoulder girdle
    F.add(ell((0, .07, 1.52), (.17 + i, .11 + i, .08 + i)), k)             # trap / hump behind the neck


def arms(F, i, k=0.05):
    ia = min(i, .03)
    F.add(ell((.262, .062, 1.445), (.112 + ia, .112 + ia, .112 + ia)), k)  # deltoid
    F.add(cap((.22, .065, 1.44), (.466, .07, 1.441), .088 + ia, .075 + ia), k)
    F.add(ell((.34, .075, 1.452), (.092 + ia, .085 + ia, .08 + ia)), k)    # bicep
    F.add(ell((.47, .085, 1.44), (.058 + ia, .058 + ia, .058 + ia)), k)    # elbow
    F.add(cap((.466, .07, 1.441), (.745, .065, 1.441), .074 + ia, .056 + ia), k)
    F.add(ell((.56, .07, 1.45), (.082 + ia, .066 + ia, .066 + ia)), k)     # forearm belly


OPEN_V = [(-.12, 1.62), (.12, 1.62), (.08, .95), (-.08, .95)]


def jacket_field(i=I_J):
    F = Field()
    torso(F, i)
    arms(F, i)
    F.cut(plane((0, 0, -1), -ANCHORS["hem_z"]), .008)                      # hem
    F.cut(plane((1, 0, 0), .742), .004)                                    # sleeve end
    F.sub(cap((0, .012, 1.36), (0, 0, 1.95), .15), .012)                   # neck hole (the hood rises through it)
    F.sub(poly_prism(OPEN_V, y0=-1, y1=-.02), .006)                        # open front
    return F


def hoodie_field():
    F = Field()
    torso(F, I_H)
    F.cut(plane((0, 0, -1), -ANCHORS["hoodie_hem_z"]), .006)
    F.cut(plane((1, 0, 0), .12), .004)                                     # no sleeves, and no shoulder past the open front: the jacket's shoulder follows the arm, a wider hoodie poked through it in the seated pose (Task 16b)
    F.cut(plane((0, 0, 1), 1.53), .006)                                    # a low neckline: the hood carries the neck
    F.sub(cap((0, .012, 1.36), (0, 0, 1.95), .135), .012)
    return F


def hood_field():
    """A thick hood behind the neck: a ring around the neck, bunched at the back, open at the front."""
    F = Field()
    F.add(cap((0, .03, 1.47), (0, .02, 1.60), .155, .185, sc=(1, .9, 1)), .02)
    F.add(ell((0, .115, 1.56), (.13, .085, .11)), .04)
    F.sub(cap((0, .015, 1.40), (0, 0, 1.75), .132, .142), .006)
    F.cut(plane((0, 0, -1), -1.50), .006)
    F.cut(plane((0, 0, 1), 1.66), .004)
    F.cut(plane((0, -.55, 1.0), 1.566 / np.hypot(.55, 1.0)), .01)                  # a cowl: low (z 1.50) at the front, full height at the back
    return F


def head_field():
    global SNOUT
    A = ANCHORS
    F = Field()
    F.add(cap((0, .02, 1.43), (0, 0.0, 1.70), .12, .125), 0)                                        # neck
    F.add(ell((0, .05, 1.62), (.115, .11, .10)), .05)                                                # nape base
    F.add(ell(A["cranium"], A["cranium_r"]), .035)                                                   # cranium
    SNOUT = shapes.snout(F, A["snout_root"], A["snout_tip"], A["snout_up"], A["snout_lo"], A["snout_flat"], A["snout_k"], A["snout_teeth"])                                         # the long two-jaw snout
    F.add(ell(A["throat"], A["throat_r"]), .05)                                                      # throat / under-jaw
    F.add(ell(A["eye"], (A["eye_r"],) * 3), .02)                                                     # eyes on the head ridge
    tip = A["snout_tip"]
    F.add(ell((0, tip[1] + .018, tip[2] + .06), (.052, .036, .03)), .02)                             # the nose bulb
    F.sub(ell((.02, tip[1] - .014, tip[2] + .068), (.007, .012, .006)), .004)                        # nostrils
    F.cut(plane((0, 0, -1), -1.50), .006)                                                            # the neck ends in a flat cap at 1.50 (inside the hood): a closed surface
    return F


def cap_field():
    """The red cap: the cranium grown 1.4 cm, cut by a plane that is high at the front and tilted to one side, plus a flat brim."""
    A = ANCHORS
    F = Field()
    c, r = V3(*A["cranium"]), V3(*A["cranium_r"])
    F.add(ell(c, r + .014), .01)
    nrm = V3(.12, .05, -1.0)
    d0 = float(nrm @ V3(0, 0, A["cap_z"])) / np.linalg.norm(nrm)
    F.cut(plane(nrm, d0), .006)                                                                      # keep above the tilted plane
    F.add(cap((.0, -.115, 1.865), (.035, -.2, 1.83), .115, .1, sc=(1, 1, .2)), .012)              # the brim, tipped to the wearer's left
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
    F.add(ell((0, .07, .945), (.24, .18, .135)), .03)                       # crosses the midline; the legs run into it above the crotch
    F.cut(plane((0, 0, 1), 1.04), .01)
    return F


def shorts_field():
    """One baggy knee-length leg (the +x one; the mesh is mirrored): a wide tube to a hollow hem at 45 cm, with a slot from the crotch down."""
    L = LEG
    F = Field()
    x = L["x"]
    F.add(cap((x, .02, .99), (x, .0, L["hem"] + .05), L["thigh"], L["flare"] - .005), L["k"])
    F.sub(box((L["gap"] / 2 - .4, .03, L["crotch"] - .5), (.4, .4, .5), rnd=.006), .018)
    F.cut(plane((0, 0, -1), -L["hem"]), .004)                                     # hem
    F.cut(plane((0, 0, 1), L["top"]), .01)
    F.cut(plane((-1, 0, 0), -.006), .004)                                         # never reach the midline
    return F


def shin_field():
    """The bare shin (+x leg): a capsule from inside the shorts to inside the high-top."""
    x = LEG["x"]
    F = Field()
    F.add(cap((x, .012, .60), (x, .035, .20), .074, .062), .03)
    F.add(ell((x, .04, .40), (.076, .072, .10)), .03)                         # calf
    F.cut(plane((0, 0, -1), -.22), .004)
    F.cut(plane((0, 0, 1), .58), .004)
    F.cut(plane((-1, 0, 0), -.006), .004)
    return F


def _shoe_infl(e):
    ex = min(e, .004)
    F = Field()
    k = .03
    F.add(ell((BX, -.05, .075), (.074 + ex, .125 + e, .07 + e)), k)
    F.add(ell((BX, -.12, .062), (.07 + ex, .058 + e, .056 + e)), k)
    F.add(ell((BX, .07, .09), (.074 + ex, .078 + e, .09 + e)), k)
    return F


def shoes_field():
    """High-tops: the shoe plus a shaft to 27 cm (the shin passes through the flat top)."""
    F = _shoe_infl(0)
    k = .03
    F.add(cap((BX, .04, .06), (BX, .036, .27), .076, .076), k)
    F.add(ell((BX, .035, .12), (.076, .108, .10)), k)
    F.cut(plane((0, 0, -1), -.012), .006)
    F.cut(plane((0, 0, 1), .27), .006)
    return F


def sole_field():
    F = _shoe_infl(.011)
    F.cut(plane((0, 0, 1), .045), .008)
    F.cut(plane((0, 0, -1), 0.0), .003)
    return F


def cuff_field():
    F = Field()
    F.add(cap((.655, .065, 1.441), (.752, .065, 1.441), .104), .004)
    F.cut(plane((1, 0, 0), .752), .004)
    F.cut(plane((-1, 0, 0), -.668), .004)
    F.sub(cap((.6, .065, 1.441), (.8, .065, 1.441), .073), .003)
    return F


# --------------------------------------------------------------------------- paint fields (signed metric distances; negative = painted)
def _ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _seed(*k):
    return seed_for(ID, *k) % 997 + 1


def _abs_x(P):
    Q = P.copy()
    Q[:, 0] = np.abs(Q[:, 0])
    return Q


def _seam(y):
    return SNOUT["seam"](y) if SNOUT else 1.73


def _blobs(P, freq, thr, seed):
    """Round blobs as a metric signed distance (m, negative inside): one disc per Worley cell that wins its draw."""
    F1, val = worley(P, freq, seed)
    r = thr * _ss(.3, .75, val) * (.55 + .45 * val)
    return (F1 - r) / freq


def r_head_dorsal(P):
    """The darker back: above the lip seam plus a hand's width, smooth in z, no hard switch."""
    d = _ss(0.0, .07, P[:, 2] - _seam(P[:, 1]) - .01 + .012 * fbm(P, 8, 2, _seed("dorsal")))
    return .5 - d


def r_head_belly(P):
    """The cream lower jaw and throat: below the seam, in front of the nape, above the neck cap."""
    y, z = P[:, 1], P[:, 2]
    return np.maximum(np.maximum(z - (_seam(y) - .004), y - .02), 1.50 - z)


def r_head_lip(P):
    """The lip line: a 1.4 cm band along the seam from the snout tip back to the cheek (metric)."""
    y, z = P[:, 1], P[:, 2]
    return np.maximum(np.abs(z - _seam(y)) - .007, np.maximum(y - .0, -.48 - y))


def r_head_eye(P):
    A = ANCHORS
    return ell(A["eye"], (A["eye_r"] * 1.1,) * 3)[0](_abs_x(P))


def r_head_slit(P):
    """The vertical pupil: a thin ellipsoid across the eye bump, long along z (the eye looks out, forward and up)."""
    A = ANCHORS
    c = V3(*A["eye"])
    f = V3(.55, -.7, .45)
    f /= np.linalg.norm(f)
    t = np.cross(V3(0, 0, 1), f)
    t /= np.linalg.norm(t)
    u = np.cross(f, t)
    Rm = np.stack([t, f, u], 1)                                    # local axes as columns: t = across the slit, f = out of the eye, u = up the slit
    return ell(c + f * .004, (.016, .05, .04), Rm)[0](_abs_x(P))


def r_head_lid(P):
    """The dark upper lid: the top 35 % of the eye disc (survives at distance where the slit does not)."""
    A = ANCHORS
    d = ell(A["eye"], (A["eye_r"] * 1.1,) * 3)[0](_abs_x(P))
    return np.maximum(d, A["eye"][2] + .3 * A["eye_r"] - P[:, 2])


def r_head_nostril(P):
    A = ANCHORS
    tip = A["snout_tip"]
    return ell((.02, tip[1] - .004, tip[2] + .066), (.016, .02, .013))[0](_abs_x(P))


def r_hands_back(P):
    return .895 - np.abs(P[:, 0])


def r_shin_scales(P):
    """Dark scale blotches, only on the visible shin (between the shoe top and the shorts hem)."""
    return np.maximum(_blobs(P, 15, .34, _seed("shin")), np.maximum(.30 - P[:, 2], P[:, 2] - .45))


def r_panel(P):
    """The shoulder panels: the shoulder cap and upper arm, both sides (a yoke from the neck line out to the biceps)."""
    ax = np.abs(P[:, 0])
    return np.maximum(np.maximum(.20 - ax, ax - .42), 1.30 - P[:, 2])


def _path_arrays(path, rad):
    p = np.array(path, float)
    return p[:, 1], p[:, 2], np.array(rad, float)


def _tail_regions(shell_name, path, rad):
    py, pz, pr = _path_arrays(path, rad)

    def _c(P):
        y = P[:, 1]
        return np.interp(y, py, pz), np.interp(y, py, pr)

    def under(P):
        zc, r = _c(P)
        return P[:, 2] - (zc - .38 * r)

    def top(P):
        zc, r = _c(P)
        return (zc + .5 * r) - P[:, 2]

    return [("belly", shell_name, under, 0, R["tail"]), ("skin2", shell_name, top, 0, R["tail"])]


def configure(seat=DEFAULT_SEAT):
    """Sets the `tail_kart` path from the kart seat and the paint regions (`REGIONS`) that depend on it."""
    global TAIL_KART, REGIONS
    TAIL_KART = shapes.kart_tail_path(seat, TAIL_KART_SEAT)
    head_field()                                                    # sets SNOUT for the seam height in the paint fields
    REGIONS = [
        ("skin2", "head", r_head_dorsal, 0, R["head"]), ("belly", "head", r_head_belly, 0, R["muzzle"]), ("skin3", "head", r_head_lip, 0, R["mouth"]),
        ("eye", "head", r_head_eye, 0, R["eyes"]), ("slit", "head", r_head_slit, 0, R["eyes"]), ("skin3", "head", r_head_lid, 0, R["eyes"]), ("skin3", "head", r_head_nostril, 0, R["mouth"]),
        ("skin2", "hands", r_hands_back, 0, R["hands"]),
        ("skin2", "shin", r_shin_scales, 0, R["skin"]),
        ("panels", "jacket", r_panel, 2, PANEL),
    ] + _tail_regions("tail", TAIL_PATH, TAIL_R) + _tail_regions("tail_kart", TAIL_KART, TAIL_KART_R)


# --------------------------------------------------------------------------- shells
def _shell(name, field, box_, h, sym, swatch, region, rule, target, node="body", kit=0, tags=(), neck_r=None, over=2.5, beautify=False):
    sh = dict(name=name, node=node, field=field, mesh=None, sym=sym, swatch=swatch, kit=kit, region=region, rule=rule, bones=None, tags=set(tags),
              target_tris=target, voxel=h, protect=node == "body", box=box_, sculpt=None, over=over, beautify=beautify)
    if neck_r:
        sh["neck_r"] = neck_r
    return sh


def _mesh_shell(name, mesh, node, swatch, region):
    return dict(name=name, node=node, field=None, mesh=mesh, sym=False, swatch=swatch, kit=0, region=region, rule="hips", bones=None, tags=set(),
                target_tris=None, voxel=None, protect=False)


def _scute_row(F, path, rad, n, L0, L1, r0, r1):
    """Scutes along the top of a tail field: origins above the path, marched straight down. The first and last tenth of the path stay bare."""
    p = np.array(path, float)
    seg = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    s = np.linspace(.08, .92, n) * seg[-1]
    pts = np.stack([np.interp(s, seg, p[:, c]) for c in range(3)], 1)
    t = np.linspace(0, 1, n)
    return D.scutes(F, pts + V3(0, 0, .35), (0, 0, -1), .7, L0 + (L1 - L0) * t, r0 + (r1 - r0) * t, 4, lean=.4)


def shells(rig):
    return shapes.spr_tail(_shells(rig), TAIL_BONES)


def _shells(rig):
    """The Snaps shells; targets are the pre-paint counts (the paint cuts add about 10-15 %)."""
    kp = TAIL_KART
    lo = np.min(kp, 0) - .15
    hi = np.max(kp, 0) + .15
    tail_f = shapes.tail_field([V3(*p) for p in TAIL_PATH], TAIL_R)
    kart_f = shapes.tail_field(kp, TAIL_KART_R)
    return [
        _shell("hoodie", hoodie_field(), ((-.34, -.34, .88), (.34, .34, 1.58)), .0062, True, "hoodie", R["under"], "body", 1100, tags=("garment",)),
        _shell("hood", hood_field(), ((-.24, -.24, 1.44), (.24, .3, 1.68)), .0046, True, "hoodie", HOOD, "body", 650, tags=("garment",)),
        _shell("jacket", jacket_field(), ((-.8, -.38, .95), (.8, .38, 1.66)), .0062, True, "jacket", R["top"], "body", 2500, kit=1, tags=("garment",)),
        _shell("head", head_field(), ((-.28, -.56, 1.46), (.28, .26, 2.0)), .0042, True, "skin", R["head"], "head", 4700, tags=("head",), neck_r=NECK_R, over=None, beautify=True),
        _shell("cap", cap_field(), ((-.26, -.36, 1.74), (.26, .24, 2.06)), .0048, False, "cap", R["accent"], "head", 700, tags=("head",), over=None),
        _shell("hands", hands_field(), ((-1.0, -.06, 1.32), (1.0, .17, 1.52)), .004, True, "skin", R["hands"], "hands", 800),
        _shell("pelvis", pelvis_field(), ((-.3, -.2, .78), (.3, .3, 1.1)), .0062, True, "shorts", R["legs"], "legs", 250, tags=("legs",)),
        _shell("shorts", shorts_field(), ((.0, -.25, .38), (.34, .26, 1.06)), .0062, "mesh", "shorts", R["legs"], "legs", 1300, tags=("legs",)),
        _shell("shin", shin_field(), ((.0, -.12, .15), (.2, .16, .62)), .0045, "mesh", "skin", R["skin"], "legs", 620, tags=("legs",)),
        _shell("shoes", shoes_field(), ((.0, -.3, 0), (.2, .22, .3)), .005, "mesh", "shoe", R["shoes"], "legs", 650, tags=("legs", "feet")),
        _shell("sole", sole_field(), ((.0, -.3, -.01), (.2, .22, .06)), .004, "mesh", "sole", R["sole"], "legs", 300, tags=("legs", "feet")),
        _shell("cuffs", cuff_field(), ((-.8, -.2, 1.3), (.8, .3, 1.58)), .0046, True, "cuffs", R["trim"], "body", 300, tags=("garment",)),
        _shell("tail", tail_f, ((-.22, -.05, .38), (.22, .9, 1.14)), .0055, False, "skin", R["tail"], "hips", 450, node="tail"),
        _mesh_shell("tail_scutes", _scute_row(tail_f, TAIL_PATH, TAIL_R, 13, .055, .02, .026, .012), "tail", "skin3", SCUTE),
        _shell("tail_kart", kart_f, (tuple(lo), tuple(hi)), .0055, False, "skin", R["tail"], "hips", 300, node="tail_kart"),
        _mesh_shell("kart_scutes", _scute_row(kart_f, kp, TAIL_KART_R, 8, .05, .02, .024, .012), "tail_kart", "skin3", SCUTE),
    ]


# --------------------------------------------------------------------------- details
_FIELDS = {}


def _fields():
    if not _FIELDS:
        _FIELDS.update(Jn=jacket_field(), Hn=hoodie_field(), H=head_field(), Hd=hood_field())
    return _FIELDS


def _mirror(V, T):
    return V * np.array([-1.0, 1.0, 1.0]), T[:, ::-1]


def _obox(c, n, hx, hy, hz):
    """A box centred at `c` whose local z is the surface normal `n` and x the world x projected on the surface; half sizes (hx, hy, hz). -> (V, T)."""
    n = np.asarray(n, float) / np.linalg.norm(n)
    tx = V3(1, 0, 0) - n * n[0]
    tx /= np.linalg.norm(tx)
    ty = np.cross(n, tx)
    V, T = D.boxm((0, 0, 0), (hx, hy, hz))
    return np.asarray(c, float) + V[:, 0:1] * tx + V[:, 1:2] * ty + V[:, 2:3] * n, T


def d_teeth():
    """The tooth row: small three-sided teeth hang from the upper lip along the +x seam (mirrored), one gold. Each grows from the lip and is pushed out in 3 mm steps
    until no vertex below the seam is inside the head field: fully outside, never in the jaw."""
    H = _fields()["H"]
    out = []
    gold = ANCHORS["gold_tooth"]
    for i, (o, d, zs) in enumerate(SNOUT["teeth"]):
        p, n = D.march(H, o, d, .8)
        if p is None:
            print("WARNING: tooth %d: no head surface, skipped" % i)
            continue
        h = np.array([n[0], n[1], 0.0])
        h /= max(np.linalg.norm(h), 1e-9)
        cleared = False
        for step in range(12):
            base = p + h * (-.002 + .003 * step)
            base[2] = zs + .012
            V, T = D.cone(base, (h[0] * .14, h[1] * .14, -1.0), .04, .012, 3)
            below = V[V[:, 2] < zs - .004]
            if not len(below) or H.eval_points(below).min() > .0005:
                cleared = True
                break
        if not cleared:
            print("WARNING: tooth %d: still inside the jaw after 12 pushes, kept" % i)
        sw = "gold" if i == gold else "teeth"
        out.append(D.detail("tooth", (V, T), sw, 0, R["teeth"], ("head",)))
        Vm, Tm = _mirror(V, T)
        out.append(D.detail("tooth", (Vm, Tm), "teeth", 0, R["teeth"], ("head",)))
    return out


def _prism(c, nu, rx, ry, th, n=12):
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


def d_shades():
    """Tortoise-shell sunglasses low on the snout: two 12-gon frame plates and dark lenses lying back on the snout (normal (0, -.6, .8): they face forward and up, so a
    profile shows the lens, never an edge), an arched bridge at lens height and arms back along the snout side to just in front of the eye."""
    H = _fields()["H"]
    out = []
    ys, x0 = -.30, .05
    p, n = D.march(H, (x0, ys, 2.2), (0, 0, -1), .8)
    if p is None:
        print("WARNING: shades: no snout surface at x %.2f y %.2f, skipped" % (x0, ys))
        return out
    nu = V3(0, -.6, .8)
    nu /= np.linalg.norm(nu)
    c = V3(x0, ys, p[2] + .018)
    fr = _prism(c - nu * .004, nu, .046, .036, .010)
    ln = _prism(c + nu * .004, nu, .040, .030, .008)
    a0, a1 = V3(.09, ys, c[2]), V3(.12, -.10, 1.765)
    arm = D.tube([a0 + (a1 - a0) * t for t in np.linspace(0, 1, 5)], .006, 4, period=.08)
    for V, T, sw, rg in ((*fr, "frame", R["accent"]), (*ln, "lens", R["eyes"]), (*arm, "frame", R["accent"])):
        out.append(D.detail("shade", (V, T), sw, 0, rg, ("head",)))
        Vm, Tm = _mirror(V, T)
        out.append(D.detail("shade", (Vm, Tm), sw, 0, rg, ("head",)))
    bridge = D.tube([V3(-.012, ys, c[2]), V3(0, ys - .004, c[2] + .008), V3(.012, ys, c[2])], .005, 4, period=.02)
    out.append(D.detail("bridge", bridge, "frame", 0, R["accent"], ("head",)))
    return out


def d_strings():
    """Two hoodie drawstrings hanging from the neckline, ending in white tips."""
    Hn = _fields()["Hn"]
    out = []
    for sg in (1, -1):
        pts = []
        for x, z in ((.06, 1.50), (.064, 1.42), (.07, 1.34), (.074, 1.27)):
            p, n = D.march(Hn, (sg * x, -.5, z), (0, 1, 0), .8)
            if p is None:
                print("WARNING: drawstring: no hoodie surface at x %.3f z %.2f, fallback point" % (sg * x, z))
                p, n = V3(sg * x, -.2, z), V3(0, -1, 0)
            pts.append(p + n * .012)
        out.append(D.detail("string", D.tube(pts, .0065, 4, link=0.0, period=.07), "string", 0, R["under"], orient=False))
        out.append(D.detail("tip", D.cone(pts[-1] + V3(0, 0, .004), (0, 0, -1), .028, .0105, 4), "string", 0, R["under"]))
    return out


def d_chain():
    """The silver chain: down the hoodie front, round the neck over the hood (side, back, side) and back to the start, and its pendant."""
    f = _fields()

    def hit(F, o, d, what):
        p, n = D.march(F, o, d, 1.2)
        if p is None:
            print("WARNING: chain: no surface for %s at %s" % (what, np.round(o, 3).tolist()))
        return p, n

    X, Z, ofs = [-.115, -.105, -.075, -.035, 0.0, .035, .075, .105, .115], [1.50, 1.43, 1.35, 1.285, 1.265, 1.285, 1.35, 1.43, 1.50], .02
    front = []
    for x, z in zip(X, Z):
        p, n = hit(f["Hn"], (x, -.5, z), (0, 1, 0), "front")
        front.append(p + n * ofs if p is not None else V3(x, -.2, z))
    ring = []
    for o, d, what in (((.6, .0, 1.50), (-1, 0, 0), "right side"), ((0, .6, 1.52), (0, -1, 0), "back"), ((-.6, .0, 1.50), (1, 0, 0), "left side")):
        p, n = hit(f["Hd"], o, d, what)
        if p is not None:
            ring.append(p + n * ofs)
    pts = np.array(front + ring + [front[0]])
    s_ = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    dense = np.stack([np.interp(np.linspace(0, s_[-1], int(s_[-1] / .02)), s_, pts[:, c]) for c in range(3)], 1)
    for _ in range(2):
        dense[1:-1] = .25 * dense[:-2] + .5 * dense[1:-1] + .25 * dense[2:]
    out = [D.detail("chain", D.tube(dense, .0065, 4, link=.2, period=.05), "metal", 0, R["metal"])]
    c = front[len(front) // 2] + V3(0, -.012, -.03)                          # the pendant: a small bipyramid below the chain
    for d in ((0, 0, 1), (0, 0, -1)):
        out.append(D.detail("pendant", D.cone(c, d, .034, .021, 4), "metal", 0, R["metal"]))
    return out


def d_hem():
    """The red ribbed hem band of the jacket."""
    Jn = _fields()["Jn"]
    z = ANCHORS["hem_z"]
    return [D.detail("hem", shapes.hem_mesh(Jn, zs=(z + .003, z + .027, z + .06), offs=(.004, .0095, .0035), center=(0, .02)), "cuffs", 0, R["trim"], orient=False)]


DETAILS = [d_teeth, d_shades, d_strings, d_chain, d_hem]

configure()
