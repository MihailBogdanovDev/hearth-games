"""Ringo, the monkey (docs/32 §6, brief `hearth-art/characters/cast6_brief.md`): the recipe, fourth of the six. Numpy only.

A lanky loud monkey: dark brown fur, a tan bare face with a red-orange brow mask, wild cream hair in spikes, big round ears with a gold stud, red aviator shades (rounded teardrop
lenses, a double bridge and real arms), one white earbud wire (ear to collar, rigid `DEF-head` above the collar), an oversized hot-red satin bomber (open V front, ribbed collar,
cuffs and hem), a white tee with a gold blob print, a chunky gold rope chain, gold bangles, gold rings on the fingers (rigid accessories, one per finger on different segments),
baggy grey shorts with an amber side stripe, open-toe sneakers with the big toes out and a long tail with a curled tip (the curl is authored in `TAIL_PATH`).

Long arms are faked around the fixed bones: slim sleeves and a rib cuff over the wrist (the cuff reaches past `DEF-hand`), a big palm and long chunky fingers built on the finger bones
(`shapes.bulb_fingers`, ext past the last bone), all weighted to the hand and finger bones; the rest pose and the 53 joints are untouched. Head shells are manifold, decimated straight
from the 4.2 mm surface (no voxel remesh, as Riot's).

Simplified against the brief (the references are inspiration, triangles and read distance win): the eyes are hidden behind the shades (not modelled), no nostrils, the earbud is a
small cone, the sneakers have no laces or tongue, one ring per finger (not several), the tail tip is only a lighter flat fur, the satin has no sheen (flat colour).

World space: z up, the character faces -y, +x = its left (rig T-pose, arms along +-x). Kit (Ruling 6): 1 = the bomber (body and sleeves), 2 = rib cuffs, collar and hem.
"""
import numpy as np

from crew import details as D
from crew import shapes
from crew.palette import REGION as R
from crew.palette import seed_for
from crew.sdfkit import Field, box, cap, ell, plane, poly_prism, rot, seg_dist  # noqa: F401

ID = "ringo"
SQUASH = None
TAIL = True
I_J = 0.042                                   # bomber offset from the body (oversized, satin)
I_HEM = 0.012                                 # ... gathered at the waist (the rib hem)
V3 = lambda *a: np.array(a, float)

ANCHORS = dict(
    crotch_z=0.88,                                                      # top of the crotch slot (verify: legs_apart below crotch - 2 cm)
    cranium=(0.0, 0.035, 1.78), cranium_r=(0.158, 0.16, 0.145),
    face=(0.0, -0.075, 1.742), face_r=(0.125, 0.115, 0.112),
    muzzle=(0.0, -0.15, 1.712), muzzle_r=(0.072, 0.07, 0.058),
    chin=(0.0, -0.105, 1.665), chin_r=(0.075, 0.065, 0.05),
    brow=((0.0, -0.118, 1.82), (0.115, -0.075, 1.825)), brow_r=0.028,
    cheek=(0.082, -0.085, 1.705), cheek_r=(0.04, 0.05, 0.04),
    ear=(0.172, 0.03, 1.775), ear_r=(0.04, 0.072, 0.078), ear_in=(0.19, 0.026, 1.775), ear_in_r=(0.026, 0.048, 0.058),
    eye=(0.068, 1.795),                                                 # shades centre (x, z); the lenses are marched onto the face there
    mouth_z=1.688,                                                      # the mouth line at the middle of the muzzle
    hairline=1.80,                                                      # hairline plane z > hairline - 0.4 y (high on the forehead, low at the nape)
    print_=(0.0, 1.33),                                                 # the tee print centre (x, z)
    stripe_y=0.0, hem_z=0.99, cuff=(0.664, 0.775), collar_z=(1.465, 1.578),
)
LEG = dict(x=0.097, thigh=0.11, flare=0.13, gap=0.03, k=0.03, hem=0.46, crotch=ANCHORS["crotch_z"], top=0.965)
BX = 0.098                                    # sneaker centre x
KNEE_Z = 0.5318                               # the rig's knee height (DEF-shin z)
NECK_R = 0.13                                 # neck cylinder radius (the neck field is .105-.108); weights.NAPE adds 4 cm behind it
# kept denser by the decimate, beside the rig's joints: rows (x, y, z[, radius]); shoulders and elbows keep their density for raised-arm poses
ANCHORS["protect"] = []
for _sx in (1, -1):
    ANCHORS["protect"] += [(_sx * 0.25, 0.07, 1.44, 0.09), (_sx * 0.47, 0.07, 1.44, 0.085), (_sx * 0.168, 0.03, 1.80, 0.05)]
    ANCHORS["protect"] += [(_sx * LEG["x"], -0.085, KNEE_Z - 0.01), (_sx * LEG["x"], 0.085, KNEE_Z), (_sx * 0.2, 0.0, KNEE_Z), (_sx * 0.03, 0.0, KNEE_Z)]

