// @ts-check
// Who may be the big screen (host): start/end games, kick, add bots (#119). Only a screen on the host
// computer itself — a loopback connection that didn't come through a proxy. A tunnel such as ngrok
// connects from loopback too, but it adds forwarding headers, so its visitors are refused. With
// HEARTH_LAN_SCREEN=1 the owner can also allow a screen on another device on the home network.

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const PROXY_HEADERS = ["x-forwarded-for", "forwarded", "x-forwarded-host", "x-real-ip"];
const PRIVATE = /^(?:(?:::ffff:)?(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)|f[cd][0-9a-f]{2}:|fe80:)/i;

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

/** A browser page connecting must itself be served from the address it connects to (no cross-site page
 * on the Mac — e.g. a hostile tab scripting ws://localhost — can claim host). No Origin = a local
 * non-browser process, which already runs on the host computer.
 * @param {unknown} origin @param {string} host */
const sameOrigin = (origin, host) => origin === undefined || origin === `http://${host}`;

/** @param {{ address?: string, headers?: Record<string, unknown>, allowLan?: boolean }} o */
export function screenAllowed({ address, headers, allowLan = false }) {
  const h = headers || {};
  if (PROXY_HEADERS.some((k) => h[k] !== undefined)) return false; // came through a tunnel or proxy
  const a = String(address || ""), host = String(h.host || "");
  if (LOOPBACK.has(a)) return LOCAL_HOST.test(host) && sameOrigin(h.origin, host); // a tunnel keeping the public Host fails here too
  return allowLan && PRIVATE.test(a) && host !== "" && sameOrigin(h.origin, host);
}

/** Did this connection come through a tunnel or proxy (sharing online), and from which internet address?
 * The address is kept in memory only, to keep a kicked online player out of this room.
 * @param {Record<string, unknown> | undefined} headers @returns {{ remote: boolean, ip: string | null }} */
export function proxiedFrom(headers) {
  const h = headers || {};
  const remote = PROXY_HEADERS.some((k) => h[k] !== undefined);
  if (!remote) return { remote: false, ip: null };
  const xff = String(h["x-forwarded-for"] || "").split(",")[0].trim();
  const fwd = /for="?\[?([^\]";,]+)/i.exec(String(h.forwarded || ""));
  const ip = (xff || (fwd && fwd[1]) || String(h["x-real-ip"] || "")).slice(0, 64) || null;
  return { remote, ip };
}
