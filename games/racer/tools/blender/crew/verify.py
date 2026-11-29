"""Python checks of the crew pipeline (docs/32 §3, plan Ruling 17): no render, no bpy. `check(res, rig, recipe)` returns the failures as `"<check>: <numbers>"`
strings (empty = pass); `build.py` prints them as `VERIFY FAIL <check>: ...`.

`res` = dict(shells=[dict(name, node, V, T, J (n,4), W (n,4), kit (n,), region (n,), tags)], joints=[names], rest={bone: (head, tail)}); `rig` = `rig.Rig` read
from anims.glb; `recipe` supplies `ANCHORS` (crotch_z), `BUDGET` (max triangles per node, optional) and `VERIFY` (overrides: `skip` = [check, ...],
`jaw_dz`, `neck_r` (neck cylinder radius, default 0.07; a shell may carry its own `neck_r`), `neck_col` (the neck column top z of a long neck; default DEF-head z + 0.051), `toe_reach` = (ahead, tolerance), `knee_verts`).

Checks: joints, rest, head_rigid, legs_own_side, weights, budget, sole, legs_apart, jaw_floor, toe_reach, kit_uniform, knee_density, leg_shoe_overlap.
"""
import numpy as np

from crew.weights import LEG_BONES, NECK_R, in_cylinder

TOTAL_TRIS = 20000
REST_TOL = 1e-5
KITS = (0.0, 1.0, 2.0)


def _tag(res, tag):
    return [s for s in res["shells"] if tag in s.get("tags", ())]



def check(res, rig, recipe):
    ov = dict(getattr(recipe, "VERIFY", {}) or {})
    skip = set(ov.get("skip", ()))
    out = []
    for name, fn in CHECKS:
        if name in skip:
            continue
        msg = fn(res, rig, recipe, ov)
        if msg:
            out.append("%s: %s" % (name, msg))
    return out


def c_joints(res, rig, recipe, ov):
    j = res["joints"]
    n = len(rig.joints)
    if list(j[:n]) != list(rig.joints):
        bad = [(i, a, b) for i, (a, b) in enumerate(zip(j, rig.joints)) if a != b]
        return "first %d joints differ from anims.glb at %d places, e.g. #%d is %s, wanted %s" % (n, len(bad), bad[0][0], bad[0][1], bad[0][2]) if bad else "joint list shorter than %d" % n
    extra = [x for x in j[n:] if not x.startswith("SPR_")]
    if extra:
        return "extra bones must be prefixed SPR_: %s" % extra
    if len(set(j)) != len(j):
        return "duplicate joint names"
    return None


def c_rest(res, rig, recipe, ov):
    worst, who = 0.0, None
    for name, (h, t) in rig.rest.items():
        got = res["rest"].get(name)
        if got is None:
            return "bone %s missing from the scene rest pose" % name
        d = float(np.abs(np.asarray(got[0]) - h).max())
        if d > worst:
            worst, who = d, name
    if worst > REST_TOL:
        return "%s head is %.6f m from anims.glb (limit %.0e)" % (who, worst, REST_TOL)
    return None


def c_head_rigid(res, rig, recipe, ov):
    neck = ov.get("neck", "DEF-neck")
    ih = res["joints"].index("DEF-head")
    worst, cnt = 1.0, 0
    for s in _tag(res, "head"):
        V = s["V"]
        wh = (s["W"] * (s["J"] == ih)).sum(1)
        bad = (~in_cylinder(V, rig, neck, (s.get("neck_r") or ov.get("neck_r", NECK_R)), s.get("neck_col") or ov.get("neck_col"), s.get("neck_axis") or ov.get("neck_axis"))) & (wh < 0.999)
        cnt += int(bad.sum())
        if bad.any():
            worst = min(worst, float(wh[bad].min()))
    if cnt:
        return "%d head-piece vertices outside the neck cylinder are not 100%% DEF-head (lowest head weight %.3f)" % (cnt, worst)
    return None


def _sides(res):
    names = res["joints"]
    isL = np.array([any(n == b + ".L" for b in LEG_BONES) for n in names])
    isR = np.array([any(n == b + ".R" for b in LEG_BONES) for n in names])
    return isL, isR


