// @ts-check
// The tab host's worker (docs/38 §3): loads the games, then hands the page's messages to host.js. A module worker;
// it runs in a worker because page timers slow down in a hidden tab. Keep it thin: Node cannot run it.

import { createTabHost, qrImage } from "./host.js";
import { HOST } from "./events.js";
import { validateManifest } from "../server/shelf.js";

// the server code and the games read process.env; set it before any game is imported or a room is made
globalThis.process ??= /** @type {any} */ ({ env: {} });

const emit = (/** @type {string} */ ev, /** @type {unknown} */ data) => self.postMessage({ ev, data });

/** @type {ReturnType<typeof createTabHost> | null} */ let host = null;
/** @type {{ ev: string, data?: unknown }[]} what the page said before we were ready */ const early = [];
self.onmessage = (e) => { if (host) host.receive(e.data.ev, e.data.data); else early.push(e.data); };

/** @param {string} url @returns {Promise<any>} */
async function getJson(url) {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

async function loadGames() {
  /** @type {Map<string, import('../server/registry.js').GameDef>} */ const games = new Map();
  for (const { id, manifest } of await getJson("/games.json")) {
    try {
      validateManifest(manifest, id);
      const dir = `/games/${id}`;
      const { createGame } = await import(`${dir}/${manifest.server || "server.js"}`);
      if (typeof createGame !== "function") throw new Error(`${manifest.server || "server.js"} must export createGame(ctx)`);
      const { controls } = await import(`${dir}/${manifest.controls || "controls.js"}`);
      games.set(id, { manifest, dir, createGame, controls: controls || { stick: true, buttons: [] } });
    } catch (e) { console.error(`[games] ${id} left out`, e); }
  }
  return games;
}

try {
  const [games, build] = await Promise.all([loadGames(), getJson("/build.json").then((b) => b.build, () => undefined)]);
  host = createTabHost({ emit, origin: self.location.origin, games, qr: qrImage, build, log: console.log });
  for (const { ev, data } of early.splice(0)) host.receive(ev, data);
} catch (e) {
  console.error("[host]", e);
  // fatal: the page drops this worker, so that "Try again" loads everything afresh (the browser caches a failed import)
  emit(HOST.STATE, { state: "error", message: "could not load the games - check your internet connection", fatal: true });
}
