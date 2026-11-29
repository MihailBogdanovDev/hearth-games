"""Self-test of the crew pipeline (numpy only; run in Blender's Python, the only Python this repo can count on: `test/crew-py.test.js` spawns it):

    node games/racer/tools/blender.js games/racer/tools/blender/crew/selftest.py

Every verify check has a case "clean passes, broken fails naming the check"; plus the mirrored-mesh extraction (`sdfkit.extract(..., sym="mesh")`), the iso-cut
of the paint, and the weight rules. Prints `crew_selftest ok`.
"""
import os
import sys
import traceback
from types import SimpleNamespace

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
ANIMS = os.path.join(HERE, "..", "..", "..", "assets", "crew3d", "anims.glb")

from crew import emit, paint, poses, sdfkit, shapes, verify, weights  # noqa: E402
from crew.rig import Rig  # noqa: E402

RIG = Rig.from_glb(ANIMS)
RECIPE = SimpleNamespace(ANCHORS=dict(crotch_z=0.88), BUDGET={}, VERIFY={})
JOINTS = list(RIG.joints)


def jw(infl):
    """[{bone: weight}] -> (J (n,4) int, W (n,4))."""
    J = np.zeros((len(infl), 4), dtype=np.int64)
    W = np.zeros((len(infl), 4))
    for i, d in enumerate(infl):
        for k, (b, w) in enumerate(d.items()):
            J[i, k] = JOINTS.index(b)
            W[i, k] = w
    return J, W


def shell(name, node, V, infl, tags=(), kit=0.0, region=1.0, T=None):
    V = np.asarray(V, dtype=float)
    n = len(V)
    if T is None:
        T = np.array([[i, (i + 1) % n, (i + 2) % n] for i in range(n)])
    J, W = jw(infl)
    return dict(name=name, node=node, V=V, T=np.asarray(T), J=J, W=W, kit=np.full(n, kit), region=np.full(n, region), tags=set(tags))


def clean():
    hz, hy = RIG.head("DEF-head")[2], RIG.head("DEF-neck")[1]
    nz = RIG.head("DEF-neck")[2]
    rng = np.random.RandomState(3)
    head_V = [(0, -0.1, hz + 0.1), (0.05, -0.1, hz + 0.12), (-0.05, -0.12, hz + 0.2), (0, hy + 0.05, nz + 0.02), (0, hy + 0.05, hz + 0.02), (0, -0.1, hz + 0.05)]
    head_w = [{"DEF-head": 1.0}] * 3 + [{"DEF-neck": 1.0}, {"DEF-neck": 0.5, "DEF-head": 0.5}, {"DEF-head": 1.0}]
    legs_V, legs_w = [], []
    for side, sg in ((".L", 1), (".R", -1)):
        for z in (0.01, 0.4, 0.6, 0.8):
            legs_V.append((sg * 0.09, 0.0, z))
            legs_w.append({"DEF-thigh" + side: 0.5, "DEF-shin" + side: 0.5})
    foot_V = [(0.089, RIG.head("DEF-foot.L")[1] - 0.214, 0.02), (0.089, 0.0, 0.02), (-0.089, 0.0, 0.03)]
    foot_w = [{"DEF-foot.L": 1.0}, {"DEF-foot.L": 1.0}, {"DEF-foot.R": 1.0}]
    knee_V, knee_w = [], []
    for side, sg in ((".L", 1), (".R", -1)):
        k = RIG.head("DEF-shin" + side)
        for _ in range(100):
            p = k + rng.uniform(-0.04, 0.04, 3)
            knee_V.append((sg * abs(p[0]), p[1], p[2]))
            knee_w.append({"DEF-thigh" + side: 0.5, "DEF-shin" + side: 0.5})
    shells = [shell("head", "body", head_V, head_w, ("head",)), shell("legs", "body", legs_V, legs_w, ("legs",)),
              shell("feet", "body", foot_V, foot_w, ("feet",)), shell("knees", "body", knee_V, knee_w)]
    return dict(shells=shells, joints=list(JOINTS), rest={n: (h.copy(), t.copy()) for n, (h, t) in RIG.rest.items()})


def fails(res, name=None):
    out = verify.check(res, RIG, RECIPE)
    return [f for f in out if name is None or f.startswith(name + ":")], out


def case(name, mutate):
    """The clean result passes every check; the mutated one fails exactly `name` (and says so first)."""
    res = clean()
    f, allf = fails(res)
    assert not allf, "the clean result must pass, got %s" % allf
    mutate(res)
    f, allf = fails(res, name)
    assert f, "%s: the broken result passed (all failures: %s)" % (name, allf)
    assert {x.split(":")[0] for x in allf} == {name}, "%s: the broken case must fail exactly that check, got %s" % (name, allf)
    return f[0]


def by(res, n):
    return next(s for s in res["shells"] if s["name"] == n)


def test_verify():
    def swap(res):
        j = res["joints"]
        j[3], j[7] = j[7], j[3]
    case("joints", swap)
    case("joints", lambda res: res["joints"].append("FOO_1"))
    assert not fails_ok_extra()

    def move(res):
        h, t = res["rest"]["DEF-forearm.L"]
        res["rest"]["DEF-forearm.L"] = (h + np.array([0.001, 0, 0]), t)
    case("rest", move)

    def both(res):
        s = by(res, "legs")
        s["J"][0] = [JOINTS.index("DEF-thigh.L"), JOINTS.index("DEF-thigh.R"), JOINTS.index("DEF-hips"), 0]
        s["W"][0] = [0.3, 0.3, 0.4, 0.0]
    case("legs_own_side", both)

    def head(res):
        s = by(res, "head")
        s["V"][0] = [0.0, -0.1, RIG.head("DEF-head")[2] + 0.1]
        s["J"][0] = [JOINTS.index("DEF-head"), JOINTS.index("DEF-neck"), 0, 0]
        s["W"][0] = [0.8, 0.2, 0.0, 0.0]
    case("head_rigid", head)

    def apart(res):
        s = by(res, "legs")
        s["V"][1] = [0.002, 0.0, 0.5]
    case("legs_apart", apart)

    def gap(res):
        by(res, "legs")["V"][0] = [0.09, 0.0, 0.2]      # the lowest left leg vertex now floats above the shoe (highest z 0.03)
    case("leg_shoe_overlap", gap)

    def sole(res):
        by(res, "legs")["V"][1] = [0.09, 0.0, -0.01]
    case("sole", sole)

    def five(res):
        s = by(res, "legs")
        s["J"] = np.concatenate([s["J"], np.zeros((len(s["J"]), 1), dtype=np.int64)], 1)
        s["W"] = np.concatenate([s["W"], np.zeros((len(s["W"]), 1))], 1)
        s["J"][0, 4], s["W"][0, 4] = 5, 0.1
    case("weights", five)

    def short(res):
        by(res, "legs")["W"][0] *= 0.9
    case("weights", short)

    def kit(res):
        s = by(res, "legs")
        s["kit"][2] = 1.0
        s["T"][0] = [0, 1, 2]
        s["kit"][0] = s["kit"][1] = 0.0
    case("kit_uniform", kit)

    def budget(res):
        s = by(res, "legs")
        s["T"] = np.tile(s["T"][:1], (20001, 1))
    case("budget", budget)

    def jaw(res):
        s = by(res, "head")
        s["V"][5] = [0.0, RIG.head("DEF-neck")[1] - 0.2, RIG.head("DEF-head")[2] - 0.05]
    case("jaw_floor", jaw)

    def toe(res):
        by(res, "feet")["V"][0] = [0.089, RIG.head("DEF-foot.L")[1] - 0.5, 0.02]
    case("toe_reach", toe)

    def nofeet(res):
        by(res, "feet")["tags"] = set()
    case("toe_reach", nofeet)                       # nothing tagged feet: the check cannot pass silently

    # the neck cylinder (radius 0.07 around DEF-neck -> DEF-head): a throat vertex inside it is not a jaw_floor failure, a chin vertex below the floor outside it is
    def throat(res):
        s = by(res, "head")
        s["V"][5] = [0.0, RIG.head("DEF-neck")[1] - 0.05, RIG.head("DEF-head")[2] - 0.05]
        s["J"][5] = [JOINTS.index("DEF-neck"), 0, 0, 0]
        s["W"][5] = [1.0, 0, 0, 0]
    res = clean()
    throat(res)
    assert not verify.check(res, RIG, RECIPE), "a throat vertex inside the neck cylinder is neither a jaw_floor nor a head_rigid failure"

    def knees(res):
        s = by(res, "knees")
        s["V"] = s["V"] + np.array([0.0, 0.0, 0.5])
    case("knee_density", knees)

    def other_leg(res):                         # the other leg's vertices do not count toward a knee
        s = by(res, "knees")
        s["V"][:100] *= np.array([-1.0, 1.0, 1.0])            # the left knee's vertices now sit on the right leg (weights moved with them)
        s["J"][:100] = [JOINTS.index("DEF-thigh.R"), JOINTS.index("DEF-shin.R"), 0, 0]
    case("knee_density", other_leg)


