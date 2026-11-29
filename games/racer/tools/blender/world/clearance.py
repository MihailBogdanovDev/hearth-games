"""Landmark clearances of the Hilltop Fair world (docs/31 §3 landmark table, numpy only): the checks `fair.prepare` runs on the layout, so a moved track
raises with the numbers at the start of a build instead of showing up in a 50 minute GLB.

  windmill sails   >= 12 m (3D) from the road edge at every sail angle, the tower base edge >= 3.5 m from the wall (footprint radius counted; ruling: the apron widens the wall)
  boathouse        >= 12 m from any wall
  balloons         >= 20 m (3D) from the road edge

`measure` returns the numbers, `failures` the list of broken rules with the numbers (empty = fine). Road edge = the asphalt edge (half width, banked) of every
row, wall = the sim wall (`T.eL` / `T.eR`) of every row, both subsampled to ~1 m.
"""
import math

import numpy as np


def _edges(T, step_m=1.0):
    """Road edge points (n, 3) (both sides) and wall points (m, 2) (both sides) of the Track `T`."""
    k = max(1, int(round(step_m / max(T.ds, 1e-6))))
    r = np.arange(0, T.n, k)
    sb = np.sin(T.bank[r])
    pts = []
    for sg in (1.0, -1.0):
        pts.append(np.stack([T.x[r] + sg * T.nx[r] * T.hw[r], T.y[r] + sg * T.ny[r] * T.hw[r], T.z[r] + sg * T.hw[r] * sb], axis=1))
    wall = []
    for sg, e in ((1.0, T.eL), (-1.0, T.eR)):
        wall.append(np.stack([T.x[r] + sg * T.nx[r] * e[r], T.y[r] + sg * T.ny[r] * e[r]], axis=1))
    return np.concatenate(pts), np.concatenate(wall)


def _min3(P, edge):
    """Smallest 3D distance between any point of P (k, 3) and the edge points (n, 3)."""
    best = np.inf
    for a in range(0, len(P), 64):
        d = np.linalg.norm(P[a:a + 64, None, :] - edge[None, :, :], axis=2)
        best = min(best, float(d.min()))
    return best


def measure(T, windmill, boathouse, balloons):
    """windmill = dict(x, y, z (ground at the tower), hub, blade, tower_r, face (radians: the way the sails look), hub_off (m the hub stands in front of the tower axis, along face)); boathouse = (x, y);
    balloons = [(x, y, z)]. Returns dict(sail, tower, boathouse, balloon) of the smallest distances (m)."""
    edge, wall = _edges(T)
    ph = np.linspace(0.0, 2 * math.pi, 72, endpoint=False)
    fx, fy = math.cos(windmill["face"]), math.sin(windmill["face"])
    ux, uy = -fy, fx                                                    # in the sail plane, horizontal
    hub = np.array([windmill["x"] + fx * windmill.get("hub_off", 0.0), windmill["y"] + fy * windmill.get("hub_off", 0.0), windmill["z"] + windmill["hub"]])
    disc = np.stack([hub[0] + windmill["blade"] * np.cos(ph) * ux, hub[1] + windmill["blade"] * np.cos(ph) * uy, hub[2] + windmill["blade"] * np.sin(ph)], axis=1)
    disc = np.concatenate([disc, hub[None, :]])
    tower = float(np.hypot(wall[:, 0] - windmill["x"], wall[:, 1] - windmill["y"]).min()) - windmill["tower_r"]
    bh = float(np.hypot(wall[:, 0] - boathouse[0], wall[:, 1] - boathouse[1]).min())
    return dict(sail=_min3(disc, edge), tower=tower, boathouse=bh, balloon=_min3(np.array(balloons, dtype=float), edge))


def failures(m, rules):
    """Rules (dict(sail=12, tower=3.5, boathouse=12, balloon=20)) against the measured numbers: a list of "name: x m, need >= y m" strings."""
    names = dict(sail="windmill sails to the road edge (3D)", tower="windmill tower to the wall", boathouse="boathouse to the nearest wall", balloon="balloons to the road edge (3D)")
    return ["%s: %.2f m, need >= %.1f m" % (names[k], m[k], rules[k]) for k in ("sail", "tower", "boathouse", "balloon") if m[k] < rules[k]]
