// @ts-check
// Lighting looks (docs/29 §1, research §2.4–2.5): the live lights, sky and fog of a track, chosen per track by its `look`
// ("night" | "day", default: the track's `time`). `day` is golden hour: a sun ~30° up, warm key #FFE2B0, cool sky fill #8FD3FF,
// fog in the sky's horizon colour. The baked GLB light (tools/blender/track_gen.py) uses the same sun direction, so the live
// objects (karts, item boxes) cast and take light from where the road's baked shadows say the sun is.
// Pure data: no three.js here (track3d.js / sky3d.js build the objects).

/** Unit vector towards the light in three.js axes (x, y up, z = −sim y); the Blender sun sits at 30° elevation, azimuth −39° from sim +x. */
const dirOf = (/** @type {number} */ elevDeg, /** @type {number} */ azDeg) => {
  const e = (elevDeg * Math.PI) / 180, a = (azDeg * Math.PI) / 180;
  return { x: Math.cos(e) * Math.cos(a), y: Math.sin(e), z: -Math.cos(e) * Math.sin(a) };
};

/** @typedef {{ zenith: number, mid: number, horizon: number, fog: number, fogNear: number, fogFar: number, exposure: number, tone: "ACESFilmicToneMapping" | "NeutralToneMapping",
 *   hemiSky: number, hemiGround: number, hemi: number, key: number, keyI: number, keyDir: { x: number, y: number, z: number },
 *   ridgeFar: number, ridgeNear: number, lampI: number, lamp: number }} Look */

/** @type {Record<"night" | "day", Look>} */
export const LOOKS = {
  night: {
    zenith: 0x04081a, mid: 0x070d22, horizon: 0x0a1738, fog: 0x0a1738, fogNear: 70, fogFar: 240, exposure: 1.15, tone: "ACESFilmicToneMapping",
    hemiSky: 0x7a8ada, hemiGround: 0x1a2040, hemi: 1.6, key: 0x9cb8ff, keyI: 1.4, keyDir: { x: 0.4, y: 0.75, z: -0.5 },
    ridgeFar: 0x0d1a3a, ridgeNear: 0x0a1330, lamp: 0xffd28a, lampI: 30,
  },
  day: {
    zenith: 0x6ec3ff, mid: 0x9bd8ff, horizon: 0xcdebff, fog: 0xcdebff, fogNear: 230, fogFar: 620, exposure: 1.0, tone: "NeutralToneMapping",
    hemiSky: 0x8fd3ff, hemiGround: 0xb89a6a, hemi: 1.35, key: 0xffe2b0, keyI: 2.6, keyDir: dirOf(30, -39),
    ridgeFar: 0xa9bfd6, ridgeNear: 0x93b39f, lamp: 0xfff2d6, lampI: 0,
  },
};

/** The look of a track definition or baked track: its explicit `look`, else its `time`. @param {{ look?: string, time?: string } | null | undefined} def @returns {"night" | "day"} */
export const lookFor = (def) => (def?.look === "night" || def?.look === "day" ? def.look : def?.time === "night" ? "night" : "day");

/** Do the distant mountain ring and warm haze belong to this track? Not over open sea (boardwalk). @param {{ dressing?: string | null } | null | undefined} def @param {"night" | "day"} look */
export const wantsMountains = (def, look) => look === "day" && def?.dressing !== "boardwalk";

/** Sky colour at a height fraction t (−1 straight down … 0 horizon … 1 zenith): horizon haze → mid blue → zenith, flat below the horizon.
 * @param {Look} L @param {number} t @returns {[number, number, number]} 0..1 rgb */
export function skyAt(L, t) {
  const rgb = (/** @type {number} */ h) => /** @type {[number, number, number]} */ ([((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]);
  const mix = (/** @type {number[]} */ a, /** @type {number[]} */ b, /** @type {number} */ u) => /** @type {[number, number, number]} */ ([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]);
  const ss = (/** @type {number} */ u) => { const x = Math.max(0, Math.min(1, u)); return x * x * (3 - 2 * x); };
  if (t <= 0) return rgb(L.horizon);
  if (t < 0.22) return mix(rgb(L.horizon), rgb(L.mid), ss(t / 0.22));
  return mix(rgb(L.mid), rgb(L.zenith), ss((t - 0.22) / 0.78));
}

/** A closed ridge line for the mountain card: heights 0..1 at `n` columns that wrap (first == last), a few summed sines from a seed.
 * @param {number} n @param {number} seed @param {number} rough 0..1 */
export function ridgeProfile(n, seed, rough) {
  let s = seed >>> 0 || 1;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const waves = Array.from({ length: 6 }, (_, k) => ({ f: 2 + k * 2 + Math.floor(rnd() * 3), ph: rnd() * Math.PI * 2, a: 1 / (1 + k * (1.1 - rough)) }));
  const raw = Array.from({ length: n }, (_, i) => waves.reduce((acc, w) => acc + w.a * Math.sin((i / n) * Math.PI * 2 * w.f + w.ph), 0));
  const lo = Math.min(...raw), hi = Math.max(...raw);
  return raw.map((v) => 0.15 + (0.85 * (v - lo)) / (hi - lo || 1));
}

/** Comic is the default look (docs/30 §8); `?look=plain` turns it off, and then nothing from comic.js loads and the game draws as it did before. Any other value, or none, is Comic. @param {string | null | undefined} search location.search */
export const comicWanted = (search) => new URLSearchParams(search || "").get("look") !== "plain";
