"""Scripted sculpt of the crew pipeline (docs/32 §3): vertex displacement along the normals, big grooves only (colour is flat, so fine noise and stitching
are gone), then one Taubin pass. Numpy only. A shell's `sculpt` hook is `fn(P, N) -> D` (metres along the normal); the hooks live in the recipes and are
built from `groove` / `ridged` (ported from the Riot spike `sculpt.py`).
"""
import numpy as np

from crew.sdfkit import gauss, poly_dist, smooth_taubin, vnoise, vnormals


def groove(P, pts, r, amp, mirror=True):
    """A gaussian ridge (amp > 0) or groove (amp < 0) of radius r along the polyline `pts`; mirrored in x by default."""
    Q = P.copy()
    if mirror:
        Q[:, 0] = np.abs(Q[:, 0])
    return amp * gauss(poly_dist(Q, [np.array(p, float) for p in pts]), r)


def ridged(P, f, s=0):
    n = 1 - np.abs(vnoise(P, f, s))
    return n * n


def apply(V, Q, fn):
    """Displace the mesh (V, faces) by fn(P, N) along its vertex normals, then one Taubin pass. -> V2."""
    N = vnormals(V, Q)
    D = fn(V, N)
    return smooth_taubin(V + N * D[:, None], Q, it=1, lam=0.3, mu=-0.32)
