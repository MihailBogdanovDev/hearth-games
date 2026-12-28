"""Crew v2 build (docs/36): cages -> pieces -> paint -> weights -> verify -> GLB, on the same rig, checks and glTF writer as v1 (crew/). Needs bpy:

    node games/racer/tools/blender.js games/racer/tools/blender/crew2/build.py -- <id> --out <skin.glb> --anims <anims.glb> --kart <kart.glb> [--keep-going]

`games/racer/tools/build-crew-v2.js` fills the paths in. Prints `VERIFY ok` or the failing checks, triangles per piece, then `CREW_OK <id> <bytes> <tris>`. Deterministic.
"""
import importlib
import os
import sys
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import numpy as np  # noqa: E402

from crew import emit, paint, palette, rig as rigmod, verify, weights  # noqa: E402
from crew.sdfkit import vnormals  # noqa: E402

MAX_BYTES = 1024 * 1024


def painted(pc, swatches):
    """Cut the painted spots into a piece, then split its vertices along the colour borders."""
    m = pc["mesh"]
    V, T, lab = m["V"], m["T"], m["label"]
    look = dict(pc["look"])
    for n, (sw, kit, reg, fn) in enumerate(pc.get("spots", ())):
        V, T, inside, parent = paint.iso_cut(V, T, fn)
        lab = np.where(inside, 100 + n, lab[parent])
        look[100 + n] = (sw, kit, reg)
        ok = paint._solid(V, T)
        T, lab = T[ok], lab[ok]
    if pc.get("warp"):
        V = pc["warp"](V)
    if pc.get("grow"):                                  # (centre, factor): the whole head grows about the neck after it is painted
        c, f = pc["grow"]
        V = np.asarray(c, float) + (V - np.asarray(c, float)) * np.asarray(f, float)
    q = paint.split_labels(dict(V=V, T=T, N=vnormals(V, T), label=lab), lab, lambda l: look[l][1], lambda l: look[l][2], lambda l: palette.lin(swatches[look[l][0]]))
    return q


def weighed(pc, V, T, rig, ctx):
    if pc.get("weigh"):
        return weights.top4(pc["weigh"](V, rig), fallback=rig.index["DEF-hips"])
    return weights.weigh(pc, V, T, rig, ctx)


def main(argv):
    a = dict(id=argv[0], out=None, anims=None, kart=None, keep="--keep-going" in argv)
    for k in ("out", "anims", "kart"):
        if "--" + k in argv:
            a[k] = argv[argv.index("--" + k) + 1]
    import bpy
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    rc = importlib.import_module("crew2.recipes." + a["id"])
    if a["kart"]:
        rc.configure(tuple(float(v) for v in rigmod.node_position(a["kart"], "seat", np.array(rc.DEFAULT_SEAT))))
    else:
        rc.configure()
    arm, rig = rigmod.load_rig(a["anims"])
    joints, extra, tips = list(rig.joints), [], {}
    for prefix, parent, pts in rc.CHAINS:
        names = rigmod.add_chain(arm, parent, prefix, pts)
        rest = emit.armature_rest(arm, names)
        extra += [(n, rest[n][0], rest[n][1], parent if i == 0 else names[i - 1]) for i, n in enumerate(names)]
        joints += names
        tips[names[-1]] = rest[names[-1]][1]
    rigw = rig.extended(extra) if extra else rig
    done = [(p, painted(p, rc.SWATCH)) for p in rc.pieces(rig)]
    shells, ctx = {}, None
    for stage in (0, 1):
        if stage:
            body = [shells[p["name"]] for p, _ in done if p["name"] in shells and p["node"] == "body" and p["rule"] == "body"]
            ctx = (np.concatenate([s["V"] for s in body]), np.concatenate([weights.dense_of(s["J"], s["W"], len(rigw.joints)) for s in body]))
        for p, q in done:
            if (p["rule"] in ("nearest", "nearest_v")) != (stage == 1):
                continue
            J, W = weighed(p, q["V"], q["T"], rigw, ctx)
            shells[p["name"]] = dict(name=p["name"], node=p["node"], J=J, W=W, tags=p["tags"], neck_r=p.get("neck_r"), neck_col=p.get("neck_col"), neck_axis=p.get("neck_axis"), **q)
    res = dict(shells=[shells[p["name"]] for p, _ in done], joints=joints, rest=emit.armature_rest(arm, joints))
    print("PIECES", {s["name"]: len(s["T"]) for s in res["shells"]}, flush=True)
    fails = verify.check(res, rig, rc)
    for f in fails:
        print("VERIFY FAIL " + f, flush=True)
    if not fails:
        print("VERIFY ok", flush=True)
    elif not a["keep"]:
        sys.exit(2)
    objs = emit.make_objects(res, arm, emit.crew_material())
    os.makedirs(os.path.dirname(os.path.abspath(a["out"])), exist_ok=True)
    emit.export(objs, arm, a["out"])
    emit.finalize(a["out"], joints, rc.SQUASH, tips)
    size = os.path.getsize(a["out"])
    if size > MAX_BYTES:
        print("VERIFY FAIL size: %d bytes (limit %d)" % (size, MAX_BYTES), flush=True)
        if not a["keep"]:
            sys.exit(2)
    print("CREW_OK %s %d %d" % (a["id"], size, sum(len(s["T"]) for s in res["shells"])), flush=True)


if __name__ == "__main__":
    try:
        main(sys.argv[sys.argv.index("--") + 1:])
    except SystemExit:
        raise
    except BaseException:
        traceback.print_exc()
        sys.exit(1)
