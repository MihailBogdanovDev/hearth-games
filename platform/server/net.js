// @ts-check
// Socket routing: lobby messages vs. active-game intents. All controller input is
// validated/clamped HERE before it ever reaches a game. See docs/07 §wire protocol, docs/03 §2.

import { MSG, readInput, hasAimStick, cleanActionData } from "../../shared/protocol.js";
import { publicPlayer } from "./players.js";
import { MEMBERS, SCREENS } from "./rooms.js";
import { shelf, comingSoon } from "./shelf.js";
import { makeLimiter, Bucket } from "./ratelimit.js";
import { screenAllowed } from "./hostlock.js";
import { badName } from "./names.js";
import { bridgeRtc } from "./rtcbridge.js";

const MAX_VIEWERS = 8; // remote watchers of the big screen (docs/22 §2)

// The default host rule: only a screen on this computer may host (#119): never a phone, a LAN device or a tunnel visitor.
// An rtc/relay conn is a phone by construction, however its handshake looks (docs/28 §Joining, Review Focus 2).
const onThisComputer = (/** @type {import("./hub.js").Conn} */ conn) => conn.kind === "lan"
  && screenAllowed({ address: conn.handshake.address, headers: conn.handshake.headers, allowLan: process.env.HEARTH_LAN_SCREEN === "1" });

const CLOSE_AFTER_MS = 500; // a removed phone has read why by then (and drops the line itself)

/**
 * @param {{
 *   hub: import("./hub.js").Hub,
 *   room: import('./rooms.js').Room,
 *   games: Map<string, import('./registry.js').GameDef>,
 *   roomInfo: () => Promise<unknown>,
 *   hostRoomInfo?: () => Promise<unknown>, // roomInfo + the host-only Wi-Fi QR; viewers and phones never get it
 *   online?: { set: (on: boolean) => Promise<void> },
 *   wifi?: { handle: (p: unknown) => Promise<string | null> },
 *   port?: () => number, // the bound port (it may differ from PORT after a busy-port fallback)
 *   canHost?: (conn: import("./hub.js").Conn) => boolean, // who may be the big screen; the tab host injects its own (docs/38 §2)
 * }} deps
 */
