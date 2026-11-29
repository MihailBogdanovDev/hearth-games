// @ts-check
// Finds Blender and runs a script headless (docs/29 §9).
//   node games/racer/tools/blender.js <script.py> [args...]
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WIN_DEFAULT = "D:\\Blender\\blender.exe";
const MAC_DEFAULT = "/Applications/Blender.app/Contents/MacOS/Blender";

/** HEARTH_BLENDER, else D:\Blender\blender.exe or the macOS app if present, else `blender` on PATH.
 * @param {{ env?: Record<string, string | undefined>, exists?: (p: string) => boolean }} [o] */
export function findBlender({ env = process.env, exists = existsSync } = {}) {
  if (env.HEARTH_BLENDER) return env.HEARTH_BLENDER;
  if (exists(WIN_DEFAULT)) return WIN_DEFAULT;
  if (exists(MAC_DEFAULT)) return MAC_DEFAULT;
  return "blender";
}

/** Run `blender -b --factory-startup -P script -- args`; cwd is the script's drive root (long cwd paths break native
 * exes on Windows). Output streams to this process; rejects on a non-zero exit.
 * @param {string} script @param {string[]} [args] @param {{ blender?: string }} [o] @returns {Promise<void>} */
export function runBlender(script, args = [], { blender = findBlender() } = {}) {
  const abs = resolve(script);
  return new Promise((ok, fail) => {
    const p = spawn(blender, ["-b", "--factory-startup", "-P", abs, "--", ...args], { cwd: parse(abs).root, stdio: "inherit" });
    p.on("error", fail);
    p.on("exit", (code) => (code === 0 ? ok() : fail(new Error(`blender exited with ${code}`))));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [script, ...args] = process.argv.slice(2);
  if (!script) { console.error("usage: node games/racer/tools/blender.js <script.py> [args]"); process.exit(1); }
  // the child runs in the drive root, so absolutise args that name an existing path
  const abs = args.map((a) => (existsSync(a) ? resolve(a) : a));
  runBlender(script, abs).catch((e) => { console.error(e.message); process.exit(1); });
}
