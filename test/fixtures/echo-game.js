// @ts-check
// Loads the fixture game as a platform GameDef (same shape registry.js's loadGame returns).
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** @typedef {import('../../platform/server/registry.js').GameDef} GameDef */

const dir = join(dirname(fileURLToPath(import.meta.url)), "echo-game");

/** @returns {Promise<GameDef>} */
export async function loadEchoGame() {
  const manifest = JSON.parse(readFileSync(join(dir, "game.json"), "utf8"));
  const { createGame } = await import(pathToFileURL(join(dir, "server.js")).href);
  const { controls } = await import(pathToFileURL(join(dir, "controls.js")).href);
  return { manifest, dir, createGame, controls };
}
