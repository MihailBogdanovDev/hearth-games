"""Dart, the poison-dart frog (docs/32 §6, brief `hearth-art/characters/cast6_brief.md`): the recipe, third of the six. Numpy only.

A squat orange frog: a wide flat head with no neck (the head blends `DEF-spine.003` -> `DEF-head`), two huge glossy black eye domes on top with yellow rims, a very wide thin
mouth over a cream throat, huge hands with long fingers and round bulb tips (`shapes.bulb_fingers`, on the finger bones), an oversized teal hoodie (hood up behind the head,
drawstrings, two cream sleeve stripes), very baggy charcoal shorts with a keychain on the hip, tall white socks and black-and-white checkerboard slip-ons on cream soles.
No tail (`TAIL = False`: no `tail` / `tail_kart` nodes). The head and the hood are decimated straight from the 4.2 mm surface (a voxel remesh destroys a face), as Riot's.

SQUASH: the skin carries the `Rig` scale (1.12, 0.8, 1.12) (docs/32 §2), so the file's vertices are the model PRE-COMPENSATED for it: every field is authored in FINAL
space (what the player sees, 1.48 m tall) through `shapes.squashed(SQUASH)` and every paint field reads `P * SQUASH`; only bone-derived points convert (rig point * SQUASH).
`ANCHORS` says which of its numbers are final space and which model space (the ones `verify.py` reads: `crotch_z`, `protect`).

Simplified against the brief (the references are inspiration, triangles and read distance win): no pocket, no ribbed cuffs or hem on the hoodie; the eyes are domes painted
black with one glint (no lids); the nostrils are not modelled; the blotches are flat paint, no skin texture; the socks have no ribbing and the shoes no laces or toe caps
(slip-ons); the checkerboard is coarse (3 columns around, one square per 7.5 cm) because every square edge costs triangles.

World space (model): z up, the character faces -y, +x = its left (rig T-pose, arms along +-x). Kit (Ruling 6): 1 = the hoodie (body, sleeves, hood), 2 = the sleeve stripes.
"""
import numpy as np

from crew import details as D
from crew import shapes
from crew.palette import REGION as R
from crew.palette import seed_for
from crew.sdfkit import Field, _hash, box, cap, ell, fbm, plane, rot, worley  # noqa: F401

ID = "dart"
SQUASH = (1.12, 0.8, 1.12)
TAIL = False
SQ = np.array([SQUASH[0], SQUASH[2], SQUASH[1]], float)   # SQUASH is the glTF (y up) Rig scale; the model space here is Blender z up: (x, y, z) = (1.12, 1.12, 0.8)
FF = shapes.squashed(SQ)                      # a Field authored in final space
V3 = lambda *a: np.array(a, float)
HOOD, SOCK, STRING = 17, 18, 19              # regions added to the cast table (17..31 are free)
STRING_R = 0.011                              # drawstring radius (model space, tube)
I_H = 0.034                                   # hoodie offset from the body (oversized)

ANCHORS = dict(
    # ---- model space (read by verify.py / build.py)
    crotch_z=0.75,                                                      # top of the crotch slot (verify: legs_apart below crotch - 2 cm)
    # ---- final space (what the player sees)
    cranium=(0.0, 0.02, 1.295), cranium_r=(0.32, 0.235, 0.105),
    jowl=(0.0, -0.035, 1.245), jowl_r=(0.28, 0.215, 0.07),
    base=(0.0, 0.05, 1.20), base_r=(0.22, 0.18, 0.05),
    eye=(0.15, -0.085, 1.385), eye_r=0.108,                              # the +x eye dome (mirrored by the grid)
    head_floor=1.19,                                                    # the head ends in a flat cap here (inside the hoodie): a closed surface
    mouth_z=1.245, mouth_lift=0.040, mouth_half=0.0045, mouth_x=0.275,   # the mouth line: z = mouth_z + lift (x / .25)^2, half width, ends at +-mouth_x
    hem_z=0.66, hem_shorts_z=0.33, sock_top=0.45,
    hood_z=(1.18, 1.43),
    )