# the tail: long, with the curl at the tip authored here (path in the y-z plane, x = 0); radii thin out toward the tip
TAIL_PATH = [(0, .10, .95), (0, .26, .93), (0, .42, .84), (0, .55, .71), (0, .66, .60), (0, .77, .55), (0, .87, .58), (0, .91, .67), (0, .86, .75), (0, .78, .73)]
TAIL_R = [.052, .056, .054, .05, .046, .042, .038, .034, .03, .026]
TAIL_KART_SEAT = [(0, .38, .52), (0, .44, .60), (0, .50, .70), (0.04, .55, .76), (.08, .60, .82), (.12, .62, .88), (.15, .58, .92), (.17, .52, .90), (.16, .50, .85)]
KS = 1.6 / 1.8
TAIL_KART_R = [r / KS * .9 for r in (.062, .06, .056, .052, .048, .044, .04, .036, .032)]
DEFAULT_SEAT = (0.0, 0.32, 0.35)
TAIL_KART = None                              # set by configure()
REGIONS = []                                  # set by configure()
TAIL_N = 8                                    # SPR_tail_1..N spring bones along the tail (Ruling 11)
CHAINS = [("SPR_tail", "DEF-hips", shapes.resample(TAIL_PATH, TAIL_N))]
TAIL_BONES = ["SPR_tail_%d" % i for i in range(1, TAIL_N + 1)]
BUDGET = dict(body=18600, tail=650, tail_kart=420)       # post-paint counts (Task 16b: 19,444 total, tails 600 / 370); the sum is the 20,000 cap with a margin
VERIFY = dict(neck_r=NECK_R)

GOLD_RING_R = 0.009                          # ring tube radius
# (finger bone name without DEF- and .L, segment 1-2, fraction along it, finger radius there); seven rings on five digits (two each on the index and middle fingers), staggered along the fingers so neighbours do not merge
RING_SPOTS = [("f_index", 1, .5, .023), ("f_index", 2, .5, .022), ("f_middle", 2, .45, .022), ("f_middle", 1, .5, .023), ("f_ring", 1, .6, .023), ("f_pinky", 2, .4, .021), ("thumb", 2, .5, .028)]
RINGS = []                                    # set by hands_field(rig): (segment head, tail, fraction, radius) of the +x hand


def _ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _abs_x(P):
    Q = P.copy()
    Q[:, 0] = np.abs(Q[:, 0])
    return Q


# --------------------------------------------------------------------------- fields (+x side mirrored by the grid)
def torso(F, i, ih=None, k=0.05):
    """Lean body: narrow hips, a modest chest and narrow shoulders. `i` inflates the chest and shoulders, `ih` the waist and hips (the gathered rib hem)."""
    ih = i if ih is None else ih
    F.add(ell((0, .05, .97), (.14 + ih, .11 + ih, .105 + ih)), k)
    F.add(ell((0, .03, 1.09), (.15 + ih, .115 + ih, .12 + ih)), k)
    F.add(ell((0, .0, 1.26), (.19 + i, .14 + i, .14 + i)), k)
    F.add(ell((0, .01, 1.37), (.225 + i, .15 + i, .12 + i)), k)
    F.add(ell((0, .04, 1.44), (.26 + i, .13 + i, .09 + i)), k)              # shoulder girdle
    F.add(ell((0, .075, 1.50), (.13 + i, .10 + i, .075 + i)), k)            # trap / hump behind the neck


def sleeves(F, i, wrist, k=0.05):
    """Long slim arms around the fixed bones (deltoid, upper arm, elbow, forearm); the sleeve is baggy at the biceps and gathers toward the cuff (`wrist` inflation)."""
    F.add(ell((.225, .065, 1.44), (.085 + i, .085 + i, .085 + i)), k)
    F.add(cap((.20, .065, 1.441), (.466, .07, 1.441), .072 + i, .062 + i), k)
    F.add(ell((.34, .075, 1.452), (.082 + i, .078 + i, .074 + i)), k)         # bicep
    F.add(ell((.47, .07, 1.44), (.058 + i, .058 + i, .058 + i)), k)           # elbow
    F.add(cap((.466, .07, 1.441), (.75, .065, 1.441), .062 + i, .050 + wrist), k)
    F.add(ell((.57, .07, 1.447), (.07 + i, .062 + i, .06 + i)), k)            # forearm belly


