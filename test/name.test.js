// @ts-check
// The product is "Back Alley Arcade" (docs/README "Name"). No text a player, host or installer sees may say the old
// name; comments and machine-read identifiers (hearth_*, x-hearth-*, HEARTH_*, HearthController, ...) keep it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../", import.meta.url).pathname;
/** @param {string} dir @returns {string[]} */
const walk = (dir) => readdirSync(join(root, dir), { withFileTypes: true })
  .flatMap((e) => e.isDirectory() ? (["icons", "vendor"].includes(e.name) ? [] : walk(`${dir}/${e.name}`)) : [`${dir}/${e.name}`]);
const FILES = [
  ...["platform/client", "platform/web", "platform/server", "relay/pages", "relay/src"].flatMap(walk),
  ".github/workflows/desktop.yml",
  "desktop/main.js", "desktop/error.html", "desktop/electron-builder.yml", "desktop/package.json", "desktop/scripts/stage-pkg.js",
  "package.json", "relay/package.json", "scripts/share.js",
];
/** comments out: what is left is markup, text and string literals @param {string} file @param {string} s */
const code = (file, s) => /\.(yml|toml)$/.test(file) ? s.replace(/(^|\s)#.*$/gm, "$1")
  : s.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
const OLD = /\b(Hearth|HEARTH)\b/;

test("no visible text says the old name", () => {
  const bad = FILES.flatMap((f) => {
    const s = code(f, readFileSync(join(root, f), "utf8"));
    // twice: as written, and with tags dropped, so a name split by a <span> is still read
    return [s, s.replace(/<\/?[a-z][^<>]*>/gi, "")].flatMap((t) => t.split("\n").filter((l) => OLD.test(l))).slice(0, 3).map((l) => `${f}: ${l.trim()}`);
  });
  assert.deepEqual(bad, []);
});