LEG = dict(x=0.115, r_top=0.150, r_hem=0.160, gap=0.04, k=0.03, top=0.86, crotch=0.60)     # final space (crotch = ANCHORS crotch_z * 0.8)
BX = 0.100                                    # shoe centre x (final) = the foot bone x 0.089 * 1.12
NECK_R = 0.18                                 # model-space radius of the neck cylinder (spine.003 -> head): covers the head base inside the hoodie
KNEE_Z = 0.5318                               # the rig's knee height (DEF-shin z), model space
ANCHORS["protect"] = [(ANCHORS["eye"][0] / SQ[0], ANCHORS["eye"][1] / SQ[1], ANCHORS["eye"][2] / SQ[2], 0.06),
                      (-ANCHORS["eye"][0] / SQ[0], ANCHORS["eye"][1] / SQ[1], ANCHORS["eye"][2] / SQ[2], 0.06)]
for _sx in (1, -1):                           # shoulders and elbows (final space / SQ), the knee surface (model space)
    ANCHORS["protect"] += [(_sx * .265 / SQ[0], .07 / SQ[1], 1.15 / SQ[2], .08), (_sx * .52 / SQ[0], .078 / SQ[1], 1.152 / SQ[2], .08)]
    ANCHORS["protect"] += [(_sx * 0.089, -0.14, KNEE_Z), (_sx * 0.089, 0.14, KNEE_Z), (_sx * 0.22, 0.0, KNEE_Z), (_sx * 0.03, 0.0, KNEE_Z)]

DEFAULT_SEAT = (0.0, 0.32, 0.35)              # unused (no kart tail): build.py passes the seat to configure()
TAIL_KART = None
REGIONS = []                                  # set by configure()
CHAINS = []                                   # no SPR_ chains
BUDGET = dict(body=19400)                     # post-paint count (actual 19,203 + 1 %; the cap is 20,000): a guard, not a wish; no tail nodes
# The head shell reaches down to z 1.19 final = 1.4875 model, below DEF-head z + 0.011 (the default jaw floor): the head sits on the shoulders, no neck. Its base is inside the
# hoodie; the neck cylinder (radius NECK_R around spine.003 -> head) takes the blend there.
VERIFY = dict(neck="DEF-spine.003", neck_r=NECK_R, jaw_dz=-0.09)

TIPS = []                                     # the bulb centres of the +x hand (final space), set by hands_field()
RUNS = []                                     # the digit runs (bone, last tail, bulb centre, shaft radius, bulb radius) of the +x hand, final space, set by hands_field()


def _f(P):
    """Model-space points -> final space (what the paint fields measure)."""
    return np.asarray(P, float) * SQ


def _m(*p):
    """A final-space point -> model space (where details are placed and the fields are marched)."""
    return np.array(p, float) / SQ


def _ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _seed(*k):
    return seed_for(ID, *k) % 997 + 1


# --------------------------------------------------------------------------- fields (final space; +x side mirrored by the grid)
def torso(F, i, k=0.05):
    """The squat round body, a heavy belly under wide shoulders (the head sits right on it)."""
    F.add(ell((0, .06, .78), (.27 + i, .22 + i, .13 + i)), k)              # hips / rump
    F.add(ell((0, -.01, .90), (.30 + i, .25 + i, .16 + i)), k)             # belly
    F.add(ell((0, 0, 1.02), (.29 + i, .22 + i, .13 + i)), k)               # chest
    F.add(ell((0, .03, 1.09), (.30 + i, .18 + i, .085 + i)), k)            # shoulder girdle (low: the collar sits under the mouth line)
    F.add(ell((0, .07, 1.15), (.20 + i, .12 + i, .06 + i)), k)             # trap / hump behind the head


