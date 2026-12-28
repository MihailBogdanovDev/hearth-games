// @ts-check
// The browser-facing files a remote watcher needs, and a short hash of them (docs/35 §5).
// The hosted watch page compares this "build id" with the host's to flag a version mismatch.

import { readdirSync, readFileSync, existsSync } from "fs";
import { createHash } from "crypto";
import { join } from "path";

/** Folder names left out at any depth: the desktop stager skips the same set, so both builds list the same files. */
export const SKIP_DIRS = new Set(["test", "tools", "hf", "local", "node_modules"]);
/** @param {string} p path relative to its folder (the game's, or platform/client/screen) @returns {boolean} left out of the list: a SKIP_DIRS segment, a dotfile, or *.md */
export const isExcluded = (p) => p.split("/").some((s) => SKIP_DIRS.has(s) || s.startsWith(".")) || /\.md$/i.test(p);
const TEXT = /\.(js|mjs|json|html|css|glsl|txt|svg)$/i;

/** @param {string} dir @param {string} rel @returns {string[]} files under dir, relative to rel's root */
function walk(dir, rel = "") {
  /** @type {string[]} */ const out = [];
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (isExcluded(p)) continue;
    if (e.isDirectory()) out.push(...walk(dir, p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/** @param {string} root repo root @returns {string[]} repo-relative, forward-slash, sorted */
export function watchFiles(root) {
  /** @type {string[]} */ const out = [];
  const add = (/** @type {string} */ base) => { if (existsSync(join(root, base))) out.push(...walk(join(root, base)).map((p) => `${base}/${p}`)); };
  add("platform/client/screen");
  const games = join(root, "games");
  if (existsSync(games)) {
    for (const e of readdirSync(games, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith("_") && existsSync(join(games, e.name, "game.json"))) add(`games/${e.name}`);
    }
  }
  return out.sort();
}

/** @param {string} root @param {string[]} [files] @returns {string} first 12 hex of a sha256 over path + content */
export function buildId(root, files = watchFiles(root)) {
  const h = createHash("sha256");
  for (const f of files) {
    let buf = readFileSync(join(root, f));
    if (TEXT.test(f)) buf = Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"));
    h.update(f + "\0").update(buf).update("\0");
  }
  return h.digest("hex").slice(0, 12);
}
