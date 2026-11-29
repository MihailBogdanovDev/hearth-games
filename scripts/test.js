// @ts-check
// Cross-platform test runner (docs/12): replaces the POSIX-only `$(ls …)` in package.json so cmd.exe, PowerShell and sh behave alike.
// `npm test` runs everything; `npm test -- <game-id>` runs conformance + smoke + that game; other args pass through to `node --test`.
import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** @param {string} dir @returns {string[]} sorted *.test.js names in dir ([] if missing) */
function testsIn(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".test.js")).sort() : [];
}

/**
 * Test files relative to root (forward slashes). With gameId: platform conformance + smoke and that game's tests only.
 * @param {string} root @param {string} [gameId]
 * @returns {string[]}
 */
export function collectTests(root, gameId) {
  const platform = testsIn(join(root, "test")).map((f) => `test/${f}`);
  if (gameId) {
    const core = platform.filter((f) => f === "test/conformance.test.js" || f === "test/smoke.test.js");
    return [...core, ...testsIn(join(root, "games", gameId, "test")).map((f) => `games/${gameId}/test/${f}`)];
  }
  const gamesDir = join(root, "games");
  const games = existsSync(gamesDir) ? readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
  return [...platform, ...games.flatMap((g) => testsIn(join(gamesDir, g, "test")).map((f) => `games/${g}/test/${f}`))];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const args = process.argv.slice(2);
  const isGame = args.length === 1 && existsSync(join(root, "games", args[0]));
  const rest = isGame ? collectTests(root, args[0]) : [...args, ...(args.length ? [] : collectTests(root))];
  const r = spawnSync(process.execPath, ["--test", ...rest], { stdio: "inherit", cwd: root });
  process.exit(r.status ?? 1);
}
