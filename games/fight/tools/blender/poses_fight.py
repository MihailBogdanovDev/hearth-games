"""Original pose clips for the gaps Mixamo leaves (docs/33 §9.1, research mixamo-clips.md §2). Pure python (no bpy), so the self-test and the Blender builder share the maths.

The approach is the racer's celebrate pose library (own copy of the helpers, no cross-game import): keyed poses, smoothstep + slerp between them, sine layers on top.

    POSES  {name: {bone: (x, y, z) degrees}}   local Euler XYZ of a pose bone (rest = identity), only the bones a pose moves
    HIPS   {name: (rx, ry, rz, mx, my, mz)}    the hips as a WORLD rotation (degrees, Blender axes: z up, the fighter faces -y, +x is its left; the pivot is the hips) and a
                                               world offset in metres; the builder turns both into the hips bone's own axes
    CLIPS  {name: C(length=s, keys=[(t, pose)], layers=[...], loop, additive, ground, loop_from, fingers_only)}
    sample(clip, t) -> ({bone: (w, x, y, z)}, hips)

Layers are sine waves multiplied on after the pose: (bone, (x, y, z) axis, amp_deg, hz, phase), or ("@rot", axis, amp_deg, hz, phase) / ("@move", axis, amp_m, hz, phase)
on the hips (world). A loop clip's `hz * length` is a whole number per layer, so t = 0 and t = length agree. Non-loop clips fade their layers in over the first segment and out over
the last, like the racer's.

Additive clips start and end at the rest pose (all identity, hips offset 0): three.js makeClipAdditive subtracts frame 0, and the clip is then a pure delta on top of whatever
the mixer plays. `ground`: the builder lowers the hips every frame so the lowest bone point sits that many metres above the floor (full-body poses only).

Local axes of the rig's pose bones (calibrated on the racer sheets; rest is a T-pose):
  spine.00x / neck / head:  x pitch (+ bows forward), y twist (+ to the left), z roll (+ tilts to the right)
  upper_arm / forearm / hand .L (bone y out to the left):  x swing forward (+, horizontal plane; a forearm: + folds the elbow), z raise (+) / lower (-), y twist (after an x swing
      it lifts the forward arm: L -); .R mirrors y and z
  thigh / shin:  x + swings the leg backward, - forward (a shin: + folds the knee); the foot cancels the sum to stay flat
"""
import math

FPS = 30
Z3 = (0, 0, 0)


def euler_quat(deg):
    """Blender's Euler 'XYZ' (x applied first) as (w, x, y, z)."""
    hx, hy, hz = (math.radians(a) / 2 for a in deg)
    cx, sx, cy, sy, cz, sz = math.cos(hx), math.sin(hx), math.cos(hy), math.sin(hy), math.cos(hz), math.sin(hz)
    return (cz * cy * cx + sz * sy * sx, cz * cy * sx - sz * sy * cx, cz * sy * cx + sz * cy * sx, sz * cy * cx - cz * sy * sx)


def axis_quat(axis, rad):
    n = math.sqrt(sum(a * a for a in axis)) or 1.0
    s = math.sin(rad / 2) / n
    return (math.cos(rad / 2), axis[0] * s, axis[1] * s, axis[2] * s)


def qmul(a, b):
    aw, ax, ay, az = a
    bw, bx, by, bz = b
    return (aw * bw - ax * bx - ay * by - az * bz, aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw)


def slerp(a, b, u):
    d = sum(x * y for x, y in zip(a, b))
    if d < 0:
        b, d = tuple(-x for x in b), -d
    if d > 0.9995:
        q = tuple(x + u * (y - x) for x, y in zip(a, b))
    else:
        th = math.acos(d)
        s = math.sin(th)
        k, m = math.sin((1 - u) * th) / s, math.sin(u * th) / s
        q = tuple(k * x + m * y for x, y in zip(a, b))
    n = math.sqrt(sum(x * x for x in q))
    return tuple(x / n for x in q)


def mirror(e):
    return (e[0], -e[1], -e[2])


