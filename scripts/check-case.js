#!/usr/bin/env node
// @ts-check
// Case-exact import check (docs/12 §Cross-platform): macOS and Windows file systems are case-insensitive, so
// `import "./Foo.js"` works there while the file is `foo.js`, then breaks on Linux CI. Verify every relative
// import in platform/, shared/ and games/* resolves to a file whose name matches character for character.

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SKIP = new Set(["node_modules", "vendor", ".git"]);
// import x from "./a.js" | export * from "./a.js" | import("./a.js") | import "./a.js"
const SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(\.{1,2}\/[^"'\n]*)\1/g;

/** True when every segment of `file` (below `root`) exists with exactly that spelling.
 * @param {string} root @param {string} file */
export function existsExact(root, file) {
  let dir = root;
  for (const seg of relative(root, file).split(sep)) {
    if (seg === "..") return existsSync(file); // leaves the tree we guard (not expected); plain check
    let names;
    try { names = readdirSync(dir); } catch { return false; }
    if (!names.includes(seg)) return false;
    dir = join(dir, seg);
  }
  return true;
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  /** @type {string[]} */ const out = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.endsWith(".js")) out.push(p);
  }
  return out;
}

/** Problems found under `root`: one string per bad import.
 * @param {string} root @param {string[]} [dirs] @returns {string[]} */
export function checkCase(root, dirs = ["platform", "shared", "games"]) {
  /** @type {string[]} */ const problems = [];
  for (const d of dirs) {
    const top = join(root, d);
    if (!existsSync(top)) continue;
    for (const file of walk(top)) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(SPEC)) {
        const target = resolve(dirname(file), m[2]);
        // JSDoc `import("./x.js")` types resolve to x.d.ts under tsc (shared/contract.d.ts)
        if (!existsExact(root, target) && !existsExact(root, target.replace(/\.js$/, ".d.ts"))) {
          problems.push(`${relative(root, file).split(sep).join("/")}: "${m[2]}" does not match a file name exactly (case?)`);
        }
      }
    }
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const problems = checkCase(root);
  if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
  console.log("case OK");
}
