// Builds desktop/app/: the self-contained tree electron-builder packages (electron-builder.yml `directories.app`).
// Layout: main.js beside platform/ shared/ games/ so `./platform/server/app.js` resolves when packaged.
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { appPackageJson } from "./stage-pkg.js";
import { SKIP_DIRS } from "../../platform/server/watchfiles.js"; // one list with the watch build id (docs/35 §1)

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(desktop, "..");
const out = join(desktop, "app");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const dir of ["platform", "shared", "games"]) {
  cpSync(join(root, dir), join(out, dir), { recursive: true, filter: (src) => !SKIP_DIRS.has(basename(src)) });
}
for (const f of ["main.js", "preload.js", "error.html"]) cpSync(join(desktop, f), join(out, f));
if (existsSync(join(root, "CREDITS.md"))) cpSync(join(root, "CREDITS.md"), join(out, "CREDITS.md"));

const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const desktopPkg = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8"));
writeFileSync(join(out, "package.json"), JSON.stringify(appPackageJson(rootPkg, desktopPkg), null, 2) + "\n");
// install from the root lockfile, so the shipped app has exactly the versions CI tested (review I11)
copyFileSync(join(root, "package-lock.json"), join(out, "package-lock.json"));

const r = spawnSync("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund"], { cwd: out, stdio: "inherit", shell: process.platform === "win32" });
if (r.status !== 0) { console.error("npm ci failed in desktop/app"); process.exit(r.status || 1); }
console.log("staged desktop/app");
