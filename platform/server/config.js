// @ts-check
// Which room registry "Play online" uses (docs/28 §Room registry). `platform/config.json` carries the shipped
// default (null until the relay is deployed, ticket R11); HEARTH_REGISTRY_URL overrides it (local `wrangler dev`).
// HEARTH_TUNNEL=cloudflared forces the quick tunnel even when a registry is configured.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CONFIG = fileURLToPath(new URL("../config.json", import.meta.url));

/** A bare origin: https anywhere, or plain http for a local relay only. @param {unknown} raw @returns {string | null} */
export function registryOrigin(raw) {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(s)) return s;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(s)) return s;
  return null;
}

/** @returns {{ registryUrl: string | null }} the shipped config; missing or broken means no registry */
export function loadConfig() {
  try {
    const j = JSON.parse(readFileSync(CONFIG, "utf8"));
    return { registryUrl: registryOrigin(j && j.registryUrl) };
  } catch { return { registryUrl: null }; }
}

/** The registry to use, or null for the quick tunnel.
 * @param {NodeJS.ProcessEnv} [env] @param {{ registryUrl: string | null }} [config] */
export function pickRegistry(env = process.env, config = loadConfig()) {
  if (String(env.HEARTH_TUNNEL || "").toLowerCase() === "cloudflared") return null;
  return registryOrigin(env.HEARTH_REGISTRY_URL) || config.registryUrl;
}
