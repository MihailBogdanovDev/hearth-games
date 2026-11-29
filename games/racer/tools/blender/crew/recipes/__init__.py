"""Character recipes of the crew pipeline (docs/32 §3): one module per character (`riot`, later `snaps`, `dart`, `ringo`, `silk`, `christy`).

A recipe module declares `ID`, `SQUASH` (None, or Dart's `(1.12, 0.8, 1.12)`), `TAIL`, `ANCHORS`, `shells(rig)`, `REGIONS`, `DETAILS`, `CHAINS`, `BUDGET`
and `VERIFY` (see `crew/verify.py`); `configure(seat)` is called by `build.py` with the kart seat (the `tail_kart` path starts there).
"""
import importlib


def load(cid):
    return importlib.import_module("crew.recipes." + cid)
