# Sofa Speedway stingers (HyperFrames source, Arcade Night look)

Race moments rendered from HTML with [HyperFrames](https://hyperframes.heygen.com) to transparent
VP9 WebM (1280×720, 30 fps) in `../assets/fx/`, played over the canvas by `../screen/stingers.js` (docs/29 §7).

| Clip | Length | Cue |
|---|---|---|
| `countdown/` | 3.2 s | phase → countdown: 3, 2, 1 punch-ins (0.8 s each, neon flicker on), then a GO! burst with light streaks |
| `finallap/` | 2 s | the leader enters the last lap, once per race: chequered ribbon wipe + FINAL LAP slam |
| `finish/` | 2.5 s | the first `finish` event: chequered flag wave, FINISH title, confetti |
| `podium/` | 3 s | phase → podium: title card, 1-2-3 neon blocks rise (no names, the screen draws them on top) |

Re-render after editing (each folder is its own project, HyperFrames pinned to 0.8.209):

```bash
cd games/racer/hf/countdown && npx --yes hyperframes@0.8.209 render --format webm --fps 30 --crf 45 --output ../../assets/fx/countdown.webm
cd games/racer/hf/finallap  && npx --yes hyperframes@0.8.209 render --format webm --fps 30 --crf 45 --output ../../assets/fx/finallap.webm
cd games/racer/hf/finish    && npx --yes hyperframes@0.8.209 render --format webm --fps 30 --crf 50 --output ../../assets/fx/finish.webm
cd games/racer/hf/podium    && npx --yes hyperframes@0.8.209 render --format webm --fps 30 --crf 45 --output ../../assets/fx/podium.webm
```

Look: navy `#0A1738`, aqua `#46E3E8`, pink `#FF3D8B`, amber `#FFB43B`, cream `#FFF1D0`; neon tube glow, perspective grid,
speed lines, chequered accents. Fonts are HyperFrames-bundled Archivo Black and Oswald (SIL OFL), no files shipped.
Original work only. Photosensitivity: no full-frame flash at all; the "flicker" is a brief opacity dip on the glyphs only.

Keep each at or under 1 MB (`test/stingers.test.js` checks; raise `--crf` if one grows). GSAP comes from a CDN at
render time only; the game never loads these pages. Safari/WKWebView can't decode WebM alpha, and reduced motion
turns stingers off, so in both cases the canvas banners stay.
