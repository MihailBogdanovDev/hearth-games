"""glTF emit of the crew pipeline (docs/32 §2-3, Rulings 2-5): arrays -> Blender objects `body` / `tail` / `tail_kart` (one material `crew`, per-vertex colour,
`_KIT`, `_REGION`, vertex-group weights, Armature modifier) -> glTF export -> JSON/binary patches. bpy is imported lazily, so the patches load anywhere.

The export follows the world generator (`world/emit.py` EXPORT_KW, a Principled BSDF fed by a Color Attribute node) with one change: `export_vertex_color="ACTIVE"`
(Blender 5.0.1 in `-b` does not see the Color Attribute node of the material, `"MATERIAL"` exports white; ACTIVE writes the one attribute `Col` as COLOR_0), and the spike's parenting (`finish.py:196-208`: the shell objects are parented to the armature imported from `anims.glb`). The patches then
  * `material`: one material `crew`, roughness 0.9, metallic 0, double sided (Ruling 4);
  * `quantize` (Ruling 3): `COLOR_0` and `WEIGHTS_0` normalized UNSIGNED_SHORT (weights summing to exactly 1), `_KIT` / `_REGION` stay FLOAT;
  * `reorder_joints` (Ruling 5): the first 53 joints exactly as `anims.glb`, then the `SPR_*` chains in chain order, inverse binds and `JOINTS_0` remapped;
  * `patch_squash` (from `characters/build_skins.py:525-541`): Dart's `Rig` scale, every inverse bind right-multiplied by inv(S).
The binary chunk is rebuilt from scratch (one buffer view per accessor), so what the exporter wrote cannot leak through.
"""
import json
import struct

import numpy as np

MAT = "crew"
ROUGH = 0.9
KIT_ATTR, REGION_ATTR, COL_ATTR = "_KIT", "_REGION", "Col"

EXPORT_KW = dict(
    export_format="GLB", export_yup=True, export_apply=False, export_normals=True, export_materials="EXPORT", export_image_format="NONE",
    export_extras=False, export_cameras=False, export_lights=False, export_vertex_color="ACTIVE", export_attributes=True, export_skins=True,
    export_animations=False, export_def_bones=False, export_texcoords=False, export_optimize_animation_size=False, use_selection=True)

_DT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
_NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


# ---------------------------------------------------------------- bpy side
def crew_material():
    """Principled BSDF whose base colour is the colour attribute `Col`; roughness 0.9, metallic 0, double sided (garment hems are open)."""
    import bpy
    old = bpy.data.materials.get(MAT)
    if old is not None:
        bpy.data.materials.remove(old)
    m = bpy.data.materials.new(MAT)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = ROUGH
    b.inputs["Metallic"].default_value = 0.0
    vc = nt.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = COL_ATTR
    nt.links.new(vc.outputs["Color"], b.inputs["Base Color"])
    m.use_backface_culling = False
    return m


def make_objects(res, arm, mat):
    """Res shells -> one Blender object per node, parented to `arm` with an Armature modifier. Returns {node: object}."""
    import bpy
    out = {}
    for node in ("body", "tail", "tail_kart"):
        sh = [s for s in res["shells"] if s["node"] == node]
        if not sh:
            continue
        off, V, T, N, C, K, R, J, W = 0, [], [], [], [], [], [], [], []
        for s in sh:
            V.append(s["V"]); T.append(s["T"] + off); N.append(s["N"]); C.append(s["col"]); K.append(s["kit"]); R.append(s["region"])
            J.append(s["J"]); W.append(s["W"]); off += len(s["V"])
        V, T, N, C, K, R, J, W = (np.concatenate(a) for a in (V, T, N, C, K, R, J, W))
        me = bpy.data.meshes.new(node)
        me.from_pydata(V.tolist(), [], T.tolist())
        me.update()
        assert len(me.polygons) == len(T), "mesh has degenerate triangles"
        assert not me.validate(verbose=True), "%s: Blender found invalid geometry" % node
        col = me.color_attributes.new(COL_ATTR, "FLOAT_COLOR", "POINT")
        col.data.foreach_set("color", np.concatenate([C, np.ones((len(C), 1))], 1).ravel().tolist())
        me.color_attributes.active_color = col
        me.color_attributes.render_color_index = 0
        for name, arr in ((KIT_ATTR, K), (REGION_ATTR, R)):
            a = me.attributes.new(name, "FLOAT", "POINT")
            a.data.foreach_set("value", np.asarray(arr, float).tolist())
        me.polygons.foreach_set("use_smooth", [True] * len(T))
        me.normals_split_custom_set_from_vertices(N.tolist())
        me.materials.append(mat)
        ob = bpy.data.objects.new(node, me)
        bpy.context.scene.collection.objects.link(ob)
        groups = {}
        for i in range(len(V)):
            for j, w in zip(J[i], W[i]):
                if w <= 0:
                    continue
                nm = res["joints"][int(j)]
                if nm not in groups:
                    groups[nm] = ob.vertex_groups.new(name=nm)
                groups[nm].add([i], float(w), "REPLACE")
        ob.parent = arm
        ob.matrix_parent_inverse = arm.matrix_world.inverted()
        ob.modifiers.new("Armature", "ARMATURE").object = arm
        out[node] = ob
    return out


