# relay: room registry, signalling, relay fallback

A Cloudflare Worker plus two Durable Objects (docs/28 §Room registry). The cloud only introduces a phone to the
host app; game traffic goes phone <-> host directly (WebRTC) and uses the relay here only as a fallback.

- `src/core.js` pure logic (`RoomCore`, `GuessBucket`, `makeCode`), no Cloudflare APIs, unit tested.
- `src/worker.js` the adapter: routing, `RoomDO` (one room, one `RoomCore`), `GuardDO` (rate limits, and each home's open rooms and frames today).
- A room stores only `{ secret, createdAt, hostLeftAt, day, used }` (the last two: the day's relay allowance) for a room's lifetime; deleted 30 min after the host leaves (or after creation if none came), leaving a bare `{ expiredAt }` tombstone for 24 h. No names in storage. Internet addresses: each open socket carries one for as long as it is open (a sleeping room is rebuilt from it), and the limits per home are saved under a salted hash, gone within a day (docs/03).
- Limits per home (docs/39; a home is an IPv4 address or an IPv6 /64): 5 open rooms, 400,000 received frames a UTC day. The guard saves them under a salted hash of the address and deletes them within a day of the last room. A room that stops relaying tells its host `{t:"error",reason:"spent"}` once per connection, with `left`, the seconds until the reset (the phone's "used up" reason carries it too). A sender that does not stop is closed with 4029 (a phone after 300 dropped or unusable frames, a host past 1,000 in a burst or 250 a second).
- Sockets hibernate (docs/39 §1): a quiet room's object sleeps and is rebuilt from the socket attachments (a phone's holds its address; none holds the secret).
- Per room: max 16 phone sockets; per phone, relay frames 40 burst / 25 s and sig frames 30 burst / 5 s (over-rate frames dropped, not budgeted).

## Routes

| Route | What |
|---|---|
| `POST /api/rooms` | host registers: `{ code, hostSecret }` (6-char code). 20 rooms/hour per address; 429 `reason: "open-rooms"` while the home has 5 open. |
| `GET /api/rooms/:code` | `{ open: true }` or 404. 410 for a room that expired in the last 24 h (not counted as a guess). Wrong codes are counted per address (IPv4, or IPv6 /64: 8, then 8/min); 429 when limited. No service-wide bucket. |
| `GET /ws/:code?role=host` + `Sec-WebSocket-Protocol: hearth-host, <secret>` | host socket (403 on a wrong secret; the secret is never in the URL). A second host connection replaces the first. 429 for a sixth open room of one home. |
| `GET /ws/:code?role=phone` | phone socket. The phone id is chosen by the server. 404 (counted as a guess) for an unknown code. |
| `GET /api/stats/:code` | anonymous counters `{ phones, direct, relayed, relayMsgs }` (docs/28 R10). `relayMsgs` is in memory only: it starts again after the room has slept. |
| any `/api/` or `/ws/` route | 503 `{ error, reason: "allowance", resetAt }` when Cloudflare's free daily allowance is used up (`resetAt`: the next 00:00 UTC, in ms), `reason: "unavailable"` for any other failed room (docs/39 §4). |
| anything else | the website's static files from `public/` (`ASSETS`): controller, big-screen and watch pages, game files. |

## Frames (JSON, max 64 KB each)

- phone -> host: `{t:"sig",data}` -> host gets `{t:"sig",from,data}`; `{t:"relay",frame}` -> host gets `{t:"relay",from,frame}`
- host -> phone: `{t:"sig",to,data}`, `{t:"relay",to,frame}`, `{t:"kick",to}` (phone gets `{t:"error",reason:"removed"}` and is closed),
  `{t:"path",to,kind:"direct"|"relayed"}` (counters only)
- WebRTC: a phone sends its offer and ICE candidates as `{t:"sig",data:{sdp}|{cand}}`; the host screen answers the same way (`{t:"sig",to,data}`).
  The host reports `path` `direct` when the data channel opens and `relayed` when a phone starts using (or falls back to) the relay, which feeds `stats()`.
  The WebSocket stays open either way: signalling while direct, the whole game while relayed.
- relay -> host: `{t:"phone-open",id,ip}`, `{t:"phone-close",id}`, `{t:"error",reason:"spent",left}`, and `{t:"beat"}` every 5 min (ignored;
  sending it is how a dead connection is found out)
- relay -> phone: `{t:"error",reason}` (`host offline`, `too many messages` before a 4029 close (a host gets it too), or the daily relay allowance message)

Relayed frames (both directions) count toward 200k per room per UTC day. Signalling frames are not counted.

## The hosted pages (`public/`)

The build also publishes the website (docs/38): the big-screen page with its tab host, the watch page, the game files,
`/privacy` and `/credits.txt`. The Worker answers `/` with the big screen on a computer and the join page on a phone.

`npm run build` (`scripts/build-public.js`, no dependencies) copies the same controller page the host serves on the LAN into
`relay/public/` (gitignored): the page at `/index.html` (the SPA fallback serves it for `/<CODE>`), `transport.js`, `manifest.webmanifest`,
`sw.js`, `install.js`, `icons/`, `shared/*.js` and `vendor/` (nipplejs, fonts). The files that name `/controller/…` are rewritten to
root paths (the manifest's relative `start_url`/`scope`/`id` then resolve to `/`, and the service worker registers at scope `/`).
The hosted page never loads `/socket.io/socket.io.js`: `transport.js` speaks relay frames over `wss://<origin>/ws/<CODE>?role=phone`.
`npm test`, `npm run dev` and `npm run deploy` build first. The games' files, thumbnails included, are published under `/games/…`.
No other site may frame a page (`public/_headers`; the Worker sets the same on `/`).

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

### The website on your computer

```
cd relay && npm ci
node scripts/build-public.js && npx wrangler dev   # the same as npm run dev
```

Open `http://127.0.0.1:8787` and press **Start a room**. `scripts/website-e2e.js` (repo root) checks all of it in
headless Chrome.

## Deploy

Live (ticket R11): **https://backalleyarcade.com** (Cloudflare account `<account id>`, Worker `hearth-relay`).
The domain is attached in the dashboard, see `wrangler.toml`. It has one rate-limiting rule (Security > Security rules).
The workers.dev addresses are off, because they would go around that rule; the preview's is switched on
(`workers_dev = true` under `[env.preview]`) only while something is tried out.
The address is also in `platform/config.json` (`registryUrl`) and the iOS `RelayConfig.host`.

- **CI is the normal way** (below): it tests first. The `CLOUDFLARE_API_TOKEN` secret is set since 2026-12-25 (token
  `hearth-github-deploy`, expires 2027-12-25), so merging to `main` deploys **live**.
- **Locally:** `npx wrangler login` once, then `npm run deploy` in `relay/`. This goes **live** at once, from whatever
  is checked out. For the preview only: `node scripts/build-public.js && npx wrangler deploy --env preview`.
- **CI:** `.github/workflows/relay-deploy.yml` tests and deploys on pushes to `main` that touch the relay or the files it serves
  (also runnable by hand via workflow_dispatch). It needs two repo secrets (Settings -> Secrets and variables -> Actions):
  `CLOUDFLARE_API_TOKEN` (Cloudflare dashboard -> My Profile -> API Tokens -> "Edit Cloudflare Workers" template, scoped to this account)
  and `CLOUDFLARE_ACCOUNT_ID`. Without the token the deploy step is skipped with a notice, not failed.
- **Preview:** a manual run of that workflow on a branch other than `main` deploys only `hearth-preview` (`[env.preview]` in
  `wrangler.toml`), a copy with its own rooms, for trying a change on real phones before it is merged (docs/38 §7).
  This holds only when the branch contains this version of the workflow: an older branch still carries the old file,
  and a manual run there deploys **live**. Merge or rebase `main` into it first.

### Roll back

`wrangler rollback` puts the previous version back. It needs `npx wrangler login`. Run it in `relay/`:

```
npx wrangler rollback --env=""          # live
npx wrangler rollback --env preview     # the preview copy
```

Without `--env` it acts on **live**. The next deploy from `main` replaces it again, so revert the bad commit too.

**Do not roll back past the sleeping rooms (docs/39); fix forward.** Cloudflare keeps the sleeping sockets connected over a
code change, and the version before has no `webSocketMessage` handler: open rooms go deaf without closing, so nothing
tells anyone. If you do roll back past it, every host must reload the page.

### Try-out before a merge (the preview)

- Chrome and then Safari as host.
- An iPhone and an Android.
- One phone on mobile data.
- A full match of each game.
- A watcher in another home.
- Reload the host page in the middle of the lobby: same code, the phones come back.
- A slow connection (Bonk Brawl shows an empty screen while it loads: is a message needed?).
- If Chrome asks to allow connections to the local network: choose Allow.
