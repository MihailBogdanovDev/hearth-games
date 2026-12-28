// @ts-check
// Player registry helpers. The platform owns player IDENTITY (id/name/slot/color);
// a game attaches its own per-player state to ITS OWN state, keyed by player id.

export const COLORS = [
  "#e8663a", "#7fa25c", "#6aa6c4", "#d9a441",
  "#c96ac4", "#8a7fe0", "#4fb0a0", "#d76a86",
];

export const MAX_SLOTS = COLORS.length;

/** @typedef {import('../../shared/contract.js').Player} Player */
/**
 * The platform's internal player record. A game never sees this — only the public {@link Player}
 * view (via {@link publicPlayer}). `socketId` in particular must never leak to a game.
 * `bot` marks a lobby bot (docs/16): no socket (`socketId` is ""), always connected.
 * `token` is the phone's secret rejoin token (the key the room stores the player under); it is never
 * broadcast. `id` is the public identity everyone sees (roster, lobby admin, game state, kick).
 * `char`: who they are (shared/crew.js), null while choosing; `remembered`: what the phone says it was last time;
 * `reactAt`: their last lobby reaction.
 * `remote`: joined through a tunnel (sharing online); `ip`: that connection's internet address (memory only).
 * @typedef {{ id: string, token: string, socketId: string, name: string, slot: number, color: string, connected: boolean, lastSeenAt: number, bot: boolean, remote: boolean, ip: string | null, char: string | null, remembered: string | null, reactAt: number }} PlayerRecord
 */

// `token` is the client's secret (it survives reconnects, so a blip resumes the same player); `id` is a
// random public id made once per player and kept across resumes, so game state keyed by id survives too.
// They differ so that seeing someone's id (in the lobby, or a game's state) never lets you rejoin as them
// (docs/20 §2). A bot has no phone: its token and id are both `bot:n`. `socketId` is the current transport.
/** @param {string} token @param {string} socketId @param {unknown} name @param {number} slot @param {boolean} [bot] @returns {PlayerRecord} */
export function makePlayer(token, socketId, name, slot, bot = false) {
  const clean = String(name || "").replace(/[<>]/g, "").trim().slice(0, 12) || `P${slot + 1}`;
  return {
    id: bot ? token : publicId(),
    token,
    socketId,
    name: clean,
    slot,
    color: COLORS[slot % COLORS.length],
    connected: true,
    lastSeenAt: Date.now(),
    bot,
    remote: false,
    ip: null,
    char: null,
    remembered: null,
    reactAt: -Infinity,
  };
}

/** A random public player id (not guessable from, and unrelated to, the rejoin token). */
export function publicId() {
  return `p-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 6)}`;
}

// The public view a game sees through ctx.players() and the join/leave hooks.
// Never hand a game the internal record (with socketId) — just identity.
/** @param {PlayerRecord} p @returns {Player} */
export function publicPlayer(p) {
  const pub = { id: p.id, name: p.name, slot: p.slot, color: p.color, ...(p.char ? { char: p.char } : {}) };
  return p.bot ? { ...pub, bot: true } : pub; // `bot` only on bots
}
