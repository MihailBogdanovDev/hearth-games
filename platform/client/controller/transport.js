// @ts-check
// The controller's connection to the host, behind one io-like object (docs/28 §Transport seam).
//   LAN    page served by the host (`/controller/…`): Socket.IO exactly as before, kind "lan".
//   hosted page served by the relay (`/<CODE>`): a WebSocket to the room registry's relay, kind "relayed";
//          platform messages travel as {t:"relay", frame:{ev,data,ack?}} (docs/28 §Joining).
// The WebRTC "direct" path lives in this module too (docs/28 §Joining, R7): after the page JOINs over the relay,
// an RTCPeerConnection + data channel "hearth" is negotiated through {t:"sig"} frames; if it opens within 5 s the
// platform frames switch to it and "connect" fires again (the page re-JOINs with its token, which rebinds the seat).
// The relay WebSocket stays open for signalling and as the fallback. A dropped channel, or the host page coming
// back (relay-hello), starts the next try at once (docs/38).
// Watch mode ({watch:true, code}): the WebSocket only signals; "connect" fires when the channel opens and every frame
// goes over it (no relay fallback). Failed tries fire "direct-wait" and retry; WATCH_TRIES in a row give "join-err".
// The relay's limits (docs/39): cut off for "too many messages", the phone dials once more after FLOOD_WAIT; a second
// time within FLOOD_WINDOW it says why and stops. An open channel is left alone. Told that the room's allowance is used
// up, it sends only signalling over this socket until the relay's reset (`left` seconds on; an old relay: until the UTC
// day changes), and that is the reason it keeps showing. Then "connect" fires once, so that the page joins again.
// While the host is gone only signalling and "join" go over the relay.
// Factory takes injected WebSocket/location/io/RTCPeerConnection so node tests can drive it without a browser.

import { allowanceMessage, quietFor } from "../../../shared/protocol.js"; // resolves to /shared/ in a browser too

/** The room-code alphabet (relay/src/core.js, platform/server/rooms.js): no 0/O/1/I. */
const CODE_RE = /^[A-HJ-NP-Z2-9]{4,6}$/;
const BACKOFF_MIN = 500, BACKOFF_MAX = 5000;
const UNREACHABLE_AFTER = 6; // consecutive failed dials before the page is told
const FLOOD_CODE = 4029, FLOOD_WAIT = 5000, FLOOD_WINDOW = 600_000;
const FLOODED = "Too many messages from this phone - check your connection, then join again";
// relay/src/core.js BUDGET_REASON, which a page cannot import
const BUDGET_REASON = "This room has used its online relay allowance for today — join from the same Wi-Fi as the host";
// after the mute: the host was told at another moment, and must be sending again before we join
const REJOIN_SLACK = 2000;
const UNREACHABLE = "Can't reach the room - is the host still online?";
const DIRECT_WAIT = 5000, DIRECT_RETRY = 30000, DIRECT_TRIES = 5; // docs/28 R7
// watch mode (docs/35 §2): a remote viewer streams 30 Hz state, so it never rides the billed relay
export const WATCH_RETRY = 3000, WATCH_TRIES = 20;
export const WATCH_RETRYING = "Can't connect directly to the host's computer yet. Watching needs a direct connection. Retrying…";
export const ROOM_ENDED = "This room has ended. Scan the new code on the big screen.";
export const WATCH_GAVE_UP = "Couldn't connect directly to the host's computer. Watching needs a direct connection, and this network seems to block it. Reload to try again.";
const ICE_SERVERS = [{ urls: "stun:stun.cloudflare.com:3478" }];

/** @param {unknown} c a typed or given room code, trimmed and uppercased (not yet validated) */
const normCode = (c) => String(c || "").trim().toUpperCase();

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
 * @property {() => void} rejoin after a removal or close(): a fresh line to the same room, then "connect" (socket.io never does it by itself)
 */

/**
 * @param {{ location?: { protocol: string, host: string, pathname: string }, WebSocketImpl?: any, io?: any,
 *   RTCPeerConnectionImpl?: any, watch?: boolean, code?: string, fetchFn?: typeof fetch, setTimeoutFn?: typeof setTimeout, clearTimeoutFn?: typeof clearTimeout, nowFn?: () => number }} [opts]
 * @returns {Transport}
 */
