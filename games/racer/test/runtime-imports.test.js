// @ts-check
// The desktop build ships games/racer without tools/ and test/ (desktop/scripts/stage.js SKIP): nothing the game loads at runtime may import from them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHIPPED_ONLY_IN_DEV = ["tools", "test", "hf", "local", "node_modules"]; // stage.js SKIP
/** @param {string} dir @returns {string[]} */
const walkJs = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walkJs(p) : n.endsWith(".js") ? [p] : [];
});
const runtime = [
  ...readdirSync(root).filter((n) => n.endsWith(".js")).map((n) => join(root, n)),
  ...walkJs(join(root, "tracks")),
  ...walkJs(join(root, "screen")),
].filter((f) => !f.includes(`${sep}vendor${sep}`));

test("nothing the game loads at runtime imports from tools/, test/ or the other folders the desktop build drops", () => {
  assert.ok(runtime.some((f) => f.endsWith("server.js")) && runtime.some((f) => f.endsWith(join("tracks", "fair.js"))), "the scan sees the runtime files");
  const bad = [];
  for (const f of runtime) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm)) {
      if (!m[1].startsWith(".")) continue;
      const rel = relative(root, resolve(dirname(f), m[1])).split(sep);
      if (SHIPPED_ONLY_IN_DEV.includes(rel[0])) bad.push(`${relative(root, f)} imports ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});