def export(objs, arm, path):
    import bpy
    for o in bpy.data.objects:
        o.select_set(False)
    arm.select_set(True)
    for o in objs.values():
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(filepath=path, **EXPORT_KW)


def armature_rest(arm, joints):
    """{bone: (head, tail)} of the armature in Blender world space (what the file will carry), for verify's `rest` check."""
    out = {}
    for n in joints:
        b = arm.data.bones.get(n)
        if b is not None:
            out[n] = (np.array((arm.matrix_world @ b.head_local)[:]), np.array((arm.matrix_world @ b.tail_local)[:]))
    return out


# ---------------------------------------------------------------- GLB patches (no bpy)
def read_glb(path):
    with open(path, "rb") as f:
        b = f.read()
    jl = struct.unpack_from("<I", b, 12)[0]
    j = json.loads(b[20:20 + jl].decode("utf-8"))
    return j, b[28 + jl:28 + jl + struct.unpack_from("<I", b, 20 + jl)[0]]


def write_glb(path, j, binb):
    js = json.dumps(j, separators=(",", ":")).encode("utf-8")
    js += b" " * ((4 - len(js) % 4) % 4)
    binb = binb + b"\0" * ((4 - len(binb) % 4) % 4)
    out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binb)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(binb), 0x004E4942) + binb
    with open(path, "wb") as f:
        f.write(out)


def accessor_array(j, binb, i):
    """Accessor i as a (count, components) array of its native dtype (strided views handled)."""
    a = j["accessors"][i]
    bv = j["bufferViews"][a["bufferView"]]
    dt = np.dtype(_DT[a["componentType"]])
    nc = _NC[a["type"]]
    stride = bv.get("byteStride", nc * dt.itemsize)
    off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    raw = np.frombuffer(binb, dtype=np.uint8)[off:off + stride * (a["count"] - 1) + nc * dt.itemsize]
    rows = np.lib.stride_tricks.as_strided(raw, shape=(a["count"], nc * dt.itemsize), strides=(stride, 1)) if a["count"] > 1 else raw.reshape(1, -1)
    return np.ascontiguousarray(rows).view(dt).reshape(a["count"], nc)


