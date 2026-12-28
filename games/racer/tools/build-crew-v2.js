// @ts-check
// Builds the crew v2 skins (docs/36) with Blender: cages in tools/blender/crew2/recipes/<id>.py -> assets/crew3d_v2/<id>_skin.glb. Same rig, checks and file contract as build-crew.js.
//   node games/racer/tools/build-crew-v2.js <id> [--out <file.glb>] [--keep-going]
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runBlender } from "./blender.js";

const here = dirname(fileURLToPath(import.meta.url)), racer = resolve(here, "..");
const argv = process.argv.slice(2), id = argv[0];
if (!id || !/^[a-z]+$/.test(id)) { console.error("usage: node games/racer/tools/build-crew-v2.js <id> [--out <file.glb>] [--keep-going]"); process.exit(1); }
const at = argv.indexOf("--out");
const out = at > 0 ? resolve(argv[at + 1]) : join(racer, "assets", "crew3d_v2", `${id}_skin.glb`);
runBlender(join(here, "blender", "crew2", "build.py"), [id, "--out", out, "--anims", join(racer, "assets", "crew3d", "anims.glb"), "--kart", join(racer, "assets", "karts", "kart_street.glb"),
  ...(argv.includes("--keep-going") ? ["--keep-going"] : [])]).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
