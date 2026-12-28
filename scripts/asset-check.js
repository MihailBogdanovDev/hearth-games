// asset-check — light guard for docs/03 §4 (assets must be licensed + recorded). Walks every
// games/<id>/assets/ folder and the platform's own art (PLATFORM) and fails if a shipped asset file isn't recorded in CREDITS.md on a row
// that names both the file and its folder. Not an SBOM — just "did you write it down?".
//
//   node scripts/asset-check.js
import { readdirSync, statSync, existsSync, readFileSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const GAMES = join(ROOT, "games");
const PLATFORM = ["platform/client/crew", "platform/client/screen/alley/assets"];
const IGNORE = new Set([".gitkeep", ".DS_Store"]);

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  if (!existsSync(dir)) return [];
  /** @type {string[]} */
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (!IGNORE.has(name)) out.push(p);
  }
  return out;
}

const credits = existsSync(join(ROOT, "CREDITS.md")) ? readFileSync(join(ROOT, "CREDITS.md"), "utf8") : "";

/** @type {string[]} */
const assets = PLATFORM.flatMap((d) => walk(join(ROOT, d)));
for (const id of readdirSync(GAMES)) {
  const dir = join(GAMES, id, "assets");
  if (existsSync(dir) && statSync(dir).isDirectory()) assets.push(...walk(dir));
}

// A row must name the file and its folder on the same line, so one game's
// `thumb.png` row can't vouch for another game's thumb.png.
const rows = credits.split("\n");
const recorded = (/** @type {string} */ p) => {
  const folder = dirname(p).slice(ROOT.length + 1).split("\\").join("/") + "/";
  return rows.some((line) => line.includes(basename(p)) && line.includes(folder));
};
const unrecorded = assets.filter((p) => !recorded(p));
if (unrecorded.length) {
  console.error("\n✗ asset-check: these shipped assets are not recorded in CREDITS.md:\n");
  for (const p of unrecorded) console.error(`    ${p.slice(ROOT.length + 1)}`);
  console.error("\nAdd each to the Assets table in CREDITS.md with its author + license (docs/03 §4).\n");
  process.exit(1);
}

console.log(`✓ asset-check: ${assets.length} asset file(s), all recorded in CREDITS.md. OK.`);