def c_legs_own_side(res, rig, recipe, ov):
    isL, isR = _sides(res)
    cnt, both, worst = 0, 0, 0.0
    names = {}
    for s in res["shells"]:
        wl = (s["W"] * isL[s["J"]]).sum(1)
        wr = (s["W"] * isR[s["J"]]).sum(1)
        x = s["V"][:, 0]
        b = (wl > 0.01) & (wr > 0.01)
        bad = b | ((x > 0.005) & (wr > 0.01)) | ((x < -0.005) & (wl > 0.01))
        cnt += int(bad.sum())
        both += int(b.sum())
        if bad.any():
            names[s["name"]] = int(bad.sum())
            worst = max(worst, float(np.where(x > 0, wr, wl)[bad].max()), float(np.minimum(wl, wr)[b].max()) if b.any() else 0.0)
    if cnt:
        return "%d vertices are weighted to the other leg (%d to both; worst other-side weight %.2f; shells %s)" % (cnt, both, worst, names)
    return None


def c_weights(res, rig, recipe, ov):
    nj = len(res["joints"])
    for s in res["shells"]:
        J, W = np.asarray(s["J"]), np.asarray(s["W"])
        if J.ndim != 2 or J.shape[1] > 4 or W.shape != J.shape:
            return "%s: %s influences per vertex (limit 4)" % (s["name"], J.shape[1] if J.ndim == 2 else "?")
        if J.size and (J.min() < 0 or J.max() >= nj):
            return "%s: joint index out of range" % s["name"]
        if W.size and W.min() < 0:
            return "%s: negative weight %.3f" % (s["name"], W.min())
        err = np.abs(W.sum(1) - 1.0)
        if err.size and err.max() > 1e-3:
            return "%s: weights not normalised (sum %.3f)" % (s["name"], W.sum(1)[err.argmax()])
    return None


def c_budget(res, rig, recipe, ov):
    per = {}
    for s in res["shells"]:
        per[s["node"]] = per.get(s["node"], 0) + len(s["T"])
    total = sum(per.values())
    lim = dict(getattr(recipe, "BUDGET", {}) or {})
    if total > TOTAL_TRIS:
        return "%d triangles (limit %d): %s" % (total, TOTAL_TRIS, per)
    over = {k: (v, lim[k]) for k, v in per.items() if k in lim and v > lim[k]}
    if over:
        return "node over its budget (tris, limit): %s" % over
    return None


def c_sole(res, rig, recipe, ov):
    lo = min([float(s["V"][:, 2].min()) for s in res["shells"] if s["node"] != "tail_kart" and len(s["V"])] or [0.0])
    if lo < -0.005:
        return "lowest vertex z = %.4f m (limit -0.005)" % lo
    return None


def c_legs_apart(res, rig, recipe, ov):
    cz = recipe.ANCHORS["crotch_z"]
    cnt, lo, zz, who = 0, 1.0, 0.0, ""
    for s in _tag(res, "legs"):
        V = s["V"]
        m = (np.abs(V[:, 0]) < 0.010) & (V[:, 2] < cz - 0.02)
        cnt += int(m.sum())
        if m.any():
            i = np.nonzero(m)[0][np.abs(V[m, 0]).argmin()]
            if abs(V[i, 0]) < lo:
                lo, zz, who = float(abs(V[i, 0])), float(V[i, 2]), s["name"]
    if cnt:
        return "%d leg vertices within 1 cm of the midline below the crotch (z < %.3f); closest |x| = %.4f at z = %.3f (shell %s)" % (cnt, cz - 0.02, lo, zz, who)
    return None


def c_jaw_floor(res, rig, recipe, ov):
    hz = rig.head("DEF-head")[2]
    lim = hz + ov.get("jaw_dz", 0.011)
    neck = ov.get("neck", "DEF-neck")
    cnt, lo, who, at = 0, 9.0, "", None
    for s in _tag(res, "head"):
        V = s["V"]
        m = (V[:, 2] < lim) & ~in_cylinder(V, rig, neck, (s.get("neck_r") or ov.get("neck_r", NECK_R)), s.get("neck_col") or ov.get("neck_col"), s.get("neck_axis") or ov.get("neck_axis"))
        cnt += int(m.sum())
        if m.any():
            if V[m, 2].min() < lo:
                lo, who, at = float(V[m, 2].min()), s["name"], V[m][V[m, 2].argmin()]
    if cnt:
        return "%d head vertices below z = %.3f (DEF-head z + %.3f) outside the neck cylinder; lowest z = %.3f at %s (shell %s)" % (cnt, lim, ov.get("jaw_dz", 0.011), lo, np.round(at, 3).tolist(), who)
    return None


