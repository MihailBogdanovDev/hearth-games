"""Snaps' own moves as body clips (docs/42 §8): keyed poses with planted feet. Needs mathutils (Blender's python); poses_fight_build.py bakes them into poses.glb with the other pose clips.

One clip = one track per body part, keyed in ticks (30 a second, so a key's tick is the tick of the sim's move). Between keys every number runs through a monotone cubic: it passes
the keys without stopping at them and without overshooting, and a foot with the same number in two keys stands still between them. Feet and hands are placed, knees and elbows solved.

Everything is in the fighter's own frame: f forward (to the opponent), l to his left, u up, metres; angles in degrees as (yaw + to his left, pitch + forward, roll + to his right).

    hips   (f, l, u, yaw, pitch, roll)
    chest  (yaw, pitch, roll)            on top of the hips, shared out over the three spine bones
    head   (yaw, pitch, roll)            where the face looks, not on top of the chest; the neck goes half of the way
    footL  (f, l, u, yaw, heel)          the sole under the big toe's ball, `u` the height of the ball joint; heel = how far the heel is up (a turning foot turns on this spot)
    handL  (f, l, u)                     from the shoulder, in the chest's frame; W(...) = from the shoulder in the fighter's frame; P(...) = a spot in the fighter's frame
    elbowL (f, l, u)                     where the elbow points, in the chest's frame
    kneeL  (deg,)                        the knee turned out from between foot and hips; (deg, 0) = from the hips alone, for a body that goes head over heels

    A foot or hand key may be H(f, l, u, ...): from the hips, in their frame.
"""
import math

from mathutils import Matrix, Quaternion, Vector

BALL_U = 0.022                                        # the ball of a standing foot
PIVOT = (0.018, -0.055)                               # from the ball joint to the spot a foot turns on: forward, outward (his skin's inner edge there)


class W(tuple):
    """A hand, metres from its shoulder in the fighter's frame."""


class P(tuple):
    """A hand at a spot in the fighter's frame."""


class H(tuple):
    """A foot or a hand, from the middle of the hips in their own frame."""


# ---- the fighting stance: frame 0 of FT_Idle, measured. Every clip starts and ends on it.
HIPS0 = (-0.05, 0.0, 0.839, -54, -6, 7)
CHEST0 = (1, 33, -14)
HEAD0 = (-2, 20, 7)
FOOTL0, FOOTR0 = (0.350, -0.016, 0.035, -32, 2), (-0.131, -0.324, 0.035, -63, 2)
HANDL0, HANDR0 = W((0.196, -0.073, -0.115)), W((0.291, -0.054, -0.069))
ELBOWL0, ELBOWR0 = (-0.1, 0.5, -1), (-0.1, -0.5, -1)
STANCE = {"hips": HIPS0, "chest": CHEST0, "head": HEAD0, "footL": FOOTL0, "footR": FOOTR0, "handL": HANDL0, "handR": HANDR0, "elbowL": ELBOWL0, "elbowR": ELBOWR0, "kneeL": (0,), "kneeR": (0,)}


def turned(v, by):
    """The same direction after whole turns: the stance at the end of a spin."""
    return v[:3] + (v[3] + by,) + v[4:] if len(v) > 3 else (v[0] + by,) + v[1:]


