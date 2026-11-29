"""Crew character build (docs/32 §3): recipe -> shells -> mesh -> paint -> weights -> verify -> emit. Needs bpy; run through the shared runner (from the drive root):

    node games/racer/tools/blender.js games/racer/tools/blender/crew/build.py -- <id> --out <skin.glb> --anims <anims.glb> --kart <kart.glb> [--cache <dir>] [--fast] [--keep-going]

`games/racer/tools/build-crew.js` builds the argument list (repo-relative paths made absolute). Prints `VERIFY ok` or one `VERIFY FAIL <check>: <numbers>` line per failing
check, then `CREW_OK <id> <bytes> <tris>`. `--fast`: voxel x1.5 and no details (a preview, never written into assets). `--keep-going`: write the GLB despite
verify failures and exit 0 (Task 1 only: the spike geometry still has the faults the checks exist for). Stage cache (extracted + sculpted shells): `--cache`, keyed by
a hash of the sources that shape them. Deterministic: same input, same bytes.
"""
import hashlib
import os
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import numpy as np  # noqa: E402

from crew import details, emit, mesh, paint, palette, recipes, rig as rigmod, sculpt, sdfkit, verify, weights  # noqa: E402

MAX_BYTES = 1024 * 1024
FAST = 1.5
JOINT_WORDS = ("thigh", "shin", "upper_arm", "forearm", "shoulder", "neck", "head", "hips", "spine.002")


def parse(argv):
    a = dict(id=None, out=None, anims=None, kart=None, cache=None, fast=False, keep=False)
    i = 0
    while i < len(argv):
        t = argv[i]
        if t in ("--out", "--anims", "--kart", "--cache"):
            a[t[2:]] = argv[i + 1]
            i += 2
        elif t == "--fast":
            a["fast"] = True
            i += 1
        elif t == "--keep-going":
            a["keep"] = True
            i += 1
        elif a["id"] is None:
            a["id"] = t
            i += 1
        else:
            raise SystemExit("unknown argument %s" % t)
    for k in ("id", "out", "anims"):
        if not a[k]:
            raise SystemExit("usage: build.py <id> --out <skin.glb> --anims <anims.glb> [--kart <kart.glb>] [--cache <dir>] [--fast] [--keep-going]")
    return a


def code_key(cid, fast, inputs=()):
    """Hash of the sources and input files that shape an extracted shell (the cache key): the field modules, the recipe, and the anims / kart GLBs."""
    h = hashlib.sha1()
    for p in inputs:
        with open(p, "rb") as fh:
            h.update(hashlib.sha1(fh.read()).digest())
    for f in ("sdfkit.py", "sculpt.py", "shapes.py", "details.py", "palette.py", "rig.py", os.path.join("recipes", cid + ".py")):
        with open(os.path.join(HERE, f), "rb") as fh:
            h.update(fh.read())
    h.update(b"fast" if fast else b"full")
    return h.hexdigest()[:12]


def high_mesh(sh, fast, cache, key):
    """Extract (and sculpt) a field shell; cached by name + key."""
    path = os.path.join(cache, "%s-%s.npz" % (sh["name"], key)) if cache else None
    if path and os.path.exists(path):
        d = np.load(path)
        return d["V"], d["Q"]
    lo, hi = sh["box"]
    V, Q = sdfkit.extract(sh["field"], lo, hi, sh["voxel"] * (FAST if fast else 1.0), sh["sym"], name=sh["name"], quiet=False)
    if sh.get("sculpt"):
        V = sculpt.apply(V, Q, sh["sculpt"])
    if path:
        os.makedirs(cache, exist_ok=True)
        np.savez_compressed(path, V=V, Q=Q)
    return V, Q


def lowpass_normals(V, Q, N, passes=2):
    """The high-resolution normals averaged over their 1-2 ring neighbours (about 8 mm at the 4 mm extraction): the sculpt grooves and the sampling alias less."""
    from crew.sdfkit import adjacency
    a, b = adjacency(len(V), Q)
    for _ in range(passes):
        acc = np.zeros_like(N)
        np.add.at(acc, a, N[b])
        N = N + acc
        N = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
    return N


