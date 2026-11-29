"""Analytic skin weights of the crew pipeline (docs/32 §3, plan "Weight rules"): weights come from the rule of the part that built each region, never
from an old skin. Numpy only; the `Rig` supplies bone heads and tails.

Rules (`shell["rule"]`): "body" (spine z-blend + arm limb blend, torso and sleeves), "legs" (thigh / shin / foot / toe, side by the sign of x),
"head" (100 % `DEF-head`, neck blend only inside the neck cylinder), "hands" (wrist blend + Gaussian proximity to the finger bones), "hips" (tails),
"rigid:<bone>", "nearest" (details: the weights of the nearest vertex of the body shells, one value per connected island), "chain_spr:<prefix>".
Smoothing runs over the shell's own edges (so only inside connected components); the result is the top 4 influences, normalised.
"""
import numpy as np

BLEND_D = 0.035
CH = ["DEF-hips", "DEF-spine.001", "DEF-spine.002", "DEF-spine.003", "DEF-neck", "DEF-head"]
CHILD = {"DEF-shoulder.L": "DEF-upper_arm.L", "DEF-shoulder.R": "DEF-upper_arm.R", "DEF-upper_arm.L": "DEF-forearm.L", "DEF-upper_arm.R": "DEF-forearm.R",
         "DEF-forearm.L": "DEF-hand.L", "DEF-forearm.R": "DEF-hand.R", "DEF-thigh.L": "DEF-shin.L", "DEF-thigh.R": "DEF-shin.R",
         "DEF-shin.L": "DEF-foot.L", "DEF-shin.R": "DEF-foot.R", "DEF-foot.L": "DEF-toe.L", "DEF-foot.R": "DEF-toe.R"}
PARENT = {"DEF-shoulder.L": "DEF-spine.003", "DEF-shoulder.R": "DEF-spine.003", "DEF-upper_arm.L": "DEF-shoulder.L", "DEF-upper_arm.R": "DEF-shoulder.R",
          "DEF-forearm.L": "DEF-upper_arm.L", "DEF-forearm.R": "DEF-upper_arm.R", "DEF-thigh.L": "DEF-hips", "DEF-thigh.R": "DEF-hips",
          "DEF-shin.L": "DEF-thigh.L", "DEF-shin.R": "DEF-thigh.R", "DEF-foot.L": "DEF-shin.L", "DEF-foot.R": "DEF-shin.R"}
LEG_BONES = ("DEF-thigh", "DEF-shin", "DEF-foot", "DEF-toe")


