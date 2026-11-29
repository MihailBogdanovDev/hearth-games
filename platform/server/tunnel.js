// @ts-check
// Play online (docs/22 §1): a Cloudflare quick tunnel to this server. No account, https, WebSockets work.
// `cloudflared tunnel --url http://localhost:<PORT> --no-autoupdate` prints the random
// https://….trycloudflare.com address on its log; we parse it, and report if the process dies.

import { spawn } from "node:child_process";
import { installHint } from "./hints.js";

/** The quick-tunnel address in a log line, or null. (`api.trycloudflare.com` is Cloudflare's own API.)
 * @param {string} line @returns {string | null} */
export function parseTunnelUrl(line) {
  const m = /https:\/\/([a-z0-9-]+)\.trycloudflare\.com\b/i.exec(String(line));
  return m && m[1].toLowerCase() !== "api" ? m[0].toLowerCase() : null;
}

/** @type {Set<{ kill: (s?: NodeJS.Signals) => boolean }>} */
const live = new Set();
let hooked = false;
/** Kill every tunnel we started (server exit / SIGINT / SIGTERM). */
export function stopAll() { for (const c of live) { try { c.kill("SIGTERM"); } catch { /* already gone */ } } live.clear(); }

/**
 * @typedef {{ url: string, stop: () => void }} Tunnel
 * @param {{ port: number | string, bin?: string, timeoutMs?: number, onDied?: (message: string) => void, spawnFn?: typeof spawn }} o
 * `onDied` fires if the tunnel process ends by itself after it was up. Rejects with a readable Error.
 * @returns {Promise<Tunnel>}
 */
export function startTunnel({ port, bin = process.env.HEARTH_CLOUDFLARED || "cloudflared", timeoutMs = 25000, onDied, spawnFn = spawn }) {
  if (!hooked) { hooked = true; process.on("exit", stopAll); }
  return new Promise((resolve, reject) => {
    const child = spawnFn(bin, ["tunnel", "--url", `http://localhost:${port}`, "--no-autoupdate"], { stdio: ["ignore", "pipe", "pipe"] });
    live.add(child);
    let up = false, stopped = false, done = false, tail = "";
    const finish = (/** @type {Error | null} */ err, /** @type {Tunnel} */ t) => {
      if (done) return;
      done = true; clearTimeout(timer);
      if (err) { stopped = true; try { child.kill("SIGTERM"); } catch { /* already gone */ } live.delete(child); reject(err); } else resolve(t);
    };
    const timer = setTimeout(() => finish(new Error(`no tunnel address after ${Math.round(timeoutMs / 1000)} s${tail ? ` (${tail})` : ""}`), /** @type {any} */ (null)), timeoutMs);
    const feed = (/** @type {string} */ name) => {
      let buf = "";
      const stream = /** @type {import('node:stream').Readable | null} */ (/** @type {any} */ (child)[name]);
      if (!stream) return;
      stream.setEncoding("utf8");
      stream.on("data", (/** @type {string} */ chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (/\b(ERR|error)\b/i.test(line)) tail = line.replace(/^\S+\s+/, "").slice(0, 120);
          const url = up ? null : parseTunnelUrl(line);
          if (url) { up = true; finish(null, { url, stop() { stopped = true; live.delete(child); try { child.kill("SIGTERM"); } catch { /* already gone */ } } }); }
        }
      });
    };
    feed("stdout"); feed("stderr");
    child.on("error", (/** @type {NodeJS.ErrnoException} */ e) => {
      live.delete(child);
      finish(new Error(e.code === "ENOENT" ? `cloudflared is not installed — install it: ${installHint("cloudflared")}` : `could not start cloudflared (${e.message})`), /** @type {any} */ (null));
    });
    child.on("exit", (code) => {
      live.delete(child);
      if (!up) return finish(new Error(`cloudflared exited (${code})${tail ? `: ${tail}` : ""}`), /** @type {any} */ (null));
      if (!stopped && onDied) onDied(`the tunnel stopped (cloudflared exited ${code})`);
    });
  });
}
