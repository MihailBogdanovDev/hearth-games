// @ts-check
// Bridges the host screen page's WebRTC data channels into the hub (docs/28 §Joining, R7). The screen page owns the
// RTCPeerConnections (a server process has none); here each open channel becomes a MsgConn of kind "rtc", so the
// game can't tell it from a LAN or relayed phone. ONLY the current host screen conn may drive this: a phone or a
// stale screen sending rtc-* is ignored (Review Focus 2).
import { MSG } from "../../shared/protocol.js";
import { MsgConn } from "./hub.js";

const MAX_FRAME = 64 * 1024; // bytes of JSON per frame
const ID_RE = /^[A-Za-z0-9-]{1,64}$/;

/** @param {unknown} v @returns {v is string} */
export const validCid = (v) => typeof v === "string" && ID_RE.test(v);

/** @param {unknown} frame */
function frameOk(frame) {
  if (!frame || typeof frame !== "object") return false;
  try { return JSON.stringify(frame).length <= MAX_FRAME; } catch { return false; }
}

/**
 * Called by net.js for every conn; does nothing unless that conn is the host screen at the time of each message.
 * @param {import("./hub.js").Conn} conn @param {{ hub: import("./hub.js").Hub, room: { hostSocketId: string | null } }} o
 */
export function bridgeRtc(conn, { hub, room }) {
  if (conn.kind !== "lan") return; // rtc/relay conns are phones by construction
  const isHost = () => conn.id === room.hostSocketId;
  /** @type {Map<string, MsgConn>} cid -> the conn this screen bridged */ const bridged = new Map();
  /** @type {Map<string, "screen" | "fallback">} why a close is happening, read by that conn's onClose */ const why = new Map();
  /** Close a bridged conn. "screen": the screen itself said so (or is gone), nothing to tell. "fallback": the server ends the direct path but the
   * phone stays (new host screen, link stopped): tell the screen peer, the phone falls back to the relay. Default (a kick): also remove the phone's relay socket. */
  const closeBridged = (/** @type {string} */ cid, /** @type {"screen" | "fallback" | undefined} */ how) => {
    const c = bridged.get(cid);
    if (!c) return;
    if (how) why.set(cid, how); else why.delete(cid);
    c.close();
    why.delete(cid);
  };
  hub.rtcDrops.set(conn.id, () => { for (const cid of [...bridged.keys()]) closeBridged(cid, "fallback"); });

  conn.on(MSG.RTC_SIGNAL_OUT, (p) => {
    if (!isHost() || !hub.rtc || !p || !validCid(p.to) || !frameOk(p.data)) return;
    hub.rtc.signalOut(p.to, p.data);
  });

  conn.on(MSG.RTC_UP, (p) => {
    if (!isHost() || !hub.rtc || !p || !validCid(p.cid)) return;
    const cid = p.cid, id = "rtc:" + cid;
    closeBridged(cid, "screen"); // a channel re-opened for the same phone replaces the old one
    if (hub.get(id)) return; // owned by someone else
    const ip = hub.rtc.ipFor(cid) || null;
    const mine = new MsgConn({
      id, kind: "rtc", via: { remote: true, ip },
      send: (frame) => { conn.emit(MSG.RTC_OUT, { cid, frame }); },
    });
    bridged.set(cid, mine);
    mine.onClose(() => {
      if (bridged.get(cid) !== mine) return;
      bridged.delete(cid);
      const how = why.get(cid);
      if (how === "screen") return;
      conn.emit(MSG.RTC_CLOSE, { cid }); // the screen peer must not outlive the conn (docs/28 R7)
      if (how !== "fallback") hub.rtc?.kick?.(cid); // a removal: the phone's relay socket gets "removed"
    });
    hub.attach(mine);
    hub.rtc.path(cid, "direct"); // anonymous counter only (docs/28 R10)
  });

  conn.on(MSG.RTC_MSG, (p) => {
    if (!isHost() || !p || !validCid(p.cid) || !frameOk(p.frame)) return;
    bridged.get(p.cid)?.receive(p.frame);
  });

  conn.on(MSG.RTC_DOWN, (p) => {
    if (!isHost() || !p || !validCid(p.cid)) return;
    if (!bridged.has(p.cid)) return;
    closeBridged(p.cid, "screen"); // -> Room grace window, not release; the phone re-joins over the relay with its token
    hub.rtc?.path(p.cid, "relayed");
  });

  // The screen page went away (reload): its channels die with it. Players keep their seats for the grace window.
  conn.onClose(() => {
    hub.rtcDrops.delete(conn.id);
    for (const cid of [...bridged.keys()]) closeBridged(cid, "screen");
    bridged.clear();
  });
}