# ---- the moves
TAIL_WHIP = {
    "hips": [(0, HIPS0), (3, (-0.10, 0.0, 0.74, -30, 4, 0)), (8, (0.29, 0.0, 0.83, -178, 34, 0)), (11, (0.22, 0.0, 0.80, -204, 30, 0)), (13.5, (0.0, 0.0, 0.78, -255, 16, 0)), (16.5, (-0.04, 0.0, 0.93, -340, 6, 0)),
             (20, (-0.05, 0.0, 0.76, -412, 2, 4)), (23, (-0.05, 0.0, 0.81, -418, -4, 7)), (27, turned(HIPS0, -360))],
    "chest": [(0, CHEST0), (3, (32, 34, 0)), (6, (-24, 26, 0)), (8.5, (-16, 24, 0)), (12, (-22, 22, 0)), (17, (-20, 22, 0)), (21, (14, 34, -8)), (27, CHEST0)],
    "head": [(0, HEAD0), (3, (4, 16, 0)), (5, (-40, 12, 0)), (8, (-150, 8, 0)), (11, (-190, 6, 0)), (16, (-345, 12, 0)), (18, (-364, 16, 0)), (27, turned(HEAD0, -360))],
    "footL": [(0, FOOTL0), (2, (0.350, -0.016, BALL_U, -28, 4)), (4, (0.350, -0.016, BALL_U, -50, 14)), (8, (0.350, -0.016, BALL_U, -168, 14)), (12, (0.350, -0.016, BALL_U, -200, 14)), (13, (0.350, -0.016, BALL_U + 0.012, -222, 20)), (13.8, (0.345, -0.016, 0.09, -248, 50)),
              (16.5, (0.20, 0.10, 0.20, -330, 40)), (19.5, (0.350, -0.016, BALL_U, -392, 6)), (27, turned(FOOTL0, -360))],
    "footR": [(0, FOOTR0), (3, (-0.131, -0.324, BALL_U, -60, 8)), (4, (-0.15, -0.30, 0.07, -80, 25)), (5.5, (-0.28, -0.14, 0.13, -130, 30)), (7.5, (-0.32, 0.06, BALL_U, -190, 4)), (12, (-0.32, 0.06, BALL_U, -196, 10)), (13.5, (-0.32, 0.06, BALL_U, -215, 50)),
              (16.5, (-0.22, -0.16, 0.22, -340, 40)), (19, (-0.131, -0.324, BALL_U, -423, 6)), (27, turned(FOOTR0, -360))],
    "handL": [(0, HANDL0), (3, (0.16, 0.22, -0.18)), (8, (0.30, 0.06, -0.06)), (12, (0.28, 0.12, -0.10)), (17, (0.22, 0.02, -0.10)), (21, HANDL0), (27, HANDL0)],
    "handR": [(0, HANDR0), (3, (0.34, 0.20, -0.05)), (8, (0.26, -0.16, -0.40)), (12, (0.20, -0.26, -0.38)), (17, (0.24, 0.0, -0.10)), (21, HANDR0), (27, HANDR0)],
}

# DEATH ROLL up to the catch, and the miss: written in places on the mat (0 = where he starts); the sim carries him 1.4 m over the first 16 ticks and `bake` takes that off again
GO = 1.4


def far(v):
    """The stance at the end of the way."""
    return (v[0] + GO,) + v[1:]


DIVE = {
    "hips": [(0, HIPS0), (2, (-0.08, 0, 0.72, -34, 14, 0)), (4.5, (-0.04, 0, 0.52, -10, 44, 0)), (7, (0.30, 0, 0.62, 0, 70, 0)), (12, (1.12, 0, 0.66, 0, 84, 0)), (15, (1.50, 0, 0.44, 0, 88, 0)), (17, (1.64, 0, 0.21, 0, 91, 0)),
             (21, (1.72, 0, 0.20, 0, 89, 0)), (24.5, (1.64, 0, 0.30, 0, 68, 0)), (28, (1.48, 0, 0.55, -20, 36, 4)), (31.5, (1.36, 0, 0.80, -48, 4, 7)), (34, far(HIPS0))],
    "chest": [(0, CHEST0), (4.5, (4, 26, 0)), (8, (0, -4, 0)), (12, (0, -6, 0)), (17, (0, -10, 0)), (21, (0, -8, 0)), (25, (0, 6, 0)), (29, (4, 34, 0)), (34, CHEST0)],
    "head": [(0, HEAD0), (4.5, (-4, 30, 0)), (8, (-10, 30, 0)), (12, (-16, 28, 0)), (17, (-8, 30, 0)), (21, (-8, 32, 0)), (26, (0, 30, 0)), (34, HEAD0)],
    "footL": [(0, FOOTL0), (2, (0.350, -0.016, BALL_U, -30, 2)), (4.5, (0.350, -0.016, BALL_U, -22, 12)), (6.5, (0.350, -0.016, BALL_U, -10, 55)), (11, H((-0.03, 0.13, -0.80, 0, 142))), (17, H((-0.02, 0.15, -0.80, 0, 150))),
              (21, H((-0.02, 0.15, -0.80, 0, 150))), (25, (1.50, 0.12, 0.09, -10, 60)), (28, (GO + 0.350, -0.016, BALL_U, -28, 6)), (34, far(FOOTL0))],
    "footR": [(0, FOOTR0), (2, (-0.131, -0.324, BALL_U, -58, 6)), (5, (-0.131, -0.324, BALL_U, -20, 50)), (8, H((-0.04, -0.13, -0.72, 0, 130))), (12, H((-0.03, -0.13, -0.80, 0, 145))), (17, H((-0.02, -0.15, -0.80, 0, 150))),
              (23, H((-0.02, -0.15, -0.76, 0, 140))), (27.5, (GO - 0.131, -0.324, BALL_U, -40, 30)), (34, far(FOOTR0))],
    "handL": [(0, HANDL0), (1, HANDL0), (5, W((-0.20, 0.22, -0.26))), (8, W((0.22, 0.25, -0.25))), (12, W((0.50, 0.14, -0.03))), (17, W((0.48, 0.16, -0.04))), (20, W((0.44, 0.22, -0.06))), (24, W((0.12, 0.16, -0.26))), (28, W((0.16, 0.10, -0.38))), (31.5, HANDL0), (34, HANDL0)],
    "handR": [(0, HANDR0), (1, HANDR0), (5, W((-0.20, -0.22, -0.26))), (8, W((0.22, -0.25, -0.25))), (12, W((0.50, -0.14, -0.03))), (17, W((0.48, -0.16, -0.04))), (20, W((0.44, -0.22, -0.06))), (24, W((0.12, -0.16, -0.26))), (28, W((0.16, -0.10, -0.38))), (31.5, HANDR0), (34, HANDR0)],
}

