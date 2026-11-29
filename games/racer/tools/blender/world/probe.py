"""World pipeline probe (docs/31 §4.2-4.4, Task 1 spike): a tiny scene that proves the second colour set, smoothed canopy normals, GPU instancing and
node extras survive Blender 5.0's glTF exporter and three.js r186's loader. Kept: it regenerates the test fixture.

    node games/racer/tools/blender.js games/racer/tools/blender/world/probe.py games/racer/test/fixtures/world-probe.glb

Scene: `scenery_tile_0_0` (4 x 4-cell smooth grid, 8 m: albedo green x < 0 / sand x >= 0, bake = (x < 0 ? 0 : 1, y > 0 ? 1 : 0.5, 0, 1)),
`probe_tree` proto (two icosahedron blobs + 5-sided trunk, canopy normals radial from (0, 0, 2.5), bake = (1, 1, wind, 1)) instanced 5x in
`props_probe_tree_0_0` and once in `props_probe_tree_1_0`, `scenery_water` (Col + UV0, no bake), `world_meta`.
"""
import os
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from world import emit                                    # noqa: E402
from world.common import hexlin, smoothstep               # noqa: E402

CANOPY_C = np.array([0.0, 0.0, 2.5])


def terrain():
    xs = np.linspace(-4.0, 4.0, 5)
    X, Y = np.meshgrid(xs, xs)
    Z = 0.2 * np.sin(X * 0.35 + 0.4) * np.cos(Y * 0.3)
    V = np.stack([X.ravel(), Y.ravel(), Z.ravel()], axis=1)
    idx = np.arange(25).reshape(5, 5)
    T = []
    for j in range(4):
        for i in range(4):
            a, b, c, d = idx[j, i], idx[j, i + 1], idx[j + 1, i + 1], idx[j + 1, i]
            T += [(a, b, c), (a, c, d)]
    west = V[:, 0] < 0
    C = np.where(west[:, None], hexlin("#4F9A3A")[None, :], hexlin("#C9BBA0")[None, :])
    B = np.stack([np.where(west, 0.0, 1.0), np.where(V[:, 1] > 0, 1.0, 0.5), np.zeros(25), np.ones(25)], axis=1)
    return V, np.array(T), C, B


def icosahedron(c, r):
    t = (1 + 5 ** 0.5) / 2
    V = np.array([(-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0), (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t), (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1)], dtype=float)
    V = V / np.linalg.norm(V, axis=1)[:, None] * r + np.asarray(c, dtype=float)
    T = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
         (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)]
    return V, np.array(T)


