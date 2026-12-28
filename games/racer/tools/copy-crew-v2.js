// @ts-check
// Copy the racer's v2 skins (docs/36) to football and fight, byte for byte: node games/racer/tools/copy-crew-v2.js
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const games = fileURLToPath(new URL("../../", import.meta.url));
const from = join(games, "racer/assets/crew3d_v2");
for (const f of readdirSync(from).filter((n) => n.endsWith(".glb"))) {
  for (const g of ["football", "fight"]) {
    const to = join(games, g, "assets/crew3d_v2");
    mkdirSync(to, { recursive: true });
    copyFileSync(join(from, f), join(to, f));
    console.log(`${f} -> games/${g}/assets/crew3d_v2/`);
  }
}