# the catch, 0.9 m apart: he lies on the other one, arms round the waist, and the layer (screen/layer.js) turns both over once; then he springs back to his own spot
ROLL_A = {
    "hips": [(0, (0.07, 0, 0.66, 0, 84, 0)), (4, (0.40, 0, 0.40, 0, 90, 0)), (14, (0.40, 0, 0.36, 0, 90, 0)), (17, (0.20, 0, 0.62, -20, 52, 0)), (20, (-0.05, 0, 0.78, -50, 4, 5)), (22, HIPS0)],
    "chest": [(0, (0, -6, 0)), (4, (0, 4, 0)), (14, (0, 4, 0)), (18, (2, 30, -6)), (22, CHEST0)],
    "head": [(0, (-16, 28, 0)), (4, (-14, 34, 0)), (14, (-14, 34, 0)), (18, (-4, 24, 0)), (22, HEAD0)],
    "footL": [(0, H((-0.03, 0.13, -0.80, 0, 145))), (5, H((0.0, 0.16, -0.78, 0, 145))), (14, H((0.0, 0.16, -0.76, 0, 140))), (16.5, (0.10, 0.10, 0.20, -10, 50)), (18.5, (0.350, -0.016, 0.03, -32, 3)), (22, FOOTL0)],
    "footR": [(0, H((-0.03, -0.13, -0.80, 0, 145))), (5, H((0.05, -0.16, -0.74, 0, 140))), (14, H((0.05, -0.16, -0.74, 0, 140))), (16, (-0.25, -0.25, 0.16, -20, 60)), (18, (-0.131, -0.324, BALL_U, -58, 14)), (22, FOOTR0)],
    "handL": [(0, W((0.50, 0.14, -0.03))), (4, W((0.38, 0.03, -0.24))), (14, W((0.38, 0.03, -0.24))), (17.5, W((0.26, 0.12, -0.22))), (20.5, HANDL0), (22, HANDL0)],
    "handR": [(0, W((0.50, -0.14, -0.03))), (4, W((0.38, -0.03, -0.24))), (14, W((0.38, -0.03, -0.24))), (17.5, W((0.26, -0.12, -0.22))), (20.5, HANDR0), (22, HANDR0)],
}
ROLL_B = {
    "hips": [(0, HIPS0), (1.5, (-0.14, 0, 0.84, -20, 8, 0)), (6, (-0.10, 0, 0.17, 0, -90, 0)), (20, (-0.10, 0, 0.17, 0, -90, 0))],
    "chest": [(0, CHEST0), (1.8, (0, 52, 0)), (6, (0, 8, 0)), (20, (0, 0, 0))],
    "head": [(0, HEAD0), (2, (0, 40, 0)), (6, (0, -66, 0)), (15, (0, -66, 0)), (20, (0, -78, 0))],
    "footL": [(0, FOOTL0), (1.5, (0.36, 0.06, 0.08, -20, 10)), (6, H((0.16, 0.12, -0.74, 0, -70))), (15, H((0.14, 0.14, -0.74, 0, -60))), (18, H((0.02, 0.16, -0.80, 0, -70))), (20, H((-0.02, 0.17, -0.80, 0, -70)))],
    "footR": [(0, FOOTR0), (2, (-0.10, -0.25, 0.10, -30, 10)), (6, H((0.24, -0.12, -0.68, 0, -60))), (15, H((0.20, -0.14, -0.68, 0, -60))), (18, H((0.02, -0.16, -0.80, 0, -70))), (20, H((-0.02, -0.17, -0.80, 0, -70)))],
    "handL": [(0, HANDL0), (3, W((0.40, 0.12, -0.10))), (7, W((0.26, 0.0, 0.18))), (14, W((0.26, 0.0, 0.18))), (20, W((-0.12, 0.46, 0.0)))],
    "handR": [(0, HANDR0), (3, W((0.40, -0.12, -0.10))), (7, W((0.26, 0.0, 0.18))), (14, W((0.26, 0.0, 0.18))), (20, W((-0.12, -0.46, 0.0)))],
}