export function wire({ hub, room, games, roomInfo, hostRoomInfo = roomInfo, online, wifi, port, canHost = onThisComputer }) {
  room.shelf = shelf(games); // the admin phone's game picker (docs/20 §2)
  // Online (through a tunnel) a new socket is free, so the per-conn join limit doesn't stop code guessing:
  // wrong codes are also limited per internet address and in total (review #4).
  /** @type {Map<string, Bucket>} */ const guesses = new Map();
  const allGuesses = new Bucket(60, 1); // 60 wrong codes, then one a second, across every online address
  const guessBucket = (/** @type {string} */ ip) => {
    if (guesses.size > 2000) guesses.clear(); // memory cap; the global bucket still holds
    let b = guesses.get(ip);
    if (!b) { b = new Bucket(8, 8 / 60); guesses.set(ip, b); } // 8 wrong codes, then 8 a minute
    return b;
  };
  /** @type {Set<string>} read-only watchers (socket ids) */ const viewers = new Set();
  hub.onConnection((conn) => {
    const limit = makeLimiter(); // per-conn rate limits (FR-7.3)
    const isHost = () => conn.id === room.hostSocketId;
    bridgeRtc(conn, { hub, room }); // WebRTC direct path: only the host screen conn can drive it (docs/28 R7)
    // the admin phone runs the lobby too; looked up per socket on the server, never trusted from the phone
    const isAdmin = () => { const p = room.player(conn.id); return !!p && !p.bot && p.id === room.adminId(); };
    const canLobby = () => isHost() || (isAdmin() && limit.allow("admin"));

    // ---- big screen registers ----
    conn.on(MSG.HELLO, async (p) => {
      // a remote friend watching the screen (docs/22 §2): read-only, needs the code, never host (even from this computer)
      if (p && p.watch === true) {
        // a viewer needs a direct path: lan or rtc. The relay bills every message and state is per tick (docs/35 §3)
        if (conn.kind === "relay") return conn.emit(MSG.JOIN_ERR, { reason: "watching needs a direct connection" });
        return watch(p);
      }
      if (!canHost(conn)) {
        return conn.emit(MSG.JOIN_ERR, { reason: "the big screen must run on the host computer — open http://localhost" + `:${port ? port() : globalThis.process?.env.PORT || 5252}` + " there" });
      }
      const prev = room.hostSocketId;
      room.hostSocketId = conn.id; // the latest local screen (e.g. a reload) is the host
      // the old screen stays connected but can no longer carry its phones: end their direct path so they re-JOIN over the relay
      if (prev && prev !== conn.id) hub.dropRtc(prev);
      conn.join(MEMBERS);
      conn.join(SCREENS); // full state goes to screens only; phones get slices
      conn.emit(MSG.ROOM, await hostRoomInfo());
    });

    /** @param {{ code?: unknown }} p */
    async function watch(p) {
      if (!limit.allow("join")) return conn.emit(MSG.JOIN_ERR, { reason: "too many attempts — slow down" });
      const via = conn.via;
      const gb = via.remote ? guessBucket(via.ip || "?") : null;
      if (gb && (!gb.ready() || !allGuesses.ready())) return conn.emit(MSG.JOIN_ERR, { reason: "too many attempts — try again in a minute" });
      if (String(p.code || "").toUpperCase().trim() !== room.code) {
        if (gb) { gb.take(); allGuesses.take(); }
        return conn.emit(MSG.JOIN_ERR, { reason: "wrong room code" });
      }
      if (!viewers.has(conn.id) && viewers.size >= MAX_VIEWERS) return conn.emit(MSG.JOIN_ERR, { reason: "too many people are watching" });
      viewers.add(conn.id);
      conn.join("viewers");
      conn.join(MEMBERS);
      conn.join(SCREENS);
      conn.emit(MSG.ROOM, { ...(/** @type {object} */ (await roomInfo())), watch: true });
      if (room.status === "playing" && room.def) conn.emit(MSG.GAME_START, { id: room.def.manifest.id, controls: room.def.controls });
    }

    // ---- controller joins (or resumes) ----
    conn.on(MSG.JOIN, (p) => {
      if (!limit.allow("join")) return conn.emit(MSG.JOIN_ERR, { reason: "too many attempts — slow down" });
      const { code, name, token, char } = p || {};
      const via = conn.via;
      const gb = via.remote ? guessBucket(via.ip || "?") : null;
      if (gb && (!gb.ready() || !allGuesses.ready())) return conn.emit(MSG.JOIN_ERR, { reason: "too many attempts — try again in a minute" });
      // Identity = a client token (persisted on the phone). No token → fall back to the socket id
      // (works as a plain join, just can't resume across a reconnect). Sanitize either way.
      const id = String(token || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || conn.id;
      // a seated player resuming keeps working after the room was re-coded (going online): the token is the secret
      const resuming = room.players.has(id) && !room.players.get(id)?.bot;
      // before the code: a blocked phone hears so also after the room was re-coded
      if (room.banned.has(id)) return conn.emit(MSG.JOIN_ERR, { reason: "you can't come back to this room", blocked: true });
      // removed here before: it may not have heard of a re-code, so its old code still does, until it is back in
      if (!resuming && !room.removed.has(id) && String(code || "").toUpperCase().trim() !== room.code) {
        if (gb) { gb.take(); allGuesses.take(); }
        return conn.emit(MSG.JOIN_ERR, { reason: "wrong room code" });
      }
      if (!resuming && badName(name)) return conn.emit(MSG.JOIN_ERR, { reason: "pick another name" });
      const { player, error } = room.join(id, conn.id, name, via, char);
      if (error || !player) return conn.emit(MSG.JOIN_ERR, { reason: error || "could not join" });
      room.removed.delete(id);
      conn.join(MEMBERS); // only now does this socket hear the room
      conn.emit(MSG.JOINED, { id: player.id, slot: player.slot, color: player.color });
      // If a game is already running, hand the (re)joiner its controls immediately.
      if (room.status === "playing" && room.def) {
        conn.emit(MSG.GAME_START, { id: room.def.manifest.id, controls: room.def.controls });
        room.resendPanel(player); // docs/22 §3: the (re)joiner's current panel
      }
      room.broadcastLobby();
    });

    // ---- host switches Play online (the tunnel) on or off; never the admin phone or a viewer ----
    conn.on(MSG.ONLINE, (p) => {
      if (!isHost() || !online || !limit.allow("admin")) return;
      online.set(!!(p && p.on)).catch((e) => console.error("[online]", e));
    });

    // ---- host sets the Wi-Fi QR (docs/03 Wi-Fi QR): host data, never the admin phone or a viewer ----
    conn.on(MSG.WIFI, (p) => {
      if (!isHost() || !wifi || !limit.allow("admin")) return;
      wifi.handle(p).then((err) => { if (err) conn.emit(MSG.JOIN_ERR, { reason: err }); }).catch((e) => console.error("[wifi]", e.message));
    });

    // ---- host (or the admin phone) launches a game ----
    conn.on(MSG.START, (p) => {
      if (!canLobby()) return;
      const { id } = p || {};
      const def = games.get(id);
      if (!def) return conn.emit(MSG.JOIN_ERR, { reason: `no game "${id}"` });
      const why = comingSoon(def.manifest) ? `${def.manifest.name} is coming soon` : room.canStart(def);
      if (why) return conn.emit(MSG.JOIN_ERR, { reason: why });
      room.startGame(def);
    });

    // ---- host (or the admin phone) aborts the active game back to the lobby ----
    conn.on(MSG.END, () => {
      if (!canLobby()) return;
      if (room.status === "playing") room.endGame({ aborted: true });
    });

    // ---- host removes or blocks a player; the admin phone may only remove bots ----
    conn.on(MSG.KICK, (p) => {
      const { playerId, block } = p || {};
      const target = room.byId(playerId);
      if (!isHost() && (!target || !target.bot || !canLobby())) return;
      // by phone, never by address (a whole living room shares one); without `block` nothing is remembered
      const blocked = block === true && !!target && !target.bot;
      if (target && !target.bot) room.noteRemoved(target.token, blocked);
      const connId = room.removePlayer(playerId); // playerId is the public id (never the rejoin token)
      const phone = connId ? hub.get(connId) : undefined;
      if (phone) { // told first, cut off a moment later: the close must not overtake the message on another path
        phone.emit(MSG.REMOVED, blocked ? { blocked } : { blocked, code: room.code }); // the code now: it may have changed since it joined
        setTimeout(() => phone.close(), CLOSE_AFTER_MS);
      }
      room.broadcastLobby();
    });

    // ---- host (or the admin phone) adds a lobby bot (docs/16) ----
    conn.on(MSG.ADD_BOT, () => {
      if (!isHost() && !isAdmin()) return;
      if (!limit.allow("bot")) return;
      const { error } = room.addBot();
      if (error) return conn.emit(MSG.JOIN_ERR, { reason: error });
      room.broadcastLobby();
    });

    // ---- lobby: who am I, and reactions (docs/40). Only ever the sender's own player; over the limit is dropped ----
    conn.on(MSG.CHARACTER, (v) => {
      const p = room.player(conn.id);
      const was = p?.char;
      if (!limit.allow("lobby") || (v?.id !== was && !limit.allow("pick"))) return conn.emit(MSG.CHARACTER_NO, {});
      if (p && room.setChar(p, v?.id) && p.char !== was) room.broadcastLobby();
    });

    conn.on(MSG.REACT, (v) => {
      if (!limit.allow("lobby")) return;
      const p = room.player(conn.id);
      if (p && room.react(p, v?.id)) hub.to(SCREENS).emit(MSG.REACTED, { playerId: p.id, id: v.id });
    });

    // ---- controller intents (routed to the active game for THIS player) ----
    conn.on(MSG.INPUT, (v) => {
      if (!limit.allow("input")) return; // drop floods silently
      const p = room.player(conn.id);
      const game = room.game;
      if (!p || room.status !== "playing" || !game) return;
      const aim = hasAimStick(room.def && room.def.controls);
      room.deliverInput(p, readInput(v, aim));
    });

    conn.on(MSG.ACTION, (a) => {
      if (!limit.allow("action")) return; // drop floods silently
      const p = room.player(conn.id);
      const game = room.game;
      if (!p || room.status !== "playing" || !game) return;
      const id = a && typeof a === "object" ? a.id : a; // accept {id,data} or bare id
      const data = cleanActionData(a && typeof a === "object" ? a.data : undefined);
      if (typeof id !== "string") return;
      room._safe(() => game.onAction(publicPlayer(p), id, data));
    });

    // socket.io hands the ack as the first argument (no payload); frame transports pass (data, ack)
    conn.on(MSG.PING, (a, b) => { const ack = typeof a === "function" ? a : b; if (typeof ack === "function") ack(); });

    // Keep the player's slot for the grace window so a blip can resume (FR-1.5).
    conn.onClose(() => {
      viewers.delete(conn.id);
      room.markDisconnected(conn.id);
    });
  });
}

export { shelf };
