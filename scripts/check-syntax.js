// @ts-check
// `node --check` on the platform server and every game server — the CI shell loop, made cross-platform.
import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const gamesDir = join(root, "games");
const files = [
  join(root, "platform", "server", "index.js"),
  ...readdirSync(gamesDir).map((g) => join(gamesDir, g, "server.js")).filter((f) => existsSync(f)),
];
for (const f of files) {
  const r = spawnSync(process.execPath, ["--check", f], { stdio: "inherit" });
  if (r.status !== 0) { console.error(`syntax check failed: ${f}`); process.exit(r.status ?? 1); }
}
console.log(`syntax OK (${files.length} files)`);