# GATOR CHOMP: two straight arms as jaws, open to the front as wide as they go, over and under the other one on the blow, then shut and up with him. The far arm is the upper jaw:
# the head is tucked back and down, so the glove stands clear over it
CHOMP = {
    "hips": [(0, HIPS0), (2, (-0.12, 0, 0.70, -30, -6, 0)), (3.6, (-0.02, 0, 0.72, -22, -2, 0)), (5, (0.23, 0, 0.77, -10, 12, 0)), (7, (0.26, 0, 0.80, -8, 6, 0)), (9.2, (0.27, 0, 0.82, -8, 2, 0)), (12, (0.22, 0, 0.84, -8, -8, 0)), (16.5, (0.10, 0, 0.80, -34, 2, 4)), (21, (-0.04, 0, 0.82, -52, -5, 7)), (25, HIPS0)],
    "chest": [(0, CHEST0), (2, (10, -8, 0)), (3.6, (10, -6, 0)), (5, (4, 10, 0)), (7, (0, 8, 0)), (9.2, (0, 4, 0)), (12, (0, -12, 0)), (17, (4, 26, -8)), (22, CHEST0), (25, CHEST0)],
    "head": [(0, HEAD0), (2, (0, 24, 0)), (5, (0, 22, 0)), (7, (0, 4, 0)), (9.2, (0, 0, 0)), (12, (0, -18, 0)), (18, HEAD0), (25, HEAD0)],
    "footL": [(0, FOOTL0), (1, (0.350, -0.016, BALL_U + 0.01, -30, 4)), (3, (0.45, -0.01, 0.12, -22, -10)), (4.7, (0.56, 0.0, BALL_U, -20, 0)), (13, (0.56, 0.0, BALL_U, -20, 4)), (15.5, (0.46, 0.0, 0.10, -26, 10)), (18, (0.350, -0.016, BALL_U, -32, 2)), (25, FOOTL0)],
    "footR": [(0, FOOTR0), (2, (-0.131, -0.324, BALL_U, -60, 2)), (5, (-0.131, -0.324, BALL_U, -40, 32)), (8, (-0.131, -0.324, BALL_U, -36, 46)), (13, (-0.131, -0.324, BALL_U, -40, 36)), (18, (-0.131, -0.324, BALL_U, -62, 4)), (25, FOOTR0)],
    "handL": [(0, W((0.31, 0.0, 0.10))), (1.3, W((0.34, 0.05, 0.24))), (2.7, W((0.35, 0.08, 0.40))), (3.6, W((0.36, 0.08, 0.40))), (5, W((0.48, 0.03, 0.24))), (6, W((0.52, -0.05, 0.12))), (7, W((0.52, -0.12, -0.03))), (9.2, W((0.52, -0.12, 0.02))), (12, W((0.46, -0.06, 0.28))), (13.5, W((0.44, -0.08, 0.30))), (18, W((0.30, 0.0, 0.02))), (22, HANDL0), (25, HANDL0)],
    "handR": [(0, W((0.31, -0.07, -0.13))), (1.3, W((0.355, -0.10, -0.24))), (2.7, W((0.42, -0.12, -0.30))), (3.6, W((0.43, -0.12, -0.31))), (5, W((0.49, 0.0, -0.22))), (7, W((0.51, 0.10, -0.15))), (9.2, W((0.51, 0.11, -0.10))), (12, W((0.50, 0.06, 0.20))), (13.5, W((0.47, 0.08, 0.22))), (18, W((0.30, -0.04, -0.06))), (22, HANDR0), (25, HANDR0)],
}



def retimed(tracks, *marks):
    """The same poses at other ticks: `marks` are (old tick, new tick), even in between; keys outside them are left out."""
    lo, hi = marks[0][0], marks[-1][0]

    def new(t):
        for (a, x), (b, y) in zip(marks, marks[1:]):
            if t <= b:
                return x + (y - x) * (t - a) / (b - a)
    return {k: [(new(t), v) for t, v in track if lo <= t <= hi] for k, track in tracks.items()}