def fails_ok_extra():
    """SPR_ bones after the 53 are allowed."""
    res = clean()
    res["joints"] += ["SPR_tail_1", "SPR_tail_2"]
    return verify.check(res, RIG, RECIPE)


def test_weights():
    assert len(JOINTS) == 53 and JOINTS[0] == "root"
    z = np.linspace(0.8, 1.6, 9)
    for top in ("DEF-neck", "DEF-head"):
        s = sum(weights.chain_w(z, RIG, top).values())
        assert np.allclose(s, 1.0), "chain_w sums to 1"
    V = np.array([[0.0, -0.2, RIG.head("DEF-head")[2] + 0.1], [0.0, 0.0, RIG.head("DEF-neck")[2] + 0.002], [0.0, 0.1, RIG.head("DEF-head")[2] + 0.04]])
    W = weights.head_w(V, RIG)
    ih, inn = RIG.index["DEF-head"], RIG.index["DEF-neck"]
    assert W[0, ih] == 1.0 and W[1, inn] == 1.0 and W[2, ih] == 1.0, "head piece rigid, neck column blends neck -> head"
    L = np.array([[0.09, 0.0, z0] for z0 in (0.3, 0.6, 0.9)])
    W = weights.leg_w(np.concatenate([L, L * [-1, 1, 1]]), RIG)
    bad = [RIG.index[b + ".R"] for b in weights.LEG_BONES]
    assert W[:3][:, bad].sum() == 0.0, "x > 0 vertices never take a .R leg bone"
    J, Wt = weights.top4(np.random.RandomState(1).rand(50, 53))
    assert J.shape == (50, 4) and np.allclose(Wt.sum(1), 1.0) and (Wt >= 0).all(), "top 4, normalised"
    # the neck sides blend (no hard 0 -> 1 seam): a vertex 6 cm to the side of the neck, 5 cm above the neck joint, is part neck part head
    nz = RIG.head("DEF-neck")[2]
    Vs = np.array([[0.06, RIG.head("DEF-neck")[1], nz + 0.05], [0.0, RIG.head("DEF-neck")[1], nz + 0.05], [0.12, RIG.head("DEF-neck")[1], nz + 0.05]])
    Ws = weights.head_w(Vs, RIG)
    assert 0.05 < Ws[0, ih] < 0.95 and Ws[0, inn] > 0.05, "side of the neck: blended, got head %.2f" % Ws[0, ih]
    assert Ws[1, ih] < Ws[0, ih] < Ws[2, ih] and Ws[2, ih] == 1.0, "head weight grows from the axis to the wall, 100 %% outside"
    assert weights.in_cylinder(Vs, RIG).tolist() == [True, True, False]
    # the nape allowance is behind the neck only: a vertex 11 cm to the side is outside in front of the axis and inside 5 cm behind it
    ny = RIG.head("DEF-neck")[1]
    Vn = np.array([[0.0, ny - 0.11, nz + 0.05], [0.0, ny + 0.10, nz + 0.05], [0.0, ny + 0.12, nz + 0.05]])
    assert weights.in_cylinder(Vn, RIG, radius=0.13).tolist() == [True, True, True] and not weights.in_cylinder(Vn[:1] * [1, 1, 1] + [0, -0.05, 0], RIG, radius=0.13)[0], "nape allowance behind only"
    Jz, Wz = weights.top4(np.zeros((2, 53)), fallback=RIG.index["DEF-hips"])
    assert (Jz[:, 0] == RIG.index["DEF-hips"]).all() and (Wz[:, 0] == 1.0).all(), "a row without weights falls back to DEF-hips"
    # the side lock is per connected component: two separate legs in one shell each keep their own side
    Vl = np.array([[0.09, 0, 0.5], [0.09, 0.01, 0.5], [0.09, 0, 0.51], [-0.09, 0, 0.5], [-0.09, 0.01, 0.5], [-0.09, 0, 0.51]])
    Tl = np.array([[0, 1, 2], [3, 4, 5]])
    Jl, Wl = weights.weigh(dict(name="legs2", rule="legs", tags=set()), Vl, Tl, RIG)
    nm = lambda i: {JOINTS[j] for j, w in zip(Jl[i], Wl[i]) if w > 0}
    assert all(n.endswith(".L") or n == "DEF-hips" for i in range(3) for n in nm(i)) and all(n.endswith(".R") or n == "DEF-hips" for i in range(3, 6) for n in nm(i))
    names = ["DEF-spine.001", "DEF-spine.002", "DEF-spine.003"]
    P = np.array([RIG.head("DEF-spine.001") + [0, 0, 0.02], RIG.head("DEF-spine.003") + [0, 0, 0.02]])
    assert np.allclose(weights.chain_spr_w(P, names, RIG).sum(1), 1.0), "chain_spr_w sums to 1"


def test_knee():
    kp = weights.knee_profile
    for s, f, want in ((0.015, 1, 0.5), (0.035, 1, 1.0), (-0.005, 1, 0.0), (-0.02, -1, 0.5), (-0.07, -1, 0.0), (0.03, -1, 1.0)):
        assert abs(kp(s, f) - want) < 1e-6, "knee_profile(%s, %s) = %s, want %s" % (s, f, kp(s, f), want)
    assert abs(kp(0.0, 0) - 0.5 * (kp(0.0, 1) + kp(0.0, -1))) < 1e-6, "linear in f"
    assert kp(-0.03, 1) == 0.0 and kp(-0.03, -1) > 0.1, "the back of the knee starts to follow the shin 3 cm above the joint, the front does not"
    # in the weights: a kneecap vertex (front, 3.5 cm below the joint) is all shin, a back-of-knee vertex 7 cm above is all thigh
    k = RIG.head("DEF-shin.L")
    P = np.array([k + [0.0, -0.08, -0.035], k + [0.0, 0.08, 0.07], k + [0.0, -0.08, -0.015]])
    W = weights.leg_w(P, RIG)
    it, isn = RIG.index["DEF-thigh.L"], RIG.index["DEF-shin.L"]
    assert W[0, isn] > 0.99 and W[1, it] > 0.99, "kneecap follows the shin, back of the thigh follows the thigh"
    assert 0.35 < W[2, isn] < 0.65, "the front blend is centred 1.5 cm below the joint, got %.2f" % W[2, isn]


def test_leg():
    p = dict(thigh=(0.095, 0.092, 0.076), knee_r=0.076, shin=(0.074, 0.07), flare=0.084, gap=0.028, k=0.03, crotch=0.88)
    F = shapes.leg(RIG, "L", p)
    zs = np.linspace(0.2, 0.88 - 0.02, 40)
    ys = np.linspace(-0.2, 0.25, 45)
    Z, Y = np.meshgrid(zs, ys, indexing="ij")
    d = F.eval_points(np.stack([np.zeros(Z.size), Y.ravel(), Z.ravel()], 1))
    assert d.min() > 0.0062, "a leg field never reaches the midline below the crotch (min distance %.4f m)" % d.min()
    inner = F.eval_points(np.array([[0.14, 0.0, 0.7], [0.095, 0.0, 0.7], [-0.05, 0.0, 0.7]]))
    assert inner[0] < 0 and inner[1] < 0 and inner[2] > 0, "the field is the +x leg"
    q = F.eval_points(np.array([[0.095, -0.098, RIG.head("DEF-shin.L")[2] - 0.02]]))
    assert q[0] < 0.004, "the kneecap sticks out in front of the knee ball (d = %.4f)" % q[0]


