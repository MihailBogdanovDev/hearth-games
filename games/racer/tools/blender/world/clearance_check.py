"""Self-test of world/clearance.py (numpy only, runs in any Python with numpy; `test/world-clearance.test.js` runs it in Blender's): a straight road with the
landmarks well clear passes every rule, and moving the windmill, the boathouse or a balloon towards the road makes exactly that rule fail with its numbers.

    node games/racer/tools/blender.js games/racer/tools/blender/world/clearance_check.py
"""
import os
import sys
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from world import clearance  # noqa: E402

RULES = dict(sail=12.0, tower=3.5, boathouse=12.0, balloon=20.0)


def road():
    """A straight road along +y at x = 0: half width 7, wall 7.15, flat at z = 0."""
    n = 400
    y = np.arange(n) * 0.5
    one = np.ones(n)
    return SimpleNamespace(n=n, ds=0.5, x=np.zeros(n), y=y, z=0 * one, bank=0 * one, nx=-one, ny=0 * one, hw=7 * one, eL=7.15 * one, eR=7.15 * one)


def run(wm_x=60.0, bh=(60.0, 100.0), balloon=(60.0, 100.0, 40.0), hub=24.0):
    T = road()
    wm = dict(x=wm_x, y=100.0, z=0.0, hub=hub, blade=11.0, tower_r=4.0, face=np.pi / 2)    # the sail disc spans x, towards the road
    m = clearance.measure(T, wm, bh, [balloon])
    return m, clearance.failures(m, RULES)


m, bad = run()
assert not bad, "a clear layout must pass: %s %s" % (m, bad)
m, bad = run(wm_x=14.0, hub=6.0)
assert len(bad) == 2 and "sails" in bad[0] and "tower" in bad[1], "a low windmill 14 m off the road breaks the sails and tower rules: %s %s" % (m, bad)
m, bad = run(bh=(14.0, 100.0))
assert len(bad) == 1 and "boathouse" in bad[0], "a boathouse 7 m from the wall: %s %s" % (m, bad)
m, bad = run(balloon=(15.0, 100.0, 5.0))
assert len(bad) == 1 and "balloons" in bad[0], "a balloon 8 m from the road: %s %s" % (m, bad)
print("clearance_check ok")
