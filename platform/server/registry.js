// @ts-check
// Game registry: auto-discovers every module under games/*, validates its manifest,
// and loads its server factory + controls. See docs/07 §"The server-side contract".

import { readdirSync, existsSync, readFileSync, statSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath, pathToFileURL } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const GAMES_DIR = join(__dirname, "../../games");

/** @typedef {import('../../shared/contract.js').Manifest} Manifest */
/** @typedef {import('../../shared/contract.js').CreateGame} CreateGame */
/** @typedef {import('../../shared/contract.js').ControlScheme} ControlScheme */
/**
 * A loaded game: its manifest, folder, server factory, and control scheme.
 * @typedef {{ manifest: Manifest, dir: string, createGame: CreateGame, controls: ControlScheme }} GameDef
 */

const REQUIRED = ["id", "name", "minPlayers", "maxPlayers"];

/** @param {Record<string, any>} m @param {string} id */
export function validateManifest(m, id) {
  for (const key of REQUIRED) {
    if (m[key] === undefined) throw new Error(`games/${id}/game.json missing "${key}"`);
  }
  if (m.id !== id) throw new Error(`games/${id}/game.json id "${m.id}" != folder "${id}"`);
  if (m.minPlayers < 1 || m.maxPlayers < m.minPlayers) {
    throw new Error(`games/${id}: invalid player range ${m.minPlayers}-${m.maxPlayers}`);
  }
  if (m.bots !== undefined && typeof m.bots !== "boolean") throw new Error(`games/${id}/game.json "bots" must be true/false`);
}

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

// The shelf shown in the lobby (hides _underscore games).
/** @param {Map<string, GameDef>} games */
export function shelf(games) {
  return [...games.values()]
    .filter((g) => !g.manifest.id.startsWith("_"))
    .map((g) => {
      const m = /** @type {Manifest & { description?: string, tags?: unknown }} */ (g.manifest); // optional lobby metadata
      return {
      id: g.manifest.id,
      name: g.manifest.name,
      minPlayers: g.manifest.minPlayers,
      maxPlayers: g.manifest.maxPlayers,
      bots: g.manifest.bots === true,
      description: m.description || "",
      tags: Array.isArray(m.tags) ? m.tags.map(String) : [],
      content: g.manifest.content || "family",
      thumbnail: g.manifest.thumbnail ? `/games/${g.manifest.id}/${g.manifest.thumbnail}` : null,
      };
    });
}
