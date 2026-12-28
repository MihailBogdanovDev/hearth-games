// @ts-check
// The website page's stand-in for its Socket.IO socket (docs/38 §3): the same `on` / `emit`, but the server is the
// tab host in a worker. It also keeps the room's key, so a reload reopens the same room (§6). No browser globals:
// Node tests run it.

import { HOST } from "./events.js";

/** @typedef {import('../server/registry-link.js').RoomKey} RoomKey */
/**
 * @typedef {{ postMessage: (m: unknown) => void, terminate: () => void,
 *   onmessage: ((e: { data: any }) => void) | null, onerror: ((e: any) => void) | null }} HostWorker
 */

const KEPT = "hearth_room"; // sessionStorage: this tab only, gone when it closes

/** Whether closing the page would drop someone: a connected player who is not a bot.
 * @param {{ connected?: boolean, bot?: boolean }[]} players */
export const shouldWarnLeave = (players) => players.some((p) => p.connected !== false && !p.bot);

/** Whether the site was deployed again since the page loaded. No answer within `ms` is a no.
 * @param {Promise<string | null>} loaded its hash then @param {() => Promise<string | null>} now @param {number} ms
 * @returns {Promise<boolean>} */
export const deployed = (loaded, now, ms) => Promise.race([
  Promise.all([loaded, now()]).then(([was, is]) => !!(was && is && was !== is)),
  new Promise((res) => setTimeout(res, ms, false)),
]);

/** @param {{ makeWorker: () => HostWorker, storage: Pick<Storage, "getItem" | "setItem"> }} o */
export function tabSocket({ makeWorker, storage }) {
  /** @type {Map<string, ((data: any) => void)[]>} */ const listeners = new Map();
  /** @type {HostWorker | null} */ let worker = null;
  let connected = false;

  /** @param {string} ev @param {unknown} [data] */
  const fire = (ev, data) => { for (const fn of listeners.get(ev) || []) fn(data); };

  /** @returns {RoomKey | null} blocked storage or rubbish in it is no key */
  function kept() {
    try {
      const k = JSON.parse(storage.getItem(KEPT) || "null");
      return typeof k?.code === "string" && typeof k.hostSecret === "string" ? { code: k.code, hostSecret: k.hostSecret } : null;
    } catch { return null; }
  }

  /** @param {{ state: string, message?: string }} s */
  function hostState(s) {
    if (connected && s.state !== "opening" && s.state !== "open") { connected = false; fire("disconnect"); }
    fire(HOST.STATE, s);
  }

  function drop() {
    worker?.terminate();
    worker = null;
  }

  /** The worker is gone for good; the next start() makes another. @param {string} message */
  function failed(message) {
    drop();
    hostState({ state: "error", message });
  }

  function spawn() {
    const w = makeWorker();
    let heard = false;
    // a dropped worker may still have something on the way: only the current one is heard
    w.onmessage = ({ data: { ev, data } }) => {
      if (w !== worker) return;
      heard = true;
      if (ev === HOST.KEY) { try { storage.setItem(KEPT, JSON.stringify(data)); } catch { /* blocked: a reload gets a new room */ } return; }
      if (ev === HOST.STATE) { if (data.fatal) drop(); return hostState(data); }
      if (ev === "connect") connected = true;
      fire(ev, data);
    };
    // only a worker that never spoke failed to start; an error in a running one must not end its match
    w.onerror = (e) => { if (w !== worker) return; if (!heard) failed("could not start the room in this browser"); else console.error("[host]", e.message); };
    worker = w;
  }

  // made at once so the games load while the start screen is read; it registers nothing until start()
  try { spawn(); } catch { /* start() tries again and says so */ }

  return {
    id: "tab",
    get hasRoom() { return !!kept(); },
    get connected() { return connected; },
    /** @param {string} ev @param {(data: any) => void} fn */
    on(ev, fn) { listeners.set(ev, [...(listeners.get(ev) || []), fn]); },
    /** @param {string} ev @param {unknown} [data] */
    emit(ev, data) { worker?.postMessage({ ev, data }); },
    /** Open the room, or reopen the kept one; also wakes and retries. */
    start() {
      hostState({ state: "opening" }); // the worker may still be loading games
      try { if (!worker) spawn(); } catch { return failed("could not start the room in this browser"); }
      this.emit(HOST.START, { resume: kept() });
    },
  };
}