def shade_normals(V, Nlow, Vh, Nh, k=12):
    """Normals of the reduced mesh taken from the high-resolution surface it was reduced from: low-poly geometry with smooth shading (the collapse leaves a lumpy
    surface whose own vertex normals read as facets). Of the `k` nearest high-res vertices the nearest whose normal agrees with the low-mesh normal (dot > 0.3) wins, so a
    thin part (an ear wall, a lip) never takes the normal of the opposite surface; no agreeing neighbour: the low-mesh normal stays."""
    from mathutils import kdtree
    kd = kdtree.KDTree(len(Vh))
    for i, v in enumerate(Vh):
        kd.insert(v, i)
    kd.balance()
    out = Nlow.copy()
    for n, v in enumerate(V):
        for _co, idx, _d in kd.find_n(v, k):
            if float(Nh[idx] @ Nlow[n]) > 0.3:
                out[n] = Nh[idx]
                break
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)


def clear_scene():
    import bpy
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    for m in list(bpy.data.materials):
        bpy.data.materials.remove(m)


def main(argv):
    import bpy  # noqa: F401
    a = parse(argv)
    warn = sys.stdout = verify.WarnCount(sys.stdout)
    T = {}
    t0 = time.time()
    clear_scene()
    recipe = recipes.load(a["id"])
    if a["kart"]:
        recipe.configure(tuple(float(v) for v in rigmod.node_position(a["kart"], "seat", np.array(recipe.DEFAULT_SEAT))))
    arm, rig = rigmod.load_rig(a["anims"])
    joints = list(rig.joints)
    extra, tips = [], {}
    for prefix, parent, pts in recipe.CHAINS:
        names = rigmod.add_chain(arm, parent, prefix, pts)
        rest = emit.armature_rest(arm, names)
        extra += [(n, rest[n][0], rest[n][1], parent if i == 0 else names[i - 1]) for i, n in enumerate(names)]
        joints += names
        tips[names[-1]] = rest[names[-1]][1]                  # the rest tip of the chain (glTF has no bone tails): stored by emit.finalize in the node's extras
    rigw = rig.extended(extra) if extra else rig          # the rig the weights are dense over: the 53 and the SPR_ bones (verify keeps the 53: the first joints must equal anims.glb)
    T["rig"] = time.time() - t0

    t = time.time()
    shells = list(recipe.shells(rig))
    if not a["fast"]:
        shells += details.group([d for fn in recipe.DETAILS for d in fn()])
    T["details"] = time.time() - t

    key = code_key(a["id"], a["fast"], [p for p in (a["anims"], a["kart"]) if p])
    protect = np.array([tuple(rig.head(n)) + (0.06,) for n in rig.joints if any(w in n for w in JOINT_WORDS) and not n.startswith("DEF-f_")]
                       + [tuple(p) + (0.06,) * (4 - len(p)) for p in recipe.ANCHORS.get("protect", [])])      # rows (x, y, z, radius)
    t = time.time()
    done = []
    hi = {}
    for sh in shells:
        if sh["mesh"] is None:
            V, Q = high_mesh(sh, a["fast"], a["cache"], key)
            hi[sh["name"]] = (V, lowpass_normals(V, Q, sdfkit.vnormals(V, Q)))      # the smooth surface the reduced mesh is shaded from
            pr = protect if sh["node"] == "body" else None
            if pr is not None and sh.get("protect_extra"):      # a shell that needs extra density (a paint print) beside the joints
                pr = np.concatenate([pr, np.array([tuple(p) + (0.06,) * (4 - len(p)) for p in sh["protect_extra"]])])
            if sh["sym"] == "mesh":                       # two halves that never touch: reduce the +x half, mirror the result (exactly symmetric, no bridge across the slot)
                V, Q = V[:len(V) // 2], Q[:len(Q) // 2]
                V, Tt, how = mesh.reduce(V, Q, sh["target_tris"] // 2, protect=pr, over=sh.get("over", mesh.OVER), name=sh["name"])
                V, Tt = np.concatenate([V, V * np.array([-1.0, 1.0, 1.0])]), np.concatenate([Tt, Tt[:, ::-1] + len(V)])
            else:
                V, Tt, how = mesh.reduce(V, Q, sh["target_tris"], protect=pr, over=sh.get("over", mesh.OVER), sym=sh["sym"] is True, name=sh["name"])
        else:
            V, Tt, how = sh["mesh"][0], sh["mesh"][1], "given"
            Tt = np.asarray(Tt, dtype=np.int64)
        if sh.get("beautify"):
            n0 = len(Tt)
            V, Tt = mesh.beautify(V, Tt, sh["name"])
            assert len(Tt) == n0, "beautify changed the triangle count"
        if sh.get("unfold"):
            V = mesh.unfold(V, Tt, name=sh["name"])
        if sh.get("weld"):
            V, Tt = mesh.weld(V, Tt, 1e-5, sh["name"])
        done.append((sh, V, Tt))
        print("  %-12s %5d tris (%s)" % (sh["name"], len(Tt), how), flush=True)
    T["mesh"] = time.time() - t

    t = time.time()
    painted = []
    for sh, V, Tt in done:
        rg = [r for r in recipe.REGIONS if r[1] == sh["name"]]
        P = paint.paint(V, Tt, sh, rg, palette.CAST[a["id"]])
        if sh["name"] in hi:
            P["N"] = shade_normals(P["V"], P["N"], *hi[sh["name"]])
        painted.append((sh, P))
    T["paint"] = time.time() - t

    t = time.time()
    out_shells = []
    ctx = None
    for stage in (0, 1):
        if stage == 1:
            body = [s for s in out_shells if s["node"] == "body" and "detail" not in s["tags"]]
            ctx = (np.concatenate([s["V"] for s in body]), np.concatenate([weights.dense_of(s["J"], s["W"], len(rigw.joints)) for s in body]))
        for sh, P in painted:
            if (sh["rule"] in ("nearest", "nearest_v")) != (stage == 1):
                continue
            J, W = weights.weigh(sh, P["V"], P["T"], rigw, ctx)
            out_shells.append(dict(name=sh["name"], node=sh["node"], V=P["V"], T=P["T"], N=P["N"], col=P["col"], kit=P["kit"], region=P["region"], J=J, W=W, tags=sh["tags"], neck_r=sh.get("neck_r"), neck_col=sh.get("neck_col"), neck_axis=sh.get("neck_axis")))
    order = {s["name"]: i for i, (s, _) in enumerate(painted)}
    out_shells.sort(key=lambda s: order[s["name"]])
    print("POST-PAINT", {s["name"]: len(s["T"]) for s in out_shells}, flush=True)
    T["weights"] = time.time() - t

    res = dict(shells=out_shells, joints=joints, rest=emit.armature_rest(arm, joints))
    tris = sum(len(s["T"]) for s in out_shells)
    fails = verify.check(res, rig, recipe)
    if warn.n:
        fails.append("warnings: %d WARNING line(s) printed during the build (a detail was placed on a fallback point)" % warn.n)
    for f in fails:
        print("VERIFY FAIL " + f, flush=True)
    if not fails:
        print("VERIFY ok", flush=True)
    if fails and not a["keep"]:
        print("BUILD STOPPED: verify failed (use --keep-going to write the GLB anyway)", flush=True)
        sys.exit(2)

    t = time.time()
    objs = emit.make_objects(res, arm, emit.crew_material())
    os.makedirs(os.path.dirname(os.path.abspath(a["out"])), exist_ok=True)
    emit.export(objs, arm, a["out"])
    emit.finalize(a["out"], joints, recipe.SQUASH, tips)
    size = os.path.getsize(a["out"])
    T["emit"] = time.time() - t
    T["TOTAL"] = time.time() - t0
    if size > MAX_BYTES:
        print("VERIFY FAIL size: %d bytes (limit %d)" % (size, MAX_BYTES), flush=True)
        if not a["keep"]:
            sys.exit(2)
    print("TIMINGS", {k: round(v, 1) for k, v in T.items()}, flush=True)
    per = {}
    for s in out_shells:
        per[s["node"]] = per.get(s["node"], 0) + len(s["T"])
    print("TRIS", per, flush=True)
    print("CREW_OK %s %d %d" % (a["id"], size, tris), flush=True)


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    try:
        main(argv)
    except SystemExit:
        raise
    except BaseException:
        traceback.print_exc()
        sys.exit(1)
