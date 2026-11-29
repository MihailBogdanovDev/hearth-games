"""World emit for the Hilltop Fair generator (docs/31 §4.2-4.3): numpy arrays -> Blender objects -> glTF. Needs bpy.

Vertex data lives in two colour attributes per world mesh (both FLOAT_COLOR / CORNER, written per vertex into every corner so smooth meshes keep
shared vertices):  `Col` = linear albedo (the material's Vertex Color node; exported as COLOR_0)  and  `Bake` = (sun visibility, AO, wind weight, 1),
raw numbers, never multiplied into the albedo (exported as COLOR_1 by `export_all_vertex_colors`; the spike, Task 1, proved it on Blender 5.0.1).
If a Blender ever drops COLOR_1, the fallback is BAKE_ATTR = "_BAKE" with export_attributes=True (three.js name `_bake`, screen/world-glsl.js WORLD_ATTR).

Props are GPU instanced: per (kind, tile) with >= 2 instances an Empty `props_<kind>_<i>_<j>` (extras: kind, h, r, sink, foliage) parents children
that share ONE mesh; the exporter (export_gpu_instances) turns it into a node with EXT_mesh_gpu_instancing, which three.js loads as an InstancedMesh with
the node's name and extras. A single instance stays a plain child mesh node.
"""
import json

import bpy
import numpy as np

BAKE_ATTR = "Bake"

EXPORT_KW = dict(
    export_format="GLB", export_yup=True, export_apply=True, export_normals=True, export_materials="EXPORT",
    export_image_format="JPEG", export_jpeg_quality=84, export_extras=True, export_cameras=False, export_lights=False,
    export_draco_mesh_compression_enable=False, export_gpu_instances=True, export_vertex_color="MATERIAL",
    export_all_vertex_colors=True, export_active_vertex_color_when_no_material=True,
    export_attributes=(BAKE_ATTR == "_BAKE"))


def vcol_mat(name, rough=1.0):
    """Principled BSDF whose base colour is the vertex colour attribute `Col` (same as track_gen.vcol_mat, which emit cannot import)."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = 0.0
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = "Col"
    nt.links.new(vc.outputs["Color"], b.inputs["Base Color"])
    return m


def world_materials(tg=None):
    """world_vc (terrain, static props), world_vc_foliage (instanced foliage), world_sky (the clouds: unlit at runtime), water: the glTF material names the runtime contract keys on."""
    make = getattr(tg, "vcol_mat", None) or vcol_mat
    names = ("world_vc", "world_vc_foliage", "world_sky", "water")
    for n in names:                                     # an unused material of the same name (track_gen makes one `water` of its own) would turn ours into `water.001`
        old = bpy.data.materials.get(n)
        if old is not None and old.users == 0:
            bpy.data.materials.remove(old)
    out = {n: make(n, 1.0) for n in names}
    for n, m in out.items():
        assert m.name == n, "world material name collision: %s -> %s" % (n, m.name)
    return out


def _corner(A, T, k):
    """Per-vertex (n, k) or per-corner (m, 3, k) -> per-corner (m, 3, k) float array."""
    A = np.asarray(A, dtype=float)
    if A.ndim == 2:
        A = A[np.asarray(T, dtype=int)]
    assert A.shape == (len(T), 3, k), A.shape
    return A


def _rgba(A, T):
    """(.., 3|4) corner colours -> flat RGBA list in loop order."""
    n = len(T)
    A = np.asarray(A, dtype=float)
    if A.ndim == 2:
        A = A[np.asarray(T, dtype=int)]
    A = A.reshape(n * 3, -1)
    if A.shape[1] == 3:
        A = np.concatenate([A, np.ones((n * 3, 1))], axis=1)
    return A.reshape(-1).tolist()


def mesh_data(name, V, T, C, B, mat, smooth=False, uv0=None, normals=None):
    """A bpy mesh from arrays. V (n, 3), T (m, 3) int, C albedo and B bake (per vertex (n, k) or per corner (m, 3, k); B may be None),
    uv0 (n, 2) per vertex, normals (n, 3) or (m, 3, 3) custom split normals (smooth meshes: canopy normals pointing out of the blob).
    `smooth` is one flag or one per triangle (a merged mesh: smooth terrain with flat landmarks)."""
    V = np.asarray(V, dtype=float)
    T = np.asarray(T, dtype=int)
    me = bpy.data.meshes.new(name)
    me.from_pydata(V.tolist(), [], T.tolist())
    me.update()
    assert len(me.polygons) == len(T) and len(me.loops) == 3 * len(T), "mesh was altered by validation"
    col = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    col.data.foreach_set("color", _rgba(C, T))
    if B is not None:
        bk = me.color_attributes.new(BAKE_ATTR, "FLOAT_COLOR", "CORNER")
        bk.data.foreach_set("color", _rgba(B, T))
    me.color_attributes.active_color = col
    me.color_attributes.render_color_index = list(me.color_attributes.keys()).index("Col")
    if uv0 is not None:
        uv = me.uv_layers.new(name="UVMap")
        uv.data.foreach_set("uv", np.asarray(uv0, dtype=float)[T].reshape(-1).tolist())
    me.polygons.foreach_set("use_smooth", np.broadcast_to(np.asarray(smooth, dtype=bool), (len(T),)).tolist())
    if normals is not None:
        me.normals_split_custom_set(_corner(normals, T, 3).reshape(-1, 3).tolist())
    me.materials.append(mat)
    return me


def _link(scene, name, data, parent=None):
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    if parent is not None:
        ob.parent = parent
    return ob


def mesh_object(scene, name, V, T, C, B, mat, smooth=False, uv0=None, parent=None, normals=None):
    return _link(scene, name, mesh_data(name, V, T, C, B, mat, smooth, uv0, normals), parent)


def proto_mesh(proto, mats):
    """The mesh of a Proto (kit.py data shape): local, z-up, base at z = 0. `N` (optional, (n, 3) or (m, 3, 3)) = custom split normals; a
    smooth proto without one gets Blender's own smooth normals."""
    return mesh_data(proto["name"], proto["V"], proto["T"], proto["C"], proto["B"], mats[proto["mat"]], smooth=proto.get("smooth", False),
                     normals=proto.get("N") if proto.get("smooth") else None)