def arms(up=Z3, fore=Z3, hand=Z3, up_r=None, fore_r=None, hand_r=None):
    """Both arms from one set of left-arm values (the right arm mirrored, unless its own values are given, those in right-arm axes)."""
    r = lambda v, own: mirror(v) if own is None else own
    return {
        "DEF-upper_arm.L": up, "DEF-forearm.L": fore, "DEF-hand.L": hand,
        "DEF-upper_arm.R": r(up, up_r), "DEF-forearm.R": r(fore, fore_r), "DEF-hand.R": r(hand, hand_r),
    }


def legs(thigh, shin, thigh_r=None, shin_r=None):
    """Both legs; the foot cancels the pitch of thigh + shin (it stays flat). The right leg takes its own values when given."""
    out = {}
    for k, (t, s) in (("L", (thigh, shin)), ("R", (thigh if thigh_r is None else thigh_r, shin if shin_r is None else shin_r))):
        out.update({"DEF-thigh." + k: (t, 0, 0), "DEF-shin." + k: (s, 0, 0), "DEF-foot." + k: (-(t + s), 0, 0)})
    return out


def chain(spine=0.0, neck=0.0, head=0.0, spine1=0.0, roll=0.0, twist=0.0):
    """A forward pitch (+) or lean back (-) shared out over the spine, neck and head; `roll` (+ to the right) and `twist` (+ to the left) over the spine and neck."""
    out = {"DEF-spine.001": (spine1, twist * 0.2, roll * 0.3), "DEF-spine.002": (0, twist * 0.2, roll * 0.3), "DEF-spine.003": (spine, twist * 0.3, roll * 0.4),
           "DEF-neck": (neck, twist * 0.3, roll * 0.0), "DEF-head": (head, 0, 0)}
    return out


def merge(*ds):
    out = {}
    for d in ds:
        out.update(d)
    return out


HANG = (0, 0, -72)                                    # an upper arm hanging by the side
# a fist: every finger curls (x +) and the thumb folds (the racer's fist, same joints)
FIST = {f"DEF-{n}.{i:02d}.{k}": (a, 0, 0) for k in "LR" for n in ("f_index", "f_middle", "f_ring", "f_pinky") for i, a in ((1, 75), (2, 95), (3, 60))}
FIST.update({f"DEF-thumb.{i:02d}.{k}": (40, 0, 0) for k in "LR" for i in (2, 3)})

GUARD = merge(chain(4, 0, -4), arms(up=(30, 0, -70), fore=(108, 0, 0)), legs(-14, 24))      # the fighting guard the full-body hit poses start from

POSES = {
    "rest": {},
    # ---- counter stance (a held, sunk parry crouch: the lead hand out and open, the rear hand cocked; ~0.6 s breathing between two keys)
    "ctr_a": merge(chain(9, 2, -9), arms(up=(54, -12, -44), fore=(36, 0, 0), up_r=(18, 0, -64), fore_r=(122, 0, 0)), legs(-34, 58)),
    "ctr_b": merge(chain(12, 3, -11), arms(up=(58, -12, -42), fore=(30, 0, 0), up_r=(20, 0, -62), fore_r=(126, 0, 0)), legs(-38, 64)),
    # ---- airborne hit: the guard, then the body thrown back (chest arched, head back, arms flung wide, one knee up, one leg trailing); the sim lifts the actor
    "air_pre": GUARD,
    "air_hit": merge(chain(-26, -12, -14, spine1=-8), arms(up=(-46, 12, 58), fore=(-10, 0, 0), up_r=(-34, -14, -26), fore_r=(-18, 0, 0)), legs(-58, 78, thigh_r=24, shin_r=20)),
    "air_hit2": merge(chain(-30, -14, -18, spine1=-10), arms(up=(-52, 16, 66), fore=(-16, 0, 0), up_r=(-40, -18, -18), fore_r=(-24, 0, 0)), legs(-50, 70, thigh_r=28, shin_r=24)),
    # ---- wall splat: back flat on the wall (upright, chest forward, head pressed back, arms spread and slightly raised, legs nearly straight)
    "wall_pre": GUARD,
    "wall_flat": merge(chain(-5, -10, -12), arms(up=(-14, 6, 14), fore=(-6, 0, 0)), legs(-4, 6)),
    "wall_stick": merge(chain(-7, -12, -14), arms(up=(-18, 8, 20), fore=(-8, 0, 0)), legs(-3, 4)),
    # ---- additive deltas
    "hitleg_dip": merge({"DEF-thigh.L": (-16, 0, 0), "DEF-shin.L": (52, 0, 0), "DEF-foot.L": (-36, 0, 0), "DEF-thigh.R": (-5, 0, 0), "DEF-shin.R": (10, 0, 0), "DEF-foot.R": (-5, 0, 0)},
                        chain(12, 5, -5, roll=4)),
    "hitleg_rise": merge({"DEF-thigh.L": (-5, 0, 0), "DEF-shin.L": (14, 0, 0), "DEF-foot.L": (-9, 0, 0)}, chain(4, 1, -2)),
    "block_push": merge(chain(-9, -3, 3), arms(up=(-20, 0, -4), fore=(-16, 0, 0)), legs(-6, 9)),
    # ---- the fist
    "fist": FIST,
}