export function createTransport(opts = {}) {
  const location = opts.location || globalThis.location;
  if (!opts.watch && isLanPage(location)) return lanTransport(opts.io || /** @type {any} */ (globalThis).io);
  return relayTransport({
    location,
    WebSocketImpl: opts.WebSocketImpl || globalThis.WebSocket,
    RTC: opts.RTCPeerConnectionImpl || /** @type {any} */ (globalThis).RTCPeerConnection || null,
    setT: opts.setTimeoutFn || setTimeout,
    clearT: opts.clearTimeoutFn || clearTimeout,
    now: opts.nowFn || (() => performance.now()),
    watch: !!opts.watch,
    code: opts.code,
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
    rejoin: () => { if (s.connected) s.disconnect(); s.connect(); },
  };
}

/** @param {{ location: { protocol: string, host: string, pathname: string }, WebSocketImpl: any, RTC: any, setT: typeof setTimeout, clearT: typeof clearTimeout, now: () => number, fetchFn?: any, watch?: boolean, code?: string }} o @returns {Transport} */
function relayTransport({ location, WebSocketImpl, RTC, setT, clearT, now, fetchFn = null, watch = false, code: given }) {
  /** @type {Map<string, Array<(...args: any[]) => void>>} */ const handlers = new Map();
  /** @type {Map<number, () => void>} */ const acks = new Map();
  /** @type {any} */ let ws = null;
  /** @type {ReturnType<typeof setTimeout> | null} */ let retry = null;
  // a watch page lives at /watch, which matches CODE_RE: its code only ever comes from the caller
  let code = watch ? (CODE_RE.test(normCode(given)) ? normCode(given) : null) : codeFromPath(location.pathname);
  let delay = BACKOFF_MIN, nextAck = 1, fails = 0, everOpened = false, stopped = false, told = false, hostDown = false;
  let joinSent = false; // phone mode: nothing to take direct until the page has joined
  let wsUp = false; // the relay WebSocket is open (T.connected also counts a live direct channel)
  let floodedAt = -Infinity, cutOff = false; // cutOff: flooded twice, waiting for a join by hand
  /** @type {{ sock: unknown, quiet: ReturnType<typeof quietFor> } | null} where the allowance was last said to be used up */ let spent = null;
  /** @type {ReturnType<typeof setTimeout> | null} */ let unmute = null;
  const usedUp = () => !!spent?.quiet.on();
  const muted = () => spent?.sock === ws && usedUp(); // the relay would drop what this socket sends
  /** @typedef {{ pc: any, ch: any, open: boolean, remote: boolean, pending: unknown[], timer: ReturnType<typeof setTimeout> | null }} Peer */
  let peer = /** @type {Peer | null} */ (null);
  /** @type {ReturnType<typeof setTimeout> | null} */ let directRetry = null;
  let tries = 0, wfails = 0; // wfails: consecutive failed watch tries

  /** @param {string} ev @param {...any} args */
  const fire = (ev, ...args) => { for (const fn of handlers.get(ev) || []) fn(...args); };
  /** @param {string} reason */
  const joinErr = (reason) => fire("join-err", { reason });
  /** A refused upgrade shows no status, so ask: 410 is a room that expired in the last 24 h, 503 a room service that
   * cannot answer. @param {string} c @returns {Promise<{ status: number, usedUp?: string }>} status 0: no answer */
  const roomStatus = (c) => Promise.resolve().then(() => /** @type {any} */ (fetchFn)(`${location.protocol}//${location.host}/api/rooms/${c}`))
    .then(async (/** @type {any} */ res) => {
      const body = res.status === 503 ? await res.json().catch(() => null) : null;
      return { status: res.status, usedUp: body?.reason === "allowance" ? allowanceMessage(body.resetAt) : undefined };
    }).catch(() => ({ status: 0 }));

  // The seam for the direct path: everything the page emits goes out through sendFrame, everything the host
  // says comes in through deliver.
  /** @param {{ ev: string, data?: unknown, ack?: number }} frame */
  const sendFrame = (frame) => {
    if (peer?.open) { try { peer.ch.send(JSON.stringify(frame)); return; } catch { /* channel dying: fall through to the relay */ } }
    if (watch) return; // a viewer never uses the relay for platform frames
    if (wsUp && ws && !muted() && (!hostDown || frame.ev === "join")) ws.send(JSON.stringify({ t: "relay", frame }));
  };
  /** @param {unknown} data */
  const sendSig = (data) => { if (wsUp && ws) ws.send(JSON.stringify({ t: "sig", data })); };

  function unspend() {
    if (unmute) clearT(unmute);
    unmute = null; spent = null;
  }
  /** @param {unknown} sock @param {unknown} left */
  function spend(sock, left) {
    unspend();
    const quiet = quietFor(left, now);
    spent = { sock, quiet };
    if (watch || quiet.ms === null) return;
    // a phone without a seat has no other way back in: its JOIN was dropped
    unmute = setT(() => {
      unmute = null;
      if (spent?.sock !== ws) return; // a newer socket has said "connect" itself
      spent = null;
      if (wsUp && !hostDown && !peer?.open) fire("connect"); // gone host: its relay-hello does this
    }, quiet.ms + REJOIN_SLACK);
  }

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
  /** "connect", so the page re-JOINs. It clears what the page shows, so say again why a muted phone cannot. */
  function reconnect() {
    fire("connect");
    if (muted() && !peer?.open) joinErr(BUDGET_REASON);
  }
  /** The channel is gone or never came: back on the relay at once; the page re-JOINs over it. */
  function toRelay() {
    const was = T.kind === "direct";
    dropPeer();
    T.kind = "relayed";
    if (watch) {
      if (stopped) { // a viewer cut off twice has just lost its stream
        if (was && cutOff) { fire("disconnect"); sayFlooded(); }
        return;
      }
      if (was) fire("disconnect");
      if (hostDown) return; // host offline: no tries until its relay-hello
      fire("direct-wait");
      // a dropped open channel is not a failed try: the next failed try is #1
      if (!was && ++wfails >= WATCH_TRIES) { // give up: stop the transport for good, free the relay slot
        stopped = true;
        if (retry) { clearT(retry); retry = null; }
        if (directRetry) { clearT(directRetry); directRetry = null; }
        if (ws) { const old = ws; ws = null; wsUp = false; try { old.close(); } catch { /* gone */ } }
        return joinErr(WATCH_GAVE_UP);
      }
      if (!directRetry) directRetry = setT(() => { directRetry = null; startDirect(); }, WATCH_RETRY);
      return;
    }
    if (was && T.connected) reconnect(); // the re-JOIN goes out before any new offer
    else if (was) { fire("disconnect"); if (cutOff) sayFlooded(); }
    if (hostDown) return; // host offline: no tries until its relay-hello
    if (was) startDirect(); // an open channel dropped: back at once (still one of DIRECT_TRIES)
    if (!peer) scheduleDirect();
  }
  function startDirect() {
    if (!RTC || stopped || peer || T.kind === "direct" || !wsUp || !ws) return;
    if (hostDown || (!watch && (!joinSent || tries >= DIRECT_TRIES))) return;
    if (directRetry) { clearT(directRetry); directRetry = null; }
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
      me.open = true; wfails = 0;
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
      if (hostDown) {
        hostDown = false; wfails = 0;
        if (!peer?.open) { // what is left was meant for the old host page
          dropPeer(); T.kind = "relayed";
          if (directRetry) { clearT(directRetry); directRetry = null; }
        }
        if (!watch) { tries = 0; reconnect(); } // the re-JOIN goes out before the new offer
        startDirect(); // a no-op with an open channel, or if the re-JOIN already started one
      }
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

  /** `again`: nothing carries the game, so the page offers to join again. */
  const sayFlooded = () => fire("join-err", { reason: usedUp() ? BUDGET_REASON : FLOODED, again: !T.connected });

  /** The relay is cutting this phone off: close at once (its close event can come many seconds late). */
  function flooded() {
    const old = ws;
    if (!old) return;
    const was = T.connected;
    ws = null; wsUp = false; acks.clear();
    try { old.close(); } catch { /* gone */ }
    if (was && !T.connected) fire("disconnect");
    if (Date.now() - floodedAt < FLOOD_WINDOW) {
      stopped = cutOff = true;
      if (directRetry) { clearT(directRetry); directRetry = null; }
      return sayFlooded();
    }
    floodedAt = Date.now();
    retry = setT(() => { retry = null; dial(); }, FLOOD_WAIT);
  }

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
      if (watch) startDirect(); // signalling only: "connect" waits for the channel
      else if (T.kind !== "direct") fire("connect"); // the page re-sends JOIN with its token: that is how a (re)connect resumes the seat
    });
    sock.addEventListener("message", (/** @type {{ data: unknown }} */ e) => {
      if (ws !== sock || typeof e.data !== "string") return;
      /** @type {any} */ let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (!m || typeof m !== "object") return;
      if (m.t === "relay") deliver(m.frame);
      else if (m.t === "sig") void onSig(m.data);
      else if (m.t === "error") {
        if (m.reason === "too many messages") return flooded();
        if (m.reason === BUDGET_REASON) spend(sock, m.left);
        if (m.reason === "removed" || m.status === 410) stopped = true; // kicked, or the room ended: don't walk back in
        if (m.reason === "host offline") hostDown = true; // only relay-hello (or setCode) clears it: other errors can come in between
        if (watch && hostDown && !stopped) { // no new tries while the host is away; relay-hello restarts them
          // an open channel doesn't depend on the relay: keep it (it closes by itself if the host really quit)
          if (!peer?.open) { dropPeer(); T.kind = "relayed"; }
          if (directRetry) { clearT(directRetry); directRetry = null; }
        }
        joinErr(String(m.reason || "could not join"));
      }
    });
    sock.addEventListener("close", (/** @type {{ code?: number }} */ e) => {
      if (ws !== sock) return;
      if (e?.code === FLOOD_CODE) return flooded();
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
          const sameCode = /** @type {string} */ (code);
          void roomStatus(sameCode).then((r) => {
            if (code !== sameCode) return;
            joinErr(r.usedUp || (r.status === 410 ? "This room has ended - ask the host for a new code" : r.status === 503 ? UNREACHABLE : notFound));
          });
          return;
        }
        // a room that was ours: on the first refused redial (and now and then, in case the network was down) see if it has
        // ended (410), or is past the 24 h the relay remembers it (404: redialling would only count as wrong guesses)
        if (!watch && fetchFn && (fails === 1 || fails % UNREACHABLE_AFTER === 0)) {
          const sameCode = /** @type {string} */ (code);
          void roomStatus(sameCode).then(({ status, usedUp }) => {
            if (code !== sameCode || stopped || wsUp || peer?.open) return;
            if (usedUp) return joinErr(usedUp); // and keep redialling
            if (status !== 410 && status !== 404) return;
            T.close();
            fire("join-err", { reason: ROOM_ENDED, ended: true });
          });
        }
        // not while the game runs over a live channel
        if (fails >= UNREACHABLE_AFTER && !told && !peer?.open) { told = true; joinErr(UNREACHABLE); }
      }
      retry = setT(() => { retry = null; dial(); }, delay);
      delay = Math.min(BACKOFF_MAX, delay * 2);
    });
  }

  /** A new socket for the code, whatever stopped the last one. */
  function redial() {
    unspend(); // another dial, maybe another room
    stopped = false; fails = 0; delay = BACKOFF_MIN;
    if (retry) { clearT(retry); retry = null; }
    dropPeer(); T.kind = "relayed"; tries = 0; wfails = 0; hostDown = false;
    if (directRetry) { clearT(directRetry); directRetry = null; }
    if (ws) { const old = ws; ws = null; wsUp = false; try { old.close(); } catch { /* gone */ } }
    dial();
  }

  /** @type {Transport} */
  const T = {
    kind: "relayed",
    get connected() { return (!watch && wsUp) || !!peer?.open; },
    id: undefined,
    get code() { return code; },
    on(ev, fn) { const l = handlers.get(ev); if (l) l.push(fn); else handlers.set(ev, [fn]); },
    emit(ev, data) {
      sendFrame({ ev, data });
      if (!watch && ev === "join") {
        joinSent = true;
        if (tries === 0) startDirect(); // the page has joined over the relay: now try to go direct
      }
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
      const next = normCode(c);
      if (!CODE_RE.test(next)) return false;
      floodedAt = -Infinity; cutOff = false; // by hand: a fresh start
      if (next === code && ws) return true;
      code = next; everOpened = false;
      redial();
      return true;
    },
    rejoin() { if (code) redial(); },
    close() {
      stopped = true;
      unspend();
      if (retry) { clearT(retry); retry = null; }
      if (directRetry) { clearT(directRetry); directRetry = null; }
      dropPeer();
      if (ws) { const old = ws; ws = null; wsUp = false; try { old.close(); } catch { /* gone */ } }
    },
  };
  dial();
  return T;
}
