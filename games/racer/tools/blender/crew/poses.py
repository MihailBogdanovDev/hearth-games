"""Pose library and clip sampler for the six personal celebrations (docs/32 §8, tech.md §5). numpy only (no bpy), so the self-test checks the loops and `celebrate.py` shares the maths.

    POSES  {name: {bone: (x, y, z) degrees}}   local Euler XYZ of a pose bone (rest = identity), only the bones a pose moves
    CLIPS  {id: dict(length=s, keys=[(t, pose)], layers=[(bone, axis, amp_deg, hz, phase)], hips_z=fn(t) -> m | None)}
    sample(clip, t) -> {bone: (w, x, y, z)}   smoothstep between the keys, slerp, then every sine layer multiplied on (local, after the pose)

A clip loops: its first key equals its last, and `hz * length` of every layer is a whole number, so t = 0 and t = length give the same pose. Only the 53 shared `DEF-*`
joints (plus `root`) are ever named: the spring chains (`SPR_*`) ride on top in game.
"""
import math

FPS = 30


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


def bones_of(clip):
    """Every bone a clip names, in a stable order."""
    seen = []
    for _, p in clip["keys"]:
        for b in POSES[p]:
            if b not in seen:
                seen.append(b)
    for l in clip.get("layers", ()):
        if l[0] not in seen:
            seen.append(l[0])
    return seen


def envelope(clip, t):
    """Weight of the sine layers: smoothstep 0 -> 1 over the span of the first key to the second, 1 -> 0 over the last two keys, so a clip starts and ends on its still pose."""
    keys = clip["keys"]
    up, down = keys[1][0], keys[-2][0]
    if t < up:
        u = t / up
    elif t > down:
        u = (clip["length"] - t) / (clip["length"] - down)
    else:
        return 1.0
    u = min(max(u, 0.0), 1.0)
    return u * u * (3 - 2 * u)


def sample(clip, t):
    """{bone: quaternion (w, x, y, z)} of `clip` at second `t` (clamped to 0..length)."""
    keys = clip["keys"]
    t = min(max(t, 0.0), clip["length"])
    k1 = max(i for i, (kt, _) in enumerate(keys) if kt <= t + 1e-9)
    k2 = min(k1 + 1, len(keys) - 1)
    (t1, p1), (t2, p2) = keys[k1], keys[k2]
    u = 0.0 if t2 == t1 else (t - t1) / (t2 - t1)
    u = u * u * (3 - 2 * u)
    e = envelope(clip, t)
    out = {}
    for b in bones_of(clip):
        q = slerp(euler_quat(POSES[p1].get(b, (0, 0, 0))), euler_quat(POSES[p2].get(b, (0, 0, 0))), u)
        for lb, ax, amp, hz, ph in clip.get("layers", ()):
            if lb == b:
                q = qmul(q, axis_quat(ax, e * math.radians(amp) * math.sin(2 * math.pi * (hz * t + ph))))
        out[b] = q
    return out



# ---- the pose library --------------------------------------------------------------------------------------------------------------------------------------
# Local axes of the rig's pose bones (calibrated on sheets, Blender 5.0; the rest pose is a T-pose, +x is the character's left, it faces -y):
#   spine.00x / neck / head (bone y up):  x = pitch, + bows forward, - leans back;  y = twist, + to the left;  z = roll, + tilts to the right
#   upper_arm / forearm / hand .L (bone y out to the left):  x = swing forward (+) in the horizontal plane (a forearm: + folds the elbow forward);  z = raise (+) / lower (-);
#       y = twist, and applied after an x swing it lifts the forward arm (L: - raises).  .R is the mirror: x the same, y and z negated  (`mirror`)
#   thigh / shin (bone y down):  x + swings the leg backward, - forward (a shin: + folds the knee);  foot x cancels the sum of those two to stay flat
#   hips: bone y is up (14 degrees off), so the Dart hop is a `location` along that axis (celebrate.py), in metres
# Euler is XYZ (x first). Everything not named stays at rest.


def mirror(e):
    return (e[0], -e[1], -e[2])