def arms(F, i, k=0.05):
    F.add(ell((.265, .073, 1.15), (.095 + i, .095 + i, .095 + i)), k)      # deltoid
    F.add(cap((.24, .075, 1.152), (.52, .078, 1.152), .105 + i, .10 + i), k)
    F.add(ell((.52, .078, 1.152), (.10 + i, .10 + i, .10 + i)), k)         # elbow bunch
    F.add(cap((.52, .078, 1.152), (.84, .073, 1.152), .10 + i, .092 + i), k)   # baggy forearm


def hoodie_field():
    F = FF()
    torso(F, I_H)
    arms(F, .03)
    F.cut(plane((0, 0, -1), -ANCHORS["hem_z"]), .008)                      # hem
    F.cut(plane((1, 0, 0), .845), .004)                                    # sleeve end
    F.sub(cap((0, .012, 1.10), (0, 0, 1.6), .15), .012)                    # neck hole (the head sits in it)
    return F


def hood_field():
    """The hood up behind the head: a thick crescent that opens to the front (y < .02 is cut away), bunched wide behind the head."""
    F = FF()
    F.add(ell((0, .11, 1.28), (.31, .22, .19)), .04)
    F.sub(ell((0, -.02, 1.30), (.285, .215, .17)), .006)
    F.cut(plane((0, -1, 0), -.02), .006)                                   # keep y > .02
    F.cut(plane((0, 0, -1), -ANCHORS["hood_z"][0]), .006)
    F.cut(plane((0, 0, 1), ANCHORS["hood_z"][1]), .006)
    return F


def head_field():
    A = ANCHORS
    F = FF()
    F.add(ell(A["cranium"], A["cranium_r"]), .04)                          # wide flat cranium
    F.add(ell(A["jowl"], A["jowl_r"]), .04)                                # the wide mouth zone, a little forward
    F.add(ell(A["base"], A["base_r"]), .04)                                # the base that sits in the hoodie
    F.add(ell(A["eye"], (A["eye_r"],) * 3), .025)                          # the huge eye domes
    F.cut(plane((0, 0, -1), -A["head_floor"]), .006)
    return F


def hands_field(rig):
    """Huge hands: a big flat palm, then long fingers with bulb tips on the finger bones (`shapes.bulb_fingers`), a fat thumb."""
    global TIPS, RUNS
    F = FF()
    F.add(cap((.80, .074, 1.152), (.90, .076, 1.152), .068, .078), .02)    # wrist
    F.add(ell((.945, .078, 1.150), (.125, .135, .050)), .02)               # palm
    F.add(ell((.885, .060, 1.140), (.100, .105, .050)), .02)               # heel / thenar
    chains = []
    for fg in ("index", "middle", "ring", "pinky"):
        pts = [rig.head("DEF-f_%s.0%d.L" % (fg, n)) * SQ for n in (1, 2, 3)] + [rig.tail("DEF-f_%s.03.L" % fg) * SQ]
        chains.append(pts)
    fan = [V3(0, y, 0) for y in (-.085, -.026, .030, .085)]
    tips, segs = shapes.bulb_fingers(F, chains, fan, .025, .020, .040, .055, k=.01)
    names = ["DEF-f_%s.03.L" % fg for fg in ("index", "middle", "ring", "pinky")]
    th = [rig.head("DEF-thumb.0%d.L" % n) * SQ for n in (1, 2, 3)] + [rig.tail("DEF-thumb.03.L") * SQ]
    t2, s2 = shapes.bulb_fingers(F, [th], [V3(-.03, -.02, 0)], .033, .025, .040, .045, k=.012)
    tips += t2
    TIPS = tips
    RUNS = [(nm,) + sg for nm, sg in zip(names + ["DEF-thumb.03.L"], segs + s2)]
    return F


def pelvis_field():
    F = FF()
    F.add(ell((0, .07, .80), (.27, .20, .14)), .03)                        # crosses the midline; the legs run into it above the crotch
    F.cut(plane((0, 0, 1), .92), .01)
    return F


