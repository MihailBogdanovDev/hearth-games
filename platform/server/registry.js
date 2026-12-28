// @ts-check
// Game registry: auto-discovers every module under games/*, validates its manifest,
// and loads its server factory + controls. See docs/07 §"The server-side contract".

import { readdirSync, existsSync, readFileSync, statSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath, pathToFileURL } from "url";

import { validateManifest } from "./shelf.js";

export { shelf, validateManifest } from "./shelf.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const GAMES_DIR = join(__dirname, "../../games");

/** @typedef {import('../../shared/contract.js').Manifest} Manifest */
/** @typedef {import('../../shared/contract.js').CreateGame} CreateGame */
/** @typedef {import('../../shared/contract.js').ControlScheme} ControlScheme */
/**
 * A loaded game: its manifest, folder (none in the browser), server factory, and control scheme.
 * @typedef {{ manifest: Manifest, dir?: string, createGame: CreateGame, controls: ControlScheme }} GameDef
 */

// Load one game folder into a definition, or throw with a clear message.
/** @param {string} id @returns {Promise<GameDef>} */
export async function loadGame(id) {
  const dir = join(GAMES_DIR, id);
  /** @type {Manifest} */
  const manifest = JSON.parse(readFileSync(join(dir, "game.json"), "utf8"));
  validateManifest(manifest, id);

  const serverMod = await import(pathToFileURL(join(dir, manifest.server || "server.js")).href);
  if (typeof serverMod.createGame !== "function") {
    throw new Error(`games/${id}/${manifest.server || "server.js"} must export createGame(ctx)`);
  }
  const controlsMod = await import(pathToFileURL(join(dir, manifest.controls || "controls.js")).href);

  return { manifest, dir, createGame: serverMod.createGame, controls: controlsMod.controls || { stick: true, buttons: [] } };
}

// Discover all games. Returns Map<id, definition>. Folders starting with "_" (e.g. _template)
// are loadable by id but hidden from the lobby shelf.
/** @returns {Promise<Map<string, GameDef>>} */
export async function loadGames() {
  /** @type {Map<string, GameDef>} */
  const games = new Map();
  for (const id of readdirSync(GAMES_DIR)) {
    const dir = join(GAMES_DIR, id);
    if (!statSync(dir).isDirectory()) continue;
    if (!existsSync(join(dir, "game.json"))) continue;
    try {
      games.set(id, await loadGame(id));
    } catch (err) {
      console.error(`[registry] skipped games/${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return games;
}