def arms(up=(0, 0, 0), fore=(0, 0, 0), hand=(0, 0, 0), up_r=None, fore_r=None, hand_r=None):
    """Both arms from one set of left-arm values (the right arm mirrored, unless its own values are given, those in right-arm axes)."""
    r = lambda v, own: mirror(v) if own is None else own
    return {
        "DEF-upper_arm.L": up, "DEF-forearm.L": fore, "DEF-hand.L": hand,
        "DEF-upper_arm.R": r(up, up_r), "DEF-forearm.R": r(fore, fore_r), "DEF-hand.R": r(hand, hand_r),
    }


HANG = (0, 0, -72)                                    # an upper arm hanging by the side
# a fist: every finger curls (x +, down, both hands) and the thumb folds
FIST = {f"DEF-{n}.{i:02d}.{k}": (a, 0, 0) for k in "LR" for n in ("f_index", "f_middle", "f_ring", "f_pinky") for i, a in ((1, 75), (2, 95), (3, 60))}
FIST.update({f"DEF-thumb.{i:02d}.{k}": (40, 0, 0) for k in "LR" for i in (2, 3)})
LEGS = lambda thigh, shin: {f"DEF-{b}.{k}": e for k in "LR" for b, e in (("thigh", (thigh, 0, 0)), ("shin", (shin, 0, 0)), ("foot", (-(thigh + shin), 0, 0)))}   # the foot cancels the leg's pitch


def chain(spine=0.0, neck=0.0, head=0.0, spine1=0.0):
    """A forward pitch (+) or lean back (-) shared out over the spine, neck and head."""
    return {"DEF-spine.001": (spine1, 0, 0), "DEF-spine.003": (spine, 0, 0), "DEF-neck": (neck, 0, 0), "DEF-head": (head, 0, 0)}


def merge(*ds):
    out = {}
    for d in ds:
        out.update(d)
    return out


POSES = {
    "stand": arms(up=HANG, fore=(8, 0, 0)),
    # Riot: head back, a hand on each side of the belly
    "laugh": merge(chain(-12, -15, -28), arms(up=(70, 50, 10), fore=(72, 0, 0))),
    # Snaps: both arms forward as jaws (left arm the upper jaw, right the lower), head back to open, a bow to shut
    "jaws_open": merge(chain(-3, -4, -20), arms(up=(95, -26, 0), up_r=(95, -26, 0))),
    "jaws_shut": merge(chain(6, 3, 10), arms(up=(93, -3, 0), up_r=(93, -3, 0))),
    # Dart: crouch (arms swung back), the peak of a hop (legs tucked, arms flung up)
    "launch": merge(chain(4, 0, -10), LEGS(-26, 56), arms(up=(80, 0, -10), fore=(10, 0, 0))),     # the arms swing through the front, never through a T-pose
    "crouch": merge(chain(14, 0, -8), LEGS(-32, 64), arms(up=(-30, 0, -60), fore=(15, 0, 0))),
    "peak": merge(chain(-6, -4, -12), LEGS(-22, 50), arms(up=(35, 0, 70), fore=(0, 0, 0))),
    # Ringo: fists at the chest, chest out; head back on the fourth beat
    "drum": merge(chain(-6, 0, 0), arms(up=(45, 30, -20), fore=(92, 0, 0)), FIST),
    "drum_head": merge(chain(-8, -8, -18), arms(up=(45, 30, -20), fore=(92, 0, 0)), FIST),
    # Silk: arms a little out, chest up
    "flourish": merge(chain(-4, -2, -6), arms(up=(10, 0, -58), fore=(14, 0, 0))),
    # Christy: hands at the lapels, a tug (hands and chest down), the right hand at the mouth, the flick, the nod
    "lapels": arms(up=(25, 10, -80), fore=(118, 0, 0)),
    "tug": merge(chain(6, 2, 4), arms(up=(25, 10, -80), fore=(98, 0, 0))),
    "mouth": merge(arms(up=(25, 10, -80), fore=(118, 0, 0), up_r=(75, -15, 80), fore_r=(90, 0, 0), hand_r=(25, 0, -12))),
    "flick": merge(arms(up=(25, 10, -80), fore=(118, 0, 0), up_r=(75, -15, 80), fore_r=(84, 0, 0), hand_r=(55, 0, -12))),
    "nod": merge(chain(2, 4, 16), arms(up=(25, 10, -80), fore=(118, 0, 0))),
}