def shorts_field():
    """One very baggy leg (the +x one; the mesh is mirrored): a wide tube to a hem at 37 cm, a slot from the crotch down."""
    L = LEG
    F = FF()
    F.add(cap((L["x"], .03, .84), (L["x"], .0, ANCHORS["hem_shorts_z"] + .03), L["r_top"], L["r_hem"]), L["k"])
    F.sub(box((L["gap"] / 2 - .4, .03, L["crotch"] - .5), (.4, .4, .5), rnd=.006), .018)
    F.cut(plane((0, 0, -1), -ANCHORS["hem_shorts_z"]), .004)
    F.cut(plane((0, 0, 1), L["top"]), .01)
    F.cut(plane((-1, 0, 0), -.006), .004)                                  # never reach the midline
    return F


def sock_field():
    """The tall sock (+x leg): a slim leg from inside the shorts to inside the shoe."""
    x = LEG["x"]
    F = FF()
    F.add(cap((x, .012, ANCHORS["sock_top"]), (x, .04, .08), .058, .050), .03)
    F.add(ell((x, .03, .22), (.060, .058, .09)), .03)                       # calf
    F.cut(plane((0, 0, -1), -.07), .004)
    F.cut(plane((0, 0, 1), ANCHORS["sock_top"]), .004)
    F.cut(plane((-1, 0, 0), -.006), .004)
    return F


def _shoe_infl(e):
    ex = min(e, .004)
    F = FF()
    k = .03
    F.add(ell((BX, -.115, .05), (.074 + ex, .092 + e, .056 + e)), k)       # toe box
    F.add(ell((BX, -.02, .058), (.076 + ex, .115 + e, .066 + e)), k)       # vamp
    F.add(ell((BX, .06, .066), (.070 + ex, .074 + e, .070 + e)), k)        # heel
    return F


def shoes_field():
    """Slip-ons: the shoe plus a low shaft (the sock passes through the flat top)."""
    F = _shoe_infl(0)
    F.add(cap((BX, .04, .06), (BX, .036, .14), .060, .058), .03)
    F.cut(plane((0, 0, -1), -.012), .006)
    F.cut(plane((0, 0, 1), .14), .006)
    return F


def sole_field():
    F = _shoe_infl(.011)
    F.cut(plane((0, 0, 1), .045), .008)
    F.cut(plane((0, 0, -1), 0.0), .003)
    return F


# --------------------------------------------------------------------------- paint fields (signed metric distances in final space; negative = painted)
def _abs_x(P):
    Q = P.copy()
    Q[:, 0] = np.abs(Q[:, 0])
    return Q


def _mouth_z(x):
    A = ANCHORS
    return A["mouth_z"] + A["mouth_lift"] * (np.abs(x) / .25) ** 2


def _d_eye(P):
    """Distance from the +x or -x eye centre (final space)."""
    return np.linalg.norm(_abs_x(P) - V3(*ANCHORS["eye"]), axis=1)


def _gated_blobs(Q, freq, seed, keep, rad=(.25, .25)):
    """Round blobs as a metric signed distance (m, negative inside): one disc per cell of a 1/freq m lattice that wins its draw, and only where `keep(p, r)` passes for the
    centre p and radius r of the disc. A cell that fails a gate is dropped whole (a gate applied to the painted points instead would clip discs into slivers)."""
    q = Q * freq
    i = np.floor(q).astype(np.int64)
    best = np.full(len(Q), 9.0)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                cx, cy, cz = i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz
                p = np.stack([cx + _hash(cx, cy, cz, seed + 11), cy + _hash(cx, cy, cz, seed + 23), cz + _hash(cx, cy, cz, seed + 37)], 1) / freq
                val = _hash(cx, cy, cz, seed + 51)
                r = (rad[0] + rad[1] * val) / freq
                ok = (val > .35) & keep(p, r)
                best = np.where(ok, np.minimum(best, np.linalg.norm(Q - p, axis=1) - r), best)
    return best