def bomber_field():
    F = Field()
    torso(F, I_J, I_HEM)
    sleeves(F, I_J, 0.016)
    F.cut(plane((0, 0, -1), -ANCHORS["hem_z"]), .008)                     # hem
    F.cut(plane((1, 0, 0), .742), .004)                                   # sleeve end, inside the cuff
    F.sub(cap((0, .012, 1.36), (0, 0, 1.95), .128), .012)                 # neck hole
    F.sub(poly_prism([(-.115, 1.62), (.115, 1.62), (.07, .96), (-.07, .96)], y0=-1, y1=-.02), .006)   # open V front
    return F


def tee_field():
    F = Field()
    torso(F, .004)
    F.cut(plane((0, 0, -1), -1.0), .004)
    F.cut(plane((0, 0, 1), 1.545), .01)
    F.cut(plane((1, 0, 0), .13), .004)                                    # only as wide as the open V (the tee never shows through the flank)
    F.cut(plane((0, 1, 0), .06), .01)       # front half only
    return F


def collar_field():
    """Standing rib collar ring, open at the front, higher at the back."""
    z0, z1 = ANCHORS["collar_z"]
    F = Field()
    F.add(cap((0, .015, z0), (0, .0, z1), .128, .148, sc=(1, .95, 1)), .01)
    F.sub(cap((0, .015, z0 - .03), (0, .0, z1 + .06), .1, .122, sc=(1, .95, 1)), .006)
    F.add(ell((0, .085, 1.55), (.1, .045, .06)), .02)
    F.cut(plane((0, 0, -1), -z0), .006)
    F.cut(plane((0, 0, 1), z1 + .005), .004)
    F.sub(poly_prism([(-.05, 1.7), (.05, 1.7), (.02, 1.5), (-.02, 1.5)], y0=-1, y1=-.04), .01)
    return F


def cuff_field():
    a, b = ANCHORS["cuff"]
    F = Field()
    F.add(cap((a, .067, 1.441), (b, .067, 1.441), .09), .004)
    F.cut(plane((1, 0, 0), b), .004)
    F.cut(plane((-1, 0, 0), -a), .004)
    F.sub(cap((a - .05, .067, 1.441), (b + .05, .067, 1.441), .059), .003)
    return F


def head_field():
    A = ANCHORS
    F = Field()
    F.add(cap((0, .02, 1.43), (0, 0.0, 1.70), .105, .108), .02)                                   # neck
    F.add(ell((0, .04, 1.60), (.10, .10, .09)), .05)                                            # nape / throat base
    F.add(ell(A["cranium"], A["cranium_r"]), .035)                                              # cranium
    F.add(ell((0, .07, 1.72), (.14, .13, .12)), .05)                                            # fills the back of the skull (no trough behind the ears)
    F.add(ell(A["face"], A["face_r"]), .04)                                                     # the face mass
    F.add(ell(A["muzzle"], A["muzzle_r"]), .035)                                                # small muzzle
    F.add(ell(A["chin"], A["chin_r"]), .035)                                                    # chin
    F.add(ell(A["cheek"], A["cheek_r"]), .04)                                                   # cheek
    F.add(cap(A["brow"][0], A["brow"][1], A["brow_r"]), .03)                                    # brow ridge
    F.add(cap((0, -.118, 1.82), (-.115, -.075, 1.825), A["brow_r"]), .03)
    F.add(ell(A["ear"], A["ear_r"]), .035)                                                      # big round ears
    F.sub(ell(A["ear_in"], A["ear_in_r"]), .012)
    F.cut(plane((0, 0, -1), -1.50), .006)                                                       # the neck ends in a flat cap at 1.50 (inside the collar): a closed surface
    return F


def hair_spikes():
    """Wild cream hair: three rings of spikes on the cranium (crown, mid, low back), swept up and out; deterministic jitter from a seeded rng. -> [(base, dir, length, radius)]."""
    A = ANCHORS
    c, r = V3(*A["cranium"]), V3(*A["cranium_r"]) + .016
    rng = np.random.default_rng(seed_for(ID, "hair"))
    out = []
    # (elevation deg, count, azimuth range deg (0 = +x, 90 = back, -90 = front), length, base radius)
    for phi, n, (a0, a1), L, rad in ((80, 4, (0, 360), .16, .04), (58, 7, (0, 360), .15, .038), (38, 8, (-30, 210), .115, .034)):
        for j in range(n):
            th = np.radians(a0 + (a1 - a0) * (j + .5 + rng.uniform(-.2, .2)) / n)
            ph = np.radians(phi + rng.uniform(-6, 6))
            u = V3(np.cos(ph) * np.cos(th), np.cos(ph) * np.sin(th), np.sin(ph))
            base = c + u * r
            nrm = u / r
            nrm /= np.linalg.norm(nrm)
            d = nrm * .75 + V3(0, .28, 1.0)                                  # up, out and a little back
            d /= np.linalg.norm(d)
            out.append((base - nrm * .008, d, L * rng.uniform(.85, 1.15), rad))
    return out


