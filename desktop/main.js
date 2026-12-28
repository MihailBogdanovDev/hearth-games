// Hearth desktop shell (docs/28 §Components "Desktop shell"): runs the platform server in this process
// and shows the big screen fullscreen. The same file runs in dev (`electron .` in desktop/, server at
// ../platform/server/app.js) and packaged (scripts/stage.js copies this file next to platform/, so the
// server is at ./platform/server/app.js).

import { app, BrowserWindow, shell, session } from "electron";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const serverModule = [join(here, "platform/server/app.js"), join(here, "../platform/server/app.js")].find(existsSync);

// Phones tap, the big screen has no user gesture: let sounds and music start on their own.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

/** @type {BrowserWindow | null} */ let win = null;
/** @type {{ port: number, url: string, close: () => Promise<void> } | null} */ let server = null;

if (!app.requestSingleInstanceLock()) {
  app.quit(); // a second launch just hands over to the first (below)
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(boot);
  app.on("window-all-closed", () => app.quit());

  let closed = false;
  app.on("before-quit", (e) => { // quitting stops the server (and any tunnel) first
    if (closed || !server) return;
    e.preventDefault();
    closed = true;
    server.close().catch(() => {}).finally(() => app.quit());
  });
}

async function boot() {
  // The page needs no camera, mic, location, ...: refuse every permission request.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  const w = win = new BrowserWindow({
    fullscreen: true,
    backgroundColor: "#0A1738",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: join(here, "preload.js") },
  });
  w.on("closed", () => { win = null; });

  let origin = "";
  w.webContents.on("will-navigate", (e, url) => {
    if (!origin || new URL(url).origin !== origin) { e.preventDefault(); openExternal(url); }
  });
  w.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: "deny" }; });
  // F11 toggles fullscreen; Esc leaves it (it never enters it, so a game's own Esc use in a window is untouched).
  w.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F11") { w.setFullScreen(!w.isFullScreen()); e.preventDefault(); }
    else if (input.key === "Escape" && w.isFullScreen()) { w.setFullScreen(false); e.preventDefault(); }
  });

  try {
    if (!serverModule) throw new Error("The Back Alley Arcade server files are missing from this install.");
    const { startServer } = await import(pathToFileURL(serverModule).href);
    server = await startServer({ port: Number(process.env.PORT) || 5252 }); // busy port -> a free one, handled inside
    origin = new URL(server.url).origin;
    await w.loadURL(server.url);
  } catch (err) {
    console.error("[desktop] could not start", err);
    const msg = err instanceof Error ? err.message : String(err);
    await w.loadFile(join(here, "error.html"), { query: { msg } }); // the page shows it via textContent
  }
}

/** Only https links leave the app, in the system browser. @param {string} url */
function openExternal(url) {
  try { if (new URL(url).protocol === "https:") shell.openExternal(url); } catch { /* not a URL: ignore */ }
}