HIPS = {
    "hitleg_dip": (0, 0, 8, 0.01, 0.01, -0.13), "hitleg_rise": (0, 0, 3, 0.0, 0.01, -0.04),
    "block_push": (0, 0, 0, 0, 0.08, -0.03),
    "air_hit": (-12, 0, 0, 0, 0.04, 0.05), "air_hit2": (-16, 0, 0, 0, 0.06, 0.07),
    "wall_flat": (-4, 0, 0, 0, 0.1, 0), "wall_stick": (-5, 0, 0, 0, 0.11, 0),
}
HIPS_DEFAULT = (0, 0, 0, 0, 0, 0)


def smooth(u):
    u = min(max(u, 0.0), 1.0)
    return u * u * (3 - 2 * u)


def envelope(clip, t):
    """Weight of the sine layers of a non-loop clip: 0 -> 1 over the first segment, 1 -> 0 over the last."""
    if clip["pulse_from"] is not None:               # a hold with a pulse: fades in until pulse_from, then full (the pulse is phased on pulse_from, whole cycles to the end)
        return smooth(t / clip["pulse_from"])
    keys = clip["keys"]
    up, down = keys[1][0], keys[-2][0]
    if t < up:
        return smooth(t / up) if up else 1.0
    if t > down:
        return smooth((clip["length"] - t) / (clip["length"] - down)) if clip["length"] > down else 1.0
    return 1.0


def bones_of(clip):
    """Every bone the clip names, in a stable order."""
    seen = []
    for _, p in clip["keys"]:
        for b in POSES[p]:
            if b not in seen:
                seen.append(b)
    for l in clip.get("layers", ()):
        if not l[0].startswith("@") and l[0] not in seen:
            seen.append(l[0])
    return seen


def sample(clip, t):
    """(({bone: quaternion (w, x, y, z)}, hips) of `clip` at second `t` (clamped to 0..length); hips = (rx, ry, rz, mx, my, mz) of the world rotation (deg) and offset (m)."""
    keys = clip["keys"]
    t = min(max(t, 0.0), clip["length"])
    k1 = max(i for i, (kt, _) in enumerate(keys) if kt <= t + 1e-9)
    k2 = min(k1 + 1, len(keys) - 1)
    (t1, p1), (t2, p2) = keys[k1], keys[k2]
    u = smooth(0.0 if t2 == t1 else (t - t1) / (t2 - t1))
    e = 1.0 if clip["loop"] else envelope(clip, t)
    t0 = clip["pulse_from"] or 0.0
    out = {}
    for b in bones_of(clip):
        q = slerp(euler_quat(POSES[p1].get(b, Z3)), euler_quat(POSES[p2].get(b, Z3)), u)
        for lb, ax, amp, hz, ph in clip.get("layers", ()):
            if lb == b:
                q = qmul(q, axis_quat(ax, e * math.radians(amp) * math.sin(2 * math.pi * (hz * (t - t0) + ph))))
        out[b] = q
    h1, h2 = HIPS.get(p1, HIPS_DEFAULT), HIPS.get(p2, HIPS_DEFAULT)
    hips = [a + (b - a) * u for a, b in zip(h1, h2)]
    for lb, ax, amp, hz, ph in clip.get("layers", ()):
        if lb in ("@rot", "@move"):
            off = 0 if lb == "@rot" else 3
            for i in range(3):
                hips[off + i] += ax[i] * e * amp * math.sin(2 * math.pi * (hz * (t - t0) + ph))
    return out, tuple(hips)