def hair_field():
    A = ANCHORS
    F = Field()
    F.add(ell(A["cranium"], tuple(v + .016 for v in A["cranium_r"])), .01)                     # the hair cap
    z0 = A["hairline"]
    nrm = V3(0, -.4, -1.0)
    F.cut(plane(nrm, -z0 / np.linalg.norm(nrm)), .006)                                          # keep z > hairline - .4 y
    for b, d, L, r in hair_spikes():
        mid = b + d * L * .5 + V3(0, .28, 1.0) / np.linalg.norm(V3(0, .28, 1.0)) * .25 * L          # the spike bends: it sweeps up and out
        F.add(cap(b, mid, r, r * .62), .012)
        F.add(cap(mid, b + d * L, r * .62, .004), .012)
    return F


def hands_field(rig):
    """Big hands: a wide palm past the cuff, long chunky fingers on the finger bones (`shapes.bulb_fingers`, ext past the last bone, almost no bulb) and a thumb. Also sets `RINGS`
    (the ring spots on the +x hand, from the rig bones) for `d_rings`."""
    global RINGS
    F = Field()
    F.add(cap((.70, .065, 1.441), (.80, .065, 1.441), .05, .056), .02)           # wrist (inside the cuff)
    F.add(ell((.862, .068, 1.437), (.088, .064, .048)), .02)                      # palm
    F.add(ell((.815, .05, 1.432), (.058, .048, .042)), .02)                        # heel / thenar
    chains = []
    for fg in ("index", "middle", "ring", "pinky"):
        chains.append([rig.head("DEF-f_%s.0%d.L" % (fg, n)) for n in (1, 2, 3)] + [rig.tail("DEF-f_%s.03.L" % fg)])
    fan = [V3(0, y, 0) for y in (-.032, -.011, .011, .032)]
    shapes.bulb_fingers(F, chains, fan, .023, .020, .021, .045, k=.008, lead=.3)
    th = [rig.head("DEF-thumb.0%d.L" % n) for n in (1, 2, 3)] + [rig.tail("DEF-thumb.03.L")]
    shapes.bulb_fingers(F, [th], [V3(-.026, -.014, 0)], .031, .024, .025, .04, k=.012, lead=.3)
    RINGS = []
    for fg, n, t, rad in RING_SPOTS:
        nm = "DEF-%s.0%d.L" % (fg, n)
        RINGS.append((rig.head(nm), rig.tail(nm), t, rad))
    return F


def pelvis_field():
    F = Field()
    F.add(ell((0, .04, .995), (.15, .112, .105)), .03)                        # crosses the midline; the legs run into it above the crotch
    F.cut(plane((0, 0, 1), 1.08), .01)
    return F


def shorts_field():
    """One baggy leg (the +x one; the mesh is mirrored): a wide tube to a hem at 46 cm, a slot from the crotch down."""
    L = LEG
    F = Field()
    x = L["x"]
    F.add(cap((x, .02, 1.0), (x, .0, L["hem"] + .05), L["thigh"], L["flare"] - .005), L["k"])
    F.sub(box((L["gap"] / 2 - .4, .03, L["crotch"] - .5), (.4, .4, .5), rnd=.006), .018)
    F.cut(plane((0, 0, -1), -L["hem"]), .004)
    F.cut(plane((0, 0, 1), L["top"]), .01)
    F.cut(plane((-1, 0, 0), -.006), .004)                                    # never reach the midline
    return F


def shin_field():
    """The bare fur shin (+x leg): thin, from inside the shorts to inside the sneaker."""
    x = LEG["x"]
    F = Field()
    F.add(cap((x, .012, .60), (x, .036, .12), .062, .05), .03)
    F.add(ell((x, .04, .40), (.064, .06, .10)), .03)                         # calf
    F.cut(plane((0, 0, -1), -.12), .004)
    F.cut(plane((0, 0, 1), .58), .004)
    F.cut(plane((-1, 0, 0), -.006), .004)
    return F


def _shoe_infl(e):
    ex = min(e, .004)
    F = Field()
    k = .03
    F.add(ell((BX, -.035, .066), (.072 + ex, .098 + e, .062 + e)), k)         # vamp
    F.add(ell((BX, .07, .088), (.072 + ex, .078 + e, .088 + e)), k)           # heel
    return F


