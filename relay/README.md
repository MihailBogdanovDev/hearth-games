# relay: room registry, signalling, relay fallback

A Cloudflare Worker plus two Durable Objects (docs/28 §Room registry). The cloud only introduces a phone to the
host app; game traffic goes phone <-> host directly (WebRTC) and uses the relay here only as a fallback.

- `src/core.js` pure logic (`RoomCore`, `GuessBucket`, `makeCode`), no Cloudflare APIs, unit tested.
- `src/worker.js` the adapter: routing, `RoomDO` (one room, one `RoomCore`), `GuardDO` (rate limits).
- Stores only `{ secret, createdAt, hostLeftAt }` for a room's lifetime; deleted 30 min after the host leaves (or after creation if none came), leaving a bare `{ expiredAt }` tombstone for 24 h. No names, no IPs on disk.
- Per room: max 16 phone sockets; per phone, relay frames 40 burst / 25 s and sig frames 30 burst / 5 s (over-rate frames dropped, not budgeted).

## Routes

| Route | What |
|---|---|
| `POST /api/rooms` | host registers: `{ code, hostSecret }` (6-char code). 20 rooms/hour per address. |
| `GET /api/rooms/:code` | `{ open: true }` or 404. 410 for a room that expired in the last 24 h (not counted as a guess). Wrong codes are counted per address (IPv4, or IPv6 /64: 8, then 8/min); 429 when limited. No service-wide bucket. |
| `GET /ws/:code?role=host` + `Sec-WebSocket-Protocol: hearth-host, <secret>` | host socket (403 on a wrong secret; the secret is never in the URL). A second host connection replaces the first. |
| `GET /ws/:code?role=phone` | phone socket. The phone id is chosen by the server. 404 (counted as a guess) for an unknown code. |
| `GET /api/stats/:code` | anonymous counters `{ phones, direct, relayed, relayMsgs }` (docs/28 R10). |
| anything else | static controller from `public/` (`ASSETS`). |

## Frames (JSON, max 64 KB each)

- phone -> host: `{t:"sig",data}` -> host gets `{t:"sig",from,data}`; `{t:"relay",frame}` -> host gets `{t:"relay",from,frame}`
- host -> phone: `{t:"sig",to,data}`, `{t:"relay",to,frame}`, `{t:"kick",to}` (phone gets `{t:"error",reason:"removed"}` and is closed),
  `{t:"path",to,kind:"direct"|"relayed"}` (counters only)
- WebRTC: a phone sends its offer and ICE candidates as `{t:"sig",data:{sdp}|{cand}}`; the host screen answers the same way (`{t:"sig",to,data}`).
  The host reports `path` `direct` when the data channel opens and `relayed` when a phone starts using (or falls back to) the relay, which feeds `stats()`.
  The WebSocket stays open either way: signalling while direct, the whole game while relayed.
- relay -> host: `{t:"phone-open",id,ip}`, `{t:"phone-close",id}`
- relay -> phone: `{t:"error",reason}` (`host offline`, or the daily relay allowance message)

Relayed frames (both directions) count toward 200k per room per UTC day. Signalling frames are not counted.

## The hosted controller (`public/`)

`npm run build` (`scripts/build-public.js`, no dependencies) copies the same controller page the host serves on the LAN into
`relay/public/` (gitignored): the page at `/index.html` (the SPA fallback serves it for `/<CODE>`), `transport.js`, `manifest.webmanifest`,
`sw.js`, `install.js`, `icons/`, `shared/*.js` and `vendor/` (nipplejs, fonts). The files that name `/controller/…` are rewritten to
root paths (the manifest's relative `start_url`/`scope`/`id` then resolve to `/`, and the service worker registers at scope `/`).
The hosted page never loads `/socket.io/socket.io.js`: `transport.js` speaks relay frames over `wss://<origin>/ws/<CODE>?role=phone`.
`npm test`, `npm run dev` and `npm run deploy` build first. Admin-phone game thumbnails (`/games/…`) are not shipped.

## Develop

```
cd relay
npm ci
npm test        # builds public/, then core unit tests + Miniflare end-to-end (real workerd, no Cloudflare account)
npm run dev     # builds public/, then wrangler dev on http://127.0.0.1:8787 (works offline, no account)
```

### Try it locally, end to end

```
cd relay && npm run dev                                         # terminal 1: the relay + hosted controller
HEARTH_REGISTRY_URL=http://127.0.0.1:8787 npm start -- --online # terminal 2 (repo root; Node 22+): host registers a room
```

The host prints `Online at http://127.0.0.1:8787   code XXXXXX`. Open `http://127.0.0.1:8787/<CODE>` in a browser (or a phone on the
same machine's address), type a name, join: the player appears in the lobby. On Windows, stop `wrangler dev` before `npm test`
(it holds `relay/public` open).

## Deploy

Live (ticket R11): **https://hearth-relay.hearth-couch.workers.dev** (Cloudflare account `4bda1edb7a6beb4a858f3a40e06a0d36`, workers.dev subdomain `hearth-couch`).
The custom domain is TBD until the owner picks the game name; then add it to `wrangler.toml` and update `platform/config.json` `registryUrl`,
the iOS `RelayConfig.host` and `desktop/electron-builder.yml`.

- **Locally:** `npx wrangler login` once, then `npm run deploy` in `relay/`.
- **CI:** `.github/workflows/relay-deploy.yml` tests and deploys on pushes to `main` that touch the relay or the files it serves
  (also runnable by hand via workflow_dispatch). It needs two repo secrets (Settings -> Secrets and variables -> Actions):
  `CLOUDFLARE_API_TOKEN` (Cloudflare dashboard -> My Profile -> API Tokens -> "Edit Cloudflare Workers" template, scoped to this account)
  and `CLOUDFLARE_ACCOUNT_ID`. Without the token the deploy step is skipped with a notice, not failed.