def test_pelvis():
    """A leg-weighted component across the midline (the pelvis): each vertex takes only its own side, and the thighs fade out toward x = 0 (the crotch follows the hips)."""
    V = np.array([[-0.05, 0.0, 0.9], [0.05, 0.0, 0.9], [0.0, 0.05, 0.9], [-0.15, 0.0, 0.9], [0.002, 0.0, 0.9]])
    T = np.array([[0, 1, 2], [3, 0, 2], [4, 1, 2]])
    J, W = weights.weigh(dict(name="pelvis", rule="legs", tags=set()), V, T, RIG)
    names = lambda i: {JOINTS[j]: w for j, w in zip(J[i], W[i]) if w > 0}
    assert not [n for n in names(0) if n.endswith(".L")] and not [n for n in names(3) if n.endswith(".L")], "x < 0 takes no left-leg bone"
    assert not [n for n in names(1) if n.endswith(".R")] and not [n for n in names(4) if n.endswith(".R")], "x > 0 takes no right-leg bone"
    assert sum(w for n, w in names(4).items() if n != "DEF-hips") < sum(w for n, w in names(1).items() if n != "DEF-hips") + 1e-9, "thighs fade out toward the midline"


def test_recipe():
    from crew import recipes
    r = recipes.load("riot")
    assert sum(r.BUDGET.values()) <= verify.TOTAL_TRIS, "per-node budgets sum to at most the %d cap, got %d" % (verify.TOTAL_TRIS, sum(r.BUDGET.values()))
    # every field shell is extracted whole: the field is outside (> 0) on every face of its box (the grid adds no padding, so a part beyond the box is cut off and
    # left open). The x = 0 plane of a mirrored shell is exempt (the field is only its +x half there).
    for sh in r.shells(RIG):
        if sh["field"] is None:
            continue
        lo, hi = (np.array(v, float) for v in sh["box"])
        h = 0.012
        for ax in range(3):
            for end in (lo[ax], hi[ax]):
                if ax == 0 and sh["sym"] is True and end <= 1e-9:
                    continue
                g = [np.arange(lo[k], hi[k] + h, h) if k != ax else np.array([end]) for k in range(3)]
                P = np.stack(np.meshgrid(*g, indexing="ij"), -1).reshape(-1, 3)
                if sh["sym"] is True:
                    P[:, 0] = np.abs(P[:, 0])
                d = sh["field"].eval_points(P)
                assert d.min() > 0, "shell %s: its field is inside on the box face %s = %.3f (the part is cut off by the extraction box), at %s" % (sh["name"], "xyz"[ax], end, P[d.argmin()].round(3))
    assert not any(sh["name"] == "tongue" for sh in r.shells(RIG)) and "tongue" not in r.ANCHORS and "mouth_r" not in r.ANCHORS, "the mouth is closed: no tongue, no gape"
    # exactly two upper canines, fully outside the head surface below the lip seam (never in the jaw), and above the chin
    F = r.head_field()
    fangs = r.d_teeth()
    assert len(fangs) == 2 and all(d["swatch"] == "teeth" and "head" in d["tags"] for d in fangs), "two upper fangs, no other teeth"
    zs = r.ANCHORS["lip"][2]
    for d in fangs:
        V = d["mesh"][0]
        below = V[V[:, 2] < zs - 0.004]
        assert len(below) and F.eval_points(below * np.array([1, 1, 1]) * np.array([np.sign(V[0, 0]), 1, 1])).min() > 0.0, "a fang vertex below the lip seam is inside the jaw (field %.4f)" % F.eval_points(below * np.array([np.sign(V[0, 0]), 1, 1])).min()
        mid = V[V[:, 2] < zs + 0.004]                      # the mid-body, not only the tip: the whole fang from the seam down clears the lower lip
        assert F.eval_points(mid * np.array([np.sign(V[0, 0]), 1, 1])).min() > -0.001, "the fang mid-body sinks into the lower lip (field %.4f)" % F.eval_points(mid * np.array([np.sign(V[0, 0]), 1, 1])).min()
        assert V[:, 2].min() > r.ANCHORS["chin"][2] - 0.02, "fangs stay above the chin"
    assert r.ANCHORS["jaw_hinge"][2] > RIG.head("DEF-head")[2] + 0.1, "the jaw hinge sits above the head joint (the spike had it below)"
    F = r.jeans_field(RIG)
    z = np.linspace(0.2, r.ANCHORS["crotch_z"] - 0.02, 20)
    P = np.stack([np.zeros(20), np.zeros(20), z], 1)
    assert F.eval_points(P).min() > 0.006, "the riot leg field leaves the midline free below the crotch"


def test_snaps():
    """Snaps: the budget sums to the cap, every field shell is extracted whole, the snout kit (seam between the jaws, tooth rays on the surface), the scute kit, the tooth row."""
    from crew import details, recipes
    r = recipes.load("snaps")
    assert sum(r.BUDGET.values()) <= verify.TOTAL_TRIS, "snaps: per-node budgets sum to at most the cap, got %d" % sum(r.BUDGET.values())
    for sh in r.shells(RIG):
        if sh["field"] is None:
            continue
        lo, hi = (np.array(v, float) for v in sh["box"])
        h = 0.012
        for ax in range(3):
            for end in (lo[ax], hi[ax]):
                if ax == 0 and sh["sym"] is True and end <= 1e-9:
                    continue
                g = [np.arange(lo[k], hi[k] + h, h) if k != ax else np.array([end]) for k in range(3)]
                P = np.stack(np.meshgrid(*g, indexing="ij"), -1).reshape(-1, 3)
                if sh["sym"] is True:
                    P[:, 0] = np.abs(P[:, 0])
                d = sh["field"].eval_points(P)
                assert d.min() > 0, "snaps shell %s: its field is inside on the box face %s = %.3f, at %s" % (sh["name"], "xyz"[ax], end, P[d.argmin()].round(3))
    # shapes.snout: the seam is between the two jaw axes, runs along the snout, every tooth ray meets the surface at the seam height, the front ray too
    F = sdfkit.Field()
    root, tip = (0.0, -0.08, 1.74), (0.0, -0.46, 1.725)
    sn = shapes.snout(F, root, tip, r.ANCHORS["snout_up"], r.ANCHORS["snout_lo"], r.ANCHORS["snout_flat"], r.ANCHORS["snout_k"], r.ANCHORS["snout_teeth"])
    assert abs(sn["length"] - np.linalg.norm(np.array(tip) - np.array(root))) < 1e-9
    assert 1.69 < sn["seam"](-0.2) < 1.74 and sn["seam"](root[1]) > sn["seam"](tip[1]), "the seam lies between the jaws and slopes with the snout"
    assert F.eval_points(np.array([[0.0, -0.2, sn["seam"](-0.2)]]))[0] < 0, "the seam is inside the snout"
    assert len(sn["teeth"]) == 8
    from crew.details import march
    for k, (o, d, zs) in enumerate(sn["teeth"]):
        p, n = march(F, o, d, 0.9)
        assert p is not None and abs(F.eval_points(p[None])[0]) < 0.002, "a tooth ray ends on the snout surface"
        if k < len(sn["teeth"]) - 1:
            assert p[0] > 0.02, "a side ray hits the +x flank"
        else:
            assert p[1] < tip[1] + 0.01 and p[0] < 0.03, "the front ray hits the snout tip"
    # details.scutes: one per hit, standing on the surface, empty when nothing is hit
    T = shapes.tail_field([np.array(p, float) for p in r.TAIL_PATH], r.TAIL_R)
    org = np.array([[0, y, 1.3] for y in (0.2, 0.3, 0.4, 5.0)])
    V, Tt = details.scutes(T, org, (0, 0, -1), 0.7, [0.05, 0.04, 0.03, 0.03], 0.02, 4)
    assert len(Tt) == 3 * 8 and len(V) == 3 * 6, "scutes: 3 hits x (4 sides x 2) triangles, the miss is skipped (got %d)" % len(Tt)
    assert T.eval_points(V).min() > -0.019, "scute bases sink at most the 4 mm sink, and the apex of the base cone r/2 more (%.4f)" % T.eval_points(V).min()
    V0, T0 = details.scutes(T, np.array([[5.0, 5.0, 5.0]]), (0, 0, -1), 0.5, 0.05, 0.02)
    assert len(V0) == 0 and len(T0) == 0
    # the tooth row: 8 per side, exactly one gold, all tagged head
    teeth = r.d_teeth()
    assert len(teeth) == 16 and sum(d["swatch"] == "gold" for d in teeth) == 1 and all("head" in d["tags"] for d in teeth), "tooth row: 16 teeth, one gold"
    # the kit: the panels paint kit 2 on the jacket (kit 1), nothing else outside the jacket carries a kit
    kits = {(sh["name"], sh["kit"]) for sh in r.shells(RIG)}
    assert ("jacket", 1) in kits and not any(k for n, k in kits if n != "jacket"), "kit 1 is the jacket body only (the panels are painted kit 2 on it)"
    assert any(rg[1] == "jacket" and rg[3] == 2 for rg in r.REGIONS), "the shoulder panels are kit 2"


