#!/usr/bin/env node
// @ts-check
// `npm run share`: play from any network, over HTTPS (docs/21 §quick path). Starts an ngrok tunnel to the
// Hearth server, then the server itself with HEARTH_PUBLIC_URL set, so the QR points at the tunnel's
// https:// address (which also unlocks browser tilt). The game still runs on this computer; only the
// big screen on this computer can host (#119). Ctrl+C stops both.
//
// Needs ngrok installed and signed in once (`ngrok config add-authtoken …`, done by you, not by Back Alley Arcade).
// Optional: HEARTH_NGROK_DOMAIN=<your free static domain> keeps the same address every time.

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { installHint } from "../platform/server/hints.js";

const PORT = process.env.PORT || "5252";
const args = ["http", PORT, "--log", "stdout", "--log-format", "json"];
if (process.env.HEARTH_NGROK_DOMAIN) args.push("--url", process.env.HEARTH_NGROK_DOMAIN);

// Refuse a busy port before opening the tunnel, so it never points at some other server (review).
await new Promise((ok) => {
  const probe = createServer().once("error", () => { console.error(`Port ${PORT} is in use — stop the other Back Alley Arcade server (or set PORT) first.`); process.exit(1); });
  probe.listen(Number(PORT), () => probe.close(ok));
});

/** @type {import('node:child_process').ChildProcess | null} */ let server = null;
const tunnel = spawn("ngrok", args, { stdio: ["ignore", "pipe", "inherit"] });
tunnel.stdout?.setEncoding("utf8"); // never split a multibyte character across chunks
tunnel.on("error", (e) => { console.error(`Could not start ngrok (${e.message}). Install it: ${installHint("ngrok")}`); process.exit(1); });

let buf = "";
const timer = setTimeout(() => { console.error("ngrok didn't report a tunnel within 20 s — is it signed in? (ngrok config check)"); stop(1); }, 20000);
tunnel.stdout?.on("data", (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let ev; try { ev = JSON.parse(line); } catch { continue; }
    if (ev.lvl === "eror" || ev.err && ev.err !== "<nil>") console.error(`ngrok: ${ev.err || ev.msg}`);
    if (!server && ev.msg === "started tunnel" && typeof ev.url === "string" && ev.url.startsWith("https://")) {
      clearTimeout(timer);
      start(ev.url);
    }
  }
});
tunnel.on("exit", (code) => { if (!server) { console.error(`ngrok exited (${code}).`); process.exit(1); } stop(code ?? 0); });

/** @param {string} url */
function start(url) {
  console.log(`\n🌍 Sharing online at ${url}  (phones on any network; free ngrok shows a one-time "Visit Site" page)`);
  server = spawn(process.execPath, ["platform/server/index.js"], { stdio: "inherit", env: { ...process.env, PORT, HEARTH_PUBLIC_URL: url } });
  server.on("exit", (code) => stop(code ?? 0));
}

let stopping = false;
/** @param {number} code */
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const p of [server, tunnel]) if (p && p.exitCode === null) p.kill("SIGTERM");
  setTimeout(() => process.exit(code), 300);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
