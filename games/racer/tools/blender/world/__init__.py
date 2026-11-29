"""Hilltop Fair world generator (docs/31 §3-4): terrain, prop kit, scatter, bake and glTF emit for the `fair` dressing of track_gen.py.

Modules never import `track_gen` (it runs main() on import); track_gen hands them a namespace (`c.tg`). The numpy-only ones (common, terrain,
mesh, scatter) do not touch bpy; kit, bake, emit and probe may.
"""