def test_dart():
    """Dart: the squash wrapper, the bulb-finger kit on the finger bones, the checker field, the underflow-free finger weights, the kit / node layout of the recipe."""
    from crew import recipes
    r = recipes.load("dart")
    assert sum(r.BUDGET.values()) <= verify.TOTAL_TRIS and r.TAIL is False and r.SQUASH == (1.12, 0.8, 1.12)
    assert tuple(r.SQ) == (1.12, 1.12, 0.8), "model-space (Blender) squash is (x, y, z) = (1.12, 1.12, 0.8): glTF y is up"
    # shapes.squashed: a primitive authored in final space is evaluated at P * S, so a model point at final / S is on the final surface; the bbox divides by S
    S = np.array([1.12, 1.12, 0.8])
    F = shapes.squashed(S)()
    F.add(sdfkit.ell((0.0, 0.0, 0.8), (0.2, 0.2, 0.1)))
    top = np.array([[0.0, 0.0, 0.9]]) / S
    assert abs(F.eval_points(top)[0]) < 1e-9, "the squashed field has its surface at final / S"
    assert F.eval_points(np.array([[0.0, 0.0, 0.9]]))[0] < -0.01, "the same numbers read as model space are inside (z 0.72 final), so it is not a plain ell"
    assert np.allclose(F.ops[0][2][1], np.array([0.2, 0.2, 0.9]) / S), "bbox divided by S"
    # shapes.bulb_fingers: the capsules follow the chain, the bulb sits ext + lead * bulb past the last tail, and the tip is outside 2 bulb radii further on
    G = sdfkit.Field()
    chain = [np.array(p, float) for p in ([0.0, 0.0, 0.0], [0.04, 0.0, 0.0], [0.07, 0.0, 0.0], [0.12, 0.0, 0.0])]
    tips, segs = shapes.bulb_fingers(G, [chain], [np.array([0.0, 0.03, 0.0])], 0.016, 0.0135, 0.027, 0.04, k=0.008)
    assert len(tips) == 1
    d_end = np.linalg.norm(tips[0] - chain[-1])
    assert abs(d_end - (np.hypot(0.04, 0.03) + 0.35 * 0.027)) < 0.002, "bulb centre is |ext + fan| + lead * bulb past the last bone tail (got %.4f)" % d_end
    assert d_end < 0.1
    pts = np.array(chain + [tips[0], tips[0] + np.array([0.0, 0.1, 0.0])])
    ev = G.eval_points(pts)
    assert (ev[:4] < -0.005).all() and ev[4] < -0.02, "the bones and the bulb centre are inside the finger (got %s)" % ev.round(3)
    assert ev[5] > 0.0, "outside beyond the bulb"
    # shapes.checker: metric (distance to the nearest cell edge in the unit of u, v), negative on the odd squares, zero on the edges
    c = shapes.checker(np.array([0.025, 0.075, 0.01, 0.05, 0.1]), np.array([0.015, 0.015, 0.015, 0.01, 0.045]), 0.05, 0.03)
    assert np.allclose(c, [0.015, -0.015, 0.01, 0.0, 0.0], atol=1e-12), "checker is the metric distance to the edge, signed by the square (got %s)" % c.round(4)
    # the shoe checker: continuous on the toe seam line (zero on y = toe_y), both colours present on a shoe-like grid, no pole at the toe (finite, metric)
    gx, gy, gz = np.meshgrid(np.linspace(0.04, 0.16, 25), np.linspace(-0.23, 0.1, 40), np.linspace(0.01, 0.12, 12), indexing="ij")
    Pc = np.stack([gx.ravel(), gy.ravel(), gz.ravel()], 1) / S
    cv = r.r_checker(Pc)
    assert (cv < 0).any() and (cv > 0).any() and np.isfinite(cv).all() and np.abs(cv).max() <= r.CHECK["cell"] / 2 + 1e-9, "checker field: both colours, finite, metric (|f| <= half a cell)"
    seam = np.array([[0.1, r.CHECK["toe_y"], 0.06]]) / S
    assert abs(r.r_checker(seam)[0]) < 1e-9, "the checker is zero on the toe seam line"
    # finger_w never underflows: a vertex 12 cm from every finger bone (a huge palm) still goes to its nearest bone, not to the fallback
    P = RIG.head("DEF-hand.L")[None] + np.array([[0.0, 0.0, 0.12]])
    W = weights.finger_w(P + np.array([[0.2, 0.0, 0.0]]), RIG)
    assert abs(W.sum() - 1.0) < 1e-9, "far finger vertex keeps unit weight (sum %.3g)" % W.sum()
    segs = [b for b in RIG.joints if b.endswith(".L") and (b.startswith("DEF-f_") or b.startswith("DEF-thumb") or b == "DEF-hand.L")]
    dist = []
    for b in segs:
        h0, t0 = RIG.rest[b]
        tt = np.clip(((P[0] + [0.2, 0.0, 0.0] - h0) @ (t0 - h0)) / ((t0 - h0) @ (t0 - h0)), 0, 1)
        dist.append(np.linalg.norm(P[0] + [0.2, 0.0, 0.0] - (h0 + tt * (t0 - h0))))
    assert JOINTS[int(W[0].argmax())] == segs[int(np.argmin(dist))] and W[0].max() > 0.25 and abs(W[0].sum() - 1.0) < 1e-9, "the far vertex goes to its nearest finger segment (got %s, want %s)" % (JOINTS[int(W[0].argmax())], segs[int(np.argmin(dist))])
    # the head blends spine.003 -> head (no neck): inside the neck cylinder the weight runs from DEF-spine.003 at its joint to DEF-head, and a point above is rigid
    V = np.array([[0.0, 0.0, RIG.head("DEF-spine.003")[2] + 0.02], [0.0, 0.0, RIG.head("DEF-head")[2] + 0.04]])
    Wh = weights.head_w(V, RIG, "DEF-spine.003", r.NECK_R)
    assert Wh[0, RIG.index["DEF-spine.003"]] > 0.8 and Wh[1, RIG.index["DEF-head"]] == 1.0, "head blends from spine.003 (got %s)" % Wh[0, [RIG.index["DEF-spine.003"], RIG.index["DEF-head"]]]
    # the "flex" detail rule (drawstrings): per-vertex nearest weights, where "nearest" averages a connected island
    zs = [RIG.head("DEF-spine.001")[2], RIG.head("DEF-spine.003")[2]]
    CV = np.array([[0.0, 0.0, zs[0]], [0.0, 0.0, zs[1]]])
    CW = np.zeros((2, len(JOINTS)))
    CW[0, RIG.index["DEF-spine.001"]] = 1.0
    CW[1, RIG.index["DEF-spine.003"]] = 1.0
    Vd = np.array([[0.0, -0.01, zs[0]], [0.0, -0.01, zs[1]], [0.01, -0.01, zs[1]]])
    Td = np.array([[0, 1, 2]])
    Wn = weights.dense_of(*weights.weigh(dict(name="d", rule="nearest", tags={"detail"}), Vd, Td, RIG, (CV, CW)), len(JOINTS))
    Wv = weights.dense_of(*weights.weigh(dict(name="d", rule="nearest_v", tags={"detail"}), Vd, Td, RIG, (CV, CW)), len(JOINTS))
    assert np.allclose(Wn[0], Wn[1]) and not np.allclose(Wv[0], Wv[1]) and Wv[0, RIG.index["DEF-spine.001"]] == 1.0, "nearest averages the island, nearest_v keeps each vertex's own weights"
    # every field shell is extracted whole (the field is outside on every face of its box)
    sh_all = r.shells(RIG)
    for sh in sh_all:
        lo, hi = (np.array(v, float) for v in sh["box"])
        h = 0.012
        for ax in range(3):
            for end in (lo[ax], hi[ax]):
                if ax == 0 and sh["sym"] is True and end <= 1e-9:
                    continue
                g = [np.arange(lo[k], hi[k] + h, h) if k != ax else np.array([end]) for k in range(3)]
                Q = np.stack(np.meshgrid(*g, indexing="ij"), -1).reshape(-1, 3)
                if sh["sym"] is True:
                    Q[:, 0] = np.abs(Q[:, 0])
                d = sh["field"].eval_points(Q)
                assert d.min() > 0, "dart shell %s: its field is inside on the box face %s = %.3f, at %s" % (sh["name"], "xyz"[ax], end, Q[d.argmin()].round(3))
    assert all(sh["node"] == "body" for sh in sh_all), "no tail nodes"
    kits = {(sh["name"], sh["kit"]) for sh in sh_all}
    assert ("hoodie", 1) in kits and ("hood", 1) in kits and not any(k for n, k in kits if n not in ("hoodie", "hood")), "kit 1 = the hoodie body, sleeves and hood only"
    assert any(rg[1] == "hoodie" and rg[3] == 2 for rg in r.REGIONS), "the sleeve stripes are kit 2"
    # the hand fingers are on the finger bones: the +x hand field is inside at the middle of every finger bone and at every bulb centre
    Hf = r.hands_field(RIG)
    for fg in ("index", "middle", "ring", "pinky"):
        mid = (RIG.head("DEF-f_%s.02.L" % fg) + RIG.tail("DEF-f_%s.02.L" % fg)) / 2
        assert Hf.eval_points(mid[None])[0] < -0.005, "the %s finger runs along its bone (field %.4f)" % (fg, Hf.eval_points(mid[None])[0])
    assert len(r.TIPS) == 5 and Hf.eval_points(np.array(r.TIPS) / S).max() < -0.01, "five bulb tips, inside the hand field"
    # the bulbs are weighted to their own .03 bones (thumb included), through the weigh rule with the shell's runs, mirrored side too
    hs = [x for x in sh_all if x["name"] == "hands"][0]
    Tp = np.array(r.TIPS) / S
    Vb = np.concatenate([Tp, Tp * [-1, 1, 1]])
    Jb, Wb = weights.weigh(dict(name="hands", rule="hands", tags=set(), bulbs=hs["bulbs"]), Vb, np.zeros((0, 3), dtype=np.int64), RIG)
    want = ["DEF-f_%s.03.%s" % (fg, sd) for sd in "LR" for fg in ("index", "middle", "ring", "pinky")]
    want.insert(4, "DEF-thumb.03.L"); want.append("DEF-thumb.03.R")
    for k in range(10):
        got = JOINTS[int(Jb[k][int(Wb[k].argmax())])]
        assert got == want[k] and Wb[k].max() > 0.95, "bulb %d follows its own .03 bone: got %s %.2f, want %s" % (k, got, Wb[k].max(), want[k])
    Wp = weights.finger_w(Tp, RIG)        # without the runs the fanned middle bulb goes to its neighbour (why the runs exist)
    assert JOINTS[int(Wp[1].argmax())] != "DEF-f_middle.03.L", "the fan puts the middle bulb nearer another finger: the runs are needed"
    tail_of_last = np.array([RIG.tail("DEF-f_%s.03.L" % fg) for fg in ("index", "middle", "ring", "pinky")])
    for tp, tl in zip(r.TIPS[:4], tail_of_last):
        assert 0.04 < np.linalg.norm(tp / S - tl) < 0.16, "the bulbs are past the .03 tips (the shifted Gaussian of finger_w still gives them the .03 weight)"