# SWAMP SPIN, the finisher (screen/scenes.js places the two bodies and turns them over; ticks of its 2.5 s): he grabs with the jaws (JAWS is also the swing that misses), dives over
# with him, both roll across the ring; he heaves him up, hops back, looks up, turns, and the tail takes him out of the air on 58.5
JAWS = retimed(CHOMP, (0, 0), (5, 6), (10, 10), (25, 30))
WHIP_AT = ((0, 49), (8, 58.5), (13.5, 64), (19, 69.5), (27, 75))
FLAT_FEET = {s: [(3, H((-0.02, o * 0.14, -0.78, 0, 140))), (8, H((0.0, o * 0.16, -0.78, 0, 145))), (25, H((0.0, o * 0.16, -0.76, 0, 140)))] for s, o in (("L", 1), ("R", -1))}
SPIN_A = {
    "hips": [(0, (0.10, 0, 0.72, -10, 30, 0)), (4, (0.12, 0, 0.62, 0, 80, 0)), (9, (0.40, 0, 0.40, 0, 90, 0)), (26, (0.40, 0, 0.38, 0, 90, 0)), (31, (0.14, 0, 0.50, -10, 62, 0)), (34.5, (0.02, 0, 0.60, -20, 34, 0)), (37.5, (0.06, 0, 0.90, -20, -10, 0)),
             (40, (-0.02, 0, 0.74, -24, 10, 0)), (42.5, (-0.02, 0, 0.98, -30, 4, 0)), (45.5, (-0.04, 0, 0.74, -44, 2, 3)), (48, (-0.05, 0, 0.80, -52, -4, 6))],
    "chest": [(0, (0, 14, 0)), (4, (0, -4, 0)), (9, (0, 4, 0)), (28, (0, 4, 0)), (32, (0, 20, 0)), (34, (0, 26, 0)), (37.5, (0, -16, 0)), (41, (0, 16, 0)), (45, (2, 10, -8)), (48, (1, 16, -12))],
    "head": [(0, (0, 10, 0)), (4, (-14, 26, 0)), (9, (-14, 34, 0)), (28, (-14, 34, 0)), (33, (0, 20, 0)), (37.5, (0, -36, 0)), (43, (0, -34, 0)), (48, (-2, -26, 4)), (51, (0, 0, 5))],
    "footL": [(0, (0.40, 0.02, 0.17, -10, 25))] + FLAT_FEET["L"] + [(30.5, (0.16, 0.08, 0.16, -10, 66)), (32.8, (0.36, 0.02, 0.10, -19, 30)), (34.4, (0.38, 0.02, BALL_U, -20, 4)), (39, (0.38, 0.02, BALL_U, -22, 10)), (40.6, (0.36, 0.01, 0.10, -24, 40)), (42.5, (0.34, 0.0, 0.20, -28, 40)), (45, (0.350, -0.016, BALL_U, -32, 6)), (50, FOOTL0)],
    "footR": [(0, (-0.30, -0.18, 0.10, -20, 60))] + FLAT_FEET["R"] + [(29.6, (-0.14, -0.24, 0.16, -20, 80)), (32.4, (-0.20, -0.28, BALL_U, -40, 24)), (39, (-0.20, -0.28, BALL_U, -44, 26)), (40.6, (-0.20, -0.28, 0.10, -46, 50)), (42.5, (-0.18, -0.30, 0.20, -52, 45)), (45, (-0.131, -0.324, BALL_U, -60, 10)), (50, FOOTR0)],
    "handL": [(0, W((0.46, 0.10, 0.10))), (4, W((0.50, 0.10, -0.06))), (9, W((0.38, 0.03, -0.24))), (28, W((0.38, 0.03, -0.24))), (32, W((0.44, 0.06, -0.26))), (34, W((0.46, 0.08, -0.20))), (36, W((0.44, 0.10, 0.24))), (38, W((0.24, 0.16, 0.46))), (41, W((0.26, 0.16, 0.42))), (46, W((0.24, 0.08, 0.0))), (50, HANDL0)],
    "handR": [(0, W((0.46, -0.10, -0.16))), (4, W((0.50, -0.10, -0.08))), (9, W((0.38, -0.03, -0.24))), (28, W((0.38, -0.03, -0.24))), (32, W((0.44, -0.06, -0.26))), (34, W((0.46, -0.08, -0.20))), (36, W((0.44, -0.10, 0.24))), (38, W((0.24, -0.16, 0.46))), (41, W((0.26, -0.16, 0.42))), (46, W((0.26, -0.08, -0.02))), (50, HANDR0)],
}
for _k, _t in retimed(TAIL_WHIP, *WHIP_AT).items():
    SPIN_A[_k] += [q for q in _t if q[0] > SPIN_A[_k][-1][0]]
SPIN_A["footR"] = [q for q in SPIN_A["footR"] if not 59 < q[0] < 66] + [(61, (-0.32, 0.06, BALL_U, -192, 6)), (62.8, (-0.31, 0.04, 0.09, -215, 45))]  # up before it turns on
SPIN_A["footR"].sort(key=lambda q: q[0])

