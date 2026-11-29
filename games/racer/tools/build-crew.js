// @ts-check
// Builds the six crew skins with Blender (docs/32 §3): recipe -> flat-colour, one-material, vertex-weighted GLB at assets/crew3d/<id>_skin.glb.
// Usage: node games/racer/tools/build-crew.js <id|all|celebrate> [--fast] [--keep-going]   (targets run one after another: one Blender at a time)
//   --fast        voxel x1.5, no details, output to <OS temp>/hearth-crew/<id>_skin.glb (a preview; never written into assets)
//   --keep-going  write the GLB although verify fails, exit 0 (Task 1 only)
// Env: HEARTH_CREW_CACHE (stage cache, default <OS temp>/hearth-crew/<id>), HEARTH_BLENDER.
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runBlender } from "./blender.js";

/** The six, in the order the server and both screens list them (karts3d DRIVERS). */
export const CREW_IDS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
const here = dirname(fileURLToPath(import.meta.url));
const racer = resolve(here, "..");
const pkg = join(here, "blender", "crew");

/** Stage cache of one character. @param {string} id @param {Record<string, string | undefined>} [env] */
export function crewCache(id, env = process.env) {
  return join(env.HEARTH_CREW_CACHE || join(tmpdir(), "hearth-crew"), id);
}

/** Script and Blender argv of one target (pure; the tests read it). Paths are absolute: the runner starts Blender in the drive root.
 * @param {string} target a crew id or "celebrate" @param {string[]} [extra] `--fast`, `--keep-going` @param {Record<string, string | undefined>} [env]
 * @returns {{ script: string, args: string[] }} */
export function crewArgs(target, extra = [], env = process.env) {
  const crew = join(racer, "assets", "crew3d");
  const anims = join(crew, "anims.glb");
  if (target === "celebrate") return { script: join(pkg, "celebrate.py"), args: ["--out", join(crew, "celebrate.glb"), "--anims", anims, ...extra] };
  if (!CREW_IDS.includes(target)) throw new Error(`unknown crew target "${target}" (one of ${[...CREW_IDS, "all", "celebrate"].join(", ")})`);
  const fast = extra.includes("--fast");
  const out = fast ? join(tmpdir(), "hearth-crew", `${target}_skin.glb`) : join(crew, `${target}_skin.glb`);
  return {
    script: join(pkg, "build.py"),
    args: [target, "--out", out, "--anims", anims, "--kart", join(racer, "assets", "karts", "kart_street.glb"), "--cache", crewCache(target, env), ...extra],
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  const target = argv.find((a) => !a.startsWith("--"));
  const extra = argv.filter((a) => a.startsWith("--"));
  if (!target) { console.error("usage: node games/racer/tools/build-crew.js <id|all|celebrate> [--fast] [--keep-going]"); process.exit(1); }
  const todo = target === "all" ? CREW_IDS.filter((id) => existsSync(join(pkg, "recipes", `${id}.py`))) : [target];
  mkdirSync(join(tmpdir(), "hearth-crew"), { recursive: true });
  for (const id of todo) {
    const { script, args } = crewArgs(id, extra);
    if (!existsSync(script) || (id !== "celebrate" && !existsSync(join(pkg, "recipes", `${id}.py`)))) { console.error(`build-crew: nothing to build for "${id}" yet`); process.exit(1); }
    console.log(`build-crew: ${id}`);
    try { await runBlender(script, args); } catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(1); }
  }
}
