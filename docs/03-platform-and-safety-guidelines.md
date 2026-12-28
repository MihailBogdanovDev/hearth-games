# 03 — Platform, Privacy & Safety Guidelines

Hearth is **local-first couch co-op**: it runs on one machine over a room's WiFi, players are
friends in the same room, and there are no accounts. That makes the risk profile *much* lighter
than a public online service — but "runs a web server on your laptop and invites phones to connect"
still has a real surface. This doc is the baseline every contributor (human or AI) works within.
**Not legal advice.**

## 1. Data & privacy (the good news: collect almost nothing)

- **No accounts, no PII.** A player supplies a **display name** (ephemeral, ≤ 12 chars) and nothing
  else. No email, no login, no location, no device IDs beyond a transient socket id.
- **No persistence by default.** Room state, players, and scores live in server memory and die when
  the process stops. **Nothing is written to disk about players.** If a game ever wants to persist
  (e.g. high scores), that's an explicit, reviewed decision — see rule below.
- **Data minimization is the default, not a feature.** A game module may only read the inputs the
  platform gives it (a player's name, color, and controller intents). It must not try to fingerprint
  the phone, read other sensors, or phone home.
- **No third-party calls from the client.** Big-screen and controller pages are **fully
  self-contained and offline-capable** (all libs vendored — see rule 4). No analytics, no CDN, no
  external fetch. What happens in the room stays in the room.

**If a game wants to persist anything** (leaderboards, saved progress): it must (a) store only
non-personal data or clearly-consented display names, (b) keep it in a scoped, documented location,
(c) be called out in the game's `game.json` + README, and (d) get owner review. Default answer is
"keep it in memory."

## 2. Network / LAN security

The threat model is "someone else on the same WiFi," not the public internet.

- **Bind intentionally.** The server listens on the LAN so phones can reach it. Document that Hearth
  should be run on a **trusted network** (home / the party's WiFi), not open public WiFi. A short
  in-README warning suffices for MVP.
- **Server is authoritative.** Clients send **intent only** (move vector, button press, menu choice);
  the server owns all state and validates every action. A malicious phone can, at worst, control its
  own player — never mutate another player, another game, or the room. Game modules must uphold this:
  **never trust a magnitude, index, or target coming from a controller** — clamp and validate it
  (the campfire game clamps input to `[-1,1]` and range-checks all actions; that's the pattern).
- **Lobby messages (docs/40).** A phone may send `character { id }` (one of the six ids) and `react { id }`
  (one of four ids, one a second). Both work in the lobby only, change only the sender, are rate-limited per
  socket and are dropped silently otherwise. `join` may carry a remembered `char`, checked the same way. The
  choice is kept in memory only.
- **Room codes are access control.** Joining requires the current room code (shown only on the big
  screen). Codes are short (party UX) so treat them as *low-friction*, not *secret* — the real
  boundary is "you're on our WiFi and can see the screen."
- **No remote code execution surface.** The server never `eval`s client data, never uses client input
  as a file path, and static file serving is confined to the `public/` and per-game asset dirs.
- **Plain HTTP on the LAN, by decision.** No self-signed certs (warnings train people to click
  through), no asking guests to trust a root CA, and no public-DNS-to-private-IP tricks (cloud
  dependency). So on the LAN the phone controller has no service worker, and its PWA install is
  manifest-only. The hosted https controller adds a network-only service worker (it caches and stores
  nothing; it only makes the browser offer install) — registered on https only. See 11 — Addendum A.
- **Rate-limit the cheap stuff** (join attempts, action spam) so one phone can't wedge a room. MVP:
  basic per-socket sanity limits; not a hardened DoS defense (it's your living room).

**Wi-Fi QR (offline mode).** The lobby can show a `WIFI:` QR so a phone joins the host's Wi-Fi before it
scans "scan to play". The SSID and password are the **host's** data, not a player's: they live in server
memory for this run only (never on disk; a "remember" option would need owner review), are shown only on
the host screen (`MSG.WIFI` and the `wifi` field of the room info go to the host connection only — never the
admin phone, a `/watch` viewer or a controller), are never logged, and the password reaches the host
screen only as the QR image. The saved password is read from the OS only on an explicit "Fetch from this
computer" click (macOS then shows its own approval prompt); detection runs through `execFile`, never a shell.

## 3. Content & audience

- **Family-friendly by default.** The shelf should be safe to open at a party with mixed company.
  Games with edgier content must be labeled in `game.json` (`content: "family" | "teen" | "party"`)
  so the lobby can show it. No sexual, hateful, or harassing content — this is a shared-room product.
- **Player-supplied text** (names, and any in-game text a game allows) is **untrusted**: escape it on
  render (never `innerHTML` raw), length-cap it, and let the host **remove, block or rename** a disruptive player.
  A basic profanity screen on names is a nice-to-have, not MVP-blocking.
- **Photosensitivity & accessibility.** Avoid strobe-like full-screen flashing; respect
  `prefers-reduced-motion`; don't make color the *only* signal (the campfire game gives each player a
  color *and* a name tag). See NFR-5 in 05.

## 4. Assets, licensing & offline-safety

- **Everything ships in-repo and works offline.** Client libraries are **vendored** (e.g. `nipplejs`,
  `socket.io` client) under a `vendor/` dir — no runtime CDN. This is both a privacy control (rule 1)
  and a reliability one (works with no internet at a party).
- **License hygiene.** Every third-party lib, font, sound, and sprite must have a license compatible
  with the repo and be recorded (a `CREDITS.md` or per-asset note). **No assets of unknown
  provenance.** Prefer MIT/CC0/CC-BY (with attribution) or original work.
- **Per-game assets are namespaced.** A game's art/audio live under `games/<id>/assets/` and are that
  game's responsibility to license and document — they never leak into another game.

## 5. Contributor conduct (this is a shared repo)

- Games are added by **us via pull requests** (no anonymous third-party uploads — see non-goals in
  01), so the review step is the moderation step.
- A reviewer checks a new/changed game against this doc: no PII, no external calls, inputs validated
  server-side, assets licensed, content labeled. This checklist is part of the PR template in
  [08](08-ai-driven-development.md).

## 6. Online mode (docs/28)

Online play (phones that are not on the host's Wi-Fi) is the one owner-approved exception to "no external
network" (rule 1 and §4). LAN mode is unchanged and never touches the internet. What changes online, and why
it is still safe (tests: `test/online-safety.test.js`, `test/registry-link.test.js`, `relay/test/`):

- **What leaves the house.** Only two destinations, both fixed: our own Worker origin (registration, the
  controller page, the room's WebSocket) and a public STUN server (WebRTC address discovery). No analytics, no
  CDN, no third-party fonts or scripts; the controller is served from our origin and vendors everything.
- **What the relay stores.** No names and no game messages. A room's record is
  `{ secret, createdAt, hostLeftAt, day, used }` (the last two: the day's relay count), deleted when the room expires
  (30 minutes after the host leaves, or after creation if no host ever came); only a bare `{ expiredAt }` tombstone
  remains for 24 hours, then nothing. For the limits per home (39) it also saves, under a salted
  hash of the host's address (never the address), that home's open room codes with their times and its frames today,
  plus the salt; a home's entry is deleted within a day of its last room. A room's open sockets carry what rebuilds
  the room after a sleep, until they close: each phone's internet address, and the host's (an IPv6 one cut to its
  /64), in readable form; never the host secret. The `/api/stats/:code`
  numbers are anonymous counters (phones, direct, relayed, relay messages): no names, ids or addresses. Frames
  are forwarded opaque and are never logged or stored. Other addresses held are in rate-limit buckets
  (memory, evicted) and, on the host, in memory for the wrong-code limits.
- **Names.** The host runs the name filter (`names.js`) on every join, whichever path it arrived on (LAN,
  WebRTC, relay). Names live in host memory only, as in LAN mode, and the host never logs a name or an address.
- **Host secret.** Issued once to the host app at registration. It is sent only on the host's own WebSocket,
  in the `Sec-WebSocket-Protocol` header (never in a URL, so it can't reach a URL log), and never to a phone,
  never in room info, never logged. Phones get a server-chosen id and cannot speak as host.
- **Guess limits.** Wrong room codes are limited in the Worker per address (IPv4, or an IPv6 /64; 8, then 8 a
  minute), and a wrong host secret also per room (60, then 1 a second). There is deliberately no service-wide
  bucket, which would let a few addresses lock everyone out, and an expired room answers 410 (not counted).
  Room creation is 20 per address per hour; a room takes at most 16 phones, and each phone's relay and
  signalling frames are rate limited in the Durable Object. On the host, a JOIN that arrives
  over the relay or WebRTC with a wrong code is counted by the same per-address buckets as a tunnel visitor.
- **Admin and ban.** The first human to join is the admin even online; an online admin may start, end and
  add or remove bots but never remove or block a human. Only the big screen does, with the × at a name, which offers two
  choices. **Remove** frees the seat and bans nothing: the phone says it was taken out and offers one button, Join again,
  which joins with the same name, token and last character; it never comes back without that press (or a new scan).
  **Block** keeps that phone's rejoin token (in memory, for as long as the room) out, also after a new room code; the
  phone says it cannot come back. A phone that had already lost its connection learns either on its next try. Never the
  internet address: everybody on one home Wi-Fi shares it, and a block would lock out the whole living room.
  **Known limit:** the token lives in the phone's `localStorage`, which the browser keeps per web address, so a block
  holds only at the address the phone was using. A phone blocked at the home address can come in through the online QR
  (another address), and the plain-IP link is another one too; on the website there is one address. So can someone who
  clears the page's storage or opens a private tab, while they have the room code. They have to be blocked again.
  After a new room code a removed (not blocked) phone that did not hear of it gets in once without the current one: the host
  remembers the last 64 removed tokens, in memory, for that alone.
- **Frames and floods.** Relay and WebRTC frames over 64 KB are dropped (in the Durable Object and in the
  bridge); text in actions is capped at 200 characters for every kind of conn; per-conn rate limits apply to
  relay and WebRTC conns exactly as to LAN sockets. Phones cannot send host-only messages (WebRTC bridging,
  Wi-Fi QR, going online, hosting).
- **Budget guard.** Each room may relay at most 200 000 messages a day; past that, phones are told to join
  from the host's Wi-Fi. This caps the cost of one abusive room.
- **WebRTC.** Browsers expose local addresses to a page only as mDNS `.local` host candidates; we do not
  change that. The data channel carries the same frames as the relay.
- **Service worker.** The controller's service worker on the https origin is network-only (it caches
  nothing), so no game or player data is stored by the browser.
- **Wi-Fi QR password.** The password the host types for the lobby Wi-Fi QR lives in host memory only; it is
  host-only data, never sent to phones, viewers or the relay, and never written to disk.

### Website (docs/38)

On the website the game server runs in the host's browser tab. The rules above hold, with these differences:

- **What the host's browser sees.** Players' names, and their internet addresses, because phones and watchers connect
  to it directly. Names and blocks stay in the tab's memory and are gone on reload or close.
- **What it keeps.** The room's code and host secret, in `sessionStorage`: this tab only, gone when the tab closes,
  never in an address and never logged. In `localStorage`, `hearth_lobby`: that the 3D lobby ran too slowly here
  and the simple one is shown, until someone switches the 3D one back on.
- **What phones keep.** As before, in `localStorage`: nickname, seat ID, last chosen character
  (`hearth_char`), last room code and controller settings.
- **What leaves.** Only requests to the site itself and to the STUN server. No accounts, cookies or analytics.
- **What players are told.** `/privacy` (`relay/pages/privacy.html`) says this in plain words. Change it when this
  changes.
- **Trust.** The host's browser is trusted for its own room only. The relay checks the host secret.


## MVP checklist

- [ ] Player data is name-only, in-memory, never written to disk.
- [ ] All client pages self-contained (vendored libs), zero external network calls.
- [ ] Server authoritative; all controller input clamped/validated; a phone can only move its own
      player.
- [ ] Player-supplied text escaped on render and length-capped.
- [ ] README warns: run on a trusted network.
- [ ] `CREDITS.md` lists every third-party asset + license.
- [ ] `game.json` carries a `content` label; lobby can show it.
- [ ] Host can remove or block a player.

## Sources
- [OWASP — Input validation cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html)
- [MDN — Same-origin policy & safe DOM (avoiding innerHTML XSS)](https://developer.mozilla.org/en-US/docs/Web/Security)
- [Socket.IO — production / hardening notes](https://socket.io/docs/v4/)
- [Creative Commons — license chooser (asset licensing)](https://creativecommons.org/choose/)
