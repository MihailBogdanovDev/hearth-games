// @ts-check
// Offline (LAN) mode: a Wi-Fi QR on the big screen so a phone joins the host's Wi-Fi first, then scans
// the existing "scan to play" QR. One QR can't do both, hence two steps.
// The SSID/password are the HOST's data (docs/03 §Wi-Fi QR): memory only for this run, shown only on the
// host screen, never sent to phones or /watch viewers, never logged.

import { execFile } from "node:child_process";
import QRCode from "qrcode";

/** @typedef {"WPA" | "WEP" | "nopass"} Security */
/** @typedef {(file: string, args: string[], opts?: { timeout?: number }) => Promise<string>} Exec */

const SECURITIES = ["WPA", "WEP", "nopass"];

/** The real exec: execFile (never a shell), stdout only, short timeout; rejects on any failure. @type {Exec} */
export const defaultExec = (file, args, { timeout = 3000 } = {}) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 1 << 20 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });

// ---------- QR text ----------

/** Backslash-escape the characters the WIFI: format treats as separators. @param {string} s */
const esc = (s) => s.replace(/[\\;,:"]/g, (c) => "\\" + c);

/**
 * The string phone cameras (iOS 11+, Android 10+) read as "Join network".
 * @param {{ ssid: string, password?: string, security?: Security }} w
 */
export function wifiQrText({ ssid, password = "", security = "WPA" }) {
  if (security === "nopass") return `WIFI:T:nopass;S:${esc(ssid)};H:false;;`;
  return `WIFI:T:${security};S:${esc(ssid)};P:${esc(password)};H:false;;`;
}

// ---------- parsers (pure; each returns string | null) ----------

/** @param {string | undefined} v */
const clean = (v) => { const s = (v || "").trim(); return !s || /^<redacted>$/i.test(s) ? null : s; };

/** Windows `netsh wlan show interfaces`: the `SSID :` line (not `BSSID`). @param {string} text */
export function parseNetshInterfaces(text) {
  for (const m of String(text).matchAll(/^\s*SSID\s*:(.*)$/gm)) { const v = clean(m[1]); if (v) return v; }
  return null;
}

/** Windows `netsh wlan show profile … key=clear`: `Key Content :`. @param {string} text */
export function parseNetshKey(text) {
  const m = /^\s*Key Content\s*:(.*)$/m.exec(String(text));
  return clean(m?.[1]);
}

/** macOS `ipconfig getsummary <dev>`: `SSID : <name>`. @param {string} text */
export function parseIpconfigSummary(text) {
  for (const m of String(text).matchAll(/^\s*SSID\s*:(.*)$/gm)) { const v = clean(m[1]); if (v) return v; }
  return null;
}

/** macOS `system_profiler SPAirPortDataType`: the line after "Current Network Information:" (`<name>:`). @param {string} text */
export function parseSystemProfiler(text) {
  const lines = String(text).split(/\r?\n/);
  const i = lines.findIndex((l) => /Current Network Information:/.test(l));
  if (i < 0 || !lines[i + 1]) return null;
  return clean(lines[i + 1].trim().replace(/:$/, ""));
}

/** Linux `nmcli -t -f active,ssid dev wifi`: `yes:<ssid>` (`:` and `\` are backslash-escaped). @param {string} text */
export function parseNmcli(text) {
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.startsWith("yes:")) continue;
    const v = clean(line.slice(4).replace(/\\([:\\])/g, "$1"));
    if (v) return v;
  }
  return null;
}

// ---------- detection (exec injected so tests need no real OS) ----------

/** @param {Exec} exec @param {string} file @param {string[]} args @param {number} [timeout] */
const run = async (exec, file, args, timeout) => { try { return await exec(file, args, timeout ? { timeout } : undefined); } catch { return ""; } };

/** The Wi-Fi device (en0…) from `networksetup -listallhardwareports`. @param {string} text */
function wifiDevice(text) {
  const m = /Hardware Port: (?:Wi-Fi|AirPort)\s*\r?\n\s*Device: (\w+)/i.exec(text);
  return m ? m[1] : null;
}

