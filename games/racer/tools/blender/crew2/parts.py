"""Parts the v2 recipes share (docs/36): rings of a body, the open coat, hands, trouser rows, tails. Numpy only; a recipe supplies the measures and the swatches."""
import numpy as np

from crew.palette import REGION as R
from crew2.cage import V3, Cage, ball, capsule, frame, ring, spike, tube, unit
from crew2.weigh import finger_chain

X, Y, Z = V3(1, 0, 0), V3(0, 1, 0), V3(0, 0, 1)
PLATE = 19


def vring(k, c, rx, rf, rb, e=2.0, lv=1):
    """A level ring: half width rx, rf to the front (-y), rb to the back. Column j of k starts at +x and goes to the front."""
    return ring(k, c, X, -Y, rx, rf, e, rb, lv=lv)


def P(name, mesh, look, rule="head", node="body", tags=(), **kw):
    """One piece. `look` = {label: (swatch, kit, region)} or one tuple for label 0."""
    if isinstance(look, tuple):
        look = {0: look}
    return dict(name=name, node=node, mesh=mesh, look=look, rule=rule, tags=set(tags), **kw)


def lerp_rows(rows, key):
    """Interpolated row of a table whose first column is the key (sorted either way)."""
    a = np.array(rows, float)
    a = a[np.argsort(a[:, 0])]
    return [float(np.interp(key, a[:, 0], a[:, i])) for i in range(1, a.shape[1])]


def yloft(rows, k, belly, split=.40, e=2.4):
    """Rings across x-z, front-to-back rows (y, half width, top, bottom). The widest line sits `split` up from the bottom."""
    c = Cage()
    rs = []
    for y, w, t, b in rows:
        m = b + (t - b) * split
        rs.append(ring(k, (0, y, m), X, Z, w, t - m, e, m - b))
    c.loft(rs, belly, (belly(0, 0), belly(0, 0)))
    return c


def join(ms):
    V, T, L, o = [], [], [], 0
    for m in ms:
        V.append(m["V"]); T.append(m["T"] + o); L.append(m["label"]); o += len(m["V"])
    return dict(V=np.concatenate(V), T=np.concatenate(T), label=np.concatenate(L))


def shell_at(p, z, y, rx, f, b, g):
    s, c = np.sin(p), np.cos(p)
    e = 2 / 2.2
    return np.stack([np.sign(s) * np.abs(s) ** e * (rx + g), y - np.sign(c) * np.abs(c) ** e * np.where(c > 0, f + g, b + g), np.full(np.shape(p), z)], -1)


def open_row(z, grow, deg, t, n=14):
    """One row of the open jacket, from the wearer's left front edge round the back to the right one: a short lining, a narrow strip along the edge, then the cloth. `t` = (y, rx, front, back) of the body there."""
    a = np.radians(deg)
    ph = np.concatenate([[a], a + np.radians(5) + (2 * np.pi - 2 * a - np.radians(10)) * np.linspace(0, 1, n - 2), [2 * np.pi - a]])
    d = np.radians(9)
    return np.concatenate([shell_at(np.array([a + d, a + d * .15]), z, *t, grow - .034), shell_at(ph, z, *t, grow), shell_at(np.array([2 * np.pi - a - d * .15, 2 * np.pi - a - d]), z, *t, grow - .034)])