def r_head_blotch(P):
    """Black blotches (2-4 cm radius) on the top and cheeks of the head. The rim, eye, throat and mouth regions paint over them afterwards, so only the centre is gated
    (never inside an eye, above the mouth line, in front of the face, under the hood or past the cheeks): a disc is dropped whole, never clipped to a sliver."""
    def keep(p, r):
        pa = p.copy()
        pa[:, 0] = np.abs(pa[:, 0])
        return ((np.linalg.norm(pa - V3(*ANCHORS["eye"]), axis=1) > .075) & (p[:, 2] > _mouth_z(p[:, 0]) + .02) & (p[:, 1] > -.24) & (p[:, 1] < .12) & (np.abs(p[:, 0]) < ANCHORS["mouth_x"] + .01))
    return _gated_blobs(_f(P), 12, _seed("head"), keep, rad=(.28, .30))


def r_head_rim(P):
    """The yellow eye rim: a disc round each eye (3-D distance on the head surface), under the black dome."""
    return _d_eye(_f(P)) - .130


def r_head_eye(P):
    return _d_eye(_f(P)) - ANCHORS["eye_r"] * 1.04


def r_head_glint(P):
    """Two cream highlights on the upper front of each dome (a big one and a small one), so the domes read as wet eyes, not lenses."""
    Q = _abs_x(_f(P))
    A = ANCHORS
    d = np.full(len(Q), 9.0)
    for n, r in ((V3(.30, -.55, .78), .028), (V3(-.35, -.62, .45), .014)):
        n = n / np.linalg.norm(n)
        d = np.minimum(d, np.linalg.norm(Q - (V3(*A["eye"]) + n * A["eye_r"]), axis=1) - r)
    return d


def r_head_throat(P):
    """The cream throat: front half of the head, under the mouth line."""
    Q = _f(P)
    return np.maximum(np.maximum(Q[:, 2] - (_mouth_z(Q[:, 0]) - .003), Q[:, 1] - (-.01)), np.abs(Q[:, 0]) - ANCHORS["mouth_x"] - .03)


def r_head_mouth(P):
    """The very wide thin mouth: a dark line along z = mouth_z + lift (x / .25)^2, over the front of the face, 9 mm wide."""
    Q = _f(P)
    A = ANCHORS
    return np.maximum(np.maximum(np.abs(Q[:, 2] - _mouth_z(Q[:, 0])) - A["mouth_half"], Q[:, 1] - (-.01)), np.abs(Q[:, 0]) - A["mouth_x"])


def r_hands_blotch(P):
    """Black blotches on the back of the hands (top side), palms and bulbs left alone."""
    Q = _f(P)
    F1, val = worley(Q, 22, _seed("hand"))
    r = .50 * _ss(.3, .75, val) * (.55 + .45 * val)
    blobs = (F1 - r) / 22
    return np.maximum(np.maximum(blobs, 1.145 - Q[:, 2]), np.maximum(.86 - np.abs(Q[:, 0]), np.abs(Q[:, 0]) - 1.10))


def r_hands_tips(P):
    """The bulb tips: yellow spheres on the finger ends."""
    assert TIPS, "r_hands_tips: hands_field(rig) must run first (shells() does)"
    Q = _abs_x(_f(P))
    d = np.full(len(Q), 9.0)
    for c in TIPS:
        d = np.minimum(d, np.linalg.norm(Q - c, axis=1) - .042)
    return d


def r_stripes(P):
    """Two cream stripes round each sleeve, 2 cm wide."""
    Q = _f(P)
    ax = np.abs(Q[:, 0])
    return np.minimum(np.abs(ax - .575) - .014, np.abs(ax - .655) - .014)


CHECK = dict(cell=.045, arc_r=.068, toe_y=-.17)