def ss(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _dense(wd, n, rig):
    W = np.zeros((n, len(rig.joints)))
    for k, w in wd.items():
        W[:, rig.index[k]] += w
    return W


def chain_w(z, rig, top="DEF-head"):
    """Spine polyline DEF-hips .. `top`: smoothstep blend of 2 * BLEND_D around each joint height (build_skins.py:353-358). -> {bone: array}."""
    ch = CH[:CH.index(top) + 1]
    s = [ss((z - (rig.head(b)[2] - BLEND_D)) / (2 * BLEND_D)) for b in ch[1:]]
    w = {ch[0]: 1 - s[0]}
    for k in range(1, len(ch) - 1):
        w[ch[k]] = s[k - 1] - s[k]
    w[ch[-1]] = s[-1]
    return w


def limb_w(bone, V, rig, parent=True):
    """Projection on the bone axis, blended with the parent over the first and the child over the last BLEND_D (build_skins.py:360-368). -> {bone: array}."""
    h, t = rig.rest[bone]
    if bone in CHILD:
        t = rig.head(CHILD[bone])
    ax = t - h
    L = float(np.linalg.norm(ax))
    ax = ax / L
    a = (V - h) @ ax
    wp = 1 - ss((a + BLEND_D) / (2 * BLEND_D)) if (parent and bone in PARENT) else np.zeros(len(V))
    wc = ss((a - (L - BLEND_D)) / (2 * BLEND_D)) if bone in CHILD else np.zeros(len(V))
    k = np.maximum(wp + wc, 1.0)
    wp, wc = wp / k, wc / k
    w = {bone: 1 - wp - wc}
    if parent and bone in PARENT:
        w[PARENT[bone]] = wp
    if bone in CHILD:
        w[CHILD[bone]] = wc
    return w, a, L


def _chain_limbs(bones, V, rig, parent=True):
    """Dense weights along a bone chain (arm: upper_arm -> forearm, leg: thigh -> shin -> foot): the first bone whose projection ends beyond the vertex."""
    n = len(V)
    W = np.zeros((n, len(rig.joints)))
    taken = np.zeros(n, bool)
    for i, b in enumerate(bones):
        wd, a, L = limb_w(b, V, rig, parent or i > 0)
        here = (a < L) & ~taken if i < len(bones) - 1 else ~taken
        W += _dense({k: np.where(here, v, 0.0) for k, v in wd.items()}, n, rig)
        taken |= here
    return W


def body_w(V, rig, top="DEF-neck"):
    """Torso + sleeves (garments, cuffs, tee): spine z-blend, and over the arm band the arm limb blend, mixed by an arm membership (x beyond the
    shoulder joint, z near the arm axis). Side by the sign of x. The chain stops at `top` (garments never follow the head)."""
    n = len(V)
    x, z = V[:, 0], V[:, 2]
    Wc = _dense(chain_w(z, rig, top), n, rig)
    m = ss((np.abs(x) - 0.20) / 0.12) * (1 - ss((np.abs(z - 1.44) - 0.10) / 0.10))
    Wa = np.zeros((n, len(rig.joints)))
    for S, sel in ((".L", x >= 0), (".R", x < 0)):
        if sel.any():
            Wa[sel] = _chain_limbs(["DEF-upper_arm" + S, "DEF-forearm" + S], V[sel], rig)
    return (1 - m)[:, None] * Wc + m[:, None] * Wa


KNEE_FRONT = (0.015, 0.02)     # (centre below the joint, half-width) m: the kneecap stays with the shin and holds its shape (plan Ruling 18)
KNEE_BACK = (-0.02, 0.05)      # centre above the joint: the back of the knee is pulled by the thigh and folds instead of collapsing
KNEE_F = 0.03                  # m of offset from the leg axis (along the facing direction) for f to reach +-1


def knee_profile(s, f):
    """Shin weight across the knee, in bone space. `s` = m along the thigh axis from the knee joint (+ toward the shin), `f` in [-1, 1] (+1 the front,
    -1 the back of the knee). Smoothstep inside each band, linear in `f`. Elbows keep the symmetric BLEND_D blend."""
    s = np.asarray(s, float)
    f = np.clip(np.asarray(f, float), -1.0, 1.0)
    front = ss((s - (KNEE_FRONT[0] - KNEE_FRONT[1])) / (2 * KNEE_FRONT[1]))
    back = ss((s - (KNEE_BACK[0] - KNEE_BACK[1])) / (2 * KNEE_BACK[1]))
    return 0.5 * (1 + f) * front + 0.5 * (1 - f) * back


def _leg_side(V, rig, S):
    """One leg: hips blend at the hip (symmetric), thigh -> shin by `knee_profile`, shin -> foot -> toe symmetric."""
    n = len(V)
    wd, a, L = limb_w("DEF-thigh" + S, V, rig)
    knee = rig.head("DEF-shin" + S)
    ax = rig.head("DEF-shin" + S) - rig.head("DEF-thigh" + S)
    ax = ax / np.linalg.norm(ax)
    fwd = np.array([0.0, -1.0, 0.0])
    fwd = fwd - (fwd @ ax) * ax
    fwd /= np.linalg.norm(fwd)
    f = np.clip(((V - knee) @ fwd) / KNEE_F, -1.0, 1.0)
    kp = knee_profile(a - L, f)
    W = np.zeros((n, len(rig.joints)))
    wh = wd["DEF-hips"]
    W[:, rig.index["DEF-hips"]] = wh
    W[:, rig.index["DEF-thigh" + S]] = (1 - wh) * (1 - kp)
    W += (1 - wh)[:, None] * kp[:, None] * _chain_limbs(["DEF-shin" + S, "DEF-foot" + S], V, rig, parent=False)
    return W


def leg_w(V, rig):
    """Legs and boots (and the pelvis): hips / thigh / shin / foot / toe, side by the sign of x (x >= 0 is the left leg)."""
    n = len(V)
    W = np.zeros((n, len(rig.joints)))
    for S, sel in ((".L", V[:, 0] >= 0), (".R", V[:, 0] < 0)):
        if sel.any():
            W[sel] = _leg_side(V[sel], rig, S)
    return W


NECK_R = 0.07


def _neck_axis(V, rig, neck, axis=None):
    """Radial distance of each vertex from the neck -> DEF-head axis (the axis is clamped to the segment, interpolated over z). `axis` (Silk's S-neck): a polyline of
    points (x, y, z) rising in z; the centre at a vertex is the polyline's (x, y) at its z (clamped at both ends) instead."""
    if axis is not None:
        A = np.asarray(axis, float)
        c = np.stack([np.interp(V[:, 2], A[:, 2], A[:, 0]), np.interp(V[:, 2], A[:, 2], A[:, 1])], 1)
        return np.linalg.norm(V[:, :2] - c, axis=1)
    n0, h0 = rig.head(neck), rig.head("DEF-head")
    s = np.clip((V[:, 2] - n0[2]) / (h0[2] - n0[2]), 0.0, 1.0)
    c = n0[None, :2] + s[:, None] * (h0[None, :2] - n0[None, :2])
    return np.linalg.norm(V[:, :2] - c, axis=1)


NAPE = 0.04                    # the cylinder is 4 cm wider behind the neck axis (more than NAPE_Y behind it): the nape bulge. Never in front: the jaw and throat get no allowance
NAPE_Y = 0.04


def _radius(V, rig, neck, radius, axis=None):
    if axis is not None:                                    # an S-neck: the nape allowance is taken behind the polyline at the vertex's own height
        A = np.asarray(axis, float)
        return radius + NAPE * (V[:, 1] > np.interp(V[:, 2], A[:, 2], A[:, 1]) + NAPE_Y)
    return radius + NAPE * (V[:, 1] > rig.head(neck)[1] + NAPE_Y)


def in_cylinder(V, rig, neck="DEF-neck", radius=NECK_R, col=None, axis=None):
    """The neck cylinder (docs/32 §2): radius `radius` around the `neck` -> DEF-head axis, up to DEF-head z + 0.051 (or `col`: the column top z of a long-necked character,
    Christy). A head piece is 100 % DEF-head outside it; the head_rigid and jaw_floor checks of verify.py read this same test. Below the neck joint the cylinder stays open
    (the neck cap down to the collar)."""
    top = rig.head("DEF-head")[2] + 0.051 if col is None else col
    return (_neck_axis(V, rig, neck, axis) <= _radius(V, rig, neck, radius, axis)) & (V[:, 2] <= top)


def neck_membership(V, rig, neck="DEF-neck", radius=NECK_R, axis=None):
    """0..1: 1 well inside the neck cylinder, falling smoothly to 0 at its wall over the inner 2 cm (no hard seam on the neck sides)."""
    r = _neck_axis(V, rig, neck, axis)
    return 1.0 - ss((r - (_radius(V, rig, neck, radius, axis) - 0.02)) / 0.02)


def head_w(V, rig, neck="DEF-neck", radius=NECK_R, col=None):
    """100 % DEF-head; inside the neck cylinder a neck -> head smoothstep over z (neck_z + 0.012 .. head_z + 0.031), weighted by the smooth cylinder membership.
    `col` (z, a long neck): the column runs up to `col` and the blend ends there instead (the neck bends over the whole column, the head above it is rigid)."""
    n = len(V)
    hz = rig.head("DEF-head")[2]
    nz = rig.head(neck)[2]
    t = ss((V[:, 2] - (nz + 0.012)) / ((hz + 0.031 if col is None else col) - (nz + 0.012)))
    m = np.where(V[:, 2] <= (hz + 0.051 if col is None else col), neck_membership(V, rig, neck, radius), 0.0)
    th = 1.0 - m * (1.0 - t)
    return _dense({"DEF-head": th, neck: 1 - th}, n, rig)


def head_spr_w(V, rig, names, radius, col, axis=None, blend=0.09, base=0.05, neck="DEF-neck"):
    """Silk's head shell: 100 % DEF-head, except in the neck column (the cylinder round `axis`, up to `col`) where the vertex follows the spring chain `names`
    (`chain_spr_w`) and fades into DEF-head over the top `blend` metres of the column (the join between SPR_neck_N and DEF-head: a longer fade shears less while the
    head rotates away from a still chain), and into `neck` over the lowest `base` metres from the neck joint down. The weight of the column falls to 0 at its wall
    (the smooth `neck_membership`), so a jaw beside the column stays rigid."""
    n = len(V)
    m = np.where(V[:, 2] <= col, neck_membership(V, rig, neck, radius, axis), 0.0)
    top = ss((V[:, 2] - (col - blend)) / blend)                 # 0 below the blend, 1 at the column top: the share of DEF-head
    low = 1.0 - ss((V[:, 2] - rig.head(neck)[2]) / base)        # 1 at and below the neck joint: the share of DEF-neck
    Ws = chain_spr_w(V, names, rig)
    Wc = Ws * ((1 - top) * (1 - low))[:, None]
    Wc[:, rig.index["DEF-head"]] += top
    Wc[:, rig.index[neck]] += (1 - top) * low
    Wh = np.zeros_like(Ws)
    Wh[:, rig.index["DEF-head"]] = 1.0
    return m[:, None] * Wc + (1 - m)[:, None] * Wh


def finger_w(V, rig):
    """Hands: forearm -> hand wrist blend up to x = 0.75, then Gaussian proximity to the finger segments (finish.py:141-154), side by the sign of x."""
    n = len(V)
    W = np.zeros((n, len(rig.joints)))
    for S, sg in ((".L", 1.0), (".R", -1.0)):
        sel = np.nonzero(V[:, 0] * sg >= 0)[0]
        if not len(sel):
            continue
        P = V[sel]
        Ww = _chain_limbs(["DEF-forearm" + S], P, rig)
        segs = [b for b in rig.joints if b.endswith(S) and (b.startswith("DEF-f_") or b.startswith("DEF-thumb") or b == "DEF-hand" + S)]
        D = np.zeros((len(sel), len(segs)))
        for i, b in enumerate(segs):
            h, t = rig.rest[b]
            ab = t - h
            tt = np.clip(((P - h) @ ab) / (ab @ ab), 0, 1)
            D[:, i] = np.linalg.norm(P - (h + tt[:, None] * ab), axis=1)
        G = np.exp(-((D ** 2 - (D.min(1, keepdims=True) ** 2)) / 0.016 ** 2))        # Gaussian 1.6 cm, shifted by the nearest distance: it never underflows (a huge palm, 8 cm from every bone, still weights its nearest one); the normalised result is the same
        Wp = np.zeros((len(sel), len(rig.joints)))
        for i, b in enumerate(segs):
            Wp[:, rig.index[b]] = G[:, i]
        Wp /= Wp.sum(1, keepdims=True)
        tm = np.clip((np.abs(P[:, 0]) - 0.75) / 0.03, 0, 1)[:, None]
        W[sel] = (1 - tm) * Ww + tm * Wp
    return W


def bulb_w(V, W, runs, rig):
    """Digit tips (Dart's bulb fingers): `runs` = [(bone, a, c, ra, rb)], the segment from the last bone tail `a` to the bulb centre `c` (model space) with its radius growing
    from `ra` to `rb`, `bone` the digit's `.03` bone. A vertex inside a run's radius (distance / local radius < 0.8, blended to 1.0) takes that bone alone: the fan spreads
    the bulbs so a bulb can sit nearer a neighbouring finger bone than its own, and plain proximity would give it to the neighbour. The run with the smallest relative
    distance wins. `W` (n, joints) dense, returned changed."""
    n = len(V)
    best = np.full(n, 9.0)
    who = np.full(n, -1)
    for k, (bone, a, c, ra, rb) in enumerate(runs):
        a, c = np.asarray(a, float), np.asarray(c, float)
        ab = c - a
        t = np.clip(((V - a) @ ab) / (ab @ ab), 0, 1)
        d = np.linalg.norm(V - (a + t[:, None] * ab), axis=1)
        q = d / (ra + (rb - ra) * t)
        upd = q < best
        best = np.where(upd, q, best)
        who = np.where(upd, k, who)
    m = (1.0 - ss((best - 0.8) / 0.2))[:, None]
    out = W * (1 - m)
    for k, (bone, *_r) in enumerate(runs):
        sel = who == k
        out[sel, rig.index[bone]] += m[sel, 0]
    return out


def chain_spr_w(V, names, rig):
    """Weights along a chain of bones `names` (root -> tip): linear between the two chain segments nearest to the vertex (tech.md §1)."""
    n = len(V)
    W = np.zeros((n, len(rig.joints)))
    u = np.zeros(n)
    best = np.full(n, 1e9)
    pts = [rig.head(names[0])] + [rig.tail(b) for b in names]
    for i, (a, b) in enumerate(zip(pts[:-1], pts[1:])):
        ab = b - a
        t = np.clip(((V - a) @ ab) / (ab @ ab), 0, 1)
        d = np.linalg.norm(V - (a + t[:, None] * ab), axis=1)
        upd = d < best
        best = np.where(upd, d, best)
        u = np.where(upd, i + t, u)
    f = np.clip(u - 0.5, 0, len(names) - 1)
    lo = np.floor(f).astype(int)
    hi = np.minimum(lo + 1, len(names) - 1)
    fr = f - lo
    for i, b in enumerate(names):
        W[:, rig.index[b]] = np.where(lo == i, 1 - fr, 0.0) + np.where(hi == i, fr, 0.0)
    return W


def components(nv, T):
    """Connected-component label (smallest vertex id) of every vertex of a triangle mesh."""
    a = np.concatenate([T[:, 0], T[:, 1], T[:, 2], T[:, 1], T[:, 2], T[:, 0]])
    b = np.concatenate([T[:, 1], T[:, 2], T[:, 0], T[:, 0], T[:, 1], T[:, 2]])
    lab = np.arange(nv)
    for _ in range(2000):
        new = lab.copy()
        np.minimum.at(new, a, lab[b])
        for _j in range(6):
            new = new[new]
        if (new == lab).all():
            break
        lab = new
    return lab


def smooth(W, T, passes=2):
    """W = 0.6 W + 0.4 mean(neighbours), over the mesh's own edges."""
    a = np.concatenate([T[:, 0], T[:, 1], T[:, 2], T[:, 1], T[:, 2], T[:, 0]])
    b = np.concatenate([T[:, 1], T[:, 2], T[:, 0], T[:, 0], T[:, 1], T[:, 2]])
    deg = np.bincount(a, minlength=len(W)).astype(float)
    for _ in range(passes):
        avg = np.zeros_like(W)
        np.add.at(avg, a, W[b])
        avg /= np.maximum(deg, 1)[:, None]
        W = 0.6 * W + 0.4 * avg
    return W


def side_of(V, eps=1e-4):
    """"L" when the whole shell is on x >= 0, "R" when on x <= 0, else None (a shell spanning the midline)."""
    if V[:, 0].min() >= -eps:
        return "L"
    if V[:, 0].max() <= eps:
        return "R"
    return None


def lock_side(W, rig, side):
    """Zero the leg bones of the other side (a leg shell is weighted to its own leg only)."""
    other = ".R" if side == "L" else ".L"
    for b in LEG_BONES:
        W[:, rig.index[b + other]] = 0.0
    return W


def top4(W, floor=0.01, fallback=0):
    """(J (n,4) int, Wt (n,4)): the four largest influences, tiny ones dropped, normalised; a zero row falls back to joint index `fallback` (the caller passes DEF-hips). Stable on ties."""
    order = np.argsort(-W, axis=1, kind="stable")[:, :4]
    w = np.take_along_axis(W, order, 1)
    w = np.where(w < floor, 0.0, w)
    s = w.sum(1)
    dead = s <= 0
    w[dead] = 0.0
    w[dead, 0] = 1.0
    order[dead, 0] = fallback
    s = np.where(dead, 1.0, s)
    return order.astype(np.int64), w / s[:, None]


def weigh(shell, V, T, rig, ctx=None):
    """(J, W) of one shell by its rule. `ctx` = (V, W dense) of the already weighed body shells, for the "nearest" rule."""
    rule = shell["rule"]
    n = len(V)
    tags = shell.get("tags", set())
    do_smooth = True
    if rule == "body":
        W = body_w(V, rig, "DEF-neck" if "garment" in tags else "DEF-head")
    elif rule == "legs":
        W = leg_w(V, rig)
    elif rule == "head":
        W = head_w(V, rig, shell.get("neck", "DEF-neck"), shell.get("neck_r", NECK_R), shell.get("neck_col"))
        do_smooth = False
    elif rule == "head_spr":
        W = head_spr_w(V, rig, shell["chain"], shell.get("neck_r", NECK_R), shell["neck_col"], shell.get("neck_axis"), shell.get("blend", 0.09))
        do_smooth = False
    elif rule == "hands":
        W = finger_w(V, rig)
        if shell.get("bulbs"):
            W = bulb_w(V, W, shell["bulbs"], rig)
        do_smooth = False
    elif rule == "hips":
        W = _dense({"DEF-hips": np.ones(n)}, n, rig)
        do_smooth = False
    elif rule.startswith("rigid:"):
        W = _dense({rule[6:]: np.ones(n)}, n, rig)
        do_smooth = False
    elif rule.startswith("chain_spr:"):
        W = chain_spr_w(V, shell["chain"], rig)
        do_smooth = False
    elif rule in ("nearest", "nearest_v"):
        CV, CW = ctx
        W = np.zeros((n, CW.shape[1]))
        for i in range(0, n, 512):
            d = ((V[i:i + 512, None, :] - CV[None, :, :]) ** 2).sum(2)
            W[i:i + 512] = CW[d.argmin(1)]
        if rule == "nearest":                      # one value per island (a rigid stud); "nearest_v" keeps each vertex's own (a flexing cord)
            lab = components(n, T)
            for k in np.unique(lab):
                m = lab == k
                W[m] = W[m].mean(0)
        do_smooth = False
    else:
        raise ValueError("unknown weight rule %r (shell %s)" % (rule, shell["name"]))
    if do_smooth and len(T):
        W = smooth(W, T, 2)
    if rule == "legs":                                      # lock per connected component: a component entirely on one side of x = 0 is one leg
        lab = components(n, T)
        for k in np.unique(lab):
            m = lab == k
            side = side_of(V[m])
            if side:
                W[m] = lock_side(W[m], rig, side)
            else:                                           # a component across the midline (the pelvis): each vertex by its own side, thighs fading out toward x = 0
                for sd, sel in (("L", V[m][:, 0] >= 0), ("R", V[m][:, 0] < 0)):
                    Wm = W[m]
                    Wm[sel] = lock_side(Wm[sel], rig, sd)
                    W[m] = Wm
                fade = ss(np.abs(V[m][:, 0]) / 0.04)[:, None]
                Wm = W[m]
                legs = np.zeros(Wm.shape[1], bool)
                legs[[rig.index[b + sx] for b in LEG_BONES for sx in (".L", ".R")]] = True
                moved = (Wm[:, legs] * (1 - fade)).sum(1)
                Wm[:, legs] *= fade
                Wm[:, rig.index["DEF-hips"]] += moved
                W[m] = Wm
    return top4(W, fallback=rig.index["DEF-hips"])


def dense_of(J, Wt, nj):
    """(n, nj) dense weights back from (J, W) rows (for the nearest rule and the checks)."""
    W = np.zeros((len(J), nj))
    np.add.at(W, (np.repeat(np.arange(len(J)), J.shape[1]), J.ravel()), Wt.ravel())
    return W