def hands(skin="skin", claw="claw", thick=1.0, size=(1.12, 1.24, 1.24), bulb=0.0):
    """Three fat fingers and a thumb, on the index, middle and little finger bones. `thick` scales the finger radii, `size` the whole hand from the wrist; `bulb` > 0 = round pads
    of that radius in place of claws."""
    out = []
    palm = Cage()
    palm.loft([ring(12, (x, y, 1.438), -Y, Z, ry, rz, 2.5, lv=0) for x, y, ry, rz in ((.690, .066, .044, .040), (.735, .066, .062, .050), (.785, .066, .086, .058), (.840, .066, .096, .058), (.880, .066, .088, .046), (.895, .066, .07, .03))], 0)
    out.append(P("palm", palm.solid(0, True), (skin, 0, R["hands"]), "hands", weigh=finger_chain(None)))
    if bulb:
        claws = lambda e, d: ball(e + d * bulb * .55, bulb, Z, 9, 6, 0, scale=(1, 1, .80), lv=0).solid(0, True)
    else:
        claws = lambda e, d: spike(e, e + d * .056 - V3(0, 0, .010), .0215, 5, 0).solid(0, True)
    for nm, y0, y1, r, x1 in (("f_index", .004, -.026, .0350, .970), ("f_middle", .066, .066, .0365, .992), ("f_pinky", .127, .160, .0335, .955)):
        r = r * thick
        f = capsule((.858, y0, 1.440), (x1, y1, 1.436), r, r * .97, 8, 0, 2, lv=0)
        out.append(P(nm, f.solid(0, True), (skin, 0, R["hands"]), "hands", weigh=finger_chain(nm)))
        d = unit((x1 - .858, y1 - y0, -.004))
        out.append(P(nm + "_claw", claws(V3(x1, y1, 1.442) + d * r * .35, d), (claw, 0, R["teeth"]), "hands", weigh=finger_chain(nm)))
    th = capsule((.770, .004, 1.412), (.850, -.066, 1.366), .038 * thick, .035 * thick, 8, 0, 1, lv=0)
    out.append(P("thumb", th.solid(0, True), (skin, 0, R["hands"]), "hands", weigh=finger_chain("thumb")))
    d = unit((.080, -.070, -.046))
    out.append(P("thumb_claw", claws(V3(.850, -.066, 1.368) + d * .010, d), (claw, 0, R["teeth"]), "hands", weigh=finger_chain("thumb")))
    for p in out:
        V = p["mesh"]["V"]
        w = np.stack([np.sign(V[:, 0]) * .735, np.full(len(V), .066), np.full(len(V), 1.438)], 1)
        p["mesh"]["V"] = w + (V - w) * V3(*size)
    return out


def pad(fn, pts, h=.007, sink=.006):
    """A thin raised patch on a surface: `fn(a, b, lift)` -> a point `lift` above it, `pts` the outline (star-shaped about its middle) in the surface's own (a, b)."""
    q = np.asarray(pts, float)
    m = q.mean(0)
    c = Cage()
    c.loft([[fn(*(m + (p - m) * k), l) for p in q] for k, l in ((1.0, -sink), (1.0, h * .8), (.55, h))], 0, (None, 0))
    return c.solid(0)


def oval(a, b, ra, rb, n=10, turn=0.0):
    t = 2 * np.pi * np.arange(n) / n + turn
    return np.stack([a + ra * np.cos(t), b + rb * np.sin(t)], 1)


def eye(c, r, ax, pupil=(.0165, .0200), look=(.30, -.10), lid=(65, 49, 20), sw=("eye", "pupil", "mask"), region=23, up=(0, 0, 1), n=(14, 8, 12), back=.76):
    """An eyeball, a flat pupil that looks `look` (inward, up) off the axis `ax`, and a thick lid. `lid` = (opening in degrees at the corners, how far the top comes down, how far the
    bottom comes up); `back` how far round the back the lid reaches. Authored for his left eye, mirrored."""
    c = V3(*c)
    u, v, d = frame(unit(ax), up)
    out = [P("eyeball", ball(c, r, Z, n[0], n[1], 0, lv=0).solid(0, True), (sw[0], 0, R["eyes"]), tags=("head",))]
    pa = unit(d - look[0] * u * np.sign(u[0]) + look[1] * v)
    su, sv, _ = frame(pa, up)
    t = 2 * np.pi * np.arange(12) / 12
    g, rs = Cage(), []
    for s, h in ((1.0, -.004), (.96, .00165), (.62, .003)):
        q = pa * r + s * (np.cos(t)[:, None] * pupil[0] * su + np.sin(t)[:, None] * pupil[1] * sv)
        rs.append(c + q / np.linalg.norm(q, axis=1)[:, None] * (r + h))
    g.loft(rs, 0)
    out.append(P("pupil", g.solid(0, True), (sw[1], 0, R["mouth"]), tags=("head",)))
    t = 2 * np.pi * np.arange(n[2]) / n[2]
    top = np.sin(t)
    th0 = np.radians(lid[0] - lid[1] * np.clip(top, 0, 1) ** .7 - lid[2] * np.clip(-top, 0, 1))

    def shell(th, q):
        return c + q * (np.sin(th)[:, None] * (np.cos(t)[:, None] * u + np.sin(t)[:, None] * v) + np.cos(th)[:, None] * d)
    g = Cage()
    g.loft([shell(th0 + .16, r * .97), shell(th0, r * 1.03), shell(th0 - .01, r * 1.17), shell(th0 + .18, r * 1.22), shell(th0 + (np.pi - th0) * .40, r * 1.18)] + ([shell(th0 + (np.pi - th0) * .68, r * 1.17)] if back > .8 else []) + [shell(th0 + (np.pi - th0) * back, r * 1.15)], 0)
    out.append(P("lids", g.solid(1, True), (sw[2], 0, region), tags=("head",)))
    return out