def shoes_field():
    """Low-top sneakers with the toe box left open: the vamp is cut flat at y -.118 (the big toes come out there)."""
    F = _shoe_infl(0)
    F.add(cap((BX, .04, .06), (BX, .036, .17), .068, .064), .03)
    F.cut(plane((0, 0, -1), -.012), .006)
    F.cut(plane((0, 0, 1), .17), .006)
    F.cut(plane((0, -1, 0), .118), .006)
    return F


def sole_field():
    F = _shoe_infl(.011)
    F.cut(plane((0, 0, 1), .043), .008)
    F.cut(plane((0, 0, -1), 0.0), .003)
    return F


def toes_field():
    """The toes that stick out of the sneaker: a big toe and two smaller ones (+x foot; the mesh is mirrored)."""
    F = Field()
    F.add(cap((BX - .018, -.10, .062), (BX - .018, -.158, .058), .026, .023), .008)
    F.add(cap((BX + .015, -.10, .056), (BX + .015, -.15, .052), .02, .018), .008)
    F.add(cap((BX + .04, -.10, .052), (BX + .04, -.14, .05), .017, .015), .008)
    return F


# --------------------------------------------------------------------------- paint fields (signed metric distances; negative = painted)
def r_face(P):
    """The tan bare face: the face mass and the muzzle, a metric distance on the head surface."""
    Q = _abs_x(P)
    f = ell((0, -.11, 1.745), (.115, .15, .113))[0](Q)
    m = ell((0, -.15, 1.705), (.085, .095, .075))[0](Q)
    return np.minimum(f, m)


def r_ear_in(P):
    A = ANCHORS
    return ell(A["ear_in"], A["ear_in_r"])[0](_abs_x(P)) - .004


def r_mask(P):
    """The red-orange BROW mask: a pill hugging the brow above and round the lenses (3-D distance to a segment 1.2 cm over the eye centres), clipped under the lens centre line so no red ever sits where a mouth would be."""
    A = ANCHORS
    x, z = A["eye"]
    d, _ = seg_dist(P, (-x, -.17, z + .012), (x, -.17, z + .012))
    return np.maximum(d - .044, (z - .02) - P[:, 2])


def r_mouth(P):
    """A friendly closed smile on the muzzle: a 1.5 cm brown arc (#a85a38, never red or dark: Task 8 caricature rule), 12 cm wide, curling up 1.4 cm at the corners (metric). (No nostrils or nose paint: it merged into the mouth line and left a jagged fleck.)"""
    A = ANCHORS
    ax = np.abs(P[:, 0])
    line = np.maximum(np.maximum(np.abs(P[:, 2] - (A["mouth_z"] + .014 * (ax / .06) ** 2)) - .0075, P[:, 1] - (-.16)), ax - .062)
    return line


def r_tee_print(P):
    """The gold blob print on the tee: three overlapping round blobs (metric), front only."""
    cx, cz = ANCHORS["print_"]
    d = np.full(len(P), 9.0)
    for dx, dz, rx, rz in ((0, 0, .05, .046), (.036, -.03, .03, .03), (-.032, .035, .03, .026)):
        dd = (np.hypot((P[:, 0] - cx - dx) / rx, (P[:, 2] - cz - dz) / rz) - 1) * min(rx, rz)
        d = np.minimum(d, dd)
    return np.maximum(d, P[:, 1] + .02)


def r_stripe(P):
    """The amber side stripe of the shorts: a 3.4 cm band down the outer side of each leg (metric)."""
    ax = np.abs(P[:, 0])
    return np.maximum(np.abs(P[:, 1] - ANCHORS["stripe_y"]) - .017, (LEG["x"] + .075) - ax)


def _tail_tip(path, shell_name):
    """The curled tip of a tail in a lighter fur: everything within 13 cm (along the last segments) of the path end (metric)."""
    pts = [np.asarray(p, float) for p in path[-4:]]

    def tip(P):
        d = np.full(len(P), 9.0)
        for a, b in zip(pts[:-1], pts[1:]):
            d = np.minimum(d, seg_dist(P, a, b)[0])
        return d - .075
    return ("fur2", shell_name, tip, 0, R["tail"])


