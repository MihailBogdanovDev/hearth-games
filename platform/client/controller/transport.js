// @ts-check
// The controller's connection to the host, behind one io-like object (docs/28 §Transport seam).
//   LAN    page served by the host (`/controller/…`): Socket.IO exactly as before, kind "lan".
//   hosted page served by the relay (`/<CODE>`): a WebSocket to the room registry's relay, kind "relayed";
//          platform messages travel as {t:"relay", frame:{ev,data,ack?}} (docs/28 §Joining).
// The WebRTC "direct" path lives in this module too (docs/28 §Joining, R7): after the page JOINs over the relay,
// an RTCPeerConnection + data channel "hearth" is negotiated through {t:"sig"} frames; if it opens within 5 s the
// platform frames switch to it and "connect" fires again (the page re-JOINs with its token, which rebinds the seat).
// The relay WebSocket stays open for signalling and as the fallback.
// Factory takes injected WebSocket/location/io/RTCPeerConnection so node tests can drive it without a browser.

/** The room-code alphabet (relay/src/core.js, platform/server/rooms.js): no 0/O/1/I. */
const CODE_RE = /^[A-HJ-NP-Z2-9]{4,6}$/;
const BACKOFF_MIN = 500, BACKOFF_MAX = 5000;
const UNREACHABLE_AFTER = 6; // consecutive failed dials before the page is told
const DIRECT_WAIT = 5000, DIRECT_RETRY = 30000, DIRECT_TRIES = 5; // docs/28 R7
const ICE_SERVERS = [{ urls: "stun:stun.cloudflare.com:3478" }];

