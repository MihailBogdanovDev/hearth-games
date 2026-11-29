// @ts-check
// Rebuilds the v2 track GLBs (sprint, downtown, boardwalk, fair) with Blender (docs/29 §9): tools/out/<id>.track.json -> assets/tracks/<id>.glb,
// previews in the art workspace (never committed). Usage: node games/racer/tools/build-tracks.js [id ...] [--fast]
// Env: HEARTH_ART (packs live in $HEARTH_ART/packs; default D:\Projects\hearth-art\racer on Windows, ~/hearth-art/racer elsewhere), HEARTH_BLENDER.
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runBlender } from "./blender.js";
import { GLB_TRACK_IDS } from "../tracks/index.js";

export const TRACK_IDS = GLB_TRACK_IDS;
const here = dirname(fileURLToPath(import.meta.url));
const racer = resolve(here, "..");

/** The racer's art workspace (packs, renders; never committed). @param {Record<string, string | undefined>} [env] @param {string} [platform] @param {string} [home] */
export function artDir(env = process.env, platform = process.platform, home = homedir()) {
  return env.HEARTH_ART || (platform === "win32" ? "D:\\Projects\\hearth-art\\racer" : join(home, "hearth-art", "racer"));
}

/** Blender argv for one track (pure; the tests read it). @param {string} id @param {string[]} [extra] */
export function trackArgs(id, extra = [], env = process.env) {
  const art = artDir(env);
  return [
    join(here, "out", `${id}.track.json`),
    join(art, "packs"),
    join(racer, "assets", "tracks", `${id}.glb`),
    "--preview", join(art, "renders", `${id}.png`),
    ...extra,
  ];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  const ids = argv.filter((a) => TRACK_IDS.includes(a));
  const extra = argv.filter((a) => !TRACK_IDS.includes(a));        // passed through to track_gen.py (--samples, --fast, ...)
  const todo = ids.length ? ids : TRACK_IDS;
  mkdirSync(join(racer, "assets", "tracks"), { recursive: true });
  mkdirSync(join(artDir(), "renders"), { recursive: true });
  for (const id of todo) {
    console.log(`build-tracks: ${id}`);
    await runBlender(join(here, "blender", "track_gen.py"), trackArgs(id, extra));
  }
}