def configure(seat=DEFAULT_SEAT):
    """Sets the `tail_kart` path from the kart seat and the paint regions (`REGIONS`)."""
    global TAIL_KART, REGIONS
    TAIL_KART = shapes.kart_tail_path(seat, TAIL_KART_SEAT)
    REGIONS = [
        ("face", "head", r_face, 0, R["muzzle"]), ("face", "head", r_ear_in, 0, R["muzzle"]), ("mask", "head", r_mask, 0, R["eyes"]), ("mouth", "head", r_mouth, 0, R["mouth"]),
        ("gold", "tee", r_tee_print, 0, R["under"]),
        ("stripe", "shorts", r_stripe, 0, R["legs"]),
        _tail_tip(TAIL_PATH, "tail"), _tail_tip(TAIL_KART, "tail_kart"),
    ]


# --------------------------------------------------------------------------- shells
def _shell(name, field, box_, h, sym, swatch, region, rule, target, node="body", kit=0, tags=(), neck_r=None, over=2.5, beautify=False, island=1.0, weld=False, unfold=False):
    sh = dict(name=name, node=node, field=field, mesh=None, sym=sym, swatch=swatch, kit=kit, region=region, rule=rule, bones=None, tags=set(tags),
              target_tris=target, voxel=h, protect=node == "body", box=box_, sculpt=None, over=over, beautify=beautify, island=island, weld=weld, unfold=unfold)
    if neck_r:
        sh["neck_r"] = neck_r
    return sh


def shells(rig):
    return shapes.spr_tail(_shells(rig), TAIL_BONES)


def _shells(rig):
    """The Ringo shells; targets are the pre-paint counts (the paint cuts add on the head)."""
    kp = TAIL_KART
    lo = np.min(kp, 0) - .15
    hi = np.max(kp, 0) + .15
    hf = hands_field(rig)
    return [
        _shell("bomber", bomber_field(), ((-.8, -.34, .93), (.8, .36, 1.66)), .0062, True, "bomber", R["top"], "body", 2900, kit=1, tags=("garment",)),
        _shell("tee", tee_field(), ((-.3, -.3, .95), (.3, .12, 1.6)), .0062, True, "tee", R["under"], "body", 480, tags=("garment",)),
        _shell("head", head_field(), ((-.26, -.32, 1.46), (.26, .26, 2.0)), .0042, True, "fur", R["head"], "head", 3900, tags=("head",), neck_r=NECK_R, over=None, beautify=True, island=5.0, weld=True, unfold=True),
        _shell("hair", hair_field(), ((-.30, -.30, 1.70), (.30, .40, 2.20)), .0038, False, "hair", R["hair"], "head", 1600, tags=("head",), over=None),
        _shell("hands", hf, ((-1.20, -.14, 1.24), (1.20, .24, 1.64)), .004, True, "fur", R["hands"], "hands", 2000),
        _shell("pelvis", pelvis_field(), ((-.25, -.2, .8), (.25, .28, 1.12)), .0062, True, "shorts", R["legs"], "legs", 220, tags=("legs",)),
        _shell("shorts", shorts_field(), ((.0, -.25, .38), (.32, .26, 1.06)), .0062, "mesh", "shorts", R["legs"], "legs", 1300, tags=("legs",)),
        _shell("shin", shin_field(), ((.0, -.12, .10), (.2, .16, .62)), .0045, "mesh", "fur", R["skin"], "legs", 560, tags=("legs",)),
        _shell("shoes", shoes_field(), ((.0, -.3, 0), (.2, .22, .22)), .005, "mesh", "shoe", R["shoes"], "legs", 600, tags=("legs", "feet")),
        _shell("sole", sole_field(), ((.0, -.3, -.01), (.2, .22, .06)), .004, "mesh", "sole", R["sole"], "legs", 300, tags=("legs", "feet")),
        _shell("toes", toes_field(), ((.0, -.26, 0), (.2, -.02, .13)), .004, "mesh", "fur", R["skin"], "legs", 200, tags=("legs", "feet")),
        _shell("cuffs", cuff_field(), ((-.8, -.2, 1.3), (.8, .3, 1.58)), .0046, True, "cuffs", R["trim"], "body", 300, kit=2, tags=("garment",)),
        _shell("collar", collar_field(), ((-.22, -.22, 1.44), (.22, .22, 1.62)), .0046, True, "cuffs", R["trim"], "body", 380, kit=2, tags=("garment",)),
        _shell("tail", shapes.tail_field([V3(*p) for p in TAIL_PATH], TAIL_R), ((-.12, -.05, .45), (.12, 1.0, 1.05)), .0045, False, "fur", R["tail"], "hips", 560, node="tail"),
        _shell("tail_kart", shapes.tail_field(kp, TAIL_KART_R), (tuple(lo), tuple(hi)), .0045, False, "fur", R["tail"], "hips", 330, node="tail_kart"),
    ]


# --------------------------------------------------------------------------- details (placed on the surface by marching the fields; WARNING on every fallback)
_FIELDS = {}