/** @param {string} pathname @returns {string | null} the room code in `/ABCD`, else null */
export function codeFromPath(pathname) {
  const seg = String(pathname || "").split("/")[1] || "";
  const c = seg.toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

/** @param {{ pathname?: string }} loc LAN pages live under /controller */
export const isLanPage = (loc) => /^\/controller(\/|$)/.test(loc.pathname || "");

/**
 * @typedef {object} Transport
 * @property {(ev: string, fn: (...args: any[]) => void) => void} on
 * @property {(ev: string, data?: unknown) => void} emit
 * @property {(ms: number) => { emit: (ev: string, data?: any, cb?: () => void) => void }} timeout
 * @property {string | undefined} id
 * @property {boolean} connected
 * @property {"lan" | "relayed" | "direct"} kind
 * @property {string | null} code hosted: the room code in use
 * @property {(code: string) => boolean} setCode hosted without a path code: dial this room (false if not a code)
 * @property {() => void} close
 */

/**
 * @param {{ location?: { protocol: string, host: string, pathname: string }, WebSocketImpl?: any, io?: any,
 *   RTCPeerConnectionImpl?: any, fetchFn?: typeof fetch, setTimeoutFn?: typeof setTimeout, clearTimeoutFn?: typeof clearTimeout }} [opts]
 * @returns {Transport}
 */
export function createTransport(opts = {}) {
  const location = opts.location || globalThis.location;
  if (isLanPage(location)) return lanTransport(opts.io || /** @type {any} */ (globalThis).io);
  return relayTransport({
    location,
    WebSocketImpl: opts.WebSocketImpl || globalThis.WebSocket,
    RTC: opts.RTCPeerConnectionImpl || /** @type {any} */ (globalThis).RTCPeerConnection || null,
    setT: opts.setTimeoutFn || setTimeout,
    clearT: opts.clearTimeoutFn || clearTimeout,
    fetchFn: opts.fetchFn || (globalThis.document && globalThis.fetch ? globalThis.fetch.bind(globalThis) : null),
  });
}

/** Browser entry: like createTransport, but loads Socket.IO's client only on a LAN page (the relay has none).
 * @param {Parameters<typeof createTransport>[0]} [opts] @returns {Promise<Transport>} */
export async function connect(opts = {}) {
  const location = opts.location || globalThis.location;
  if (isLanPage(location) && !opts.io && !(/** @type {any} */ (globalThis).io)) {
    await new Promise((res, rej) => {
      const doc = globalThis.document;
      const s = doc.createElement("script");
      s.src = "/socket.io/socket.io.js";
      s.onload = () => res(undefined);
      s.onerror = () => rej(new Error("could not load the Socket.IO client"));
      doc.head.append(s);
    });
  }
  return createTransport(opts);
}

/** @param {any} io @returns {Transport} */
function lanTransport(io) {
  // through a free ngrok tunnel (npm run share), its browser-warning page must not swallow the socket's
  // own requests; the header is harmless everywhere else
  const s = io({ extraHeaders: { "ngrok-skip-browser-warning": "1" } });
  return {
    kind: "lan",
    code: null,
    on: (ev, fn) => { s.on(ev, fn); },
    emit: (ev, data) => { s.emit(ev, data); },
    timeout: (ms) => ({ emit: (ev, data, cb) => { if (typeof data === "function") s.timeout(ms).emit(ev, data); else s.timeout(ms).emit(ev, data, cb); } }),
    get id() { return s.id; },
    get connected() { return !!s.connected; },
    setCode: () => false,
    close: () => { s.disconnect(); },
  };
}

/** @param {{ location: { protocol: string, host: string, pathname: string }, WebSocketImpl: any, RTC: any, setT: typeof setTimeout, clearT: typeof clearTimeout, fetchFn?: any }} o @returns {Transport} */
function relayTransport({ location, WebSocketImpl, RTC, setT, clearT, fetchFn = null }) {
  /** @type {Map<string, Array<(...args: any[]) => void>>} */ const handlers = new Map();
  /** @type {Map<number, () => void>} */ const acks = new Map();
  /** @type {any} */ let ws = null;
  /** @type {ReturnType<typeof setTimeout> | null} */ let retry = null;
  let code = codeFromPath(location.pathname);
  let delay = BACKOFF_MIN, nextAck = 1, fails = 0, everOpened = false, stopped = false, told = false, hostDown = false;
  let wsUp = false; // the relay WebSocket is open (T.connected also counts a live direct channel)
  /** @typedef {{ pc: any, ch: any, open: boolean, remote: boolean, pending: unknown[], timer: ReturnType<typeof setTimeout> | null }} Peer */
  let peer = /** @type {Peer | null} */ (null);
  /** @type {ReturnType<typeof setTimeout> | null} */ let directRetry = null;
  let tries = 0;

  /** @param {string} ev @param {...any} args */
  const fire = (ev, ...args) => { for (const fn of handlers.get(ev) || []) fn(...args); };
  /** @param {string} reason */
  const joinErr = (reason) => fire("join-err", { reason });

  // The seam for the direct path: everything the page emits goes out through sendFrame, everything the host
  // says comes in through deliver.
  /** @param {{ ev: string, data?: unknown, ack?: number }} frame */
  const sendFrame = (frame) => {
    if (peer?.open) { try { peer.ch.send(JSON.stringify(frame)); return; } catch { /* channel dying: fall through to the relay */ } }
    if (wsUp && ws) ws.send(JSON.stringify({ t: "relay", frame }));
  };
  /** @param {unknown} data */
  const sendSig = (data) => { if (wsUp && ws) ws.send(JSON.stringify({ t: "sig", data })); };

  // ---- the direct path (docs/28 R7) ----
  function dropPeer() {
    const p = peer;
    peer = null;
    if (!p) return;
    if (p.timer) clearT(p.timer);
    for (const k of ["onicecandidate", "onconnectionstatechange", "oniceconnectionstatechange"]) { try { p.pc[k] = null; } catch { /* gone */ } }
    for (const k of ["onopen", "onmessage", "onclose", "onerror"]) { try { p.ch[k] = null; } catch { /* gone */ } }
    try { p.ch.close(); } catch { /* gone */ }
    try { p.pc.close(); } catch { /* gone */ }
  }
  function scheduleDirect() {
    if (stopped || directRetry || tries >= DIRECT_TRIES) return;
    directRetry = setT(() => { directRetry = null; startDirect(); }, DIRECT_RETRY);
  }
  /** The channel is gone or never came: back on the relay at once; the page re-JOINs over it. */
  function toRelay() {
    const was = T.kind === "direct";
    dropPeer();
    T.kind = "relayed";
    if (was && T.connected) fire("connect");
    scheduleDirect();
  }
  function startDirect() {
    if (!RTC || stopped || peer || T.kind === "direct" || !wsUp || !ws || tries >= DIRECT_TRIES) return;
    tries++;
    /** @type {any} */ let pc;
    try { pc = new RTC({ iceServers: ICE_SERVERS }); } catch { return; }
    const ch = pc.createDataChannel("hearth", { ordered: true });
    /** @type {Peer} */
    const me = { pc, ch, open: false, remote: false, pending: [], timer: null };
    peer = me;
    me.timer = setT(() => { me.timer = null; if (peer === me && !me.open) toRelay(); }, DIRECT_WAIT);
    pc.onicecandidate = (/** @type {{ candidate?: any }} */ e) => { if (peer === me && e.candidate) sendSig({ cand: typeof e.candidate.toJSON === "function" ? e.candidate.toJSON() : e.candidate }); };
    const state = () => { if (peer === me && (pc.connectionState === "failed" || pc.connectionState === "closed")) toRelay(); };
    pc.onconnectionstatechange = state;
    ch.onopen = () => {
      if (peer !== me) return;
      me.open = true;
      if (me.timer) { clearT(me.timer); me.timer = null; }
      T.kind = "direct";
      fire("connect"); // re-JOIN with the token over the channel: the seat rebinds to the direct conn
    };
    ch.onmessage = (/** @type {{ data: unknown }} */ e) => {
      if (peer !== me || typeof e.data !== "string") return;
      try { deliver(JSON.parse(e.data)); } catch { /* not ours */ }
    };
    ch.onclose = () => { if (peer === me) toRelay(); };
    (async () => {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (peer === me) sendSig({ sdp: { type: offer.type, sdp: offer.sdp } });
    })().catch(() => { if (peer === me) toRelay(); });
  }
  /** @param {any} data an answer or ICE candidate from the host screen, relayed as {t:"sig"} */
  async function onSig(data) {
    const me = peer;
    if (!me || !data || typeof data !== "object") return;
    try {
      if (data.sdp && !me.remote) {
        await me.pc.setRemoteDescription(data.sdp);
        me.remote = true;
        for (const c of me.pending.splice(0)) await me.pc.addIceCandidate(c);
      } else if (data.cand) {
        if (me.remote) await me.pc.addIceCandidate(data.cand); else me.pending.push(data.cand);
      }
    } catch { /* a bad candidate or answer: the 5 s timer decides */ }
  }
  /** @param {{ ev?: unknown, data?: unknown, id?: unknown }} frame */
  const deliver = (frame) => {
    if (!frame || typeof frame.ev !== "string") return;
    if (frame.ev === "relay-hello") { // the host app is back after "host offline": re-JOIN with our token
      if (hostDown) { hostDown = false; fire("connect"); }
      return;
    }
    if (frame.ev === "ack") {
      const id = typeof frame.id === "number" ? frame.id : -1;
      const cb = acks.get(id);
      if (cb) { acks.delete(id); cb(); }
      return;
    }
    fire(frame.ev, frame.data);
  };

  function dial() {
    if (!code || ws || stopped) return;
    const proto = location.protocol === "http:" ? "ws:" : "wss:";
    const sock = new WebSocketImpl(`${proto}//${location.host}/ws/${code}?role=phone`);
    ws = sock;
    let opened = false;
    sock.addEventListener("open", () => {
      if (ws !== sock) return;
      opened = everOpened = true; fails = 0; told = false; delay = BACKOFF_MIN;
      wsUp = true;
      if (T.kind !== "direct") fire("connect"); // the page re-sends JOIN with its token: that is how a (re)connect resumes the seat
    });
    sock.addEventListener("message", (/** @type {{ data: unknown }} */ e) => {
      if (ws !== sock || typeof e.data !== "string") return;
      /** @type {any} */ let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (!m || typeof m !== "object") return;
      if (m.t === "relay") deliver(m.frame);
      else if (m.t === "sig") void onSig(m.data);
      else if (m.t === "error") {
        if (m.reason === "removed" || m.status === 410) stopped = true; // kicked, or the room ended: don't walk back in
        hostDown = m.reason === "host offline";
        joinErr(String(m.reason || "could not join"));
      }
    });
    sock.addEventListener("close", () => {
      if (ws !== sock) return;
      ws = null;
      const was = T.connected;
      wsUp = false;
      acks.clear();
      if (was && !T.connected) fire("disconnect"); // a live direct channel keeps the game going without the relay
      if (stopped) return;
      if (!opened) {
        fails++;
        // a code the relay doesn't know: say so once, don't keep guessing it (the relay counts wrong codes)
        if (!everOpened) {
          stopped = true;
          const notFound = "No room with that code - check the code on the big screen";
          if (!fetchFn) return joinErr(notFound);
          // a refused upgrade shows no status: ask once whether the room ended (the relay answers 410 Gone for a room that expired in the last 24 h)
          const sameCode = code;
          Promise.resolve().then(() => fetchFn(`${location.protocol}//${location.host}/api/rooms/${sameCode}`)).then((/** @type {any} */ res) => res.status)
            .catch(() => 0).then((/** @type {number} */ s) => { if (code === sameCode) joinErr(s === 410 ? "This room has ended - ask the host for a new code" : notFound); });
          return;
        }
        if (fails === UNREACHABLE_AFTER && !told) { told = true; joinErr("Can't reach the room - is the host still online?"); }
      }
      retry = setT(() => { retry = null; dial(); }, delay);
      delay = Math.min(BACKOFF_MAX, delay * 2);
    });
  }

  /** @type {Transport} */
  const T = {
    kind: "relayed",
    get connected() { return wsUp || !!peer?.open; },
    id: undefined,
    get code() { return code; },
    on(ev, fn) { const l = handlers.get(ev); if (l) l.push(fn); else handlers.set(ev, [fn]); },
    emit(ev, data) {
      sendFrame({ ev, data });
      if (ev === "join" && tries === 0) startDirect(); // the page has joined over the relay: now try to go direct
    },
    timeout(ms) {
      return {
        emit(ev, data, cb) {
          if (typeof data === "function") { cb = data; data = undefined; }
          if (typeof cb !== "function") return sendFrame({ ev, data });
          const id = nextAck++;
          acks.set(id, cb);
          setT(() => acks.delete(id), ms); // late or lost: drop, the caller just never hears back
          sendFrame({ ev, data, ack: id });
        },
      };
    },
    setCode(c) {
      const next = String(c || "").trim().toUpperCase();
      if (!CODE_RE.test(next)) return false;
      if (next === code && ws) return true;
      code = next; stopped = false; everOpened = false; fails = 0; delay = BACKOFF_MIN;
      if (retry) { clearT(retry); retry = null; }
      dropPeer(); T.kind = "relayed"; tries = 0;
      if (directRetry) { clearT(directRetry); directRetry = null; }
      if (ws) { const old = ws; ws = null; wsUp = false; try { old.close(); } catch { /* gone */ } }
      dial();
      return true;
    },
    close() {
      stopped = true;
      if (retry) { clearT(retry); retry = null; }
      if (directRetry) { clearT(directRetry); directRetry = null; }
      dropPeer();
      if (ws) { const old = ws; ws = null; wsUp = false; try { old.close(); } catch { /* gone */ } }
    },
  };
  dial();
  return T;
}
