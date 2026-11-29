# Couch Cup stingers (HyperFrames source, street-football look)

Broadcast moments rendered from HTML with [HyperFrames](https://hyperframes.heygen.com) to transparent
VP9 WebM (1280×720, 30 fps) in `../assets/fx/`, played over the canvas by `../screen/stingers.js`.

| Clip | Length | Cue |
|---|---|---|
| `kickoff/` | 4 s | first kick-off (pick → kickoff) |
| `goal/` | 2 s | every `goal` event (not the golden goal, which cues full time) |
| `fulltime/` | 3 s | phase → fulltime, wipes off to the score card |
| `gamebreaker/` | 1.5 s | `{t:"gamebreaker", on:true}` event (speed-line burst + slam title; the only full-frame flash is one 0.1 s decay, under 200 ms) |

Re-render after editing (each folder is its own project):

```bash
cd games/football/hf/kickoff  && npx hyperframes render --format webm --fps 30 --output ../../assets/fx/kickoff.webm
cd games/football/hf/goal     && npx hyperframes render --format webm --fps 30 --crf 42 --output ../../assets/fx/goal.webm
cd games/football/hf/fulltime && npx hyperframes render --format webm --fps 30 --output ../../assets/fx/fulltime.webm
cd games/football/hf/gamebreaker && npx hyperframes render --format webm --fps 30 --crf 40 --output ../../assets/fx/gamebreaker.webm
```

Look: night palette, neon pink + lime accents, chain-link fence wipes, torn-poster strips, stencil type, spray reveals with drips. Fonts are HyperFrames-bundled Archivo Black and Oswald (SIL OFL), no files shipped. Original work only.

Keep each under 1 MB (`test/stingers.test.js` checks). GSAP comes from a CDN at render time only; the
game never loads these pages. Safari/WKWebView can't decode WebM alpha, so there the canvas banners stay.
