// Cloudflare adapter for the room registry (docs/28 §Room registry). Thin on purpose: routing, sockets and
// storage only; every rule lives in core.js. Nothing here hardcodes a hostname.
import {
  RoomCore, GuessBucket, WindowCounter, HomeLedger, makeCode, validCode, restoreCore, alarmAction, ipKey, utcDay,
  readFeedback, gameId, countGame, FEEDBACK_PER_HOUR, FEEDBACK_PER_DAY, KEEP_DAYS, MAX_FRAME, TOMBSTONE_MS, MAX_OPEN_ROOMS, REPORT_FRAMES, FLOOD_CODE, FLOOD_REASON,
} from "./core.js";
import { wantsHostPage } from "../../shared/frontpage.js";

const CREATE_PER_HOUR = 20; // rooms one address may register per hour
const HOST_PROTOCOL = "hearth-host";
const ALARM_MS = 5 * 60_000;
const ASK_MS = 1000; // how long a question to the guard may hold anything up
const REPORT_MS = 10_000; // a report is given up then: a guard that never answers must not keep a room awake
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

/** @param {Request} request @param {any} env @param {URL} url */
async function frontPage(request, env, url) {
  // "/host", not "/host.html": asset serving redirects the .html form
  const page = wantsHostPage(url, (name) => request.headers.get(name)) ? new Request(new URL("/host", url), request) : request;
  const res = await env.ASSETS.fetch(page);
  const headers = new Headers(res.headers);
  headers.set("vary", "Sec-CH-UA-Mobile, User-Agent"); // one address, two pages: no cache may mix them
  headers.set("cache-control", "no-cache");
  headers.set("content-security-policy", "frame-ancestors 'none'"); // not left to _headers: this answer is ours
  headers.set("x-frame-options", "DENY");
  return new Response(res.body, { status: res.status, headers });
}

/** A Durable Object call that Cloudflare refused, with why (docs/39 §4). @param {unknown} err */
function refused(err) {
  // Cloudflare's words for every used-up daily allowance: "Exceeded allowed … in Durable Objects free tier."
  const why = /Durable Objects free tier/i.test(String(/** @type {any} */ (err)?.message ?? err))
    ? { reason: "allowance", resetAt: (utcDay(Date.now()) + 1) * 86_400_000 }
    : { reason: "unavailable" };
  return json({ error: "the room service is not available", ...why }, 503);
}

export default {
  /** @param {Request} request @param {any} env */
  async fetch(request, env) {
    try { return await route(request, env); } catch (err) {
      if (!/^\/(api|ws)\//.test(new URL(request.url).pathname)) throw err;
      return refused(err);
    }
  },
};

/** @param {Request} request @param {any} env */
async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const ip = clientIp(request);

  if (path === "/") return frontPage(request, env, url);

  if (path === "/api/feedback" && request.method === "POST") return feedback(request, env, url, ip);
  if (path === "/api/numbers" && request.method === "GET") return numbers(request, env, ip);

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
}

const MAIL_BODY = 12_000; // bytes of a feedback request, far over what the form can send

/** A visitor's message, mailed to the owner and kept nowhere (docs/44). @param {Request} request @param {any} env @param {URL} url @param {string} ip */
async function feedback(request, env, url, ip) {
  const off = () => json({ error: "feedback is not available right now" }, 503);
  if (!env.EMAIL || !env.FEEDBACK_TO) return off(); // a copy of this site without the owner's address
  // another site's page must not send in its visitors' name
  if (request.headers.get("Origin") !== url.origin) return json({ error: "send it from our own page" }, 403);
  if (!(Number(request.headers.get("content-length")) <= MAIL_BODY)) return json({ error: "too long" }, 413);
  const raw = await request.text();
  /** @type {any} */ let body = null;
  try { body = raw.length <= MAIL_BODY ? JSON.parse(raw) : null; } catch { /* answered below */ }
  if (body?.site) return json({ ok: true }); // a field people never see: a robot filled it in, and need not know
  const msg = readFeedback(body);
  if (!msg) return json({ error: "write a few words first" }, 400);
  // asked directly, not through askGuard: without an answer nothing is mailed, or a flood would reach the inbox
  const may = await callDO(env.GUARD, "guard", "/feedback?ip=" + encodeURIComponent(ip), { method: "POST" });
  if (may.status === 429) return json({ error: "that was a lot of messages - try again later" }, 429);
  if (!may.ok) return off();
  try {
    await env.EMAIL.send({
      to: env.FEEDBACK_TO, from: "feedback@" + url.hostname, subject: "Back Alley Arcade feedback",
      text: `${msg.text}\n\n-- \n${msg.reply ? `Reply to (typed by the sender, not checked): ${msg.reply}` : "No reply address given."}`,
      ...(msg.reply && { replyTo: msg.reply }),
    });
  } catch (err) {
    console.error("feedback mail failed", /** @type {any} */ (err)?.code ?? err);
    return off();
  }
  return json({ ok: true });
}