# the other one: down on his back, rolled over, thrown up (he goes round backwards once), folded over the tail, and down on his back again
FALL = [(0, HIPS0), (3, (-0.12, 0, 0.82, -20, 10, 0)), (9, (-0.10, 0, 0.19, 0, -90, 0)), (33, (-0.10, 0, 0.20, 0, -90, 0)), (36, (0.0, 0, 0.55, 0, -110, 0)), (41, (0.0, 0, 1.32, 0, -180, 0)), (46, (0.0, 0, 1.68, 0, -262, 0)), (52, (0.0, 0, 1.52, 0, -345, 0)),
        (58.5, (0.0, 0, 0.94, 0, -392, 0)), (61, (0.0, 0, 1.02, 0, -406, 0)), (65, (-0.06, 0, 0.64, 0, -436, 0)), (68, (-0.10, 0, 0.20, 0, -450, 0)), (70, (-0.10, 0, 0.25, 0, -446, 0)), (72, (-0.10, 0, 0.19, 0, -450, 0)), (75, (-0.10, 0, 0.19, 0, -450, 0))]
LEG = [(9, (0.16, -0.72)), (30, (0.14, -0.74)), (37, (0.26, -0.66)), (44, (0.22, -0.68)), (51, (0.32, -0.62)), (58, (0.18, -0.72)), (61, (0.50, -0.54)), (65, (0.44, -0.62)), (70, (0.12, -0.75)), (75, (0.07, -0.78))]


def between(keys, t):
    """The values of a list of keys at `t`, straight from one to the next."""
    for (a, p), (b, q) in zip(keys, keys[1:]):
        if t <= b:
            w = max(0.0, (t - a) / (b - a))
            return tuple(x + (y - x) * w for x, y in zip(p, q))
    return keys[-1][1]


def _foot(o):
    keys = [(0, FOOTL0 if o > 0 else FOOTR0), (3, (0.34 if o > 0 else -0.10, o * 0.12, 0.10, -20, 10))]
    for t in range(9, 76):                            # a key a tick: the foot goes round with the hips
        f, u = between(LEG, t - (1 if o < 0 else 0))
        keys.append((t, H((f, o * 0.14, u, 0, between(FALL, t)[4] + (25 if t < 60 else 20)))))
    return keys


SPIN_B = {
    "hips": FALL,
    "chest": [(0, CHEST0), (3, (0, 50, 0)), (9, (0, 8, 0)), (33, (0, 6, 0)), (37, (0, 26, 0)), (44, (0, 6, 0)), (57, (0, 4, 0)), (60, (0, 46, 0)), (65, (0, 26, 0)), (70, (0, 4, 0)), (75, (0, 0, 0))],
    "head": [(0, HEAD0), (3, (0, 40, 0))] + [(t, (0, between(FALL, t)[4] + (24 if t < 34 else -16 if 38 < t < 58 else 24 if t < 66 else 12), 0)) for t in range(9, 76)],
    "footL": _foot(1), "footR": _foot(-1), "kneeL": [(0, (0, 1)), (8, (0, 0))], "kneeR": [(0, (0, 1)), (8, (0, 0))],
    "handL": [(0, HANDL0), (4, (0.30, 0.12, -0.20)), (9, (0.24, 0.02, -0.08)), (31, (0.24, 0.02, -0.08)), (37, (0.16, 0.40, 0.10)), (44, (0.06, 0.42, 0.18)), (57, (0.06, 0.42, 0.18)), (60, (0.46, 0.16, 0.06)), (65, (0.36, 0.22, 0.24)), (70, (0.05, 0.46, 0.12)), (75, (0.14, 0.46, 0.12))], "elbowL": [(0, ELBOWL0), (64, ELBOWL0), (71, (0.6, 0.5, -0.4))],
    "handR": [(0, HANDR0), (4, (0.30, -0.12, -0.20)), (9, (0.24, -0.02, -0.08)), (31, (0.24, -0.02, -0.08)), (37, (0.16, -0.40, 0.10)), (45, (0.08, -0.43, 0.14)), (57, (0.06, -0.42, 0.20)), (60, (0.46, -0.16, 0.06)), (65, (0.36, -0.22, 0.24)), (70, (0.05, -0.46, 0.12)), (75, (0.14, -0.46, 0.12))], "elbowR": [(0, ELBOWR0), (64, ELBOWR0), (71, (0.6, -0.5, -0.4))],
}

MOVES = {
    "SNP_Jaws": dict(length=30, tracks=JAWS),
    "SNP_Spin_A": dict(length=75, tracks=SPIN_A),
    "SNP_Spin_B": dict(length=75, tracks=SPIN_B),
    "SNP_Tail_Whip": dict(length=27, tracks=TAIL_WHIP),
    "SNP_Dive": dict(length=34, tracks=DIVE, way=(GO, 16)),
    "SNP_Roll_A": dict(length=22, tracks=ROLL_A),
    "SNP_Roll_B": dict(length=20, tracks=ROLL_B),
    "SNP_Chomp": dict(length=25, tracks=CHOMP),
}