def _empty(scene, name, extras=None, loc=(0.0, 0.0, 0.0)):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "PLAIN_AXES"
    e.empty_display_size = 0.5
    e.location = loc
    for k, v in (extras or {}).items():
        e[k] = v
    scene.collection.objects.link(e)
    return e


def empty(scene, name, extras=None, loc=(0.0, 0.0, 0.0)):
    """A plain-axes Empty (the animated landmarks' hubs, the instance holders)."""
    return _empty(scene, name, extras, loc)


def instance_groups(scene, protos, insts, mats, tile_of):
    """Inst dicts (k, x, y, z, yaw, s, sz, ...) -> Empties `props_<kind>_<i>_<j>` (identity, at the origin) with children `props_<kind>_<i>_<j>_<n>`
    sharing one mesh per kind; child transform = T(x, y, z) Rz(yaw) S(s, s, s*sz) (z = base of the prop: the sink is applied by the caller).
    Returns {(kind, i, j): (empty, [children])}."""
    meshes = {}
    groups = {}
    for it in insts:
        i, j = tile_of(it["k"], it["x"], it["y"])
        groups.setdefault((it["k"], i, j), []).append(it)
    out = {}
    for (k, i, j), lst in sorted(groups.items()):
        p = protos[k]
        if k not in meshes:
            meshes[k] = proto_mesh(p, mats)
        holder = _empty(scene, "props_%s_%d_%d" % (k, i, j), dict(kind=k, h=float(p["h"]), r=float(p["r"]), sink=float(p["sink"]), foliage=int(bool(p.get("foliage")))))
        kids = []
        for n, it in enumerate(lst):
            ob = _link(scene, "props_%s_%d_%d_%d" % (k, i, j, n), meshes[k], holder)
            ob.location = (float(it["x"]), float(it["y"]), float(it["z"]))
            ob.rotation_euler = (0.0, 0.0, float(it["yaw"]))
            s = float(it["s"])
            ob.scale = (s, s, s * float(it.get("sz", 1.0)))
            kids.append(ob)
        out[(k, i, j)] = (holder, kids)
    return out


def merge(parts):
    """Part dicts (name, V, T, C, B, mat, smooth) of one material -> one Part. Vertex data goes per corner, so per-vertex and per-corner parts mix;
    `smooth` becomes one flag per triangle. Parts share no vertices, so flat landmarks never smooth into the terrain beside them."""
    parts = [p for p in parts if len(p["T"])]
    assert parts and len({p["mat"] for p in parts}) == 1, "merge: one material per merged part"
    off, V, T, C, B, S = 0, [], [], [], [], []
    for p in parts:
        Tp = np.asarray(p["T"], dtype=int)
        V.append(np.asarray(p["V"], dtype=float))
        T.append(Tp + off)
        C.append(_corner(p["C"], Tp, 3))
        B.append(_corner(p["B"], Tp, 4))
        S.append(np.full(len(Tp), bool(p.get("smooth", False))))
        off += len(p["V"])
    return dict(name=parts[0]["name"], V=np.concatenate(V), T=np.concatenate(T), C=np.concatenate(C), B=np.concatenate(B), mat=parts[0]["mat"], smooth=np.concatenate(S))


def world_meta(scene, tg, payload):
    """The `world_meta` Empty: extras {version, json} (the dress record the runtime and the tests read)."""
    add = getattr(tg, "add_empty", None)
    extras = dict(version=1, json=json.dumps(payload, separators=(",", ":"), sort_keys=True))
    if add is not None:
        return add(scene, "world_meta", (0.0, 0.0, 0.0), extras)
    return _empty(scene, "world_meta", extras)