def test_ringo():
    """Ringo: budget, every field shell extracted whole, kit layout, fingers on the finger bones, rings on the fingers, open-toe layout, the curled tail, hair spikes deterministic."""
    from crew import recipes
    r = recipes.load("ringo")
    assert sum(r.BUDGET.values()) <= verify.TOTAL_TRIS and r.TAIL is True and r.SQUASH is None
    sh_all = r.shells(RIG)
    for sh in sh_all:
        if sh["field"] is None:
            continue
        lo, hi = (np.array(v, float) for v in sh["box"])
        h = 0.012
        for ax in range(3):
            for end in (lo[ax], hi[ax]):
                if ax == 0 and sh["sym"] is True and end <= 1e-9:
                    continue
                g = [np.arange(lo[k], hi[k] + h, h) if k != ax else np.array([end]) for k in range(3)]
                Q = np.stack(np.meshgrid(*g, indexing="ij"), -1).reshape(-1, 3)
                if sh["sym"] is True:
                    Q[:, 0] = np.abs(Q[:, 0])
                d = sh["field"].eval_points(Q)
                assert d.min() > 0, "ringo shell %s: its field is inside on the box face %s = %.3f, at %s" % (sh["name"], "xyz"[ax], end, Q[d.argmin()].round(3))
    kits = {(sh["name"], sh["kit"]) for sh in sh_all}
    assert ("bomber", 1) in kits and ("cuffs", 2) in kits and ("collar", 2) in kits and not any(k for n, k in kits if n not in ("bomber", "cuffs", "collar")), "kit 1 = the bomber, kit 2 = cuffs and collar (+ the hem band detail)"
    assert r.d_hem()[0]["kit"] == 2
    # the fingers run along their bones and the rings sit on them (the ring axis is the bone, the centre is inside the finger field)
    Hf = r.hands_field(RIG)
    for fg in ("index", "middle", "ring", "pinky"):
        mid = (RIG.head("DEF-f_%s.02.L" % fg) + RIG.tail("DEF-f_%s.02.L" % fg)) / 2
        assert Hf.eval_points(mid[None])[0] < -0.005, "ringo %s finger runs along its bone" % fg
    assert len(r.RINGS) == 7
    for a, b, t, rad in r.RINGS:
        assert Hf.eval_points((a + (b - a) * t)[None])[0] < -0.008, "a ring is centred on a finger"
    assert len(r.d_rings()) == 14, "7 rings per hand (two on the index and middle fingers)"
    # open toes: the toe cluster reaches past the sneaker front, within the toe_reach window (0.214 +- 0.025 ahead of DEF-foot)
    toes = [s for s in sh_all if s["name"] == "toes"][0]["field"]
    shoe = [s for s in sh_all if s["name"] == "shoes"][0]["field"]
    Pf = np.array([[r.BX - 0.018, -0.17, 0.058]])
    assert toes.eval_points(Pf)[0] < 0 and shoe.eval_points(Pf)[0] > 0, "the big toe sticks out in front of the sneaker"
    # the tail curls: the tip comes back toward the body (y decreases over the last segments) and rises
    tp = np.array(r.TAIL_PATH)
    assert tp[-1, 1] < tp[:, 1].max() - 0.05 and tp[-1, 2] > tp[:, 2].min() + 0.1, "TAIL_PATH ends in a curl"
    assert len(r.TAIL_R) == len(r.TAIL_PATH) and len(r.TAIL_KART_SEAT) == len(r.TAIL_KART_R)
    # the hair: deterministic, on the cranium, swept up
    a1, a2 = r.hair_spikes(), r.hair_spikes()
    assert len(a1) == 19 and all(np.allclose(x[0], y[0]) and np.allclose(x[1], y[1]) for x, y in zip(a1, a2)), "hair spikes are seeded"
    assert all(d[2] > 0.5 for _, d, _, _ in a1), "every spike points up"


