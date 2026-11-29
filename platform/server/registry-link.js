// @ts-check
// The host's link to the room registry (docs/28 §Room registry, §Joining): registers the room, holds the host
// WebSocket to its Durable Object, and turns each relayed phone into a hub Conn (kind "relay"), so the game
// can't tell it from a LAN phone. Needs a global WebSocket (Node 22+, which Electron ships); no new dependencies.
import { MsgConn } from "./hub.js";
import { MSG } from "../../shared/protocol.js";

const BACKOFF_MIN = 500, BACKOFF_MAX = 5000;
const PROBE_AFTER = 2; // failed dials in a row before asking the registry whether the room still exists

/** http(s) registry base URL -> ws(s) URL for `path`. @param {string} base @param {string} path */
export function wsUrl(base, path) {
  const u = new URL(path, base.endsWith("/") ? base : base + "/");
  u.protocol = u.protocol === "http:" ? "ws:" : "wss:";
  return u.toString();
}

/**
 * @typedef {object} RoomLink
 * @property {string} code the registered 6-character code (follows a re-register)
 * @property {() => void} stop
 *
 * @param {{
 *   url: string, hub: import("./hub.js").Hub,
 *   room: { code: string, hostSocketId?: string | null, setCode: (c: string) => void },
 *   fetchFn?: typeof fetch, WebSocketImpl?: any, log?: (...a: unknown[]) => void,
 *   onCode?: (code: string) => void,           // the room was registered again under a new code
 *   onDied?: (message: string) => void,        // the link ended by itself (another host took the room over)
 *   setTimeoutFn?: typeof setTimeout, clearTimeoutFn?: typeof clearTimeout,
 * }} o
 * @returns {Promise<RoomLink>} resolves once the host socket is open; rejects with a readable Error
 */