/** The SSID the host computer is on right now, or null (not on Wi-Fi, unsupported, redacted, failed). @param {{ platform?: string, exec?: Exec }} [o] */
export async function currentSsid({ platform = process.platform, exec = defaultExec } = {}) {
  if (platform === "win32") return parseNetshInterfaces(await run(exec, "netsh", ["wlan", "show", "interfaces"]));
  if (platform === "linux") return parseNmcli(await run(exec, "nmcli", ["-t", "-f", "active,ssid", "dev", "wifi"]));
  if (platform === "darwin") {
    // networksetup -getairportnetwork and wdutil are redacted on macOS 14.5+/15+; ipconfig and system_profiler still answer
    const dev = wifiDevice(await run(exec, "networksetup", ["-listallhardwareports"])) || "en0";
    return parseIpconfigSummary(await run(exec, "ipconfig", ["getsummary", dev]))
      || parseSystemProfiler(await run(exec, "system_profiler", ["SPAirPortDataType"]));
  }
  return null;
}

/**
 * The saved password for `ssid`, or null. Windows usually needs admin (empty → null); macOS shows a system
 * dialog the host must approve, so call this only on an explicit click, with a long timeout.
 * @param {string} ssid @param {{ platform?: string, exec?: Exec }} [o]
 */
export async function savedPassword(ssid, { platform = process.platform, exec = defaultExec } = {}) {
  if (!ssid) return null;
  if (platform === "win32") return parseNetshKey(await run(exec, "netsh", ["wlan", "show", "profile", `name=${ssid}`, "key=clear"]));
  if (platform === "darwin") return clean(await run(exec, "security", ["find-generic-password", "-D", "AirPort network password", "-a", ssid, "-w"], 60000));
  if (platform === "linux") return clean(await run(exec, "nmcli", ["-s", "-g", "802-11-wireless-security.psk", "connection", "show", ssid]));
  return null;
}

// ---------- per-server state ----------

const printable = (/** @type {string} */ s) => [...s].every((ch) => { const c = ch.charCodeAt(0); return c >= 32 && c !== 127; });

/**
 * The host's Wi-Fi QR settings for one server instance. In memory only (no "remember" yet — a possible
 * later, owner-reviewed feature).
 * @param {{ platform?: string, exec?: Exec, changed?: () => void }} [o]
 */
export function makeWifi({ platform = process.platform, exec = defaultExec, changed = () => {} } = {}) {
  const state = { ssid: "", password: "", security: /** @type {Security} */ ("WPA"), enabled: true };

  /** Auto-fill the SSID once at boot; never overwrites what the host typed. */
  async function detect() {
    const s = await currentSsid({ platform, exec }).catch(() => null);
    if (s && !state.ssid && s.length <= 32) { state.ssid = s; changed(); }
  }

  /**
   * Apply a host `MSG.WIFI` payload. Returns an error message for the host, or null.
   * @param {unknown} raw
   */
  async function handle(raw) {
    const p = /** @type {Record<string, unknown>} */ (raw && typeof raw === "object" ? raw : {});
    if (p.ssid !== undefined) {
      if (typeof p.ssid !== "string" || p.ssid.length < 1 || p.ssid.length > 32 || !printable(p.ssid)) return "Wi-Fi name must be 1–32 characters";
    }
    if (p.password !== undefined) {
      if (typeof p.password !== "string" || p.password.length > 63 || !printable(p.password)) return "Wi-Fi password can be at most 63 characters";
    }
    if (p.security !== undefined && !SECURITIES.includes(/** @type {string} */ (p.security))) return "unknown Wi-Fi security type";
    if (p.enabled !== undefined && typeof p.enabled !== "boolean") return "bad Wi-Fi settings";
    if (typeof p.ssid === "string") { if (p.ssid !== state.ssid) state.password = ""; state.ssid = p.ssid; }
    if (typeof p.password === "string") state.password = p.password;
    if (typeof p.security === "string") state.security = /** @type {Security} */ (p.security);
    if (typeof p.enabled === "boolean") state.enabled = p.enabled;
    let err = null;
    if (p.fetch === true) {
      const pw = state.ssid ? await savedPassword(state.ssid, { platform, exec }).catch(() => null) : null;
      if (pw && pw.length <= 63 && printable(pw)) state.password = pw;
      else err = "Couldn't read the saved password from this computer — type it in";
    }
    changed();
    return err;
  }

  /** The host-only view: never the password itself, only the QR that encodes it. */
  async function hostView() {
    const ready = state.enabled && !!state.ssid && (state.security === "nopass" || !!state.password);
    return {
      ssid: state.ssid,
      security: state.security,
      enabled: state.enabled,
      hasPassword: !!state.password,
      qr: ready ? await QRCode.toDataURL(wifiQrText(state), { margin: 1, width: 320 }) : null,
    };
  }

  return { state, detect, handle, hostView };
}
