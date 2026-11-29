"""Shared numpy helpers of the world generator (docs/31 §4): sRGB palette -> linear, smoothstep, lerp, gaussian blur, the road frame (nearest road row,
lateral, metres beyond the wall) and locally stable seeds. No bpy.

Ported from the look-lab spike (`hearth-art/spike-toon/terrain/toon_common.py`, `terrain_gen.py`): value-noise fbm (`Noise`) and the open Catmull-Rom
(`catmull_open`) shape the terrain, the river and the lake outline.
"""
import zlib

import numpy as np


def srgb_to_lin(c):
    c = np.asarray(c, dtype=float)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hexlin(h):
    """'#RRGGBB' (sRGB, the palette's notation) -> linear RGB, np.ndarray(3). glTF COLOR_0 is linear."""
    h = h.lstrip("#")
    return srgb_to_lin(np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]))


def smoothstep(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


def seed_for(seed, *keys):
    """Every random draw of a stage comes from this: crc32 of 'seed|k1|k2...', so a stage's randomness does not move when another's does."""
    return zlib.crc32(("%s|%s" % (seed, "|".join(str(k) for k in keys))).encode("utf-8")) & 0xFFFFFFFF


def lerp(a, b, t):
    return a + (b - a) * t


def blur(A, sigma):
    """Separable gaussian (edge-padded) with numpy only; A is (ny, nx)."""
    r = int(max(1, np.ceil(sigma * 3)))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    P = np.pad(A, r, mode="edge")
    out = np.zeros_like(P)
    for i, kv in enumerate(k):
        out += kv * np.roll(P, i - r, axis=0)
    P, out = out, np.zeros_like(P)
    for i, kv in enumerate(k):
        out += kv * np.roll(P, i - r, axis=1)
    return out[r:-r, r:-r]


class Noise:
    """Seeded 2D value noise on a 256 x 256 lattice (quintic fade), summed into fbm. Everything is vectorised over (X, Y) arrays."""

    def __init__(self, seed):
        self.tab = np.random.default_rng(seed).uniform(-1, 1, (256, 256))

    def v(self, X, Y, freq, ox=0.0, oy=0.0):
        x, y = (X + ox) * freq, (Y + oy) * freq
        xi, yi = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
        xf, yf = x - xi, y - yi
        u = xf * xf * xf * (xf * (xf * 6 - 15) + 10)
        w = yf * yf * yf * (yf * (yf * 6 - 15) + 10)
        t = self.tab
        a, b = t[xi & 255, yi & 255], t[(xi + 1) & 255, yi & 255]
        c, d = t[xi & 255, (yi + 1) & 255], t[(xi + 1) & 255, (yi + 1) & 255]
        return (a + (b - a) * u) * (1 - w) + (c + (d - c) * u) * w

    def fbm(self, X, Y, scale, octaves=4, gain=0.5, lac=2.03, ridged=False):
        """Fractal sum of `octaves` layers, feature size `scale` m, normalised to about [-1, 1]."""
        amp, f, tot, norm = 1.0, 1.0 / scale, 0.0, 0.0
        for o in range(octaves):
            n = self.v(X, Y, f, o * 37.1, o * 91.7)
            if ridged:
                n = 1.0 - np.abs(n) * 1.6
            tot += amp * n
            norm += amp
            amp *= gain
            f *= lac
        return tot / norm


def catmull_open(pts, per=8):
    """Open Catmull-Rom through `pts` [(x, y)] (end points doubled), `per` samples per span, end point included. Returns [(x, y)]."""
    P = np.asarray(pts, dtype=float)
    Q = np.vstack([P[0], P, P[-1]])
    out = []
    for i in range(1, len(Q) - 2):
        p0, p1, p2, p3 = Q[i - 1], Q[i], Q[i + 1], Q[i + 2]
        for k in range(per):
            t = k / per
            out.append(0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t ** 3))
    out.append(Q[-2])
    return [(float(a), float(b)) for a, b in out]


def road_frame(T, X, Y, chunk=6000):
    """For every (X, Y) (any shape): the nearest road row of the Track `T` (subsampled to ~1 m; the index is a row of T), the distance to it, the
    signed lateral (+ left, along the row's normal) and `ed` = |lat| - the sim wall on that side (metres beyond the barrier's road-facing face; < 0 under the road)."""
    step = max(1, int(round(1.0 / max(T.ds, 1e-6))))
    rows = np.arange(0, T.n, step)
    rx, ry = T.x[rows], T.y[rows]
    sh = np.shape(X)
    fx, fy = np.asarray(X, dtype=float).ravel(), np.asarray(Y, dtype=float).ravel()
    idx = np.empty(len(fx), dtype=np.int64)
    dist = np.empty(len(fx))
    for a in range(0, len(fx), chunk):
        dx = fx[a:a + chunk, None] - rx[None, :]
        dy = fy[a:a + chunk, None] - ry[None, :]
        d2 = dx * dx + dy * dy
        j = np.argmin(d2, axis=1)
        idx[a:a + chunk] = rows[j]
        dist[a:a + chunk] = np.sqrt(d2[np.arange(len(j)), j])
    lat = (fx - T.x[idx]) * T.nx[idx] + (fy - T.y[idx]) * T.ny[idx]
    ed = np.abs(lat) - np.where(lat > 0, T.eL[idx], T.eR[idx])
    return idx.reshape(sh), dist.reshape(sh), lat.reshape(sh), ed.reshape(sh)
