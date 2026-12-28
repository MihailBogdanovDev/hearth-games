// @ts-check
// The host's link to the room registry (docs/28 §Room registry, §Joining): registers the room, holds the host
// WebSocket to its Durable Object, and turns each relayed phone into a hub Conn (kind "relay"), so the game
// can't tell it from a LAN phone. Needs a global WebSocket (Node 22+, which Electron ships); no new dependencies.
import { MsgConn } from "./hub.js";
import { MSG, allowanceMessage, quietFor } from "../../shared/protocol.js";

const BACKOFF_MIN = 500, BACKOFF_MAX = 5000;
const PROBE_AFTER = 2; // failed dials in a row before asking the registry whether the room still exists
const FLOOD_CODE = 4029; // cut off for sending too much (docs/39 §3)

/** The sentence for a refusal the room service explains, else null. @param {any} res */
async function explained(res) {
  if (res.status !== 429 && res.status !== 503) return null;
  const body = /** @type {any} */ (await res.json().catch(() => null));
  if (body?.reason === "open-rooms") return String(body.error);
  return body?.reason === "allowance" ? allowanceMessage(body.resetAt) : null;
}

/** http(s) registry base URL -> ws(s) URL for `path`. @param {string} base @param {string} path */
export function wsUrl(base, path) {
  const u = new URL(path, base.endsWith("/") ? base : base + "/");
  u.protocol = u.protocol === "http:" ? "ws:" : "wss:";
  return u.toString();
}

/**
 * @typedef {{ code: string, hostSecret: string }} RoomKey  what it takes to host a room; the secret is never logged or put in a URL
 *
 * @typedef {object} RoomLink
 * @property {string} code the registered 6-character code (follows a re-register)
 * @property {() => void} stop
 *
 * @param {{
 *   url: string, hub: import("./hub.js").Hub,
 *   room: { code: string, hostSocketId?: string | null, setCode: (c: string) => void,
 *     def?: { manifest: { id: string } } | null, onGame?: ((id: string | null) => void) | null },
 *   fetchFn?: typeof fetch, WebSocketImpl?: any, log?: (...a: unknown[]) => void,
 *   onCode?: (code: string) => void,           // the room was registered again under a new code
 *   onDied?: (message: string) => void,        // the link ended by itself (another host took the room over)
 *   resume?: RoomKey | null,                   // a room kept from before (a reloaded tab): reopened if it still exists
 *   onRoom?: (key: RoomKey) => void,           // the key in use was set or changed: keep it to resume later
 *   setTimeoutFn?: typeof setTimeout, clearTimeoutFn?: typeof clearTimeout,
 *   nowFn?: () => number,                      // monotonic ms
 * }} o
 * @returns {Promise<RoomLink>} resolves once the host socket is open; rejects with a readable Error
 */