def _fields():
    if not _FIELDS:
        _FIELDS.update(Jn=bomber_field(), Tn=tee_field(), H=head_field())
    return _FIELDS


def _hit(F, o, d, what, tmax=1.2):
    p, n = D.march(F, o, d, tmax)
    if p is None:
        print("WARNING: %s: no surface at %s, fallback point" % (what, np.round(o, 3).tolist()))
        return np.asarray(o, float) + np.asarray(d, float) * .3, -np.asarray(d, float)
    return p, n


def d_chain():
    """The chunky gold rope chain: from the collar sides down the chest over the tee (marched onto the bomber for the sides, the tee in the middle), 11 mm rope, 6 sides."""
    f = _fields()
    X, Z, ofs = [-.125, -.115, -.085, -.045, 0.0, .045, .085, .115, .125], [1.56, 1.46, 1.37, 1.30, 1.28, 1.30, 1.37, 1.46, 1.56], .022
    pts = []
    for x, z in zip(X, Z):
        p, n = _hit(f["Jn"] if abs(x) > .095 else f["Tn"], (x, -.5, z), (0, 1, 0), "chain")
        pts.append(p + n * ofs)
    pts = np.array(pts)
    t = np.linspace(0, 1, len(pts))
    tt = np.linspace(0, 1, 60)
    dense = np.stack([np.polyval(np.polyfit(t, pts[:, c], 5), tt) for c in range(3)], 1)
    return [D.detail("chain", D.tube(dense, .011, 6, link=.25, period=.045), "gold", 0, R["metal"])]


def d_bangles():
    """Two gold bangles on each wrist, past the cuff, loose round the wrist (axis x)."""
    out = []
    for sg in (1, -1):
        for x in (.806, .83):
            out.append(D.detail("bangle", D.torus_m(V3(sg * x, .066, 1.441), (1, 0, 0), .066, .0085, 12, 4), "gold", 0, R["metal"]))
    return out


def d_rings():
    """One chunky gold ring on every finger of both hands (rigid islands, one per finger on staggered segments so neighbours do not merge) and one on each thumb."""
    assert RINGS, "d_rings: hands_field(rig) must run first (shells() does)"
    out = []
    for sg in (1, -1):
        for (a, b, t, rr) in RINGS:
            c = (a + (b - a) * t) * V3(sg, 1, 1)
            ax = ((b - a) / np.linalg.norm(b - a)) * V3(sg, 1, 1)
            out.append(D.detail("ring", D.torus_m(c, ax, rr + .004, GOLD_RING_R, 10, 4), "gold", 0, R["metal"]))
    return out


def _outline(rx, ry, n, taper=.3):
    a = np.arange(n) * 2 * np.pi / n
    return np.stack([rx * np.cos(a) * (1 + taper * np.sin(a)), ry * np.sin(a)], 1)


def _frame(c, nu, rx, ry, w, th, n=14):
    """A teardrop frame ring (width w, thickness th) in the plane through c with normal nu; + (V, T). Front is +nu."""
    nu = np.asarray(nu, float) / np.linalg.norm(nu)
    ty = V3(0, 0, 1) - nu * nu[2]
    ty /= np.linalg.norm(ty)
    tx = np.cross(ty, nu)
    O = _outline(rx, ry, n)
    I = _outline(rx - w, ry - w, n)
    pt = lambda xy, h: c + xy[0] * tx + xy[1] * ty + nu * h
    V = np.array([pt(o, th / 2) for o in O] + [pt(i, th / 2) for i in I] + [pt(o, -th / 2) for o in O] + [pt(i, -th / 2) for i in I])
    Of, If, Ob, Ib = 0, n, 2 * n, 3 * n
    T = []
    for i in range(n):
        j = (i + 1) % n
        T += [(Of + i, Of + j, If + j), (Of + i, If + j, If + i),          # front
              (Ob + i, Ib + j, Ob + j), (Ob + i, Ib + i, Ib + j),          # back
              (Of + i, Ob + j, Of + j), (Of + i, Ob + i, Ob + j),          # outer wall
              (If + i, If + j, Ib + j), (If + i, Ib + j, Ib + i)]          # inner wall
    return V, np.array(T), tx, ty


def _lens(c, nu, tx, ty, rx, ry, th, n=14):
    O = _outline(rx, ry, n)
    pt = lambda xy, h: c + xy[0] * tx + xy[1] * ty + nu * h
    V = np.array([pt(o, th / 2) for o in O] + [pt(o, -th / 2) for o in O] + [pt((0, 0), th / 2), pt((0, 0), -th / 2)])
    T = []
    for i in range(n):
        j = (i + 1) % n
        T += [(i, j, n + j), (i, n + j, n + i), (i, 2 * n, j), (n + i, n + j, 2 * n + 1)]
    return V, np.array(T)