def tree_proto():
    """Two blobs (centres around (0, 0, 2.5), all canopy vertices above z = 1.7) on a 5-sided trunk that ends at z = 1.55."""
    Va, Ta = icosahedron((0.3, 0.0, 2.8), 0.9)
    Vb, Tb = icosahedron((-0.3, 0.1, 2.6), 0.85)
    ang = np.arange(5) * 2 * np.pi / 5
    ring0 = np.stack([0.18 * np.cos(ang), 0.18 * np.sin(ang), np.zeros(5)], axis=1)
    ring1 = np.stack([0.12 * np.cos(ang), 0.12 * np.sin(ang), np.full(5, 1.55)], axis=1)
    top = np.array([[0.0, 0.0, 1.55]])
    Vt = np.concatenate([ring0, ring1, top])
    Tt = []
    for k in range(5):
        k1 = (k + 1) % 5
        Tt += [(k, k1, 5 + k1), (k, 5 + k1, 5 + k)]
        Tt += [(5 + k, 5 + k1, 10)]
    V = np.concatenate([Va, Vb, Vt])
    T = np.concatenate([Ta, Tb + 12, np.array(Tt) + 24])
    canopy = np.arange(len(V)) < 24
    # winding: outward for the blobs (from the blob centre), outward / up for the trunk
    centre = np.concatenate([np.tile((0.3, 0.0, 2.8), (12, 1)), np.tile((-0.3, 0.1, 2.6), (12, 1)), np.tile((0.0, 0.0, 0.8), (11, 1))])
    for n, t in enumerate(T):
        a, b, c = V[t]
        nrm = np.cross(b - a, c - a)
        if np.dot(nrm, V[t].mean(axis=0) - centre[t[0]]) < 0:
            T[n] = (t[0], t[2], t[1])
    # smoothed normals: radial from the canopy centre on the canopy, radial from the axis (up on the cap) on the trunk
    N = np.zeros_like(V)
    r = V[canopy] - CANOPY_C
    N[canopy] = r / np.linalg.norm(r, axis=1)[:, None]
    rad = V[~canopy].copy()
    rad[:, 2] = 0.0
    n = np.linalg.norm(rad, axis=1)
    rad = np.where(n[:, None] > 1e-6, rad / np.maximum(n, 1e-6)[:, None], np.array([[0.0, 0.0, 1.0]]))
    rad[10] = (0.0, 0.0, 1.0)                                # the cap's centre vertex
    N[~canopy] = rad
    leaf = hexlin("#1F8C63")[None, :] + (hexlin("#C6EE55") - hexlin("#1F8C63"))[None, :] * smoothstep((V[:, 2:3] - 1.8) / 2.0)
    C = np.where(canopy[:, None], leaf, hexlin("#8A5A3C")[None, :])
    wind = smoothstep((V[:, 2] - 1.2) / 2.0)
    B = np.stack([np.ones(len(V)), np.ones(len(V)), wind, np.ones(len(V))], axis=1)
    return dict(name="probe_tree", V=V, T=T, C=C[T], B=B[T], N=N[T], mat="world_vc_foliage", smooth=True,
                h=3.4, r=1.2, sink=0.1, hard=False, cover=False, foliage=True, lod_of=None)


def water():
    xs = np.linspace(-3.0, 1.0, 3)
    ys = np.linspace(-9.0, -5.0, 3)
    X, Y = np.meshgrid(xs, ys)
    V = np.stack([X.ravel(), Y.ravel(), np.full(9, -0.3)], axis=1)
    idx = np.arange(9).reshape(3, 3)
    T = []
    for j in range(2):
        for i in range(2):
            a, b, c, d = idx[j, i], idx[j, i + 1], idx[j + 1, i + 1], idx[j + 1, i]
            T += [(a, b, c), (a, c, d)]
    deep, shallow = hexlin("#2A8FBF"), hexlin("#3FB6D9")
    t = smoothstep((V[:, 1] + 9.0) / 4.0)[:, None]
    return V, np.array(T), deep[None, :] * (1 - t) + shallow[None, :] * t, V[:, :2] / 16.0


def main():
    out = sys.argv[sys.argv.index("--") + 1]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    mats = emit.world_materials()
    V, T, C, B = terrain()
    emit.mesh_object(scene, "scenery_tile_0_0", V, T, C, B, mats["world_vc"], smooth=True)
    proto = tree_proto()
    insts = [dict(k="probe_tree", x=8.0 + 2.2 * k, y=0.5 + 1.5 * k, z=0.0, yaw=k * 0.7, s=0.8 + 0.1 * k, sz=1.0) for k in range(5)]
    insts.append(dict(k="probe_tree", x=140.0, y=0.0, z=0.0, yaw=0.0, s=1.0, sz=1.0))
    tile = lambda k, x, y: (int(np.floor(x / 128.0)), int(np.floor(y / 128.0)))  # noqa: E731
    emit.instance_groups(scene, {"probe_tree": proto}, insts, mats, tile)
    Vw, Tw, Cw, UVw = water()
    emit.mesh_object(scene, "scenery_water", Vw, Tw, Cw, None, mats["water"], uv0=UVw)
    emit.world_meta(scene, None, {"probe": True})
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=out, **emit.EXPORT_KW)
    print("wrote %s (%d bytes)" % (out, os.path.getsize(out)))


main()