# ---- the numbers between the keys
def pchip(xs, ys, x):
    """Monotone cubic through (xs, ys) at x (Fritsch-Carlson)."""
    n = len(xs)
    if x <= xs[0] or n == 1:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n                                     # the ends are held: a move starts and stops at rest
    for i in range(1, n - 1):
        if d[i - 1] * d[i] > 0:
            a, b = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (a + b) / (a / d[i - 1] + b / d[i])
    i = max(k for k in range(n - 1) if xs[k] <= x)
    t = (x - xs[i]) / h[i]
    return (ys[i] * (1 + 2 * t) * (1 - t) ** 2 + h[i] * m[i] * t * (1 - t) ** 2 + ys[i + 1] * t * t * (3 - 2 * t) + h[i] * m[i + 1] * t * t * (t - 1))


def at(track, x):
    return tuple(pchip([k for k, _ in track], [v[c] for _, v in track], x) for c in range(len(track[0][1])))


# ---- the body
def V(f, l, u):
    return Vector((l, -f, u))                         # the rig faces -y, its left is +x


def turn(yaw, pitch=0.0, roll=0.0):
    r = math.radians
    return Quaternion((0, 0, 1), r(yaw)) @ Quaternion((1, 0, 0), r(pitch)) @ Quaternion((0, -1, 0), r(roll))


def frame(d, e):
    d = d.normalized()
    e = (e - d * e.dot(d)).normalized()
    return Matrix((d, e, d.cross(e))).transposed()


