// @ts-check
// The tab host (docs/38 §3): the same room server as the Node app, for a browser worker. The page is its one local
// conn; phones come through the room service. No browser globals and no `process`: Node tests run it.

import { Hub, MsgConn } from "../server/hub.js";
import { Room } from "../server/rooms.js";
import { wire } from "../server/net.js";
import { linkRoom } from "../server/registry-link.js";
import { roomView } from "../server/roomview.js";
import { create, render } from "../client/vendor/qrcode.js";
import { MSG } from "../../shared/protocol.js";
import { HOST } from "./events.js";

/** @typedef {import('../server/registry-link.js').RoomKey} RoomKey */
/** @typedef {import('../server/registry-link.js').RoomLink} RoomLink */

const PAGE = "tab"; // the page's conn id: the only one that may be the big screen

/** The join QR as an image URL (SVG, percent-encoded: safe inside HTML). @param {string} url */
export const qrImage = (url) => "data:image/svg+xml;utf8," + encodeURIComponent(render(create(url, {}), { margin: 1, width: 320 }));

/**
 * @param {{
 *   emit: (ev: string, data?: unknown) => void, // to the page
 *   origin: string,                             // the site: it serves the pages and is the room registry
 *   games: Map<string, import('../server/registry.js').GameDef>,
 *   qr: (url: string) => string,
 *   build?: string, fetchFn?: typeof fetch, WebSocketImpl?: any,
 *   log?: (...a: unknown[]) => void,
 *   sleepMs?: number, checkMs?: number,         // a room with no phone or watcher for sleepMs goes to sleep
 * }} o
 */
export function createTabHost({ emit, origin, games, qr, build, fetchFn, WebSocketImpl, log = () => {}, sleepMs = 1_800_000, checkMs = 60_000 }) {
  const hub = new Hub();
  const room = new Room(hub, { codeLength: 6 });
  /** @type {"idle" | "opening" | "open" | "asleep" | "taken" | "error"} */ let state = "idle";
  /** @type {RoomLink | null} */ let link = null;
  /** @type {RoomKey | null} the room this worker last hosted */ let key = null;
  /** @type {ReturnType<typeof setInterval> | undefined} */ let watch;
  let stopped = false;

  const roomInfo = async () => {
    const url = `${origin}/${room.code}`;
    return roomView({ room, games, url, qr: qr(url), build, online: { status: "on", url: origin, registry: true } });
  };
  wire({ hub, room, games, roomInfo, canHost: (c) => c.id === PAGE });
  const page = new MsgConn({ id: PAGE, kind: "lan", send: (f) => { const { ev, data } = /** @type {{ ev: string, data?: unknown }} */ (f); emit(ev, data); } });
  hub.attach(page);

  /** The room was registered again under a new code. */
  async function pushRoom() {
    const info = await roomInfo();
    if (room.hostSocketId) hub.to(room.hostSocketId).emit(MSG.ROOM, info);
    hub.to("viewers").emit(MSG.ROOM, { ...info, watch: true });
    room.broadcastLobby();
  }

  /** @param {typeof state} next @param {string} [message] */
  function set(next, message) {
    state = next;
    emit(HOST.STATE, message === undefined ? { state } : { state, message });
  }

  /** End the match and drop the link: what stop(), sleep and a takeover share. */
  function shut() {
    clearInterval(watch);
    if (room.status === "playing") room.endGame({ aborted: true });
    link?.stop();
    link = null;
  }

  /** Sleep once only the page has been connected for sleepMs of awake time: each check counts for checkMs, so
   * hours with the lid closed (one late check) do not count. */
  function watchIdle() {
    let idle = 0;
    watch = setInterval(() => {
      idle = hub.size > 1 ? 0 : idle + checkMs;
      if (idle >= sleepMs) { shut(); set("asleep"); }
    }, checkMs);
  }

  /** @param {RoomKey | null} resume */
  async function open(resume) {
    set("opening");
    let taken = ""; // may be reported while linkRoom is still opening
    try {
      const opened = await linkRoom({
        url: origin, hub, room, fetchFn, WebSocketImpl, resume: resume || key, log,
        onRoom: (k) => { if (!stopped) emit(HOST.KEY, key = k); },
        onCode: () => { pushRoom().catch((e) => console.error("[online]", e)); },
        onDied: (message) => { taken = message; if (link) { shut(); set("taken", message); } },
      });
      if (stopped) return opened.stop();
      link = opened;
      if (taken) { shut(); return set("taken", taken); }
      watchIdle();
      set("open");
      emit("connect"); // the page answers with hello and gets the room
    } catch (e) {
      if (!stopped) set("error", e instanceof Error ? e.message : String(e));
    }
  }

  return {
    /** One message from the page. @param {string} ev @param {any} [data] */
    receive(ev, data) {
      if (stopped) return;
      // without a link the room takes no orders: a match started then would tick with nobody to play it
      if (ev !== HOST.START) { if (state === "open") page.receive({ ev, data }); }
      else if (state !== "opening" && state !== "open") void open(data?.resume || null);
    },
    /** For good: no timers, sockets or seats are left. */
    stop() {
      stopped = true;
      shut();
      for (const token of [...room._grace.keys()]) room._clearGrace(token);
    },
  };
}
