# Vendored three.js (Wrong Turn, docs/41)

`three.bundle.min.js` is **three.js r186 (npm `three@0.186.1`, MIT)** plus its `GLTFLoader` and `SkeletonUtils.clone`
(exported as `cloneSkinned`), bundled into one ES module with no bare `"three"` imports, so the browser loads it straight
from `/games/wrongturn/vendor/` with no CDN and no import map (docs/03 §4). three.js's licence text is kept at the end of
the file. It is loaded lazily by the 3D renderer (`screen/three.js`).

This game keeps its own copy (games never import each other): the file is byte for byte the racer's, and
`three-entry.js` and the recipe in `games/racer/vendor/README.md` rebuild it.
