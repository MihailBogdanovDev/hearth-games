// @ts-check
// The host big screen's WebRTC direct path (docs/28 §Joining, R7). One RTCPeerConnection per phone: the phone offers
// over the relay (the server hands the signal to this page as RTC_SIGNAL), we answer, trickle ICE both ways, and
// the data channel "hearth" carries the same {ev,data,ack?} frames a relayed phone would send. The server bridges
// the channel into the hub (platform/server/rtcbridge.js); this page is only the pipe. Plain web APIs, so it works
// in the Electron window and in a browser tab alike. Viewers never run it.
import { Peers, validId, shouldSkip } from "./peers.js";

const ICE_SERVERS = [{ urls: "stun:stun.cloudflare.com:3478" }];
const NEVER_OPENED_MS = 30000; // forget a peer whose channel never opened

/**
 * @param {{ socket: { on: (ev: string, fn: (d: any) => void) => void, emit: (ev: string, d?: unknown) => void },
 *   MSG: Record<string, string>, RTCPeerConnectionImpl?: any }} o
 * @returns {{ setActive: (on: boolean) => void, size: () => number }}
 */
export function createHostRtc({ socket, MSG, RTCPeerConnectionImpl = /** @type {any} */ (globalThis).RTCPeerConnection }) {
  /** @typedef {{ pc: any, ch: any, up: boolean, remote: boolean, pending: unknown[], timer: ReturnType<typeof setTimeout> | null, close: () => void }} Peer */
  /** @type {Peers<Peer>} */ const peers = new Peers();
  let active = false;

  /** @param {string} cid @param {unknown} data */
  const signal = (cid, data) => socket.emit(MSG.RTC_SIGNAL_OUT, { to: cid, data });

  /** @param {string} cid */
  function makePeer(cid) {
    if (!RTCPeerConnectionImpl) return null;
    /** @type {any} */ let pc;
    try { pc = new RTCPeerConnectionImpl({ iceServers: ICE_SERVERS }); } catch { return null; }
    /** @type {Peer} */
    const peer = {
      pc, ch: null, up: false, remote: false, pending: [], timer: null,
      close() { // quiet: detach everything, then close
        if (peer.timer) { clearTimeout(peer.timer); peer.timer = null; }
        pc.onicecandidate = pc.onconnectionstatechange = pc.ondatachannel = null;
        if (peer.ch) peer.ch.onopen = peer.ch.onmessage = peer.ch.onclose = null;
        try { peer.ch?.close(); } catch { /* gone */ }
        try { pc.close(); } catch { /* gone */ }
      },
    };
    /** The channel or ICE is done: tell the server (if it ever knew), then forget the peer. */
    const gone = () => {
      if (!peers.remove(cid, peer)) return;
      const was = peer.up;
      peer.up = false;
      peer.close();
      if (was) socket.emit(MSG.RTC_DOWN, { cid });
    };
    peer.timer = setTimeout(() => { peer.timer = null; if (!peer.up) gone(); }, NEVER_OPENED_MS);
    pc.onicecandidate = (/** @type {{ candidate?: any }} */ e) => {
      if (e.candidate) signal(cid, { cand: typeof e.candidate.toJSON === "function" ? e.candidate.toJSON() : e.candidate });
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === "failed" || pc.connectionState === "closed") gone(); };
    pc.ondatachannel = (/** @type {{ channel: any }} */ e) => {
      const ch = e.channel;
      if (!ch || ch.label !== "hearth" || peer.ch) return;
      peer.ch = ch;
      ch.onopen = () => {
        if (peers.get(cid) !== peer) return;
        peer.up = true;
        if (peer.timer) { clearTimeout(peer.timer); peer.timer = null; }
        socket.emit(MSG.RTC_UP, { cid });
      };
      ch.onmessage = (/** @type {{ data: unknown }} */ m) => {
        if (!peer.up || typeof m.data !== "string") return;
        /** @type {unknown} */ let frame;
        try { frame = JSON.parse(m.data); } catch { return; }
        socket.emit(MSG.RTC_MSG, { cid, frame });
      };
      ch.onclose = gone;
      if (ch.readyState === "open") ch.onopen();
    };
    return peer;
  }

  /** @param {{ from?: unknown, data?: any }} m a phone's signal, relayed by the server */
  async function onSignal(m) {
    if (!active || !m || !validId(m.from) || !m.data || typeof m.data !== "object") return;
    const cid = m.from, data = m.data;
    try {
      if (data.sdp && data.sdp.type === "offer") {
        const had = peers.has(cid);
        const peer = makePeer(cid);
        if (!peer || !peers.add(cid, peer)) { peer?.close(); return; } // full (16) or no WebRTC: that phone stays on the relay
        if (had) { /* the replaced peer was closed quietly by add(); its server conn goes down below */ socket.emit(MSG.RTC_DOWN, { cid }); }
        await peer.pc.setRemoteDescription(data.sdp);
        peer.remote = true;
        for (const c of peer.pending.splice(0)) await peer.pc.addIceCandidate(c);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        if (peers.get(cid) === peer) signal(cid, { sdp: { type: answer.type, sdp: answer.sdp } });
      } else if (data.cand) {
        const peer = peers.get(cid);
        if (!peer) return;
        if (peer.remote) await peer.pc.addIceCandidate(data.cand); else peer.pending.push(data.cand);
      }
    } catch { /* a bad offer or candidate: the phone's 5 s timer sends it back to the relay */ }
  }

  socket.on(MSG.RTC_SIGNAL, (m) => { void onSignal(m); });
  socket.on(MSG.RTC_OUT, (m) => {
    if (!m || !validId(m.cid)) return;
    const ch = peers.get(m.cid)?.ch;
    if (!ch || ch.readyState !== "open") return;
    if (shouldSkip(MSG, m.frame, ch.bufferedAmount)) return; // a slow link: drop this state frame, the next one supersedes it
    try { ch.send(JSON.stringify(m.frame)); } catch { /* channel dying: its close event cleans up */ }
  });
  // our own socket to the server dropped: its bridged conns died with it, so the channels are useless
  socket.on(MSG.RTC_CLOSE, (m) => { // the server closed that phone's conn (kick, new host screen, link stopped): drop the peer, no echo
    if (!m || !validId(m.cid)) return;
    const peer = peers.get(m.cid);
    if (peer && peers.remove(m.cid, peer)) { peer.up = false; peer.close(); }
  });
  // our own socket to the server dropped: its bridged conns died with it, so the channels are useless
  socket.on("disconnect", () => peers.clear());

  return {
    // leaving "Play online": tell the server every channel that was up is gone, or its rtc conns would linger as ghosts
    setActive(on) { active = on; if (!on) peers.clear((cid, p) => { if (p.up) socket.emit(MSG.RTC_DOWN, { cid }); }); },
    size: () => peers.size,
  };
}
