// Cloudflare adapter for the room registry (docs/28 §Room registry). Thin on purpose: routing, sockets and
// storage only; every rule lives in core.js. Domain TBD, so nothing here hardcodes a hostname.
import { RoomCore, GuessBucket, WindowCounter, makeCode, validCode, restoreCore, alarmAction, ipKey, MAX_FRAME, TOMBSTONE_MS } from "./core.js";

const CREATE_PER_HOUR = 20; // rooms one address may register per hour
const HOST_PROTOCOL = "hearth-host";
const ALARM_MS = 5 * 60_000;
const json = (/** @type {unknown} */ body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
/** 410 Gone: the room existed and expired (24 h tombstone). Never counted as a wrong guess (docs/28 §Safety). */
const expired = () => json({ error: "room expired" }, 410);

/** Random hex secret. @param {number} bytes */
function randomHex(bytes) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Internal call to a Durable Object. @param {any} ns @param {string} name @param {string} path @param {RequestInit} [init] */
function callDO(ns, name, path, init) {
  return ns.get(ns.idFromName(name)).fetch(new Request("https://do" + path, init));
}

/** @param {Request} request */
const clientIp = (request) => request.headers.get("CF-Connecting-IP") || "unknown";

export default {
  /** @param {Request} request @param {any} env */
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const ip = clientIp(request);

    if (path === "/api/rooms" && request.method === "POST") return createRoom(env, ip);

    let m = path.match(/^\/api\/rooms\/([^/]+)$/);
    if (m && request.method === "GET") {
      const code = m[1].toUpperCase();
      if (!(await guessAllowed(env, ip))) return json({ error: "too many attempts — try again in a minute" }, 429);
      if (validCode(code)) {
        const r = await callDO(env.ROOMS, code, "/check");
        if (r.ok) return json({ open: true });
        if (r.status === 410) return expired(); // not a guess: the code was real
      }
      await guessFail(env, ip);
      return json({ error: "no such room" }, 404);
    }

    m = path.match(/^\/api\/stats\/([^/]+)$/);
    if (m && request.method === "GET") {
      const code = m[1].toUpperCase();
      // Stats are anonymous counters, but we still don't let this be a code oracle: count misses too.
      if (!(await guessAllowed(env, ip))) return json({ error: "too many attempts — try again in a minute" }, 429);
      if (validCode(code)) {
        const r = await callDO(env.ROOMS, code, "/stats");
        if (r.ok) return new Response(r.body, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
        if (r.status === 410) return expired();
      }
      await guessFail(env, ip);
      return json({ error: "no such room" }, 404);
    }

    m = path.match(/^\/ws\/([^/]+)$/);
    if (m) return openSocket(request, env, m[1].toUpperCase(), url, ip);

    return env.ASSETS.fetch(request);
  },
};

/** @param {any} env @param {string} ip */
async function createRoom(env, ip) {
  const g = await callDO(env.GUARD, "guard", "/create?ip=" + encodeURIComponent(ip), { method: "POST" });
  if (!g.ok) return json({ error: "too many rooms — try again later" }, 429);
  const hostSecret = randomHex(32);
  for (let i = 0; i < 8; i++) {
    const code = makeCode(() => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32); // a fresh random draw per character
    const r = await callDO(env.ROOMS, code, "/init", { method: "POST", body: JSON.stringify({ secret: hostSecret }) });
    if (r.status === 409) continue; // taken by a live or not-yet-expired room
    if (!r.ok) return json({ error: "could not create room" }, 500);
    return json({ code, hostSecret });
  }
  return json({ error: "could not create room" }, 503);
}

/** @param {Request} request @param {any} env @param {string} code @param {URL} url @param {string} ip */
async function openSocket(request, env, code, url, ip) {
  if (request.headers.get("Upgrade") !== "websocket") return json({ error: "expected websocket" }, 426);
  const role = url.searchParams.get("role");
  if (role !== "host" && role !== "phone") return json({ error: "bad role" }, 400);
  // A host also has a per-room bucket for wrong secrets; phones carry no secret, so only the address counts for them.
  if (!(await guessAllowed(env, ip, role === "host" && validCode(code) ? code : undefined))) return json({ error: "too many attempts — try again in a minute" }, 429);

  const miss = async () => { await guessFail(env, ip); return json({ error: "no such room" }, 404); };
  if (!validCode(code)) return miss();

  const headers = new Headers({ Upgrade: "websocket", "x-hearth-role": role, "x-hearth-ip": ip });
  if (role === "host") { // the host secret is the 2nd subprotocol ("hearth-host, <secret>"), never in the URL
    const offered = (request.headers.get("Sec-WebSocket-Protocol") || "").split(",").map((s) => s.trim());
    headers.set("x-hearth-secret", offered[0] === HOST_PROTOCOL ? offered[1] || "" : "");
  }
  const r = await callDO(env.ROOMS, code, "/ws", { headers });
  if (r.status === 404) return miss();
  if (r.status === 410) return expired();
  if (r.status === 403) await guessFail(env, ip, code); // wrong host secret is a guess too, against this room as well
  return r;
}

/** @param {string} ip @param {string} [room] */
const guardQuery = (ip, room) => "?ip=" + encodeURIComponent(ip) + (room ? "&room=" + room : "");
/** @param {any} env @param {string} ip @param {string} [room] */
async function guessAllowed(env, ip, room) {
  const r = await callDO(env.GUARD, "guard", "/guess-ok" + guardQuery(ip, room));
  return r.ok;
}
/** @param {any} env @param {string} ip @param {string} [room] */
async function guessFail(env, ip, room) {
  await callDO(env.GUARD, "guard", "/guess-fail" + guardQuery(ip, room), { method: "POST" });
}

/**
 * One room: sockets + a RoomCore. Persists { secret, createdAt, hostLeftAt } so a restart keeps the room AND its
 * expiry clock; after expiry only a { expiredAt } tombstone stays for 24 h (the Worker answers 410, uncounted).
 */
export class RoomDO {
  /** @param {any} ctx @param {any} env */
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    /** @type {RoomCore | null} */ this.core = null;
    /** @type {{ expiredAt: number } | null} */ this.tomb = null;
    /** @type {WebSocket | null} */ this.hostWs = null;
    /** @type {Map<string, WebSocket>} */ this.phoneWs = new Map();
    this.loaded = ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get("room");
      if (saved) this.core = restoreCore(saved);
      else this.tomb = (await ctx.storage.get("tombstone")) ?? null;
    });
  }

  /** Save the room record (host leave/join, heartbeat). Errors are swallowed: the next alarm saves again. */
  async persist() {
    if (!this.core) return;
    try { await this.ctx.storage.put("room", this.core.snapshot()); } catch { /* retried at the next alarm */ }
  }

  /** @param {Request} request */
  async fetch(request) {
    await this.loaded;
    const path = new URL(request.url).pathname;

    if (path === "/init") {
      if (this.core && !this.core.expired()) return json({ error: "taken" }, 409);
      const { secret } = /** @type {any} */ (await request.json());
      if (typeof secret !== "string" || secret.length < 32) return json({ error: "bad secret" }, 400);
      this.core = new RoomCore({ code: "", secret });
      this.tomb = null;
      await this.ctx.storage.delete("tombstone");
      await this.ctx.storage.put("room", this.core.snapshot());
      await this.ctx.storage.setAlarm(Date.now() + ALARM_MS);
      return json({ ok: true });
    }

    // Expired (alarm not run yet, or tombstoned): 410 Gone, so the Worker doesn't count a retrying phone as a guesser.
    if (this.core?.expired() || (!this.core && this.tomb && Date.now() - this.tomb.expiredAt < TOMBSTONE_MS)) return json({ error: "room expired" }, 410);
    if (!this.core) return json({ error: "no such room" }, 404);
    if (path === "/check") return json({ open: true });
    if (path === "/stats") return json(this.core.stats());
    if (path === "/ws") return this.upgrade(request, this.core);
    return json({ error: "not found" }, 404);
  }

  /** @param {Request} request @param {RoomCore} core */
  upgrade(request, core) {
    const role = request.headers.get("x-hearth-role");
    if (role === "host" && !core.checkSecret(request.headers.get("x-hearth-secret") || "")) return json({ error: "forbidden" }, 403);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    if (role === "host") this.attachHost(server, core);
    else this.attachPhone(server, core, request.headers.get("x-hearth-ip") || "unknown");
    // a client that offered subprotocols needs one echoed back or the browser/Node closes the socket; never echo the secret
    return new Response(null, { status: 101, webSocket: client, headers: role === "host" ? { "Sec-WebSocket-Protocol": HOST_PROTOCOL } : {} });
  }

  /** @param {WebSocket} ws @param {object} f */
  send(ws, f) { try { ws.send(JSON.stringify(f)); } catch { /* socket already gone */ } }

  /** @param {unknown} data @returns {any} parsed frame, or null when it should be ignored */
  parse(data) {
    if (typeof data !== "string" || data.length > MAX_FRAME) return null;
    try { return JSON.parse(data); } catch { return null; }
  }

  /** @param {WebSocket} ws @param {RoomCore} core */
  attachHost(ws, core) {
    if (this.hostWs) { // a restarted host app takes over; the old socket is stale
      const old = this.hostWs; this.hostWs = null;
      try { old.close(4000, "replaced"); } catch { /* gone */ }
    }
    this.hostWs = ws;
    core.hostOpen((f) => this.send(ws, f));
    void this.persist(); // hostLeftAt = "now" while a host is here, so a restart doesn't read it as long gone
    ws.addEventListener("message", (e) => {
      const frame = this.parse(e.data);
      if (!frame) return;
      const act = core.fromHost(frame);
      if (act?.close) {
        const p = this.phoneWs.get(act.close);
        try { p?.close(4001, "removed"); } catch { /* gone */ }
        this.phoneWs.delete(act.close);
        core.phoneClose(act.close);
      }
    });
    const gone = () => {
      if (this.hostWs !== ws) return; // already replaced
      this.hostWs = null;
      core.hostClose();
      void this.persist(); // hostLeftAt must survive eviction (docs/28 §Safety: rooms expire 30 min after the host leaves)
    };
    ws.addEventListener("close", gone);
    ws.addEventListener("error", gone);
  }

  /** @param {WebSocket} ws @param {RoomCore} core @param {string} ip */
  attachPhone(ws, core, ip) {
    const id = crypto.randomUUID(); // never taken from the client
    if (!core.phoneOpen(id, ip, (f) => this.send(ws, f))) { // room is full: the core already sent the reason
      try { ws.close(4002, "room is full"); } catch { /* gone */ }
      return;
    }
    this.phoneWs.set(id, ws);
    ws.addEventListener("message", (e) => {
      const frame = this.parse(e.data);
      if (frame) core.fromPhone(id, frame);
    });
    const gone = () => {
      if (this.phoneWs.get(id) !== ws) return;
      this.phoneWs.delete(id);
      core.phoneClose(id);
    };
    ws.addEventListener("close", gone);
    ws.addEventListener("error", gone);
  }

  async alarm() {
    await this.loaded;
    const now = Date.now();
    const act = alarmAction(this.core, this.tomb, now);
    switch (act.do) {
      case "expire":
        for (const p of this.phoneWs.values()) { try { p.close(1001, "room expired"); } catch { /* gone */ } }
        this.phoneWs.clear();
        this.core = null;
        await this.ctx.storage.deleteAll(); // nothing about the room outlives it (docs/28 §Safety) except a bare tombstone
        this.tomb = { expiredAt: now };
        await this.ctx.storage.put("tombstone", this.tomb);
        await this.ctx.storage.setAlarm(now + TOMBSTONE_MS);
        return;
      case "rearm":
        await this.persist(); // heartbeat: a live host's hostLeftAt stays fresh in storage
        await this.ctx.storage.setAlarm(now + ALARM_MS);
        return;
      case "wait":
        await this.ctx.storage.setAlarm(act.at);
        return;
      default: // purge: tombstone served its 24 h; nothing left and no alarm re-armed
        this.tomb = null;
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
    }
  }
}

/** Rate-limit state shared by every request: wrong-code guesses and room creation per address. */
export class GuardDO {
  constructor() {
    this.guesses = new GuessBucket();
    this.creates = new WindowCounter(CREATE_PER_HOUR, 3_600_000);
  }

  /** @param {Request} request */
  async fetch(request) {
    const url = new URL(request.url);
    const ip = url.searchParams.get("ip") || "unknown";
    // Per address (IPv4, or an IPv6 /64) only. `room` is set solely for a wrong host secret on an existing room.
    // There is no service-wide bucket: a few addresses must not be able to lock everyone out.
    const room = url.searchParams.get("room") || undefined;
    switch (url.pathname) {
      case "/guess-ok": return this.guesses.allowed(ip, room) ? json({ ok: true }) : json({ ok: false }, 429);
      case "/guess-fail": this.guesses.fail(ip, room); return json({ ok: true });
      case "/create": return this.creates.take(ipKey(ip)) ? json({ ok: true }) : json({ ok: false }, 429);
      default: return json({ error: "not found" }, 404);
    }
  }
}