def test_christy():
    """Christy: the long neck column (weights and verify), budget, kit layout, every field shell extracted whole, lapels on the jacket front, whiskers cheap, details find their surface."""
    from crew import recipes
    r = recipes.load("christy")
    assert sum(r.BUDGET.values()) <= verify.TOTAL_TRIS and r.TAIL is True and r.SQUASH is None
    # the neck column: with col the blend runs up to the column top; above it everything is 100 % head, below it a vertex on the axis is mostly neck; without col nothing changes
    ih, inn = RIG.index["DEF-head"], RIG.index["DEF-neck"]
    ny = RIG.head("DEF-neck")[1]
    V = np.array([[0.0, ny, 1.55], [0.0, ny, r.NECK_COL + 0.01], [0.0, ny, 1.60]])
    Wc = weights.head_w(V, RIG, "DEF-neck", r.NECK_R, r.NECK_COL)
    W0 = weights.head_w(V, RIG, "DEF-neck", r.NECK_R)
    assert Wc[1, ih] == 1.0 and Wc[0, inn] > 0.5 and Wc[0, ih] < 0.5, "inside the long column the neck still carries weight at 1.55 (neck %.2f)" % Wc[0, inn]
    assert W0[2, ih] == 1.0 and abs(W0[0, ih] - 0.5) < 0.01 and Wc[2, ih] < 0.9, "without col the default blend is unchanged: 50 %% head at z 1.55, rigid from 1.60 (pinned values)"
    assert Wc[2, inn] < Wc[0, inn], "the neck share falls with height along the column"
    assert weights.in_cylinder(V, RIG, "DEF-neck", r.NECK_R, r.NECK_COL).tolist() == [True, False, True]
    sh_all = r.shells(RIG)
    for sh in sh_all:
        if sh["field"] is None:
            continue
        lo, hi = (np.array(v, float) for v in sh["box"])
        h = 0.012
        for ax in range(3):
            for end in (lo[ax], hi[ax]):
                if ax == 0 and sh["sym"] is True and end <= 1e-9:
                    continue
                g = [np.arange(lo[k], hi[k] + h, h) if k != ax else np.array([end]) for k in range(3)]
                Q = np.stack(np.meshgrid(*g, indexing="ij"), -1).reshape(-1, 3)
                if sh["sym"] is True:
                    Q[:, 0] = np.abs(Q[:, 0])
                d = sh["field"].eval_points(Q)
                assert d.min() > 0, "christy shell %s: its field is inside on the box face %s = %.3f, at %s" % (sh["name"], "xyz"[ax], end, Q[d.argmin()].round(3))
    hd = [s for s in sh_all if s["name"] == "head"][0]
    assert hd["neck_col"] == r.NECK_COL and r.VERIFY["neck_col"] == r.NECK_COL, "the head shell and verify share the column top"
    kits = {(s["name"], s["kit"]) for s in sh_all}
    assert ("jacket", 1) in kits and not any(k for n, k in kits if n != "jacket"), "kit 1 = the jacket only (lapels are a detail)"
    lap = r.d_lapels()
    assert len(lap) == 2 and all(d["kit"] == 2 for d in lap), "kit 2 = the lapels"
    for d in lap:
        Vl = d["mesh"][0]
        Tl = d["mesh"][1]
        edge = np.linalg.norm(Vl[Tl] - Vl[np.roll(Tl, -1, 1)], axis=2).max()
        assert edge < 0.12, "no lapel triangle spans a jump (an edge of %.3f m: a row marched past the chest onto the arm leaves a flap)" % edge
        assert Vl[:, 1].max() < 0.08, "the lapels lie on the front of the jacket, not marched onto its back (max y %.3f)" % Vl[:, 1].max()
    wh = r.d_whiskers()
    assert len(wh) == 6 and sum(len(d["mesh"][1]) for d in wh) <= 300, "3 whiskers per side, at most 300 triangles"
    assert all("head" in d["tags"] for d in wh + r.d_toothpick() + r.d_eyes())
    assert len(r.d_ring()) == 1 and len(r.RINGS) == 1


def test_silk():
    """Silk: the extended rig, the S-neck column (axis cylinder, head_spr_w weights), the chains, budget, kit layout, details find their surface."""
    from crew import recipes
    r = recipes.load("silk")
    assert sum(r.BUDGET.values()) <= verify.TOTAL_TRIS and r.TAIL is True and r.SQUASH is None
    assert [c[0] for c in r.CHAINS] == ["SPR_neck", "SPR_tail"] and len(r.NECK_PTS) == 6 and len(r.TAIL_PATH) == 11 and len(r.TAIL_R) == 11
    assert r.NECK_BONES == ["SPR_neck_%d" % i for i in range(1, 6)] and r.TAIL_BONES == ["SPR_tail_%d" % i for i in range(1, 11)]
    # the extended rig keeps the 53 as they were and appends the chain bones with their own heads and tails
    pts = r.NECK_PTS
    ext = [(n, pts[i], pts[i + 1], "DEF-neck" if i == 0 else r.NECK_BONES[i - 1]) for i, n in enumerate(r.NECK_BONES)]
    rx = RIG.extended(ext)
    assert r.NECK_R == 0.155 and len(pts) == 6 and abs(max(p[1] for p in pts) - min(p[1] for p in pts) - 0.115) < 0.01, "an 11 cm S: the neck bulge spans 11.5 cm in y"
    assert max(abs(p[1]) for p in pts) > 0.1 and r.NECK_RAD[-1] >= r.NECK_RAD[-2] and r.NECK_RAD[-1] > 0.1, "the neck widens into the jaw"
    tp = np.array(r.TAIL_PATH)
    assert 1.8 < np.linalg.norm(np.diff(tp, axis=0), axis=1).sum() < 2.2 and r.TAIL_R[0] == 0.11 and r.TAIL_R[-1] == 0.02, "a tail about 1.9 m long, 11 cm thick at the hem down to 2 cm"
    assert (tp[4:, 2] - np.array(r.TAIL_R[4:]) * r.TAIL_SC[2] >= 0.005).all(), "the ground loop keeps the tail underside above z 0.005 (sole check)"
    assert (tp[:, 1] > -0.25).all() and (tp[tp[:, 2] < 0.2][:, 0] > 0.0).all() and (tp[tp[:, 1] < 0.0][:, 0] >= 0.2).all(), "the ground loop is behind and outside the left foot, ending beside the toe (x >= 0.2 ahead of the hips)"
    assert r.BUDGET == dict(body=17400, tail=2000, tail_kart=500)
    assert rx.joints[:53] == RIG.joints and rx.joints[53:] == r.NECK_BONES and rx.index["SPR_neck_5"] == 57
    assert np.allclose(rx.head("SPR_neck_1"), pts[0]) and np.allclose(rx.tail("SPR_neck_5"), pts[5]) and np.allclose(rx.tail("DEF-neck"), RIG.tail("DEF-neck"))
    # the S-neck column: the cylinder follows the polyline (a point 9 cm off the straight axis at the bulge is inside, 17 cm in front is outside), the straight one would not agree
    zb = pts[3][2]
    V = np.array([[0.0, pts[3][1] + 0.09, zb], [0.0, pts[3][1] - 0.17, zb], [0.0, pts[3][1], r.NECK_COL + 0.02]])
    assert weights.in_cylinder(V, RIG, "DEF-neck", r.NECK_R, r.NECK_COL, r.NECK_PTS).tolist() == [True, False, False]
    Vf = np.array([[0.0, pts[3][1] - 0.10, zb]])
    assert weights.in_cylinder(Vf, RIG, "DEF-neck", r.NECK_R, r.NECK_COL, r.NECK_PTS)[0] and not weights.in_cylinder(Vf, RIG, "DEF-neck", r.NECK_R, r.NECK_COL)[0], "the straight cylinder would miss the bulge (the axis argument matters)"
    # weights: on the chain mid-neck is the chain, above the column everything is DEF-head, at the base DEF-neck, outside the column rigid head, rows sum to 1
    A = np.array([[0.0, pts[2][1], pts[2][2]], [0.0, pts[0][1], pts[0][2] - 0.01], [0.0, pts[3][1], r.NECK_COL + 0.01], [0.3, 0.0, 1.8]])
    W = weights.head_spr_w(A, rx, r.NECK_BONES, r.NECK_R, r.NECK_COL, r.NECK_PTS, r.NECK_BLEND)
    spr = [rx.index[b] for b in r.NECK_BONES]
    assert np.allclose(W.sum(1), 1.0)
    assert W[0, spr].sum() > 0.95 and W[1, rx.index["DEF-neck"]] > 0.99 and W[2, rx.index["DEF-head"]] > 0.99 and W[3, rx.index["DEF-head"]] == 1.0
    top = np.array([[0.0, pts[3][1], r.NECK_COL - 0.04]])
    Wt = weights.head_spr_w(top, rx, r.NECK_BONES, r.NECK_R, r.NECK_COL, r.NECK_PTS, r.NECK_BLEND)
    assert 0.1 < Wt[0, rx.index["DEF-head"]] < 0.9 and Wt[0, spr].sum() > 0.1, "the join: a blend between SPR_neck and DEF-head"
    tl = [(n, r.TAIL_PATH[i], r.TAIL_PATH[i + 1], "DEF-hips" if i == 0 else r.TAIL_BONES[i - 1]) for i, n in enumerate(r.TAIL_BONES)]
    rt = rx.extended(tl)
    Wl = weights.chain_spr_w(np.array([r.TAIL_PATH[6]]), r.TAIL_BONES, rt)
    assert abs(Wl.sum() - 1) < 1e-9 and Wl[0, rt.index["SPR_tail_6"]] + Wl[0, rt.index["SPR_tail_7"]] > 0.99
    sh_all = r.shells(RIG)
    hd = [s for s in sh_all if s["name"] == "head"][0]
    assert hd["rule"] == "head_spr" and hd["chain"] == r.NECK_BONES and hd["neck_axis"] == r.NECK_PTS and r.VERIFY["neck_col"] == hd["neck_col"]
    tl_ = [s for s in sh_all if s["name"] == "tail"][0]
    assert tl_["rule"] == "chain_spr:SPR_tail" and tl_["chain"] == r.TAIL_BONES
    assert [s["rule"] for s in sh_all if s["name"] == "tail_kart"] == ["hips"], "tail_kart stays on DEF-hips"
    kits = {(s["name"], s["kit"]) for s in sh_all if s["kit"]}
    assert kits == {("jacket", 1), ("cuffs", 2)}
    tr = r.d_trim()
    assert tr and all(d["kit"] == 2 for d in tr)
    gl = r.d_glasses()
    assert len(gl) == 7 and sum(len(d["mesh"][1]) for d in gl) <= 600, "glasses: 2 frames, 2 lenses, 2 arms and a bridge, cheap"
    eyes = r.d_eyes()
    assert len(eyes) == 4 and {d["swatch"] for d in eyes} == {"eyeball", "slit"} and all("head" in d["tags"] for d in eyes + gl + r.d_mouth())
    Ve = [d["mesh"][0] for d in eyes if d["swatch"] == "eyeball"]
    assert all(abs(abs(v[:, 0].mean()) - 0.112) < 0.03 and v[:, 2].mean() > 2.0 for v in Ve), "the eyes sit on the sides of the head, not under the glasses"
    Vl = [d["mesh"][0] for d in gl if d["swatch"] == "lens"]
    assert all(v[:, 1].mean() < -0.15 for v in Vl) and all(abs(abs(v[:, 0].mean()) - 0.058) < 0.01 for v in Vl), "the lenses are on the snout bridge, in front of the eyes"
    ys = np.concatenate([d["mesh"][0][:, 1] for d in r.d_mouth()])
    assert ys.min() < -0.28 and ys.max() > 0.02, "the mouth line runs from the snout tip to the jaw hinge"
    hm = [d for d in r.d_trim() if d["name"] == "hem"][0]
    Vh = hm["mesh"][0][np.unique(hm["mesh"][1])]
    assert not ((Vh[:, 1] < 0) & (np.abs(Vh[:, 0]) < r._v_half(r.HEM_Z))).any(), "the hem band is open at the front"
    hd_ = [s for s in sh_all if s["name"] == "head"][0]
    assert max(abs(r.ANCHORS["cheek_x"]) + r.ANCHORS["cheek_r"][0], r.ANCHORS["cranium_r"][0]) > r.ANCHORS["snout_up"][1] + 0.05 and r.ANCHORS["snout_lo"][1] == r.ANCHORS["snout_up"][1], "a wedge: widest at the jaw hinge, both jaws equally wide"
    assert max(len(d["mesh"][1]) for d in gl if d["swatch"] == "lens") >= 60, "round lenses (16-gon prisms), not boxes"
    assert len(r.d_rings()) == 6 and len(r.d_tongue()) == 3
    from crew import palette
    pal = palette.CAST["silk"]
    assert pal["skin2"] == "#b5707a" and pal["jacket"] == "#23232a" and pal["sole"] == "#f4f1e8", "palette: the approved diamond colour, the brief's jacket and sole"
    # the diamonds: 70 % of a cell wide with pale lines between (negative inside, positive on the net)
    u = np.linspace(0, 0.16, 801)
    d = r._net(u, np.zeros_like(u), 0.08)
    assert 0.3 < (d < 0).mean() < 0.7 and (d > 0).any() and abs((r._net(np.array([0.0]), np.array([0.0]), 0.08)[0]) - 0.0) < 0.2


