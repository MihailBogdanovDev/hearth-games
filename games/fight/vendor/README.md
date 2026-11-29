# Vendored three.js (Cage Night, docs/33 §9; same recipe and file as Couch Cup)

`three.bundle.min.js` is **three.js r186 (npm `three@0.186.1`, MIT)** plus its `GLTFLoader` and
`SkeletonUtils.clone` (exported as `cloneSkinned`), bundled into one ES module with no bare
`"three"` imports so the browser can load it straight from `/games/fight/vendor/` with no CDN and
no import map (docs/03 §4). three.js's licence text is kept at the end of the file. It is loaded lazily,
only when the 3D screen starts (`screen/three.js`).

This game keeps its own copy (games never import each other); the build is the same recipe as
`games/football/vendor`, so the bundles are byte-identical (a test checks it).

Rebuild (only when bumping the version), from an empty scratch folder:

```bash
npm init -y && npm i three@0.186.1 esbuild@0.25.10
cp <repo>/games/fight/vendor/three-entry.js .
npx esbuild three-entry.js --bundle --format=esm --minify --legal-comments=eof --outfile=three.bundle.min.js
(printf '/* eslint-disable */\n'; cat three.bundle.min.js) > <repo>/games/fight/vendor/three.bundle.min.js
```

Check: `node -e "import('./games/fight/vendor/three.bundle.min.js').then(m => console.log(m.REVISION))"` → `186`.