/** @param {string} s */
const digest = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].join();

/** The owner's totals, for whoever has the key (docs/44). @param {Request} request @param {any} env @param {string} ip */
async function numbers(request, env, ip) {
  if (!env.STATS_KEY) return json({ error: "not found" }, 404);
  if (!(await guessAllowed(env, ip))) return json({ error: "too many attempts — try again in a minute" }, 429);
  const key = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (await digest(key) !== await digest(env.STATS_KEY)) { await guessFail(env, ip); return json({ error: "wrong key" }, 403); }
  const r = await callDO(env.GUARD, "guard", "/numbers");
  return json(await r.json(), r.status);
}

/** Ask the guard. A guard that fails or is slow says yes: it must never block play (docs/39).
 * @param {any} env @param {string} path @param {RequestInit} [init] @returns {Promise<boolean>} false only when it says no */
async function askGuard(env, path, init) {
  let timer;
  try {
    return await Promise.race([
      callDO(env.GUARD, "guard", path, init).then((r) => r.status !== 429),
      new Promise((res) => { timer = setTimeout(() => res(true), ASK_MS); }),
    ]);
  } catch { return true; } finally { clearTimeout(timer); }
}

/** May this address's home have one more room open, or this one again (docs/39 §2)? @param {any} env @param {string} ip @param {string} [code] */
const mayOpen = (env, ip, code) => askGuard(env, "/may-open?" + new URLSearchParams({ home: ipKey(ip), ...(code && { code }) }));
const openRooms = () => json({ error: `${MAX_OPEN_ROOMS} rooms are already open from this network - close one first`, reason: "open-rooms" }, 429);