def finalize(path, joints, squash=None, tips=None):
    """Patch the exported GLB in place (see the module docstring). `joints` = the wanted joint order (the 53 of anims.glb, then SPR_* in chain order). `tips` = {bone: rest tail
    (Blender world space)}: glTF has joint heads only, so the rest tip of a spring chain (its last bone's tail) is stored in that node's `extras.sprTip` (glTF axes, character space)."""
    j, binb = read_glb(path)
    # ---- material
    assert [m.get("name") for m in j["materials"]] == [MAT], "materials: %s" % [m.get("name") for m in j["materials"]]
    j["materials"] = [dict(name=MAT, doubleSided=True, pbrMetallicRoughness=dict(baseColorFactor=[1, 1, 1, 1], metallicFactor=0.0, roughnessFactor=ROUGH))]
    for k in ("images", "textures", "samplers"):
        j.pop(k, None)
    # ---- joints
    sk = j["skins"][0]
    old_names = [j["nodes"][n]["name"] for n in sk["joints"]]
    assert sorted(old_names) == sorted(joints), "exported joints differ from the wanted set: %s" % sorted(set(old_names) ^ set(joints))
    by_name = {j["nodes"][n]["name"]: n for n in sk["joints"]}
    remap = np.array([joints.index(nm) for nm in old_names])          # old joint index -> new
    sk["joints"] = [by_name[nm] for nm in joints]
    for nm, tip in (tips or {}).items():
        j["nodes"][by_name[nm]].setdefault("extras", {})["sprTip"] = [float(tip[0]), float(tip[2]), -float(tip[1])]
    ibm_i = sk["inverseBindMatrices"]
    ibm = accessor_array(j, binb, ibm_i).astype(np.float32)
    ibm_new = np.zeros_like(ibm)
    ibm_new[remap] = ibm
    if squash is not None:
        S = np.asarray(squash, dtype=np.float32)
        M = ibm_new.reshape(-1, 4, 4)                                  # [joint][column][row] (column-major)
        for c in range(3):
            M[:, c, :] /= S[c]
        ibm_new = M.reshape(-1, 16)
        rig = next(n for n in j["nodes"] if n["name"] == "Rig")
        rig["scale"] = [float(s) for s in S]
    # ---- rebuild the binary: one view per accessor
    keep = {}                                      # old accessor -> new array + target
    for m in j["meshes"]:
        for p in m["primitives"]:
            at = p["attributes"]
            assert not any(k.startswith("TEXCOORD") for k in at), "UVs in the export"
            for key in sorted(at):
                ai = at[key]
                arr = accessor_array(j, binb, ai)
                if key == "COLOR_0":
                    f = arr.astype(np.float64) if arr.dtype.kind == "f" else arr / float(np.iinfo(arr.dtype).max)
                    if f.shape[1] == 3:
                        f = np.concatenate([f, np.ones((len(f), 1))], 1)
                    arr = np.rint(np.clip(f, 0, 1) * 65535).astype(np.uint16)
                elif key == "WEIGHTS_0":
                    f = arr.astype(np.float64) if arr.dtype.kind == "f" else arr / float(np.iinfo(arr.dtype).max)
                    f = f / np.maximum(f.sum(1, keepdims=True), 1e-12)
                    q = np.rint(np.clip(f, 0, 1) * 65535).astype(np.int64)
                    q[np.arange(len(q)), q.argmax(1)] += 65535 - q.sum(1)
                    arr = q.astype(np.uint16)
                elif key == "JOINTS_0":
                    arr = remap[arr.astype(np.int64)].astype(arr.dtype)
                keep[ai] = (arr, 34962)
            if "indices" in p:
                keep[p["indices"]] = (accessor_array(j, binb, p["indices"]), 34963)
    keep[ibm_i] = (ibm_new, None)
    norm_ids = {p["attributes"][k] for m in j["meshes"] for p in m["primitives"] for k in ("COLOR_0", "WEIGHTS_0") if k in p["attributes"]}
    pos_ids = {p["attributes"]["POSITION"] for m in j["meshes"] for p in m["primitives"]}
    chunks, views, at = [], [], 0
    new_acc = []
    order = sorted(keep)
    new_index = {}
    for ai in order:
        arr, target = keep[ai]
        a = dict(j["accessors"][ai])
        data = np.ascontiguousarray(arr).tobytes()
        if at % 4:
            pad = 4 - at % 4
            chunks.append(b"\0" * pad)
            at += pad
        bv = dict(buffer=0, byteOffset=at, byteLength=len(data))
        if target:
            bv["target"] = target
        views.append(bv)
        chunks.append(data)
        at += len(data)
        a["bufferView"] = len(views) - 1
        a.pop("byteOffset", None)
        a["componentType"] = {np.dtype(v): k for k, v in _DT.items()}[arr.dtype]
        if ai in norm_ids:
            a["normalized"] = True
        else:
            a.pop("normalized", None)
        a.pop("min", None)
        a.pop("max", None)
        if ai in pos_ids:
            a["min"] = [float(x) for x in arr.min(0)]
            a["max"] = [float(x) for x in arr.max(0)]
        new_index[ai] = len(new_acc)
        new_acc.append(a)
    for m in j["meshes"]:
        for p in m["primitives"]:
            p["attributes"] = {k: new_index[v] for k, v in p["attributes"].items()}
            if "indices" in p:
                p["indices"] = new_index[p["indices"]]
    sk["inverseBindMatrices"] = new_index[ibm_i]
    j["accessors"] = new_acc
    j["bufferViews"] = views
    j["buffers"] = [dict(byteLength=at)]
    write_glb(path, j, b"".join(chunks))