def d_shades():
    """Red aviators: two teardrop frame rings (14-gon) with dark lenses lying tangent to the face (marched onto the head at the lens centre, floated 1.4 cm), a double bridge across the nose
    and arms that run back along the head to the ear."""
    H = _fields()["H"]
    A = ANCHORS
    x0, z0 = A["eye"]
    rx, ry, w, th = .05, .046, .009, .013
    out = []
    p, n = _hit(H, (x0, -.6, z0), (0, 1, 0), "shades lens")
    c = p + n * (.009 + th / 2)
    Vf, Tf, tx, ty = _frame(c, n, rx, ry, w, th)
    Vl, Tl = _lens(c, n / np.linalg.norm(n), tx, ty, rx - w + .002, ry - w + .002, .006)
    pe, ne = _hit(H, (.4, .02, z0 + .005), (-1, 0, 0), "shades arm end", .6)
    a0 = c + tx * rx + ty * .002
    a1 = pe + ne * .009
    arm = D.tube([a0 + (a1 - a0) * s for s in np.linspace(0, 1, 5)], .0085, 5, period=.07)
    for V, T, sw, rg in ((Vf, Tf, "shades", R["accent"]), (Vl, Tl, "lens", R["eyes"]), (*arm, "shades", R["accent"])):
        out.append(D.detail("shade", (V, T), sw, 0, rg, ("head",)))
        out.append(D.detail("shade", (V * V3(-1, 1, 1), T[:, ::-1]), sw, 0, rg, ("head",)))
    p0, n0 = _hit(H, (0, -.6, z0 + .02), (0, 1, 0), "shades bridge")
    # two bridges (one over the nose, one lower), each an arch between the inner edges of the lenses (x = +-xi at the lens height)
    xi = c[0] - tx[0] * (rx - .004)
    for dz, dy in ((.6, -.012), (.1, -.004)):
        zb = c[2] + ry * dz
        yb = p0[1] + dy - .004
        pts = [V3(-xi, c[1] - .002, zb), V3(-xi * .5, yb - .004, zb + .004), V3(0, yb - .006, zb + .005), V3(xi * .5, yb - .004, zb + .004), V3(xi, c[1] - .002, zb)]
        out.append(D.detail("bridge", D.tube(pts, .0055, 4, period=.03), "shades", 0, R["accent"], ("head",)))
    return out


def d_wire():
    """The one white earbud wire: a small bud at the -x ear and an 11 mm cord down the side of the head and neck to the collar (marched onto the head, rigid `DEF-head`)."""
    H = _fields()["H"]
    pts = []
    for y, z in ((.0, 1.745), (.004, 1.71), (-.002, 1.66), (.0, 1.62), (.004, 1.592)):
        p, n = _hit(H, (-.5, y, z), (1, 0, 0), "earbud wire")
        pts.append(p + n * .0125)
    pts = np.array(pts)
    t = np.linspace(0, 1, len(pts))
    tt = np.linspace(0, 1, 14)
    dense = np.stack([np.polyval(np.polyfit(t, pts[:, c], 3), tt) for c in range(3)], 1)
    out = [D.detail("wire", D.tube(dense, .011, 6, period=.05), "earbud", 0, R["accent"], ("head",), orient=False)]
    pe, ne = _hit(H, (-.5, .0, 1.745), (1, 0, 0), "earbud")
    out.append(D.detail("bud", D.cone(pe - ne * .006, ne, .026, .017, 6), "earbud", 0, R["accent"], ("head",)))
    return out


def d_studs():
    """The gold stud in each ear (a hexagonal button on the outer rim of the lobe)."""
    H = _fields()["H"]
    out = []
    for sg in (1, -1):
        p, n = _hit(H, (sg * .5, .03, 1.728), (-sg, 0, 0), "ear stud", .6)
        out.append(D.detail("stud", D.cone(p - n * .004, n, .02, .016, 6), "gold", 0, R["metal"], ("head",)))
    return out


def d_hem():
    """The ribbed hem band of the bomber (kit 2)."""
    Jn = _fields()["Jn"]
    z = ANCHORS["hem_z"]
    return [D.detail("hem", shapes.hem_mesh(Jn, zs=(z + .003, z + .026, z + .055), offs=(.004, .0095, .0035), center=(0, .04)), "cuffs", 2, R["trim"], orient=False)]


DETAILS = [d_chain, d_bangles, d_rings, d_shades, d_wire, d_studs, d_hem]

configure()
