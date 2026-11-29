#!/usr/bin/env node
// Scaffold a new game module from games/_template. Usage:
//   npm run new-game -- --id racer --name "Neon Racer"
// Copies the template, sets id/name in the manifest, and personalizes README/CLAUDE.
// Touches ONLY games/<id>/ — the whole point of the contract (docs/09).

import { readFileSync, writeFileSync, existsSync, cpSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const GAMES = join(__dirname, "../games");
const TEMPLATE = join(GAMES, "_template");

function arg(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const id = arg("--id");
const name = arg("--name");

function die(msg) { console.error("✗ " + msg); process.exit(1); }

if (!id || !name) die('usage: npm run new-game -- --id <id> --name "<Name>"');
if (!/^[a-z][a-z0-9-]*$/.test(id)) die(`invalid id "${id}" — use lowercase letters, digits, dashes (start with a letter)`);
if (id.startsWith("_")) die('ids starting with "_" are reserved');
const dest = join(GAMES, id);
if (existsSync(dest)) die(`games/${id} already exists`);

// copy the template, then personalize
cpSync(TEMPLATE, dest, { recursive: true });

const manifestPath = join(dest, "game.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.id = id;
manifest.name = name;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

for (const f of ["README.md", "CLAUDE.md"]) {
  const p = join(dest, f);
  if (!existsSync(p)) continue;
  const txt = readFileSync(p, "utf8").replaceAll("Template", name).replaceAll("_template", id);
  writeFileSync(p, txt);
}

console.log(`✓ created games/${id}/  ("${name}")`);
console.log(`  next: edit game.json, controls.js, server.js, screen/index.js`);
console.log(`  then: npm test  &&  npm start   (pick "${name}" from the lobby)`);
console.log(`  guide: docs/09-adding-a-new-game.md`);
