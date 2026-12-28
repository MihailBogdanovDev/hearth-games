// @ts-check
// Manifest check + lobby shelf. No Node imports: the browser tab host loads this too (docs/38 §2).

/** @typedef {import('../../shared/contract.js').Manifest} Manifest */
/** @typedef {import('./registry.js').GameDef} GameDef */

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
  if (m.comingSoon !== undefined && typeof m.comingSoon !== "boolean") throw new Error(`games/${id}/game.json "comingSoon" must be true/false`);
}

/** Shown but not to be started yet. @param {Manifest} m */
export const comingSoon = (m) => m.comingSoon === true && process.env.HEARTH_ALL_GAMES !== "1";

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
      comingSoon: comingSoon(g.manifest),
      description: m.description || "",
      tags: Array.isArray(m.tags) ? m.tags.map(String) : [],
      content: g.manifest.content || "family",
      thumbnail: g.manifest.thumbnail ? `/games/${g.manifest.id}/${g.manifest.thumbnail}` : null,
      };
    });
}
