"""The shared rig of the crew pipeline (docs/32 §2, Ruling 1): the 53 joints read from `anims.glb` as plain numbers (`Rig`, no bpy: weights, verify and the
self-test use it) and the Blender armature imported from the same file (`load_rig`, `add_chain`; bpy is imported lazily, so this module loads anywhere).

Coordinates are Blender world space (z up, the character faces -y, +x = its left): a glTF node position (x, y, z) is (x, -z, y) here. A bone's head is its
node origin; its tail is its first child joint's head (a leaf gets a short stub along the parent direction).
"""
import json
import struct

import numpy as np


def read_glb_json(path):
    with open(path, "rb") as f:
        b = f.read()
    jl = struct.unpack_from("<I", b, 12)[0]
    return json.loads(b[20:20 + jl].decode("utf-8"))


def _trs(n):
    """4x4 local matrix of a glTF node (T R S)."""
    x, y, z, w = n.get("rotation", (0.0, 0.0, 0.0, 1.0))
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    M = np.eye(4)
    M[:3, :3] = R * np.array(n.get("scale", (1.0, 1.0, 1.0)))[None, :]
    M[:3, 3] = n.get("translation", (0.0, 0.0, 0.0))
    return M


def world_positions(j):
    """Blender-space world position of every node of a glTF document (list of np.ndarray(3))."""
    nodes = j["nodes"]
    parent = {}
    for i, n in enumerate(nodes):
        for c in n.get("children", ()):
            parent[c] = i
    cache = {}

    def world(i):
        if i not in cache:
            cache[i] = _trs(nodes[i]) if i not in parent else world(parent[i]) @ _trs(nodes[i])
        return cache[i]

    out = []
    for i in range(len(nodes)):
        p = world(i)[:3, 3]
        out.append(np.array([p[0], -p[2], p[1]]))
    return out


def node_position(path, prefix, default=None):
    """Blender-space world position of the first node whose name starts with `prefix` (the kart's `seat`), else `default`."""
    j = read_glb_json(path)
    pos = world_positions(j)
    for i, n in enumerate(j["nodes"]):
        if n.get("name", "").startswith(prefix):
            return pos[i]
    return default


class Rig:
    """Joint names in skin order, heads and tails in Blender world space, parents."""

    def __init__(self, joints, heads, parents):
        self.joints = list(joints)
        self.index = {n: i for i, n in enumerate(self.joints)}
        self._head = {n: np.asarray(heads[n], dtype=float) for n in self.joints}
        self.parents = parents
        kids = {}
        for n in self.joints:
            p = parents.get(n)
            if p is not None:
                kids.setdefault(p, []).append(n)
        self._tail = {}
        for n in self.joints:
            if n in kids:
                self._tail[n] = self._head[kids[n][0]]
            else:
                p = parents.get(n)
                d = self._head[n] - self._head[p] if p in self._head else np.array([0.0, 0.0, 0.05])
                self._tail[n] = self._head[n] + d / max(np.linalg.norm(d), 1e-9) * 0.05
        self.rest = {n: (self._head[n].copy(), self._tail[n].copy()) for n in self.joints}

    def head(self, name):
        return self._head[name]

    def extended(self, bones):
        """A new Rig with extra bones appended after the joints: `bones` = [(name, head, tail, parent)] in chain order (heads and tails from the armature the chains were
        added to, `add_chain`). The first joints, their heads, tails and indices are unchanged; the weights of a character with SPR_ chains are dense over this longer list."""
        heads = dict(self._head)
        parents = dict(self.parents)
        for n, h, _t, p in bones:
            heads[n] = np.asarray(h, dtype=float)
            parents[n] = p
        out = Rig(self.joints + [b[0] for b in bones], heads, parents)
        for n, _h, t, _p in bones:
            out._tail[n] = np.asarray(t, dtype=float)
            out.rest[n] = (out._head[n].copy(), out._tail[n].copy())
        for n in self.joints:                                    # the first joints keep their own tails (an extra child never becomes a bone's first child)
            out._tail[n] = self._tail[n]
            out.rest[n] = self.rest[n]
        return out

    def tail(self, name):
        return self._tail[name]

    @classmethod
    def from_glb(cls, path):
        j = read_glb_json(path)
        pos = world_positions(j)
        nodes = j["nodes"]
        joints = [nodes[i]["name"] for i in j["skins"][0]["joints"]]
        by_node = {i: nodes[i]["name"] for i in j["skins"][0]["joints"]}
        parent = {}
        for i, n in enumerate(nodes):
            for c in n.get("children", ()):
                parent[c] = i
        heads = {nodes[i]["name"]: pos[i] for i in j["skins"][0]["joints"]}
        parents = {by_node[i]: by_node.get(parent.get(i)) for i in j["skins"][0]["joints"]}
        return cls(joints, heads, parents)


def load_rig(anims_path):
    """Import `anims.glb` into the scene: returns (armature object, Rig). Meshes and actions of the import are dropped (the animations are ignored)."""
    import bpy
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=anims_path)
    new = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in new if o.type == "ARMATURE")
    for o in new:
        if o.type == "MESH":
            bpy.data.objects.remove(o)
    if arm.animation_data:
        arm.animation_data_clear()
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    rig = Rig.from_glb(anims_path)
    worst = 0.0
    for n in rig.joints:
        b = arm.data.bones.get(n)
        assert b is not None, "the imported armature has no bone %s" % n
        worst = max(worst, float(np.abs(np.array((arm.matrix_world @ b.head_local)[:]) - rig.head(n)).max()))
    assert worst < 1e-4, "armature heads differ from the glTF node positions by %.6f m" % worst
    return arm, rig


def add_chain(arm, parent, prefix, pts):
    """Extra deform bones `<prefix>_1 .. <prefix>_n-1` along the polyline `pts` (world space), the first parented to `parent`, each next one to the
    previous (connected). Returns the bone names in chain order. Names must start with `SPR_` (docs/32 §2)."""
    import bpy
    from mathutils import Vector
    assert prefix.startswith("SPR_"), "extra bones are prefixed SPR_"
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    inv = arm.matrix_world.inverted()
    eb = arm.data.edit_bones
    names = []
    prev = eb[parent]
    for i, (a, b) in enumerate(zip(pts[:-1], pts[1:])):
        e = eb.new("%s_%d" % (prefix, i + 1))
        e.head = inv @ Vector([float(c) for c in a])
        e.tail = inv @ Vector([float(c) for c in b])
        e.parent = prev
        e.use_connect = i > 0
        e.use_deform = True
        prev = e
        names.append(e.name)
    bpy.ops.object.mode_set(mode="OBJECT")
    return names