def C(**kw):
    kw.setdefault("loop", False)
    kw.setdefault("additive", False)
    kw.setdefault("ground", None)
    kw.setdefault("fingers_only", False)
    kw.setdefault("pulse_from", None)
    kw.setdefault("layers", [])
    return kw


CLIPS = {
    # counter stance: a loop (whole-cycle layers: 1.2 s, breath at 1.2 s, a small bob at 0.6 s); the lead hand floats a little
    "CTR_Stance": C(length=1.2, loop=True, keys=[(0, "ctr_a"), (0.6, "ctr_b"), (1.2, "ctr_a")],
                    layers=[("DEF-upper_arm.L", (1, 0, 0), 3, 1 / 1.2, 0.0), ("DEF-forearm.L", (1, 0, 0), 4, 1 / 1.2, 0.25), ("DEF-spine.003", (0, 0, 1), 1.5, 1 / 1.2, 0.0), ("@move", (0, 0, 1), 0.008, 2 / 1.2, 0.0)], ground=0.06),
    # airborne hit: 0.5 s, the guard snaps back into the arch in 0.1 s and flails a little (the sim lifts the actor; no ground)
    "AIR_Hit": C(length=0.5, keys=[(0, "air_pre"), (0.1, "air_hit"), (0.5, "air_hit2")], layers=[("DEF-upper_arm.L", (0, 0, 1), 6, 4, 0.0), ("DEF-upper_arm.R", (0, 0, 1), 6, 4, 0.5), ("DEF-head", (1, 0, 0), 4, 4, 0.25)]),
    # wall splat: 0.4 s, the guard slaps flat against the wall and sticks, a tiny shiver (full body, grounded)
    "WALL_Splat": C(length=0.4, keys=[(0, "wall_pre"), (0.08, "wall_flat"), (0.4, "wall_stick")], layers=[("DEF-head", (0, 1, 0), 2.5, 10, 0.0), ("DEF-upper_arm.L", (0, 0, 1), 3, 10, 0.25), ("DEF-upper_arm.R", (0, 0, 1), 3, 10, 0.25)], ground=0.06),
    # additive: all start and end at rest
    "HIT_Leg": C(length=0.35, additive=True, keys=[(0, "rest"), (0.1, "hitleg_dip"), (0.2, "hitleg_rise"), (0.35, "rest")]),
    "HIT_Block": C(length=0.2, additive=True, keys=[(0, "rest"), (0.07, "block_push"), (0.2, "rest")]),
    "FIST": C(length=1 / FPS, keys=[(0, "fist"), (1 / FPS, "fist")], fingers_only=True),
}

FRAMES = {name: round(c["length"] * FPS) + (0 if c["loop"] else 1) for name, c in CLIPS.items()}      # frames 0..n; a loop leaves out the closing frame (= the first), the JS side appends it


def self_test():
    """Loops close, additive clips start and end at rest, every named pose and bone exists."""
    for name, c in CLIPS.items():
        for _, p in c["keys"]:
            assert p in POSES, (name, p)
        a, ha = sample(c, 0.0)
        z, hz_ = sample(c, c["length"])
        if c["loop"]:
            for b in a:
                assert max(abs(x - y) for x, y in zip(a[b], z[b])) < 1e-9, (name, b)
            assert max(abs(x - y) for x, y in zip(ha, hz_)) < 1e-9, name
        if c["additive"]:
            for q in (a, z):                                                  # the additive clips start and end at rest
                for b, v in q.items():
                    assert max(abs(x - y) for x, y in zip(v, (1, 0, 0, 0))) < 1e-9, (name, b)
            assert max(abs(x) for x in ha) < 1e-9, name
            assert max(abs(x) for x in hz_) < 1e-9, name
    return True


if __name__ == "__main__":
    print("POSES_OK" if self_test() else "FAIL")
