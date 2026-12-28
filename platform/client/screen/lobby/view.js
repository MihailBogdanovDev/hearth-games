// @ts-check
// Everything the lobby shows, as one plain object made from the room's messages (docs/40 §6). Pure: both pictures
// draw this, and node tests it.

import { watchLink } from "../watchinfo.js";
import { isDataImage } from "../guard.js";

const MAX_NAME = 12; // as the server cuts it

/**
 * @typedef {{ id: string, name: string, thumb: string | null, players: string, note: string, enabled: boolean, soon: boolean, online: boolean,
 *   content: string, title: string }} GameView content: the label every card shows (docs/03 §3): family, teen or party
 * @typedef {{ id: string, name: string, color: string, char: string | null | undefined, connected: boolean, bot: boolean, host: boolean }} PlayerView
 * @typedef {{ address: string, plain: string | null, plainLabel: string, code: string }} JoinCard
 * @typedef {{ code: string, qr: string | null, wifiQr: string | null, ssid: string, viewer: boolean, watchUrl: string | null,
 *   joinCard: JoinCard | null, games: GameView[], players: PlayerView[] }} LobbyView
 */

/** @param {unknown} url @returns {string | null} `host:port`, without scheme or path */
const hostOf = (url) => { try { return new URL(String(url)).host || null; } catch { return null; } };

/** @param {any} g @param {any[]} players @param {boolean} viewer @returns {GameView} */
function gameView(g, players, viewer) {
  const bots = players.filter((p) => p.bot).length, n = g.bots ? players.length : players.length - bots; // docs/16
  const min = Number(g.minPlayers), max = Number(g.maxPlayers);
  const range = n < min ? `NEEDS ${min} PLAYER${min === 1 ? "" : "S"}` : n > max ? `MAX ${max} PLAYERS` : "";
  return {
    id: String(g.id), name: String(g.name),
    thumb: typeof g.thumbnail === "string" && g.thumbnail.startsWith("/games/") ? g.thumbnail : null,
    players: `${min}–${max} PLAYERS`,
    note: g.comingSoon ? "COMING SOON" : [range, !g.bots && bots ? "BOTS SIT OUT" : ""].filter(Boolean).join(" · "),
    enabled: !viewer && !range && !g.comingSoon,
    soon: !!g.comingSoon,
    online: (g.tags || []).includes("online"),
    content: String(g.content ?? "").slice(0, 12), // as written: an unknown label must not read as "family"
    title: String(g.description || g.name),
  };
}

/**
 * @param {{ room: any, players: any[], admin: unknown, viewer: boolean, wifi: { qr?: unknown, ssid?: unknown } | null | undefined }} o
 *   room: the last ROOM message, or null before the first; players and admin follow LOBBY, which is newer
 * @returns {LobbyView}
 */
export function lobbyView({ room, players, admin, viewer, wifi }) {
  const code = String(room?.code || ""), online = room?.online?.status === "on";
  const address = viewer ? null : hostOf(room?.url);
  const step = !viewer && !online && isDataImage(wifi?.qr); // Wi-Fi first: not while phones come in over the internet
  const games = (room?.games || []).map((/** @type {any} */ g) => gameView(g, players, viewer));
  if (online) games.sort((/** @type {GameView} */ a, /** @type {GameView} */ b) => Number(b.online) - Number(a.online));
  return {
    code,
    qr: !viewer && isDataImage(room?.qr) ? room.qr : null,
    wifiQr: step ? String(wifi?.qr) : null,
    ssid: step ? String(wifi?.ssid ?? "") : "",
    viewer,
    watchUrl: watchLink(room?.online, code, viewer),
    joinCard: address ? { address, plain: hostOf(room.lanUrl), plainLabel: String(room.lanLabel || "Android"), code } : null,
    games,
    players: players.map((p) => ({
      id: String(p.id),
      name: String(p.name).slice(0, MAX_NAME),
      color: /^#[0-9a-f]{3,8}$/i.test(p.color) ? p.color : "#9CE9EC",
      // it goes into a picture's address; null: still choosing; none at all: a host from before there were characters
      char: typeof p.char === "string" && /^[a-z]{1,12}$/.test(p.char) ? p.char : p.char === undefined ? undefined : null,
      connected: p.connected !== false,
      bot: !!p.bot,
      host: p.id === admin && !p.bot,
    })),
  };
}