export async function linkRoom({ url, hub, room, fetchFn = globalThis.fetch, WebSocketImpl = globalThis.WebSocket, log = () => {}, onCode, onDied, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout }) {
  if (typeof WebSocketImpl !== "function") throw new Error("Online play needs Node 22 or newer (the desktop app has it)");
  const base = url.replace(/\/+$/, "");

  /** @returns {Promise<{ code: string, hostSecret: string }>} */
  async function register() {
    let res;
    try { res = await fetchFn(base + "/api/rooms", { method: "POST" }); } catch { throw new Error("could not reach the room service - check your internet connection"); }
    if (res.status === 429) throw new Error("too many rooms from this network - try again later");
    if (!res.ok) throw new Error(`the room service refused (${res.status})`);
    const body = /** @type {any} */ (await res.json());
    if (typeof body?.code !== "string" || typeof body?.hostSecret !== "string") throw new Error("the room service sent an unexpected answer");
    return body;
  }

  let { code, hostSecret } = await register();
  room.setCode(code);

  /** @type {any} */ let ws = null;
  /** @type {Map<string, MsgConn>} relay phone id -> its conn */ const conns = new Map();
  /** @type {Map<string, string>} relay phone id -> its internet address (kept in memory for kick bans) */ const ips = new Map();
  /** @type {Set<string>} ids whose close came from the relay, so no kick is echoed back */ const relayClosed = new Set();
  let stopped = false, delay = BACKOFF_MIN, fails = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */ let timer = null;

  /** @param {unknown} f */
  const send = (f) => { try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(f)); } catch { /* socket going away */ } };

  /** @param {string} from */
  function connFor(from) {
    let c = conns.get(from);
    if (c) return c;
    const mine = new MsgConn({
      id: "relay:" + from, kind: "relay", via: { remote: true, ip: ips.get(from) || null },
      send: (frame) => send({ t: "relay", to: from, frame }),
    });
    c = mine;
    conns.set(from, mine);
    // the platform closed it (host kick): tell the relay to drop the phone too. A close the relay told us about is not echoed.
    mine.onClose(() => {
      if (conns.get(from) === mine) conns.delete(from);
      if (relayClosed.delete(from)) return;
      send({ t: "kick", to: from });
    });
    hub.attach(mine);
    send({ t: "path", to: from, kind: "relayed" }); // anonymous counter only (docs/28 R10)
    return mine;
  }

  /** @param {string} id */
  function closeConn(id) {
    const c = conns.get(id);
    if (!c) return;
    relayClosed.add(id);
    c.close(); // -> Room grace window, not release
    relayClosed.delete(id);
  }

  // The WebRTC bridge (rtcbridge.js) reaches the registry through the hub: phone address for bans, signalling out, path counters.
  hub.rtc = {
    ipFor: (id) => ips.get(id) || null,
    signalOut: (to, data) => send({ t: "sig", to, data }),
    path: (id, kind) => send({ t: "path", to: id, kind }),
    kick: (id) => send({ t: "kick", to: id }), // a removed direct-path phone: its relay socket is told "removed"
  };

  function dropAll() { for (const id of [...conns.keys()]) closeConn(id); }

  /** @param {any} m */
  function onFrame(m) {
    if (!m || typeof m !== "object") return;
    switch (m.t) {
      case "phone-open":
        if (typeof m.id !== "string") return;
        ips.set(m.id, typeof m.ip === "string" ? m.ip : "");
        // A phone that was waiting while we were away learns the host is back (its page re-joins with its token).
        send({ t: "relay", to: m.id, frame: { ev: "relay-hello" } });
        return;
      case "relay":
        if (typeof m.from === "string") connFor(m.from).receive(m.frame);
        return;
      case "phone-close":
        if (typeof m.id !== "string") return;
        closeConn(m.id);
        ips.delete(m.id);
        return;
      case "sig": // WebRTC signalling from a phone: only the host screen page can answer it
        if (typeof m.from === "string" && room.hostSocketId) hub.get(room.hostSocketId)?.emit(MSG.RTC_SIGNAL, { from: m.from, data: m.data });
        return;
      default: return;
    }
  }

  function schedule() {
    timer = setTimeoutFn(() => { timer = null; void dial().catch(() => {}); }, delay);
    delay = Math.min(BACKOFF_MAX, delay * 2);
  }

  /** The room is gone from the registry (expired while we were away): register again, under a new code. */
  async function reregister() {
    const r = await register();
    code = r.code; hostSecret = r.hostSecret;
    room.setCode(code);
    link.code = code;
    log(`[online] room registered again as ${code}`);
    onCode?.(code);
  }

  /** @param {boolean} first @returns {Promise<void>} resolves when open (first dial) */
  function dial(first = false) {
    return new Promise((resolve, reject) => {
      if (stopped) return resolve();
      // the secret rides in the Sec-WebSocket-Protocol header, not the URL, so it can't land in a URL log (docs/28 §Safety)
      const sock = new WebSocketImpl(wsUrl(base, `/ws/${code}?role=host`), ["hearth-host", hostSecret]);
      ws = sock;
      let opened = false;
      sock.addEventListener("open", () => {
        if (ws !== sock) return;
        opened = true; fails = 0; delay = BACKOFF_MIN;
        resolve();
      });
      sock.addEventListener("message", (/** @type {{ data: unknown }} */ e) => {
        if (ws !== sock || typeof e.data !== "string") return;
        try { onFrame(JSON.parse(e.data)); } catch (err) { console.error("[online] bad frame", err); }
      });
      sock.addEventListener("close", async (/** @type {{ code?: number }} */ e) => {
        if (ws !== sock) return;
        ws = null;
        dropAll(); // players keep their seats for the grace window; the phones re-join when we are back
        if (stopped) return resolve();
        if (e && e.code === 4000) { // a newer host app took this room over: don't fight it
          stopped = true;
          onDied?.("this room is open in another Hearth window");
          return resolve();
        }
        if (first && !opened) { stopped = true; return reject(new Error("could not connect to the room service")); }
        if (!opened && ++fails >= PROBE_AFTER) {
          try {
            const res = await fetchFn(`${base}/api/rooms/${code}`);
            if (res.status === 404 || res.status === 410) { await reregister(); fails = 0; delay = BACKOFF_MIN; } // 410 Gone: expired in the last 24 h
          } catch { /* still offline: keep trying */ }
        }
        if (!stopped) schedule();
        resolve();
      });
    });
  }

  /** @type {RoomLink} */
  const link = {
    code,
    stop() {
      stopped = true;
      hub.rtc = null;
      hub.dropRtc(); // direct-path conns die with the link (Play online off), or they would linger as ghosts
      if (timer) { clearTimeoutFn(timer); timer = null; }
      const s = ws; ws = null;
      dropAll();
      try { s?.close(); } catch { /* gone */ }
    },
  };
  try { await dial(true); } catch (e) { link.stop(); throw e; }
  return link;
}
