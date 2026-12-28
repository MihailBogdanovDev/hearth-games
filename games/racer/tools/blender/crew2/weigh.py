"""Weight rules the v2 pieces add to crew/weights.py (docs/36 §2). Each takes (V, rig) and returns dense weights (n, joints). Numpy only."""
import numpy as np

from crew.weights import _chain_limbs, _dense, leg_w, ss


def _sides(V, rig, fn):
    W = np.zeros((len(V), len(rig.joints)))
    for S, sel in ((".L", V[:, 0] >= 0), (".R", V[:, 0] < 0)):
        if sel.any():
            W[sel] = fn(V[sel], S)
    return W


def sleeve_w(V, rig):
    """A sleeve is its own tube with a ball end round the shoulder joint, so the arm turns inside the jacket like a ball in a socket: the ball follows the upper arm (a quarter
    of it the shoulder), the elbow blends over 8 cm, the cuff stays with the forearm."""
    def one(P, S):
        x = np.abs(P[:, 0])
        elbow, wrist = abs(rig.head("DEF-forearm" + S)[0]), abs(rig.head("DEF-hand" + S)[0])
        e = ss((x - (elbow - .045)) / .09)
        sh = .25 * (1 - ss((x - .12) / .14))
        w = .12 * ss((x - (wrist - .03)) / .05)
        return _dense({"DEF-shoulder" + S: sh, "DEF-upper_arm" + S: (1 - sh) * (1 - e), "DEF-forearm" + S: (1 - sh) * e * (1 - w), "DEF-hand" + S: (1 - sh) * e * w}, len(P), rig)
    return _sides(V, rig, one)


def finger_chain(name):
    """Weights of one finger along its own three bones, its root in the hand; None = the palm (hand, with a little forearm at the wrist)."""
    def fn(V, rig):
        def one(P, S):
            n = len(P)
            if name is None:
                f = 1 - ss((np.abs(P[:, 0]) - .715) / .04)
                return _dense({"DEF-forearm" + S: f, "DEF-hand" + S: 1 - f}, n, rig)
            b = ["DEF-%s.0%d%s" % (name, i, S) for i in (1, 2, 3)]
            h = [rig.head(x) for x in b]
            ax = h[2] - h[0]
            L = np.linalg.norm(ax)
            t = (P - h[0]) @ ax / L
            t2 = np.linalg.norm(h[1] - h[0])
            a, c, d = ss((t + .014) / .028), ss((t - t2 + .012) / .024), ss((t - L + .012) / .024)
            return _dense({"DEF-hand" + S: 1 - a, b[0]: a * (1 - c), b[1]: a * c * (1 - d), b[2]: a * c * d}, n, rig)
        return _sides(V, rig, one)
    return fn


def foot_w(V, rig):
    """A shoe holds its shape: foot, a soft bend to the toe, and only the top edge of a high-top goes with the shin."""
    def one(P, S):
        toe = rig.head("DEF-toe" + S)
        t = ss((toe[1] + .02 - P[:, 1]) / .05)
        s = .9 * ss((P[:, 2] - .13) / .10)
        return _dense({"DEF-shin" + S: s, "DEF-foot" + S: (1 - s) * (1 - t), "DEF-toe" + S: (1 - s) * t}, len(P), rig)
    return _sides(V, rig, one)


def trouser_w(V, rig):
    """Long trousers over a shoe: the hem hangs from the shin and never follows the foot or the toe."""
    W = leg_w(V, rig)
    for S in (".L", ".R"):
        for b in ("DEF-foot", "DEF-toe"):
            W[:, rig.index["DEF-shin" + S]] += W[:, rig.index[b + S]]
            W[:, rig.index[b + S]] = 0
    return W
