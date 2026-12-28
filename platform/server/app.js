// @ts-check
// Hearth platform server as a function — boots HTTP + Socket.IO, serves the shells, discovers games,
// and runs one room. `index.js` is the CLI wrapper; the Electron shell calls this in-process
// (docs/28 §Components "Desktop shell"). No module-level state: every call gets its own Room.
// See docs/07 §"Monorepo layout".

import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { networkInterfaces, hostname } from "os";
import QRCode from "qrcode";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

import { Room } from "./rooms.js";
import { hubFromIo } from "./hub.js";
import { loadGames, shelf, GAMES_DIR } from "./registry.js";
import { wire } from "./net.js";
import { roomView } from "./roomview.js";
import { joinHosts, publicOrigin } from "./joinhost.js";
import { makeOnline, makeStarter } from "./online.js";
import { pickRegistry } from "./config.js";
import { makeWifi } from "./wifi.js";
import { buildId } from "./watchfiles.js";
import { MSG } from "../../shared/protocol.js";
import { wantsHostPage } from "../../shared/frontpage.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLIENT = join(__dirname, "../client");
const SHARED = join(__dirname, "../../shared");
const ROOT = join(__dirname, "../..");

function lanIP() {
  for (const iface of Object.values(networkInterfaces())) {
    for (const net of iface || []) {
      if (net.family === "IPv4" && !net.internal) return net.address;
    }
  }
  return "localhost";
}

/**
 * @param {{ port?: number, online?: boolean, log?: (...args: unknown[]) => void }} [opts]
 * @returns {Promise<{ port: number, url: string, room: Room, close: () => Promise<void> }>}
 */