def smooth_bump(u):
    """1 at u = 0 falling to 0 at |u| = 1 (cos squared)."""
    return math.cos(math.pi * u / 2) ** 2 if abs(u) < 1 else 0.0


def dart_hips(t):
    """Two hops over 2 s: a parabola of 0.35 m in the air (takeoff, landing), dips of 0.12 m around the crouches at 0.25, 1.03 and 1.8 s."""
    h = 0.0
    for t0, t1 in ((0.35, 0.98), (1.10, 1.72)):
        if t0 <= t <= t1:
            u = (t - t0) / (t1 - t0)
            h += 4 * 0.35 * u * (1 - u)
    for c in (0.25, 1.03, 1.8):
        h -= 0.12 * smooth_bump((t - c) / 0.2)
    return h


def chomps(starts, open_hold=0.12, shut_hold=0.1):
    """Keys of open/shut cycles: open at each start, held, then shut over 0.1 s (three frames) and held."""
    keys = []
    for t in starts:
        keys += [(t, "jaws_open"), (t + open_hold, "jaws_open"), (t + open_hold + 0.1, "jaws_shut"), (t + open_hold + 0.1 + shut_hold, "jaws_shut")]
    return keys


CLIPS = {
    "riot": dict(length=2.4, keys=[(0, "stand"), (0.4, "laugh"), (2.0, "laugh"), (2.4, "stand")],
                 layers=[("DEF-spine.003", (1, 0, 0), 5, 6.25, 0), ("DEF-head", (1, 0, 0), 6, 6.25, 0.25), ("DEF-spine.003", (0, 0, 1), 3, 6.25, 0.5)], hips_z=None),
    "snaps": dict(length=2.4, keys=[(0, "stand"), (0.25, "jaws_open")] + chomps([0.25, 0.8, 1.35])[1:] + [(2.4, "stand")], layers=[], hips_z=None),
    "dart": dict(length=2.0, keys=[(0, "stand"), (0.25, "crouch"), (0.45, "launch"), (0.665, "peak"), (1.03, "crouch"), (1.22, "launch"), (1.41, "peak"), (1.8, "crouch"), (2.0, "stand")], layers=[], hips_z=dart_hips),
    "ringo": dict(length=2.0, keys=[(0, "stand"), (0.3, "drum"), (0.8, "drum"), (1.0, "drum_head"), (1.25, "drum"), (1.7, "drum"), (2.0, "stand")],
                  layers=[("DEF-forearm.L", (1, 0, 0), 16, 4, 0), ("DEF-forearm.R", (1, 0, 0), 16, 4, 0.5), ("DEF-spine.003", (1, 0, 0), 2, 4, 0.25)], hips_z=None),
    "silk": dict(length=2.5, keys=[(0, "stand"), (0.5, "flourish"), (2.0, "flourish"), (2.5, "stand")],
                 layers=[("DEF-upper_arm.L", (0, 0, 1), 10, 1.2, 0.45), ("DEF-upper_arm.R", (0, 0, 1), 10, 1.2, 0.45)] + [(b, (0, 0, 1), 11, 1.2, 0.15 * k) for k, b in enumerate(("DEF-spine.001", "DEF-spine.002", "DEF-spine.003", "DEF-neck"))]
                 + [(b, (0, 1, 0), 8, 1.2, 0.15 * k + 0.25) for k, b in enumerate(("DEF-spine.001", "DEF-spine.002", "DEF-spine.003", "DEF-neck"))], hips_z=None),
    "christy": dict(length=3.0, keys=[(0, "stand"), (0.15, "lapels"), (0.3, "tug"), (0.45, "lapels"), (0.6, "tug"), (0.7, "mouth"), (0.75, "mouth"), (1.0, "flick"),
                                     (1.15, "mouth"), (1.45, "lapels"), (1.7, "tug"), (1.95, "lapels"), (2.4, "nod"), (2.7, "nod"), (3.0, "stand")], layers=[], hips_z=None),
}