def c_toe_reach(res, rig, recipe, ov):
    want, tol = ov.get("toe_reach", (0.214, 0.025))
    fy = rig.head("DEF-foot.L")[1]
    ahead = -9.0
    for s in _tag(res, "feet"):
        ahead = max(ahead, float(fy - s["V"][:, 1].min()))
    if ahead < -1:
        return "no shell is tagged feet"
    if abs(ahead - want) > tol:
        return "the shoe tip is %.3f m ahead of DEF-foot (want %.3f +- %.3f)" % (ahead, want, tol)
    return None


def c_kit_uniform(res, rig, recipe, ov):
    bad_t = 0
    for s in res["shells"]:
        T = s["T"]
        for key in ("kit", "region"):
            a = np.asarray(s[key])[T]
            bad_t += int((a.max(1) != a.min(1)).sum())
        if len(s["kit"]) and not np.isin(s["kit"], KITS).all():
            return "%s: _KIT values outside {0, 1, 2}" % s["name"]
        r = np.asarray(s["region"])
        if len(r) and (r.min() < 0 or r.max() > 31 or (r != np.rint(r)).any()):
            return "%s: _REGION outside the integers 0..31" % s["name"]
    if bad_t:
        return "%d triangles span more than one kit or region" % bad_t
    return None


def c_knee_density(res, rig, recipe, ov):
    """Body vertices in a 12 cm band around each knee joint (|dz| <= 6 cm, |dx| <= 13 cm, on the knee's own side of x = 0): enough loops to bend (start value, tuned in Task 2)."""
    need = ov.get("knee_verts", 80)
    P = np.concatenate([s["V"] for s in res["shells"] if s["node"] == "body"])
    low = []
    for side in ("L", "R"):
        k = rig.head("DEF-shin." + side)
        own = P[:, 0] >= 0 if side == "L" else P[:, 0] <= 0
        n = int((own & (np.abs(P[:, 2] - k[2]) <= 0.06) & (np.abs(P[:, 0] - k[0]) <= 0.13)).sum())
        if n < need:
            low.append("%s %d" % (side, n))
    if low:
        return "vertices within 6 cm of the knee joint height, want >= %d: %s" % (need, ", ".join(low))
    return None


def c_leg_shoe_overlap(res, rig, recipe, ov):
    """No air between a leg and its shoe: per side, the lowest vertex of the leg shells (tag `legs`, not `feet`) must be at or below the highest vertex of the foot shells (tag `feet`). A side without either kind is skipped."""
    legs = [s for s in _tag(res, "legs") if "feet" not in s.get("tags", ())]
    feet = _tag(res, "feet")
    bad = []
    for side, sg in (("L", 1), ("R", -1)):
        lo = [float(s["V"][s["V"][:, 0] * sg > 0, 2].min()) for s in legs if (s["V"][:, 0] * sg > 0).any()]
        hi = [float(s["V"][s["V"][:, 0] * sg > 0, 2].max()) for s in feet if (s["V"][:, 0] * sg > 0).any()]
        if lo and hi and min(lo) > max(hi):
            bad.append("%s: lowest leg vertex z %.3f above the highest shoe vertex z %.3f (gap %.3f m)" % (side, min(lo), max(hi), min(lo) - max(hi)))
    if bad:
        return "; ".join(bad)
    return None


CHECKS = [("joints", c_joints), ("rest", c_rest), ("head_rigid", c_head_rigid), ("legs_own_side", c_legs_own_side), ("weights", c_weights),
          ("budget", c_budget), ("sole", c_sole), ("legs_apart", c_legs_apart), ("jaw_floor", c_jaw_floor), ("toe_reach", c_toe_reach),
          ("kit_uniform", c_kit_uniform), ("knee_density", c_knee_density), ("leg_shoe_overlap", c_leg_shoe_overlap)]


class WarnCount:
    """Wraps stdout and counts the lines that start with WARNING (a recipe's march fallback: a detail placed on a guessed point). A build with any WARNING fails (docs/32 §3).
    `n` includes a last WARNING line that has no newline yet (a build that ends on one still fails)."""

    def __init__(self, out):
        self.out, self.done, self.buf = out, 0, ""

    @property
    def n(self):
        return self.done + (1 if self.buf.startswith("WARNING") else 0)

    def write(self, t):
        self.buf += t
        while "\n" in self.buf:
            line, self.buf = self.buf.split("\n", 1)
            if line.startswith("WARNING"):
                self.done += 1
        return self.out.write(t)

    def flush(self):
        self.out.flush()

    def __getattr__(self, k):
        return getattr(self.out, k)