export async function startServer({ port = Number(process.env.PORT) || 5252, online: goOnline = false, log = console.log } = {}) {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer);
  let boundPort = port; // the real port once listening; every link below reads it at call time

  // ---- static ----
  app.use("/vendor", express.static(join(CLIENT, "vendor")));
  app.use("/screen", express.static(join(CLIENT, "screen"), { index: false })); // the big screen's modules (conn.js, peers.js)
  app.use("/crew", express.static(join(CLIENT, "crew"), { index: false })); // the six character pictures (docs/40 §5)
  app.use("/shared", express.static(SHARED)); // protocol.js is browser-safe (pure ESM)
  app.use("/games", express.static(GAMES_DIR)); // per-game screen modules + assets
  app.get(["/watch", "/watch/"], (_req, res) => res.sendFile(join(CLIENT, "screen/index.html"))); // viewer mode (docs/22 §2)
  // a phone that opens the bare address gets the join page, as on the website; HEARTH_LAN_SCREEN=1 means every device is a screen
  app.get("/", (req, res) => {
    const url = new URL(req.originalUrl, "http://localhost"); // only the query is read
    res.vary("Sec-CH-UA-Mobile").vary("User-Agent");
    if (process.env.HEARTH_LAN_SCREEN === "1" || wantsHostPage(url, (name) => req.get(name))) res.sendFile(join(CLIENT, "screen/index.html"));
    else res.redirect(302, "/controller/" + url.search);
  });
  app.get(["/controller", "/controller/"], (_req, res) => res.sendFile(join(CLIENT, "controller/index.html")));
  // PWA bits (manifest + icons). Plain HTTP, no service worker — see docs/11 Addendum A.
  app.use("/controller", express.static(join(CLIENT, "controller"), { index: false }));

  // ---- room + games ----
  const games = await loadGames();
  const hub = hubFromIo(io);
  const room = new Room(hub, { codeLength: publicOrigin(process.env.HEARTH_PUBLIC_URL) ? 6 : 4 }); // online: harder to guess (6 once Play online is on)

  // The join address: the Mac's `.local` name when it has one (it follows the Mac to any Wi-Fi, so a
  // home-screen PWA keeps working), else the LAN IP. Re-read each time: the Mac may change networks.
  const joinAt = () => joinHosts({ hostname: hostname(), ip: lanIP(), env: process.env.HEARTH_HOST });
  const controllerUrl = (/** @type {string} */ host) => `http://${host}:${boundPort}/controller/?c=${room.code}`;

  // Sharing online (`npm run share`): the tunnel's public https origin. Phones anywhere join there, and HTTPS
  // unlocks browser tilt; phones on this Wi-Fi can still use the faster local link.
  // Play online (docs/22): the host's button starts a Cloudflare tunnel at run time, so the public origin is
  // mutable; HEARTH_PUBLIC_URL (npm run share) fixes it for the whole run.
  // With a room registry configured (platform/config.json or HEARTH_REGISTRY_URL) "Play online" links the room to it
  // instead of starting a tunnel (docs/28 §Room registry); HEARTH_TUNNEL=cloudflared forces the tunnel.
  const fixedUrl = publicOrigin(process.env.HEARTH_PUBLIC_URL);
  const starter = makeStarter({
    registryUrl: fixedUrl ? null : pickRegistry(),
    port: () => boundPort, hub, room, log,
    onCode: () => pushRoom().catch((e) => console.error("[online]", e)), // the registry gave the room a new code
  });
  const online = makeOnline({
    room,
    fixedUrl,
    startTunnel: starter.start,
    changed: () => pushRoom().catch((e) => console.error("[online]", e)),
  });

  /** Tell the host screen the new room info, and everyone the lobby (new code / online state). */
  async function pushRoom() {
    const info = await roomInfo();
    if (room.hostSocketId) hub.to(room.hostSocketId).emit(MSG.ROOM, { ...info, wifi: await wifi.hostView() }); // Wi-Fi QR: host only
    hub.to("viewers").emit(MSG.ROOM, { ...info, watch: true }); // remote watchers follow re-codes + online changes too
    room.broadcastLobby();
  }

  /** The link the QR encodes, and a second one shown as text (with its label). */
  function joinLinks() {
    const PUBLIC = online.state.url;
    const { host, fallback } = joinAt();
    if (PUBLIC && starter.mode === "registry" && !fixedUrl) return { url: `${PUBLIC}/${room.code}`, alt: controllerUrl(host), altLabel: "Same Wi-Fi" }; // the relay serves the controller at /<CODE>
    if (PUBLIC) return { url: `${PUBLIC}/controller/?c=${room.code}`, alt: controllerUrl(host), altLabel: "Same Wi-Fi" };
    return { url: controllerUrl(host), alt: fallback ? controllerUrl(fallback) : null, altLabel: "Android" };
  }

  const BUILD = buildId(ROOT); // once at start: the hosted watch page compares it (docs/35 §5)

  async function roomInfo() {
    const { url, alt, altLabel } = joinLinks();
    return roomView({
      room, games, url,
      lanUrl: alt, // a second link: the plain IP for Androids that can't resolve .local, or the local link when online
      lanLabel: altLabel,
      qr: await QRCode.toDataURL(url, { margin: 1, width: 320 }),
      build: BUILD,
      online: { ...online.state, registry: starter.mode === "registry" && !fixedUrl },
    });
  }

  // Wi-Fi QR (offline mode): host data, memory only; auto-fills the SSID at boot without blocking it.
  const wifi = makeWifi({ changed: () => pushRoom().catch((e) => console.error("[wifi]", e.message)) });
  wifi.detect().catch(() => {});
  const hostRoomInfo = async () => ({ ...(await roomInfo()), wifi: await wifi.hostView() });

  wire({ hub, room, games, roomInfo, hostRoomInfo, online, wifi, port: () => boundPort });

  // Listen; a busy port (another Hearth, or anything else) falls back to whatever the OS hands out.
  await new Promise((resolve, reject) => {
    const onError = (/** @type {NodeJS.ErrnoException} */ err) => {
      if (err.code !== "EADDRINUSE" || boundPort === 0) return reject(err);
      log(`Port ${boundPort} is busy — picking a free one.`);
      boundPort = 0;
      httpServer.listen(0);
    };
    httpServer.on("error", onError);
    httpServer.once("listening", () => { httpServer.off("error", onError); resolve(undefined); });
    httpServer.listen(boundPort);
  });
  boundPort = /** @type {import("net").AddressInfo} */ (httpServer.address()).port;
  if (boundPort !== port && port !== 0) log(`Using port ${boundPort}.`);

  const shelfNames = shelf(games).map((g) => g.name).join(", ") || "(none yet)";
  log(`\n🕹️ Back Alley Arcade — couch co-op games`);
  log(`   Room code  : ${room.code}`);
  log(`   Big screen : http://localhost:${boundPort}/`);
  const { url, alt, altLabel } = joinLinks();
  log(`   Controller : ${url}${online.state.url ? `   (online, via ${starter.mode === "registry" && !fixedUrl ? "the room registry" : "tunnel"})` : ""}`);
  if (alt) log(`   (${altLabel}) : ${alt}`);
  log(`   Games      : ${shelfNames}\n`);

  // Play online at boot (`npm run online`); close() never leaves a tunnel behind.
  if (goOnline) {
    await online.set(true);
    if (online.state.status === "on") log(`🌍 Online at ${online.state.url}   code ${room.code}${starter.mode === "registry" && !fixedUrl ? "" : `   watch: ${online.state.url}/watch?c=${room.code}`}`);
    else console.error(`🌍 Could not go online: ${online.state.message}`);
  }

  let closing = /** @type {Promise<void> | null} */ (null);
  const close = () => closing ??= (async () => {
    online.stop();
    if (room.status === "playing") room.endGame({ aborted: true }); // stops the tick timer
    for (const token of [...room._grace.keys()]) room._clearGrace(token);
    await new Promise((res) => io.close(() => res(undefined))); // also closes httpServer
    httpServer.closeAllConnections?.();
  })();

  return { port: boundPort, url: `http://127.0.0.1:${boundPort}/`, room, close };
}