/** @param {any} env @param {string} ip */
async function createRoom(env, ip) {
  if (!(await mayOpen(env, ip))) return openRooms();
  if (!(await askGuard(env, "/create?ip=" + encodeURIComponent(ip), { method: "POST" }))) return json({ error: "too many rooms — try again later" }, 429);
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
  // A host dial asks both questions at once, so that a hung guard costs it ASK_MS once.
  const hostRoom = role === "host" && validCode(code) ? code : undefined;
  const allowed = guessAllowed(env, ip, hostRoom), room = hostRoom ? mayOpen(env, ip, hostRoom) : true;
  if (!(await allowed)) return json({ error: "too many attempts — try again in a minute" }, 429);

  const miss = async () => { await guessFail(env, ip); return json({ error: "no such room" }, 404); };
  if (!validCode(code)) return miss();

  if (!(await room)) return openRooms();
  const headers = new Headers({ Upgrade: "websocket", "x-hearth-role": role, "x-hearth-ip": ip, "x-hearth-code": code });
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
function guessAllowed(env, ip, room) {
  return askGuard(env, "/guess-ok" + guardQuery(ip, room));
}
/** @param {any} env @param {string} ip @param {string} [room] */
async function guessFail(env, ip, room) {
  await askGuard(env, "/guess-fail" + guardQuery(ip, room), { method: "POST" });
}

/**
 * One room: sockets + a RoomCore. Persists { secret, createdAt, hostLeftAt, day, used } so a restart keeps the room,
 * its expiry clock and its allowance; after expiry only a { expiredAt } tombstone stays for 24 h (the Worker answers
 * 410, uncounted). The sockets hibernate (docs/39 §1): the object sleeps when quiet, and each socket's attachment
 * holds what rebuilds the core on waking. A pending timer keeps it awake: the only one bounds a report, and is cleared.
 */
export class RoomDO {
  /** @param {any} ctx @param {any} env */
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    /** @type {RoomCore | null} */ this.core = null;
    /** @type {{ expiredAt: number } | null} */ this.tomb = null;
    /** @type {{ id: string, n: number, home: string, code: string, ws: WebSocket } | null} n: the later host has the higher */ this.host = null;
    this.frames = 0; // received and not yet reported to the guard (docs/39 §3)
    /** @type {string | undefined} the last host's */ this.home = undefined;
    /** @type {Map<string, { ws: WebSocket, n: number }>} n: place in join order */ this.phoneWs = new Map();
    this.joins = 0; // the highest n given out
    this.loaded = ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get("room");
      if (saved) this.core = restoreCore(saved);
      else this.tomb = (await ctx.storage.get("tombstone")) ?? null;
      // the listing has no order: restore in join order, so a new host hears of the phones as they came
      const n = (/** @type {any} */ ws) => ws.deserializeAttachment()?.n ?? 0;
      for (const ws of [...ctx.getWebSockets()].sort((a, b) => n(a) - n(b))) this.adopt(ws);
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
      this.dropPhones(); // an expired room's, when the alarm has not run yet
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
    if (role === "host") this.attachHost(server, core, ipKey(request.headers.get("x-hearth-ip") || "unknown"), request.headers.get("x-hearth-code") || "");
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

  /** @param {any} ws @param {object} a what the socket needs to be rebuilt; never the secret */
  stash(ws, a) { try { ws.serializeAttachment(a); } catch { /* socket already gone */ } }

  /** A socket we are done with: whatever it still sends or reports is ignored, after a sleep too. @param {WebSocket} ws */
  retire(ws) { this.stash(ws, { role: "old" }); }

  stashHost() {
    if (!this.host || !this.core) return;
    const { id, n, home, code, ws } = this.host, { day, used, spentDay, told } = this.core;
    this.stash(ws, { role: "host", id, n, home, code, day, used, frames: this.frames, spentDay, told });
  }

  /**
   * Tell the guard about a host's room, in the background; its failing changes nothing. Its answer says whether the
   * home is over its day.
   * @param {"/host-open" | "/host-close" | "/beat"} path @param {{ home: string, code: string }} room @param {number} frames
   */
  report(path, { home, code }, frames) {
    const query = new URLSearchParams({ home, code, at: String(Date.now()), frames: String(frames) });
    this.ctx.waitUntil((async () => {
      // not AbortSignal.timeout: its timer stays pending after the answer, and the object cannot sleep until it fires
      const abort = new AbortController(), limit = setTimeout(() => abort.abort(), REPORT_MS);
      try {
        const r = await callDO(this.env.GUARD, "guard", path + "?" + query, { method: "POST", signal: abort.signal });
        if (!r.ok) throw new Error("guard " + r.status);
        const { ok, day } = /** @type {any} */ (await r.json());
        if (path === "/host-close" || !this.core || this.host?.home !== home) return;
        if (ok) this.core.spentDay = undefined;
        else this.core.markSpent(day);
        this.stashHost();
      } catch {
        if (path === "/host-close" || this.host?.home !== home) return;
        this.frames += frames; // for the next report
        this.stashHost();
      } finally { clearTimeout(limit); }
    })());
  }

  /** Tell the guard what the room plays; its failing changes nothing. @param {{ home: string, code: string }} room @param {{ id: string | null, started: boolean }} game */
  reportGame({ home, code }, { id, started }) {
    const query = new URLSearchParams({ home, code, id: id ?? "", ...(started && { started: "1" }) });
    this.ctx.waitUntil(callDO(this.env.GUARD, "guard", "/game?" + query, { method: "POST" }).then((r) => r.arrayBuffer()).catch(() => {}));
  }

  /** Report the frames counted so far; the room is still open. */
  beat() {
    if (!this.host) return;
    const frames = this.frames;
    this.frames = 0;
    this.stashHost();
    this.report("/beat", this.host, frames);
  }

  /** @param {string} id */
  stashPhone(id) {
    const s = this.phoneWs.get(id), p = this.core?.phones.get(id);
    if (s && p) this.stash(s.ws, { role: "phone", id, n: s.n, ip: p.ip, path: p.path, notifiedDay: p.notifiedDay, down: p.down });
  }

  /** Every phone's: a host coming or going changes what each has heard. */
  stashPhones() { for (const id of this.phoneWs.keys()) this.stashPhone(id); }

  /**
   * The attachment of a socket that is still the room's host or one of its phones, else null. A socket the core does
   * not know yet is restored first: after a sleep that is every socket, and one that is closing may only show up in
   * its own event. Sockets are matched by attachment id.
   * @param {any} ws
   */
  adopt(ws) {
    const a = ws.deserializeAttachment();
    if (!this.core || !a || a.role === "old") return null;
    if (a.role === "host") {
      if (this.host) {
        if (this.host.id === a.id) return a;
        // two sockets marked "host": the later one is it
        const later = a.n > this.host.n, stale = later ? this.host.ws : ws;
        const old = /** @type {any} */ (stale).deserializeAttachment(), home = later ? a.home : this.host.home;
        this.retire(stale);
        try { stale.close(4000, "replaced"); } catch { /* gone */ }
        if (old.home !== home) this.report("/host-close", old, old.frames);
        if (!later) return null;
      }
      this.host = { id: a.id, n: a.n, home: a.home, code: a.code, ws };
      this.core.day = a.day; // newer than the saved record
      this.core.used = a.used;
      this.core.spentDay = a.spentDay;
      this.core.told = a.told;
      this.frames = a.frames;
      this.home = a.home;
      this.core.hostRestore((f) => this.send(ws, f));
    } else if (!this.phoneWs.has(a.id)) {
      this.phoneWs.set(a.id, { ws, n: a.n });
      this.joins = Math.max(this.joins, a.n);
      this.core.phoneOpen(a.id, a.ip, (f) => this.send(ws, f), { path: a.path, notifiedDay: a.notifiedDay, down: a.down });
    }
    return a;
  }

  /** @param {WebSocket} ws @param {RoomCore} core @param {string} home @param {string} code */
  attachHost(ws, core, home, code) {
    this.ctx.acceptWebSocket(ws);
    const before = this.host?.n ?? 0;
    if (this.host) { // a restarted host app takes over; the old socket is stale
      if (this.host.home !== home) { this.report("/host-close", this.host, this.frames); this.frames = 0; }
      const old = this.host.ws; this.host = null;
      this.retire(old);
      core.hostClose(); // phones hear "host offline", then relay-hello from the new host: the old one's seats are gone
      this.send(old, { t: "error", reason: "replaced" }); // the close event can come seconds late in a busy room
      try { old.close(4000, "replaced"); } catch { /* gone */ }
    }
    if (this.home !== undefined && this.home !== home) core.spentDay = undefined; // it was the other home's
    this.home = home;
    // the clock, so that it also beats a host this object no longer lists
    this.host = { id: crypto.randomUUID(), n: Math.max(Date.now(), before + 1), home, code, ws };
    core.hostOpen((f) => this.send(ws, f));
    this.stashHost(); // after hostOpen: it may have said "spent"
    this.report("/host-open", this.host, 0);
    this.stashPhones();
    void this.persist(); // hostLeftAt = "now" while a host is here, so a restart doesn't read it as long gone
    void this.keepAlarm();
  }

  /** An alarm that was lost is set again: nothing else would, and a room without one never expires or reports. */
  async keepAlarm() {
    try {
      if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + ALARM_MS);
    } catch { /* tried again when a host next connects */ }
  }

  /** @param {WebSocket} ws @param {RoomCore} core @param {string} ip */
  attachPhone(ws, core, ip) {
    this.ctx.acceptWebSocket(ws);
    const id = crypto.randomUUID(); // never taken from the client
    if (!core.phoneOpen(id, ip, (f) => this.send(ws, f))) { // room is full: the core already sent the reason
      this.retire(ws);
      try { ws.close(4002, "room is full"); } catch { /* gone */ }
      return;
    }
    this.phoneWs.set(id, { ws, n: ++this.joins });
    this.stashPhone(id);
  }

  /** @param {WebSocket} ws @param {string | ArrayBuffer} data */
  async webSocketMessage(ws, data) {
    await this.loaded;
    const a = this.adopt(ws), core = this.core;
    if (!core) return;
    if (this.host) this.frames++; // billed whatever it holds, from a retired socket too; with no host it is nobody's
    if (a) {
      const frame = this.parse(data);
      if (a.role === "host") {
        const act = core.fromHost(frame);
        if (act?.flood) {
          this.retire(ws);
          try { ws.close(FLOOD_CODE, FLOOD_REASON); } catch { /* gone */ }
          return this.hostLeft();
        }
        if (act?.game && this.host) this.reportGame(this.host, act.game);
        if (act?.close) this.cutPhone(act.close, 4001, "removed");
        else if (typeof frame?.to === "string") this.stashPhone(frame.to);
      } else if (core.fromPhone(a.id, frame)?.flood) this.cutPhone(a.id, FLOOD_CODE, FLOOD_REASON);
      else this.stashPhone(a.id);
    }
    // every REPORT_FRAMES, not from then on: after a failed report the next try waits, instead of one per message
    if (this.frames && this.frames % REPORT_FRAMES === 0) this.beat();
    this.stashHost(); // the allowance counts both directions
  }

  /** Close a phone the room is done with. @param {string} id @param {number} code @param {string} reason */
  cutPhone(id, code, reason) {
    const ws = this.phoneWs.get(id)?.ws;
    if (ws) {
      this.retire(ws);
      try { ws.close(code, reason); } catch { /* gone */ }
    }
    this.phoneWs.delete(id);
    this.core?.phoneClose(id);
  }

  /** The host's socket is over: the phones hear it, and the room no longer counts as open. */
  async hostLeft() {
    if (!this.host || !this.core) return;
    this.report("/host-close", this.host, this.frames);
    this.frames = 0;
    this.host = null;
    this.core.hostClose();
    this.stashPhones();
    await this.persist(); // hostLeftAt must survive eviction (docs/28 §Safety: rooms expire 30 min after the host leaves)
  }

  /** @param {WebSocket} ws */
  async webSocketClose(ws) {
    await this.gone(ws);
    try { ws.close(1000); } catch { /* gone */ } // answer it, or the other end waits until the room sleeps
  }

  /** @param {WebSocket} ws */
  async webSocketError(ws) { await this.gone(ws); }

  /** @param {WebSocket} ws */
  async gone(ws) {
    await this.loaded;
    const a = this.adopt(ws);
    if (!a || !this.core) return; // already replaced, removed or handled
    this.retire(ws);
    if (a.role === "host") await this.hostLeft();
    else {
      this.phoneWs.delete(a.id);
      this.core.phoneClose(a.id);
    }
  }

  /** Close every phone of a room that is over. */
  dropPhones() {
    for (const { ws } of this.phoneWs.values()) {
      this.retire(ws);
      try { ws.close(1001, "room expired"); } catch { /* gone */ }
    }
    this.phoneWs.clear();
  }

  async alarm() {
    await this.loaded;
    const now = Date.now();
    const act = alarmAction(this.core, this.tomb, now);
    switch (act.do) {
      case "expire":
        this.dropPhones();
        this.core = null;
        await this.ctx.storage.deleteAll(); // nothing about the room outlives it (docs/28 §Safety) except a bare tombstone
        this.tomb = { expiredAt: now };
        await this.ctx.storage.put("tombstone", this.tomb);
        await this.ctx.storage.setAlarm(now + TOMBSTONE_MS);
        return;
      case "rearm":
        await this.persist(); // heartbeat: a live host's hostLeftAt stays fresh in storage
        this.beat(); // and its room stays on the guard's list
        // a send is how a dead host connection is found out and closed; until then it would keep the room's place
        if (this.host) this.send(this.host.ws, { t: "beat" });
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

/**
 * Rate-limit state shared by every request: wrong-code guesses and room creation per address (in memory), and each
 * home's open rooms and frames today (saved, docs/39: this object leaves memory when nobody plays). A home is stored
 * under a salted hash, never its address.
 */
export class GuardDO {
  /** @param {any} ctx @param {any} env */
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.guesses = new GuessBucket();
    this.creates = new WindowCounter(CREATE_PER_HOUR, 3_600_000);
    this.mails = new WindowCounter(FEEDBACK_PER_HOUR, 3_600_000);
    /** @type {Promise<string> | null} */ this.salt = null;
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
      case "/create":
        if (!this.creates.take(ipKey(ip))) return json({ ok: false }, 429);
        await this.count((d) => { d.rooms = (d.rooms ?? 0) + 1; }).catch(() => {}); // the room matters, its number does not
        return json({ ok: true });
      case "/feedback": return this.feedback(ip);
      case "/game": return this.game(url.searchParams);
      case "/numbers": return json(await this.numbers());
      case "/may-open": case "/host-open": case "/host-close": case "/beat": return this.home(url.pathname, url.searchParams);
      default: return json({ error: "not found" }, 404);
    }
  }

  /** @param {string} home @returns {Promise<string>} its storage key */
  async homeKey(home) {
    this.salt ??= (async () => {
      let salt = await this.ctx.storage.get("salt");
      if (!salt) await this.ctx.storage.put("salt", (salt = randomHex(32)));
      return salt;
    })().catch((e) => { this.salt = null; throw e; }); // try again next time
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode((await this.salt) + home));
    return "home:" + [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  /** @param {string} path @param {URLSearchParams} q */
  async home(path, q) {
    const key = await this.homeKey(q.get("home") || "unknown");
    const ledger = new HomeLedger((await this.ctx.storage.get(key)) ?? {});
    const code = q.get("code") || "", at = Number(q.get("at"));
    if (path === "/may-open") return ledger.mayOpen(code) ? json({ ok: true }) : json({ ok: false }, 429);
    if (path === "/host-open") ledger.open(code, at);
    const { ok } = ledger.beat(code, Number(q.get("frames")) || 0), day = ledger.day; // the day it was counted on
    if (path === "/host-close") ledger.close(code, at);
    await this.save(key, ledger);
    return json({ ok, day });
  }

  /** Change today's totals (docs/44). @param {(d: import("./core.js").DayTotals) => void} change */
  async count(change) {
    const key = "day:" + utcDay(Date.now());
    const d = (await this.ctx.storage.get(key)) ?? {};
    change(d);
    await this.ctx.storage.put(key, d);
    if (!(await this.ctx.storage.getAlarm())) await this.sweepTonight();
  }

  /** May this address send the owner a message? The day's limit is saved: this object forgets the rest when it sleeps. @param {string} ip */
  async feedback(ip) {
    const today = /** @type {any} */ (await this.ctx.storage.get("day:" + utcDay(Date.now())));
    if ((today?.feedback ?? 0) >= FEEDBACK_PER_DAY || !this.mails.take(ipKey(ip))) return json({ ok: false }, 429);
    await this.count((d) => { d.feedback = (d.feedback ?? 0) + 1; });
    return json({ ok: true });
  }

  /** @param {URLSearchParams} q */
  async game(q) {
    const id = gameId(q.get("id") || null) ?? null;
    if (id && q.get("started")) await this.count((d) => countGame(d, id));
    const key = await this.homeKey(q.get("home") || "unknown"), saved = await this.ctx.storage.get(key);
    if (!saved) return json({ ok: true });
    const ledger = new HomeLedger(saved);
    ledger.play(q.get("code") || "", id);
    await this.save(key, ledger);
    return json({ ok: true });
  }

  /** Totals only: no codes, homes or addresses leave here. */
  async numbers() {
    let rooms = 0;
    /** @type {Record<string, number>} */ const playing = {};
    for (const state of (await this.ctx.storage.list({ prefix: "home:" })).values()) {
      for (const r of Object.values(new HomeLedger(state).state().rooms)) {
        rooms++;
        if (r.game) playing[r.game] = (playing[r.game] ?? 0) + 1;
      }
    }
    const days = [...await this.ctx.storage.list({ prefix: "day:" })].map(([k, d]) => ({ day: Number(k.slice(4)), ...d }));
    return { at: Date.now(), now: { rooms, playing }, days: days.sort((a, b) => b.day - a.day) };
  }

  /** @param {string} key @param {HomeLedger} ledger */
  async save(key, ledger) {
    if (ledger.idle()) return void (await this.ctx.storage.delete(key));
    await this.ctx.storage.put(key, ledger.state());
    if (!(await this.ctx.storage.getAlarm())) await this.sweepTonight();
  }

  /** At the next UTC midnight, when the day's counts are over. */
  async sweepTonight() { await this.ctx.storage.setAlarm((utcDay(Date.now()) + 1) * 86_400_000); }

  async alarm() {
    let left = 0;
    for (const [key, state] of await this.ctx.storage.list({ prefix: "home:" })) {
      if (new HomeLedger(state).idle()) await this.ctx.storage.delete(key);
      else left++;
    }
    const today = utcDay(Date.now());
    let days = 0;
    for (const key of (await this.ctx.storage.list({ prefix: "day:" })).keys()) {
      if (today - Number(key.slice(4)) >= KEEP_DAYS) await this.ctx.storage.delete(key);
      else days++;
    }
    if (left || days) await this.sweepTonight();
  }
}