def r_checker(P):
    """The checkerboard of the slip-ons in METRIC cells of 4.5 cm: along the shoe by arc length round it (top and sides, radius .068), and planar (x, z) cells on the toe
    face (y < -.17), where an angle would have a pole. Both pieces are zero on the line y = toe_y (the cell edge), so the pattern is continuous there."""
    Q = _f(P)
    C = CHECK
    ax = np.abs(Q[:, 0]) - BX
    arc = np.arctan2(Q[:, 2] - .045, ax) * C["arc_r"]
    side = shapes.checker(Q[:, 1] - C["toe_y"], arc, C["cell"], C["cell"])
    toe = shapes.checker(ax, Q[:, 2], C["cell"], C["cell"])
    toe = np.sign(toe) * np.minimum(np.abs(toe), np.abs(Q[:, 1] - C["toe_y"]))
    return np.where(Q[:, 1] < C["toe_y"], toe, side)


def configure(seat=DEFAULT_SEAT):
    """Paint regions (`REGIONS`); `seat` is unused (no kart tail)."""
    global REGIONS
    REGIONS = [
        ("blotch", "head", r_head_blotch, 0, R["head"]),
        ("throat", "head", r_head_throat, 0, R["muzzle"]),
        ("accent", "head", r_head_rim, 0, R["accent"]), ("eye", "head", r_head_eye, 0, R["eyes"]), ("throat", "head", r_head_glint, 0, R["eyes"]),
        ("mouth", "head", r_head_mouth, 0, R["mouth"]),
        ("blotch", "hands", r_hands_blotch, 0, R["hands"]), ("accent", "hands", r_hands_tips, 0, R["hands"]),
        ("stripe", "hoodie", r_stripes, 2, R["trim"]),
        ("check1", "shoes", r_checker, 0, R["shoes"]),
    ]


# --------------------------------------------------------------------------- shells
def _shell(name, field, box_, h, sym, swatch, region, rule, target, node="body", kit=0, tags=(), neck=None, neck_r=None, over=2.5, beautify=False, island=1.0, unfold=False):
    lo, hi = (np.array(v, float) / SQ for v in box_)                     # the box is authored in final space
    sh = dict(name=name, node=node, field=field, mesh=None, sym=sym, swatch=swatch, kit=kit, region=region, rule=rule, bones=None, tags=set(tags),
              target_tris=target, voxel=h, protect=node == "body", box=(tuple(lo), tuple(hi)), sculpt=None, over=over, beautify=beautify, island=island, unfold=unfold)
    if neck:
        sh["neck"] = neck
    if neck_r:
        sh["neck_r"] = neck_r
    return sh


def _hands_shell(rig):
    """The hands; the bulb runs go to the weights in MODEL space (both hands: the mirrored half is the same up to the sign of x, the weight rule picks the bone by side)."""
    sh = _shell("hands", hands_field(rig), ((-1.30, -.22, .94), (1.30, .32, 1.27)), .0040, True, "skin", R["hands"], "hands", 2400)
    sh["bulbs"] = [(nm, a / SQ, c / SQ, ra, rb) for nm, a, c, ra, rb in RUNS]
    sh["bulbs"] += [(nm.replace(".L", ".R"), a * [-1, 1, 1] / SQ, c * [-1, 1, 1] / SQ, ra, rb) for nm, a, c, ra, rb in RUNS]
    return sh


