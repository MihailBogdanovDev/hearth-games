// @ts-check
// Which address phones join at (the QR, the link, and so the PWA's origin). A raw LAN IP changes with
// every Wi-Fi, which breaks a home-screen PWA saved on another network; the Mac's Bonjour `.local` name
// follows it everywhere (iPhones resolve it; Android often doesn't, so the IP stays as a fallback).
// HEARTH_HOST overrides both (e.g. a tunnel). The proper fix is a fixed public address (a relay, later).

const NAME = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*$/;

/** @param {{ hostname: string, ip: string, env?: string }} o @returns {{ host: string, fallback: string | null }} */
export function joinHosts({ hostname, ip, env }) {
  const lan = ip && ip !== "localhost" ? ip : null;
  const override = String(env || "").trim();
  if (override && NAME.test(override)) return { host: override, fallback: lan };
  const h = String(hostname || "").trim();
  if (h.toLowerCase().endsWith(".local") && NAME.test(h)) return { host: h, fallback: lan };
  return { host: ip, fallback: null };
}

/** The public https origin phones join at when sharing online (HEARTH_PUBLIC_URL, set by `npm run share`
 * from the tunnel), or null. Only a bare https origin: a path, query or plain http is refused.
 * @param {unknown} raw @returns {string | null} */
export function publicOrigin(raw) {
  const s = String(raw || "").trim().replace(/\/$/, "");
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(s)) return null;
  return s;
}