def test_islands():
    """A spot smaller than two edges (a vertex star on a 1.5 cm grid) is relabelled to the surroundings; a big region stays."""
    n = 13
    g = np.arange(n) * 0.015
    V = np.array([[x, y, 0.0] for y in g for x in g])
    T = np.array([t for j in range(n - 1) for i in range(n - 1) for t in ([j * n + i, j * n + i + 1, (j + 1) * n + i + 1], [j * n + i, (j + 1) * n + i + 1, (j + 1) * n + i])])
    c = V[6 * n + 6]
    star = lambda P: np.linalg.norm(P - c, axis=1) - 0.006                      # radius 6 mm round one vertex (113 mm2): a star of slivers
    half = lambda P: P[:, 0] - 0.12                                              # x < 0.12 painted: a big region
    sh = dict(swatch="a", kit=0, region=1)
    sw = {"a": "#ffffff", "b": "#000000", "c": "#ff0000"}
    out = paint.paint(V, T, sh, [("b", "q", star, 0, 2)], sw)
    assert set(np.unique(out["region"])) == {1.0}, "the star island is relabelled (regions %s)" % np.unique(out["region"])
    out = paint.paint(V, T, sh, [("b", "q", star, 0, 2), ("c", "q", half, 0, 3)], sw)
    assert set(np.unique(out["region"])) == {1.0, 3.0}, "the big region stays, the island goes (regions %s)" % np.unique(out["region"])
    strip = lambda P: np.maximum(np.abs(P[:, 1] - 0.0905) - 0.002, np.abs(P[:, 0] - 0.09) - 0.04)           # a 4 mm x 8 cm dash (320 mm2, thin)
    out = paint.paint(V, T, sh, [("b", "q", strip, 0, 2)], sw)
    assert set(np.unique(out["region"])) == {1.0}, "a thin dash under 400 mm2 is relabelled (regions %s)" % np.unique(out["region"])
    big = lambda P: np.linalg.norm(P - c, axis=1) - 0.05                          # 10 cm disc: stays
    assert 2.0 in set(np.unique(paint.paint(V, T, sh, [("b", "q", big, 0, 2)], sw)["region"])), "a big disc is not an island"


def test_sdfkit():
    F = sdfkit.Field()
    F.add(sdfkit.cap((0.09, 0, 0.9), (0.09, 0, 0.3), 0.07), 0)
    lo, hi = (0.0, -0.15, 0.2), (0.25, 0.15, 1.0)
    Vh, Qh = sdfkit.extract(F, lo, hi, 0.01, False)
    Vm, Qm = sdfkit.extract(F, lo, hi, 0.01, "mesh")
    assert len(Vm) == 2 * len(Vh) and len(Qm) == 2 * len(Qh)
    assert abs(np.abs(Vm[:, 0]).min() - Vh[:, 0].min()) < 1e-9, "min |x| of the mirrored mesh is the leg field's own min x"
    assert Vh[:, 0].min() > 0.01 and (Vm[:len(Vh), 0] > 0).all() and (Vm[len(Vh):, 0] < 0).all(), "two shells, none across the midline"
    # faces of the mirror point outwards too: signed volumes of the two halves are equal
    vol = lambda V, Q: sum(np.dot(V[q[0]], np.cross(V[q[1]], V[q[2]])) + np.dot(V[q[0]], np.cross(V[q[2]], V[q[3]])) for q in Q) / 6.0
    assert abs(vol(Vm, Qm[:len(Qh)]) - vol(Vm, Qm[len(Qh):])) < 1e-6, "mirrored faces keep their orientation (reversed winding)"


def test_iso_cut():
    V = np.array([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], float)
    T = np.array([[0, 1, 2], [0, 2, 3]])
    fn = lambda P: P[:, 0] - 0.3
    V2, T2, inside, parent = paint.iso_cut(V, T, fn)
    P = V2[T2]
    cen = P.mean(1)
    assert ((fn(cen) < 0) == inside).all(), "labels match the centroids"
    d = fn(V2)
    for k, t in enumerate(T2):
        ds = d[t]
        assert (ds <= 0.02).all() if inside[k] else (ds >= -0.02).all(), "no triangle straddles the cut (bisection leaves 1/64 of an edge)"
    area = 0.5 * np.linalg.norm(np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), axis=1)
    assert abs(area.sum() - 1.0) < 1e-9 and abs(area[inside].sum() - 0.3) < 0.01, "the cut keeps the area and puts it where x < 0.3"
    # a curved field on a coarse grid: the crossings lie on the true circle (bisection), not at the edge midpoints
    g = np.linspace(0, 1, 6)
    GV = np.array([[x, y, 0.0] for y in g for x in g])
    GT = np.array([t for j in range(5) for i in range(5) for t in ([j * 6 + i, j * 6 + i + 1, (j + 1) * 6 + i + 1], [j * 6 + i, (j + 1) * 6 + i + 1, (j + 1) * 6 + i])])
    circ = lambda P: np.hypot(P[:, 0] - 0.5, P[:, 1] - 0.5) - 0.33
    V3, T3, ins3, par3 = paint.iso_cut(GV, GT, circ)
    new = V3[len(GV):]
    assert len(new) and np.abs(circ(new)).max() < 0.33 / 64 * 0.6, "cut vertices lie on the true zero level (max error %.4f)" % np.abs(circ(new)).max()
    assert (parent < len(T)).all()
    # colours: one colour per vertex after the split, a vertex on the cut line is split in two
    sh = dict(swatch="a", kit=0, region=1)
    sw = {"a": "#ffffff", "b": "#000000"}
    out = paint.paint(V, T, sh, [("b", "q", fn, 2, 3)], sw)
    assert set(np.unique(out["region"])) == {1.0, 3.0} and set(np.unique(out["kit"])) == {0.0, 2.0}
    assert (out["col"][out["region"] == 3] == 0).all() and (out["col"][out["region"] == 1] == 1).all()
    assert len(out["V"]) > len(V2), "vertices on the boundary are split by label"


