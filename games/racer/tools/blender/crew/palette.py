"""The cast palette of the crew pipeline (docs/32 §2-3): sRGB swatches per character, the cast-wide region table, linear conversion, seeded draws. No bpy.

Swatches are authored in sRGB (`#rrggbb`, from `hearth-art/characters/cast6_brief.md`); `lin` gives the linear values glTF `COLOR_0` carries.
`REGION` is the one `_REGION` table of the cast (docs/32 Ruling 2): two shells meant to show a Comic ink line between them get different ids.
"""
import zlib

import numpy as np

CAST = {
    "riot": {
        "fur": "#c9b98a", "fur2": "#94875f", "spots": "#5e5238", "muzzle": "#2e3038", "nose": "#07070a", "nose_hi": "#a4a9b8", "mouth": "#6a1a2c",
        "teeth": "#f6f1e0", "mane": "#20262e", "jacket": "#42424c", "trim": "#2a2a31", "tee": "#c2352f",
        "skull": "#f4ecd4", "jeans": "#2b2d36", "boot": "#17171c", "sole": "#8a8a94", "metal": "#cfd3de", "stud": "#e23a30",
        "shades": "#f2c21a", "lens": "#0a0a10",
    },
    "snaps": {
        "skin": "#3f9a8a", "skin2": "#27685f", "skin3": "#1a4a45", "belly": "#e8d98f", "eye": "#e89a2a", "slit": "#0d0d10", "frame": "#3a2413", "lens": "#0d0d10",
        "cap": "#c8314a", "hoodie": "#c8314a", "string": "#f4f1e8", "jacket": "#1f8aa0", "panels": "#f2b632", "cuffs": "#c8314a", "shorts": "#2f2a55",
        "shoe": "#c8314a", "sole": "#f4f1e8", "metal": "#cfd3de", "gold": "#e3b23c", "teeth": "#f6f1e0",
    },
    "dart": {
        "skin": "#ef6a2a", "skin2": "#b8431a", "blotch": "#16161a", "accent": "#f4c13a", "throat": "#f3e6cc", "eye": "#0a0a0e", "mouth": "#2a1410",
        "hoodie": "#2d6f80", "stripe": "#f3e6cc", "string": "#f3e6cc", "shorts": "#2a2a30", "sock": "#f4f1e8", "check1": "#16161a", "check2": "#f4f1e8",
        "sole": "#f3e6cc", "metal": "#cfd3de",
    },
    "ringo": {
        "fur": "#3a2a24", "fur2": "#5c4338", "face": "#e0a070", "mask": "#c8432a", "hair": "#efe2bd", "shades": "#c8202a", "lens": "#1a0a0a", "mouth": "#a85a38",
        "bomber": "#d81f4f", "cuffs": "#a8163c", "tee": "#f4f1e8", "gold": "#e3b23c", "shorts": "#7e7e88", "stripe": "#e8a020",
        "shoe": "#f4f1e8", "sole": "#3a3a40", "earbud": "#f4f4f4",
    },
    "christy": {
        "fur": "#4a4038", "fur2": "#2b2520", "bag": "#3a312b", "throat": "#d9cbb0", "earin": "#8a6a58", "mask": "#2b2520", "hair": "#15121a",
        "eye": "#e6dcc2", "pupil": "#0e0c10", "mouth": "#4a3228", "nose": "#1c1714", "whisker": "#d9cbb0", "pick": "#d8c08a",
        "jacket": "#3a3a3e", "lapels": "#6a6a78", "shirt": "#a8662a", "shirt2": "#7a4418", "gold": "#e3b23c",
        "trousers": "#3a3644", "shoe": "#121014", "sole": "#4a4652",
    },
    "silk": {
        "skin": "#f2d4d0", "skin2": "#b5707a", "belly": "#e58f94", "mouth": "#5a2a36", "frame": "#d4a02a", "lens": "#0a0a0e", "tongue": "#c8314a",
        "eyeball": "#e8c25a", "slit": "#0a0a0e", "jacket": "#23232a", "trim": "#d4a02a", "shirt": "#d4a02a", "shirt2": "#8a6418", "gold": "#d4a02a",
        "trousers": "#f4f1e8", "cuff": "#e9e4d4", "shoe": "#f4f1e8", "sole": "#f4f1e8",
    },
}

REGION = dict(skin=0, head=1, muzzle=2, mouth=3, teeth=4, eyes=5, hair=6, under=7, top=8, trim=9, legs=10, shoes=11, sole=12, metal=13,
              accent=14, tail=15, hands=16)

KIT = dict(own=0, shirt=1, trim=2)


def srgb_to_lin(c):
    c = np.asarray(c, dtype=float)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin(h):
    """'#rrggbb' (sRGB) -> linear RGB, np.ndarray(3)."""
    h = h.lstrip("#")
    return srgb_to_lin(np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]))


def seed_for(*keys):
    """Every random draw of a stage comes from this: crc32 of 'k1|k2|...' (as world/common.py seed_for), so one stage's randomness does not move when another's does."""
    return zlib.crc32("|".join(str(k) for k in keys).encode("utf-8")) & 0xFFFFFFFF