export async function linkRoom({ url, hub, room, fetchFn = globalThis.fetch, WebSocketImpl = globalThis.WebSocket, log = () => {}, onCode, onDied, resume = null, onRoom, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, nowFn = () => performance.now() }) {
  if (typeof WebSocketImpl !== "function") throw new Error("Online play needs Node 22 or newer (the desktop app has it)");
  const base = url.replace(/\/+$/, "");

  /** @returns {Promise<RoomKey>} */
  async function register() {
    let res;
    try { res = await fetchFn(base + "/api/rooms", { method: "POST" }); } catch { throw new Error("could not reach the room service - check your internet connection"); }
    const why = await explained(res);
    if (why) throw new Error(why);
    if (res.status === 429) throw new Error("too many rooms from this network - try again later");
    if (!res.ok) throw new Error(`the room service refused (${res.status})`);
    const body = /** @type {any} */ (await res.json());
    if (typeof body?.code !== "string" || typeof body?.hostSecret !== "string") throw new Error("the room service sent an unexpected answer");
    return body;
  }

  /** Whether the registry still has the room `c`; anything but yes or no is an error. @param {string} c */
  async function exists(c) {
    let res;
    try { res = await fetchFn(`${base}/api/rooms/${encodeURIComponent(c)}`); } catch { throw new Error("could not reach the room service - check your internet connection"); }
    if (res.ok) return true;
    if (res.status === 404 || res.status === 410) return false; // 410 Gone: expired in the last 24 h
    if (res.status === 429) throw new Error("too many attempts from this network - try again in a minute");
    const why = await explained(res);
    if (why) throw new Error(why);
    throw new Error(`the room service refused (${res.status})`);
  }

  const resumed = !!resume && await exists(resume.code);
  let { code, hostSecret } = resume && resumed ? resume : await register();
  room.setCode(code);
  onRoom?.({ code, hostSecret });

  /** @type {any} */ let ws = null;
  /** @type {Map<string, MsgConn>} relay phone id -> its conn */ const conns = new Map();
  /** @type {Map<string, string>} relay phone id -> its internet address (kept in memory for the wrong-code limits) */ const ips = new Map();
  /** @type {Set<string>} ids whose close came from the relay, so no kick is echoed back */ const relayClosed = new Set();
  let stopped = false, delay = BACKOFF_MIN, fails = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */ let timer = null;
  /** @type {ReturnType<typeof quietFor> | null} set when this connection is told "spent" */ let quiet = null;

  /** @param {any} f */
  const send = (f) => {
    // spent: the relay would drop these (docs/39 §3); the hello is free, and it gets phones back to the direct path
    if (f.t === "relay" && quiet?.on() && f.frame?.ev !== "relay-hello") return;
    try { if (ws && ws.readyState === 1) ws.send(JSON.stringify(f)); } catch { /* socket going away */ }
  };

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

  // The WebRTC bridge (rtcbridge.js) reaches the registry through the hub: phone address for the wrong-code limits, signalling out, path counters.
  hub.rtc = {
    ipFor: (id) => ips.get(id) || null,
    signalOut: (to, data) => send({ t: "sig", to, data }),
    path: (id, kind) => send({ t: "path", to: id, kind }),
    kick: (id) => send({ t: "kick", to: id }), // a removed direct-path phone: its relay socket is told "removed"
  };

  // which game, never who plays: the owner's totals (docs/44)
  room.onGame = (id) => send({ t: "game", id, started: !!id });

  function dropAll() { for (const id of [...conns.keys()]) closeConn(id); }

  /** A newer host app took this room over: don't fight it. The relay says so in a frame and in close code 4000; the
   * first of the two acts, as the close can come seconds late. */
  function replaced() {
    if (stopped) return;
    stopped = true;
    const s = ws; ws = null; // whatever this socket still says is ignored
    dropAll();
    try { s?.close(); } catch { /* gone */ }
    onDied?.("this room is open in another Back Alley Arcade window");
  }

  /** Cut off for sending too much: close without waiting for the close event, and do not hurry back. */
  function flooded() {
    const s = ws; ws = null;
    dropAll();
    try { s?.close(); } catch { /* gone */ }
    delay = BACKOFF_MAX;
    schedule();
  }

  /** @param {any} m */
  function onFrame(m) {
    if (!m || typeof m !== "object") return;
    switch (m.t) {
      case "error":
        if (m.reason === "replaced") replaced();
        else if (m.reason === "too many messages") flooded();
        else if (m.reason === "spent") quiet = quietFor(m.left, nowFn);
        return;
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
    if (stopped) return; // a newer link may own the room and the kept key by now
    code = r.code; hostSecret = r.hostSecret;
    room.setCode(code);
    link.code = code;
    log(`[online] room registered again as ${code}`);
    onCode?.(code);
    onRoom?.({ code, hostSecret });
  }

  /** @param {boolean} first @returns {Promise<void>} resolves when open (first dial) */
  function dial(first = false) {
    return new Promise((resolve, reject) => {
      if (stopped) return resolve();
      // the secret rides in the Sec-WebSocket-Protocol header, not the URL, so it can't land in a URL log (docs/28 §Safety)
      const sock = new WebSocketImpl(wsUrl(base, `/ws/${encodeURIComponent(code)}?role=host`), ["hearth-host", hostSecret]);
      ws = sock;
      quiet = null; // the relay says it again if need be
      let opened = false;
      sock.addEventListener("open", () => {
        if (ws !== sock) return;
        opened = true; fails = 0; delay = BACKOFF_MIN;
        if (room.def) send({ t: "game", id: room.def.manifest.id }); // still going on, counted when it started
        resolve();
      });
      sock.addEventListener("message", (/** @type {{ data: unknown }} */ e) => {
        if (ws !== sock || typeof e.data !== "string") return;
        try { onFrame(JSON.parse(e.data)); } catch (err) { console.error("[online] bad frame", err); }
      });
      sock.addEventListener("close", async (/** @type {{ code?: number }} */ e) => {
        if (ws !== sock) return;
        if (e && e.code === 4000) { replaced(); return resolve(); }
        ws = null;
        dropAll(); // players keep their seats for the grace window; the phones re-join when we are back
        if (stopped) return resolve();
        if (first && !opened) { // a refused socket shows no status: ask, so that a used-up day is said
          try { await exists(code); } catch (err) { return reject(err); }
          return reject(new Error("could not connect to the room service"));
        }
        if (!opened && ++fails >= PROBE_AFTER) {
          try {
            if (!await exists(code) && !stopped) { await reregister(); fails = 0; delay = BACKOFF_MIN; }
          } catch { /* still offline: keep trying */ }
        }
        if (e && e.code === FLOOD_CODE) delay = BACKOFF_MAX;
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
      room.onGame = null;
      hub.dropRtc(); // direct-path conns die with the link (Play online off), or they would linger as ghosts
      if (timer) { clearTimeoutFn(timer); timer = null; }
      const s = ws; ws = null;
      dropAll();
      try { s?.close(); } catch { /* gone */ }
    },
  };
  try {
    try { await dial(true); } catch (e) {
      // a refused socket shows no status code: the kept secret may be wrong, so take a new room, once
      if (!resumed) throw e;
      await reregister();
      await dial(true);
    }
  } catch (e) { link.stop(); throw e; }
  return link;
}