def shells(rig):
    """The Dart shells; targets are the pre-paint counts (the paint cuts add 30-60 % on the head and the shoes)."""
    return [
        _shell("hoodie", hoodie_field(), ((-.95, -.42, .60), (.95, .42, 1.32)), .0062, True, "hoodie", R["under"], "body", 3100, kit=1, tags=("garment",)),
        _shell("hood", hood_field(), ((-.42, -.06, 1.10), (.42, .44, 1.50)), .0050, True, "hoodie", HOOD, "body", 1100, kit=1, tags=("garment",)),
        _shell("head", head_field(), ((-.42, -.34, 1.15), (.42, .34, 1.52)), .0042, True, "skin", R["head"], "head", 4200, tags=("head",), neck="DEF-spine.003", neck_r=NECK_R,
               over=None, beautify=True, island=4.0 / 1.5, unfold=True),
        _hands_shell(rig),
        _shell("pelvis", pelvis_field(), ((-.42, -.30, .55), (.42, .40, 1.00)), .0062, True, "shorts", R["legs"], "legs", 250, tags=("legs",)),
        _shell("shorts", shorts_field(), ((.0, -.30, .30), (.40, .30, .95)), .0062, "mesh", "shorts", R["legs"], "legs", 1500, tags=("legs",)),
        _shell("sock", sock_field(), ((.0, -.14, .04), (.24, .17, .52)), .0045, "mesh", "sock", SOCK, "legs", 500, tags=("legs",)),
        _shell("shoes", shoes_field(), ((.0, -.34, -.02), (.25, .26, .20)), .005, "mesh", "check2", R["shoes"], "legs", 700, tags=("legs", "feet")),
        _shell("sole", sole_field(), ((.0, -.34, -.02), (.25, .26, .08)), .004, "mesh", "sole", R["sole"], "legs", 300, tags=("legs", "feet")),
    ]


# --------------------------------------------------------------------------- details (placed on the surface by marching the fields; WARNING on every fallback)
_FIELDS = {}


def _fields():
    if not _FIELDS:
        _FIELDS.update(Hn=hoodie_field(), S=shorts_field())
    return _FIELDS


def d_strings():
    """Two drawstrings hanging from the hoodie neckline down the chest, with cream tips; each point sits on the surface (marched), pushed out 4 mm + the cord radius (11 mm cords, 6 sides, cream tips 4.5 cm long)."""
    Hn = _fields()["Hn"]
    out = []
    for sg in (1, -1):
        pts = []
        for x, z in ((.085, 1.17), (.087, 1.08), (.089, .99), (.091, .90), (.092, .84)):
            p, n = D.march(Hn, _m(sg * x, -.6, z), (0, 1, 0), 1.0)
            if p is None:
                print("WARNING: drawstring: no hoodie surface at x %.3f z %.2f, fallback point" % (sg * x, z))
                p, n = _m(sg * x, -.3, z), V3(0, -1, 0)
            pts.append(p + n * (.004 + STRING_R))
        out.append(D.detail("string", D.tube(pts, STRING_R, 6, link=0.0, period=.07), "string", 0, STRING, ("flex",), orient=False))
        out.append(D.detail("tip", D.cone(pts[-1] + V3(0, 0, .006), (0, 0, -1), .045, .017, 4), "string", 0, STRING, ("flex",)))
    return out


def d_keychain():
    """A keychain on the +x hip, under the hoodie hem: a ring, a short chain hanging down the shorts and a key fob. Everything is marched onto the shorts surface."""
    S = _fields()["S"]
    out = []
    pts = []
    for z in (.615, .585, .555, .525):
        p, n = D.march(S, _m(.60, .02, z), (-1, 0, 0), 1.0)
        if p is None:
            print("WARNING: keychain: no shorts surface at z %.3f, fallback point" % z)
            p, n = _m(.28, .02, z), V3(1, 0, 0)
        pts.append(p + n * .006)
    ring = D.torus_m(pts[0] + V3(.002, 0, 0), (1, 0, 0), .016, .0035, 10, 4)
    out.append(D.detail("ring", ring, "metal", 0, R["metal"]))
    out.append(D.detail("chain", D.tube(pts, .0045, 4, link=.25, period=.02), "metal", 0, R["metal"], orient=False))
    c = pts[-1] + V3(.002, 0, -.020)
    out.append(D.detail("fob", D.boxm(c, (.003, .014, .020)), "metal", 0, R["metal"]))
    return out


DETAILS = [d_strings, d_keychain]

configure()