class Body:
    """The rig's rest pose, and the solver that turns one tick of a move into local bone rotations."""

    def __init__(self, arm):
        self.rest = {b.name: b.matrix_local.copy() for b in arm.data.bones}
        self.parent = {b.name: (b.parent.name if b.parent else None) for b in arm.data.bones}
        self.order = []
        for b in arm.data.bones:
            chain = [b.name] + [p.name for p in b.parent_recursive]
            self.order += [n for n in reversed(chain) if n not in self.order]
        self.warn = {}

    def head(self, n):
        return self.rest[n].translation

    def trunk(self, T):
        """Turns (from the rest pose) and places of the trunk, up to the shoulders."""
        hf, hl, hu, *hr = T["hips"]
        D, X = {}, {}
        D["DEF-hips"], X["DEF-hips"] = turn(*hr), V(hf, hl, hu)
        for n, k in (("DEF-spine.001", 0.25), ("DEF-spine.002", 0.6), ("DEF-spine.003", 1.0)):
            D[n] = D["DEF-hips"] @ turn(*(k * a for a in T["chest"]))
        D["DEF-head"] = turn(*T["head"])
        D["DEF-neck"] = D["DEF-spine.003"].slerp(D["DEF-head"], 0.5)
        for n in ("DEF-spine.001", "DEF-spine.002", "DEF-spine.003", "DEF-neck", "DEF-head"):
            self.follow(n, D, X)
        return D, X

    def follow(self, n, D, X):
        p = self.parent[n]
        X[n] = X[p] + D[p] @ (self.head(n) - self.head(p))

    def limb(self, a, b, c, S, target, pole, D, X, tick, hinge):
        """Two bones from S to `target`, the joint between them toward `pole`; `hinge` the rest pose's bending axis."""
        A, B, C = self.head(a), self.head(b), self.head(c)
        la, lb = (B - A).length, (C - B).length
        way = target - S
        d = way.length
        full = (la + lb) * 0.998
        if d > full + 0.01:
            self.warn[a] = max(self.warn.get(a, (0, 0)), (round(d - full, 3), tick))
        d = min(max(d, abs(la - lb) + 0.02), full)
        way = way.normalized() if way.length > 1e-6 else Vector((0, 0, -1))
        pole = pole - way * pole.dot(way)
        pole = pole.normalized() if pole.length > 1e-6 else way.orthogonal().normalized()
        x = (la * la - lb * lb + d * d) / (2 * d)
        y = math.sqrt(max(0.0, la * la - x * x))
        mid, end = S + way * x + pole * y, S + way * d
        e = pole.cross(way)                           # the axis the joint bends about, for a joint pushed out to `pole`
        for n, d0, d1 in ((a, B - A, mid - S), (b, C - B, end - mid)):
            D[n] = (frame(d1, e) @ frame(d0, hinge).transposed()).to_quaternion()
        X[a], X[b] = S, mid
        return end

    def solve(self, T, tick=0):
        """{bone: local rotation}, the hips' local offset."""
        D, X = self.trunk(T)
        chest = D["DEF-spine.003"]
        for s, side in (("L", 1), ("R", -1)):
            sh, up, fo, ha = ("DEF-%s.%s" % (n, s) for n in ("shoulder", "upper_arm", "forearm", "hand"))
            want = V(*T["hand" + s])
            swing = Vector((side, 0, 0)).rotation_difference(want.normalized())
            D[sh] = chest @ Quaternion().slerp(swing, 0.22)
            self.follow(sh, D, X)
            self.follow(up, D, X)
            X[ha] = self.limb(up, fo, ha, X[up].copy(), X[up] + chest @ want, chest @ V(*T["elbow" + s]), D, X, tick, Vector((0, 0, -side)))
            D[ha] = D[fo]
            th, shn, ft, toe = ("DEF-%s.%s" % (n, s) for n in ("thigh", "shin", "foot", "toe"))
            f, l, u, yaw, heel = T["foot" + s]
            D[ft] = turn(yaw, heel)
            D[toe] = turn(yaw, heel - min(max(heel, 0), 60))
            ball = V(f, l, u) - turn(yaw) @ V(PIVOT[0], side * PIVOT[1], 0)
            self.follow(th, D, X)
            fwd = (D[ft] @ turn(0, -heel) @ V(1, 0, 0)) * (T["knee" + s] + (1,))[1] + D["DEF-hips"] @ V(1, 0, 0)
            if fwd.length < 0.2:
                fwd = D["DEF-hips"] @ V(1, 0, 0)
            fwd = Quaternion((0, 0, 1), math.radians(side * T["knee" + s][0])) @ fwd
            self.limb(th, shn, ft, X[th].copy(), ball + D[ft] @ (self.head(ft) - self.head(toe)), fwd, D, X, tick, Vector((1, 0, 0)))
            X[ft] = X[shn] + D[shn] @ (self.head(ft) - self.head(shn))
        out, world = {}, {}
        for n in self.order:
            p = self.parent[n]
            R = self.rest[n]
            if n in D:
                world[n] = D[n].to_matrix() @ R.to_3x3()
            else:
                world[n] = (world[p] @ self.rest[p].to_3x3().inverted() @ R.to_3x3()) if p else R.to_3x3()
            rel = (self.rest[p].to_3x3().inverted() @ R.to_3x3()) if p else R.to_3x3()
            base = (world[p] @ rel) if p else rel
            q = (base.inverted() @ world[n]).to_quaternion()
            out[n] = tuple(q)
        loc = self.rest["DEF-hips"].to_3x3().inverted() @ (X["DEF-hips"] - self.head("DEF-hips"))
        return out, loc

    def placed(self, tracks):
        """The tracks with every key as plain numbers: the ones given from the hips, from the shoulder or as a spot are turned into the track's own frame at their tick."""
        full = {k: tracks.get(k, [(0, v)]) for k, v in STANCE.items()}
        trunk = {k: full[k] for k in ("hips", "chest", "head")}
        out = dict(full)
        for k in ("footL", "footR", "handL", "handR"):
            keys = []
            for tick, v in full[k]:
                if type(v) is tuple:
                    keys.append((tick, v))
                    continue
                D, X = self.trunk({n: at(t, tick) for n, t in trunk.items()})
                hips, chest = D["DEF-hips"], D["DEF-spine.003"]
                spot = V(*v[:3])
                if type(v) is H:
                    spot = X["DEF-hips"] + hips @ spot
                if k.startswith("foot"):
                    keys.append((tick, (-spot.y, spot.x, spot.z) + tuple(v[3:])))
                    continue
                if type(v) is not W:                  # from the shoulder, the collar bone at rest
                    up = "DEF-upper_arm." + k[-1]
                    spot = spot - (X["DEF-spine.003"] + chest @ (self.head(up) - self.head("DEF-spine.003")))
                r = chest.inverted() @ spot
                keys.append((tick, (-r.y, r.x, r.z)))
            out[k] = keys
        return out

    def bake(self, name):
        """[(rotations, hips offset)] for every tick of a move."""
        c = MOVES[name]
        tracks = self.placed(c["tracks"])
        self.warn = {}
        way, until = c.get("way", (0, 1))             # what the sim moves him by itself, evenly over that many ticks
        out = []
        for i in range(c["length"] + 1):
            T = {k: at(t, i) for k, t in tracks.items()}
            for k in ("hips", "footL", "footR"):
                T[k] = (T[k][0] - way * min(1, i / until),) + T[k][1:]
            out.append(self.solve(T, i))
        for bone, (over, tick) in self.warn.items():
            print("SHORT", name, bone, "misses its spot by", over, "m at tick", tick, flush=True)
        return out