def legrow(z, x, y, rin, rout, f, b):
    r = vring(12, (x, y, z), rout, f, b, 2.3)
    r[:, 0] = np.where(r[:, 0] < x, x + (r[:, 0] - x) * rin / rout, r[:, 0])
    return r


LABEL_TAIL = lambda i, j: 1 if 3 <= j <= 6 else 2 if j in (0, 9) else 0


def tail(node, path, rad, plates, chain=None, n=8):
    p = np.array(path, float)
    seg = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    at = lambda s, a: np.interp(s * seg[-1], seg, a)
    ss = np.linspace(0, 1, n)
    pts = [tuple(at(s, p[:, c]) for c in range(3)) for s in ss]
    rr = [float(at(s, np.array(rad))) for s in ss]
    c = tube(pts, rr, 10, LABEL_TAIL, X, 1.0, (0, 0))
    kw = dict(rule="hips") if chain is None else dict(rule="chain_spr:SPR_tail", chain=chain)
    out = [P(node, c.solid(1), {0: ("skin", 0, R["tail"]), 1: ("belly", 0, R["tail"]), 2: ("skin2", 0, R["tail"])}, node=node, **kw)]
    ms = []
    for s, h, w in plates:
        q = V3(*[at(s, p[:, i]) for i in range(3)])
        q2 = V3(*[at(min(s + .04, 1), p[:, i]) for i in range(3)])
        d = unit(q2 - q) if s < .97 else unit(q - V3(*[at(s - .04, p[:, i]) for i in range(3)]))
        up = unit(np.cross(X, d))
        up = up if up[2] > 0 else -up
        r = float(at(s, np.array(rad)))
        m = spike(q + up * r * .80, q + up * (r + h) + d * h * .45, w, 6, 0, d, 1.0).solid(0)
        m["V"][:, 0] *= .55
        side = .52 * r * max(0.0, 1 - s / .55)                          # two rows by the hips, one from half way
        if side < .012:
            ms.append(m)
            continue
        for sx in (1, -1):
            ms.append(dict(V=m["V"] + V3(sx * side, 0, 0) - up * r * .10, T=m["T"], label=m["label"]))
    out.append(P(node + "_plates", join(ms), ("plate", 0, PLATE), node=node, **kw))
    return out


def brush(node, path, rad, chain=None, n=10, sw=("fur", "hair"), tip=4, k=9, **kws):
    """A furry tail: `sw` = (coat, tip) swatches, the last `tip` rows in the tip colour."""
    p = np.array(path, float)
    seg = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]) / np.linalg.norm(np.diff(p, axis=0), axis=1).sum()
    ss = np.linspace(0, 1, n)
    c = tube([tuple(np.interp(s, seg, p[:, k]) for k in range(3)) for s in ss], [float(np.interp(s, seg, rad)) for s in ss], k, lambda i, j: 1 if i >= n - tip else 0, X, 1.0, (0, 1))
    kw = dict(rule="hips") if chain is None else dict(rule="chain_spr:SPR_tail", chain=chain)
    return [P(node, c.solid(1), {0: (sw[0], 0, R["tail"]), 1: (sw[1], 0, R["tail"])}, node=node, **kw, **kws)]
