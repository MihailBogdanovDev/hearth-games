# Back Alley Arcade desktop (Electron)

The host app: it starts the platform server **in the same process** (no separate Node install), then
opens the big screen fullscreen at `http://127.0.0.1:<port>/`. Phones join over the home Wi-Fi exactly as
with `npm start`. Design: `docs/28` §Components "Desktop shell".
`desktop/` is its own package (not a root workspace), so the root install never downloads Electron.

## Run (dev)

```bash
npm ci                       # repo root: the server's deps (express, socket.io, ...)
npm ci --prefix desktop      # Electron + electron-builder
npm run desktop              # = npm --prefix desktop start
```

In dev, `main.js` imports `../platform/server/app.js` straight from the checkout.

## Package

```bash
npm run desktop:dist         # = stage + electron-builder; installers land in desktop/dist/
```

`scripts/stage.js` builds `desktop/app/` (gitignored): `main.js`, `preload.js`, `error.html` beside copies of
`platform/`, `shared/`, `games/` (minus every `test/`, `tools/`, `hf/`, `local/`, `node_modules/`), `CREDITS.md`,
and a `package.json` with the root runtime dependencies, then `npm install --omit=dev`. electron-builder packs
that folder (`directories.app: app`). The one `main.js` finds the server at `./platform/server/app.js` when
staged and `../platform/server/app.js` in dev. macOS builds are **ad-hoc signed** (`identity: "-"`; a fully unsigned app is refused as "damaged" on Apple Silicon)
and come as two `.dmg` files, `arm64` and `x64` (not universal: smaller downloads, no merge step); CI runs
`codesign --verify --deep --strict` on each so an unsigned build fails. Windows is an NSIS `Back-Alley-Arcade-Setup-<version>.exe`
(per-user install, desktop + Start-menu shortcuts). Neither is notarized or code-signed (see Signing below);
CI uploads them as 14-day artifacts (`.github/workflows/desktop.yml`). The icon is the iOS app icon
(`build/icon.png`, 1024 px); electron-builder converts it.

## First launch

- **Windows**: Defender Firewall asks whether to let Back Alley Arcade communicate. Tick **Private networks** and allow,
  or phones can't reach the room.
- **macOS**: asks to accept incoming network connections. Choose **Allow**.
- Warnings until the app is properly signed (#41):
  - macOS: an ad-hoc signature stops the "damaged" error, but other Macs still say "unidentified developer".
    Right-click the app, **Open**, then **Open** again; or System Settings, Privacy & Security, **Open Anyway**.
    Or `xattr -dr com.apple.quarantine "/Applications/Back Alley Arcade.app"`.
  - Windows SmartScreen: **More info**, then **Run anyway**.
- Firewall prompt dismissed by mistake on Windows? Windows Security, Firewall & network protection, **Allow an app
  through firewall**, tick **Back Alley Arcade** (or **Node.js** when running from a checkout) for Private.
- Phones still can't connect? The router may isolate clients (AP/client isolation, common on guest Wi-Fi): use a
  normal home network.
- Join address: on Windows the link/QR uses the LAN IP, not a `<name>.local` host (Windows hostnames have no `.local`).

## Signing

Real distribution needs an Apple Developer ID plus notarization (an owner decision, about $99/yr) and, for
Windows, a code-signing certificate. Tracked in #41. Until then: ad-hoc signed macOS, unsigned Windows.

## What the window allows

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; the preload script is empty.
- It loads only `http://127.0.0.1:<port>/`. Navigation to any other origin is blocked, and new windows are
  denied; `https:` links open in the system browser, nothing else does. Every permission request (camera, mic,
  location) is refused.
- One instance only: launching again focuses the running window.
- Port 5252 busy (or `PORT`)? The server takes a free port and the window follows it.
- If the server can't start, the window shows `error.html` with a friendly message (port blocked, firewall,
  reinstall) and the technical reason.
- F11 toggles fullscreen; Esc leaves it. Quitting the app stops the server (and any tunnel).
- Audio autoplay is allowed (`autoplay-policy: no-user-gesture-required`): the big screen has no click to
  unlock sound, and phones, not the TV, are the controllers.
