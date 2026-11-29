// @ts-check
// Builds games/fight/assets/crew3d/ (docs/33 §7) from the repo's own crew skins in games/racer/assets/crew3d (written by the racer's build-crew.js, docs/32).
// Nothing is fetched: the source is a folder of already-built GLBs. Copies the six skins and `celebrate.glb` (the six personal celebrations, docs/32 §8).
// The fight's own clips live in assets/anims.glb, poses.glb and show.glb (tools/build-anims.js), so unlike the other games' copy of this tool there is no anims.glb here.
//
//   node games/fight/tools/build-crew3d.js [skinsDir]     default games/racer/assets/crew3d
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const OUT = join(here, "..", "assets", "crew3d");
/** Where the skins are made (the racer's folder): the default source. */
export const SRC = join(here, "..", "..", "racer", "assets", "crew3d");
/** The six skins, shipped under their own names (docs/25 §1b). */
export const IDS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
/** Every file this tool writes. */
export const FILES = [...IDS.map((id) => `${id}_skin.glb`), "celebrate.glb"];

/** @param {Buffer} buf a GLB 2.0 file: throws when it is not one */
export function checkGlb(buf) {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67 || buf.readUInt32LE(4) !== 2) throw new Error("not a GLB 2.0 file");
}

/** @param {string} src skins folder @param {string} [out] destination (default assets/crew3d) @returns {Record<string, number>} bytes per file */
export function build(src, out = OUT) {
  mkdirSync(out, { recursive: true });
  /** @type {Record<string, number>} */ const sizes = {};
  for (const f of FILES) {
    const buf = readFileSync(join(src, f));
    checkGlb(buf); // a bad file stops here
    writeFileSync(join(out, f), buf); sizes[f] = buf.length;
  }
  return sizes;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const src = process.argv[2] || SRC;
  try { statSync(src); } catch { console.error(`no such folder: ${src}`); process.exit(1); }
  try { for (const [f, n] of Object.entries(build(src))) console.log(`${f.padEnd(14)} ${(n / 1024).toFixed(0).padStart(6)} kB`); } catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(1); }
}