def synthetic_glb(path):
    """A tiny skinned GLB as Blender exports it: joints in its own order (B, SPR_x, A), float colour / weights, u8 joints, one material."""
    import json
    import struct
    arrays = [
        np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0]], np.float32),                                  # 0 POSITION
        np.array([[1, 0.5, 0, 1]] * 3, np.float32),                                               # 1 COLOR_0
        np.array([[0.5, 0.5, 0, 0], [1, 0, 0, 0], [0.25, 0.75, 0, 0]], np.float32),               # 2 WEIGHTS_0
        np.array([[0, 2, 0, 0], [2, 0, 0, 0], [0, 1, 0, 0]], np.uint8),                           # 3 JOINTS_0 (old order B, SPR_x, A)
        np.array([[0.0], [1.0], [2.0]], np.float32),                                              # 4 _KIT
        np.array([[0], [1], [2]], np.uint16),                                                     # 5 indices
    ]
    ibm = np.zeros((3, 4, 4), np.float32)
    for i in range(3):
        ibm[i] = np.eye(4)
        ibm[i, 3, 0] = i + 1                                                                      # column-major translation x = i + 1 marks the old joint
    arrays.append(ibm.reshape(3, 16))                                                             # 6 IBM
    kinds = [("VEC3", 5126), ("VEC4", 5126), ("VEC4", 5126), ("VEC4", 5121), ("SCALAR", 5126), ("SCALAR", 5123), ("MAT4", 5126)]
    binb, views, accs = b"", [], []
    for a, (t, ct) in zip(arrays, kinds):
        views.append(dict(buffer=0, byteOffset=len(binb), byteLength=a.nbytes))
        accs.append(dict(bufferView=len(views) - 1, componentType=ct, count=len(a), type=t))
        binb += a.tobytes()
    j = dict(asset=dict(version="2.0"), scene=0, scenes=[dict(nodes=[0])], buffers=[dict(byteLength=len(binb))], bufferViews=views, accessors=accs,
             materials=[dict(name="crew")], images=[], textures=[],
             nodes=[dict(name="Rig", children=[1, 2, 3, 4]), dict(name="B"), dict(name="SPR_x"), dict(name="A"), dict(name="body", mesh=0, skin=0)],
             skins=[dict(joints=[1, 2, 3], inverseBindMatrices=6)],
             meshes=[dict(primitives=[dict(attributes=dict(POSITION=0, COLOR_0=1, WEIGHTS_0=2, JOINTS_0=3, _KIT=4), indices=5, material=0)])])
    emit.write_glb(path, j, binb)


def test_finalize():
    import tempfile
    path = os.path.join(tempfile.mkdtemp(), "synthetic.glb")
    synthetic_glb(path)
    emit.finalize(path, ["A", "B", "SPR_x"], squash=(2.0, 1.0, 1.0))
    j, b = emit.read_glb(path)
    names = [j["nodes"][n]["name"] for n in j["skins"][0]["joints"]]
    assert names == ["A", "B", "SPR_x"], "joints reordered to the wanted order"
    p = j["meshes"][0]["primitives"][0]["attributes"]
    J = emit.accessor_array(j, b, p["JOINTS_0"])
    assert J[0].tolist() == [1, 0, 1, 1] and J[1].tolist() == [0, 1, 1, 1] and J[2].tolist() == [1, 2, 1, 1], "JOINTS_0 remapped old (B, SPR_x, A) -> new (A, B, SPR_x)"
    W = emit.accessor_array(j, b, p["WEIGHTS_0"])
    assert W.dtype == np.uint16 and (W.astype(np.int64).sum(1) == 65535).all() and j["accessors"][p["WEIGHTS_0"]]["normalized"]
    C = emit.accessor_array(j, b, p["COLOR_0"])
    assert C.dtype == np.uint16 and C[0].tolist() == [65535, 32768, 0, 65535]
    M = emit.accessor_array(j, b, j["skins"][0]["inverseBindMatrices"]).reshape(3, 4, 4)
    assert [M[i, 3, 0] for i in range(3)] == [3.0, 1.0, 2.0], "inverse binds follow their joints"
    assert all(M[i, 0, 0] == 0.5 and M[i, 1, 1] == 1.0 for i in range(3)), "squash: column 0 of every inverse bind divided by 2"
    assert j["nodes"][0]["scale"] == [2.0, 1.0, 1.0] and "images" not in j and "textures" not in j
    assert j["accessors"][p["POSITION"]]["max"] == [1.0, 1.0, 0.0]


def test_poses():
    """Celebrations (poses.py): every clip loops (t = 0 and t = length sample the same pose and hips height), names only the 53 joints (no SPR_), 2-3 s, whole sine cycles."""
    assert sorted(poses.CLIPS) == sorted(["snaps", "dart", "riot", "ringo", "silk", "christy"]), "one clip per character"
    for cid, clip in poses.CLIPS.items():
        a, b = poses.sample(clip, 0.0), poses.sample(clip, clip["length"])
        assert set(a) == set(b)
        for bone in a:
            dot = abs(sum(x * y for x, y in zip(a[bone], b[bone])))
            assert abs(dot - 1) < 1e-6, "%s: %s does not close the loop (dot %.8f)" % (cid, bone, dot)
        if clip.get("hips_z"):
            assert abs(clip["hips_z"](0) - clip["hips_z"](clip["length"])) < 1e-6, "%s: hips height does not close" % cid
        assert clip["keys"][0][1] == clip["keys"][-1][1] and clip["keys"][0][0] == 0 and clip["keys"][-1][0] == clip["length"], "%s: first key = last key, spanning the clip" % cid
        assert 2.0 <= clip["length"] <= 3.0, "%s: %s s outside 2-3 s" % (cid, clip["length"])
        for bone in poses.bones_of(clip):
            assert bone in JOINTS and not bone.startswith("SPR_"), "%s: %s is not one of the shared joints" % (cid, bone)
        for _bone, _ax, _amp, hz, _ph in clip["layers"]:
            assert abs(hz * clip["length"] - round(hz * clip["length"])) < 1e-9, "%s: %s Hz x %s s is not a whole number" % (cid, hz, clip["length"])
        assert all(t1 <= t2 for (t1, _), (t2, _) in zip(clip["keys"], clip["keys"][1:])), "%s: keys in time order" % cid
        for _t, name in clip["keys"]:
            assert name in poses.POSES, "%s: unknown pose %s" % (cid, name)
    for name, p in poses.POSES.items():
        for bone in p:
            assert bone in JOINTS and not bone.startswith("SPR_"), "pose %s: %s is not one of the shared joints" % (name, bone)


def test_warncount():
    """The build fails on any WARNING line, also one at the very end of the output with no newline (and one split over several writes)."""
    import io
    from crew.verify import WarnCount
    w = WarnCount(io.StringIO())
    w.write("fine\nWARNING: first\n")
    assert w.n == 1, "a terminated WARNING line is counted (got %d)" % w.n
    w.write("not a WARNING: mid-line\n")
    assert w.n == 1, "only lines that start with WARNING count (got %d)" % w.n
    w.write("WARNING: last, no new")
    w.write("line")
    assert w.n == 2, "a final WARNING line without a newline is counted (got %d)" % w.n
    w.write("\n")
    assert w.n == 2, "and only once when its newline arrives (got %d)" % w.n
    assert w.getvalue().count("WARNING") == 3, "the output passes through unchanged"
    w2 = WarnCount(io.StringIO())
    w2.write("clean build")
    assert w2.n == 0, "no warning, no count"


def main():
    test_warncount()
    test_poses()
    test_finalize()
    test_sdfkit()
    test_iso_cut()
    test_islands()
    test_weights()
    test_knee()
    test_pelvis()
    test_recipe()
    test_snaps()
    test_dart()
    test_ringo()
    test_christy()
    test_silk()
    test_leg()
    test_verify()
    print("crew_selftest ok")


if __name__ == "__main__":
    try:
        main()
    except BaseException:
        traceback.print_exc()
        sys.exit(1)
