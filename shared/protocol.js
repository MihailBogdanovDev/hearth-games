// @ts-check
// The wire protocol shared by client and server. See docs/07 §"The wire protocol".
// Keep this small and stable — every game depends on it.
//
// Payload shapes (typed here so client + server agree at the boundary):
/**
 * @typedef {{ dx: number, dy: number, ax?: number, ay?: number }} InputMsg
 * @typedef {{ id: string, data?: unknown }} ActionMsg
 * @typedef {{ code: string, name: string, token?: string, char?: string }} JoinMsg
 * @typedef {{ id: string, slot: number, color: string }} JoinedMsg
 * @typedef {{ reason: string }} JoinErrMsg
 * @typedef {{ id: string, name: string, minPlayers: number, maxPlayers: number, bots: boolean, content: string, thumbnail: string | null }} GameCard
 * @typedef {{ id: string, name: string, slot: number, color: string, connected: boolean, bot: boolean, char: string | null }} RosterEntry
 * @typedef {{ code: string, url: string, qr: string, games: GameCard[], players: RosterEntry[], status: string }} RoomMsg
 * @typedef {{ players: RosterEntry[], status: string }} LobbyMsg
 * @typedef {"south" | "east" | "west" | "north" | "l1" | "r1"} ControlSlot
 * @typedef {{ id: string, label?: string, mode?: "hold" | "tap", color?: string, slot?: ControlSlot }} ControlButton
 * @typedef {{ stick?: boolean, buttons?: ControlButton[], readout?: string[], layout?: "gamepad", aimStick?: boolean, tilt?: boolean, panel?: boolean }} ControlScheme
 * @typedef {{ id: string, label: string, on?: boolean, off?: boolean }} PanelChoice
 * @typedef {{ max: number, placeholder?: string, submit?: string }} PanelInput
 * @typedef {{ key: string, title?: string, body?: string, big?: string, lines?: string[], timer?: number, choices?: PanelChoice[], input?: PanelInput, note?: string }} Panel
 * @typedef {{ id: string, controls: ControlScheme }} GameStartMsg
 * @typedef {{ state: unknown, events: unknown[] }} StateMsg
 * @typedef {{ result: Record<string, unknown> }} GameOverMsg
 */

export const MSG = {
  // screen (big display) <-> server
  HELLO: "hello", // screen -> server: I'm the big screen, set me up
  ROOM: "room", // server -> screen: { code, qr, games, players, status }
  PICK_GAME: "pick-game", // host -> server: { id } (preview/select)
  START: "start", // host -> server: { id } launch it
  END: "end", // host -> server: abort the active game back to the lobby
  KICK: "kick", // host -> server: { playerId, block? } block: this phone stays out for as long as the room lives
  REMOVED: "removed", // server -> controller: { blocked, code? } the big screen took you out, code: what to join again with; the connection closes right after
  ADD_BOT: "add-bot", // host -> server: {} — a lobby bot joins (docs/16)
  WIFI: "wifi", // host -> server: { ssid?, password?, security?, enabled?, fetch? } — the lobby Wi-Fi QR (docs/03 Wi-Fi QR); never the admin phone or a viewer
  ONLINE: "online", // host -> server: { on: boolean } — Play online (tunnel) on/off (docs/22 §1)

  // WebRTC direct path (docs/28 §Joining, R7): the host screen page owns the peer connections, the server bridges them
  RTC_SIGNAL: "rtc-signal", // server -> host screen: { from, data } a phone's offer / ICE candidate (via the relay)
  RTC_SIGNAL_OUT: "rtc-signal-out", // host screen -> server: { to, data } our answer / ICE candidate
  RTC_UP: "rtc-up", // host screen -> server: { cid } the data channel to phone cid opened
  RTC_MSG: "rtc-msg", // host screen -> server: { cid, frame } a frame the phone sent over the channel
  RTC_DOWN: "rtc-down", // host screen -> server: { cid } the channel closed
  RTC_OUT: "rtc-out", // server -> host screen: { cid, frame } a frame to send over that channel
  RTC_CLOSE: "rtc-close", // server -> host screen: { cid } the server closed that phone's direct conn (kick, new host screen, link stopped): close the peer

  // controller (phone) <-> server
  JOIN: "join", // controller -> server: { code, name, token?, char? } — char: the one this phone remembers (docs/40)
  JOINED: "joined", // server -> controller: { id, slot, color }
  JOIN_ERR: "join-err", // server -> controller: { reason }
  CONTROLS: "controls", // server -> controller: { scheme } (active game's control layout)
  INPUT: "input", // controller -> server: { dx, dy, ax?, ay? } (clamped server-side)
  ACTION: "action", // controller -> server: { id, data? }
  PANEL: "panel", // server -> ONE controller: a Panel, or null to clear it (docs/22 §3). Never broadcast.
  CHARACTER: "character", // controller -> server: { id } pick who you are (shared/crew.js), lobby only (docs/40)
  CHARACTER_NO: "character-no", // server -> controller: that pick came too fast and was not taken
  REACT: "react", // controller -> server: { id } a lobby reaction, one a second
  REACTED: "reacted", // server -> big screens and watchers only: { playerId, id }

  // broadcast to everyone in the room
  LOBBY: "lobby", // server -> all: { players, status }
  GAME_START: "game-start", // server -> all: { id, controls }
  STATE: "state", // server -> all: { state, events } every tick
  GAME_OVER: "game-over", // server -> all: { result }

  PING: "ping-rt", // both -> server: latency round-trip (ack)
};

// layout: "gamepad" places buttons by slot — a face-button diamond (south/east/west/north) on the
// right thumb + shoulder buttons (l1/r1) on the top edge. Unslotted buttons fill free slots in
// this order. See docs/07 §"The controls contract".
/** @type {ControlSlot[]} */
export const CONTROL_SLOTS = ["south", "east", "west", "north", "l1", "r1"];
// aimStick: true puts a second (aim) stick on the right half, so only the shoulders are left.
/** @type {ControlSlot[]} */
export const AIM_SLOTS = ["l1", "r1"];

export const TICK_HZ = 30; // default sim rate; a game may override via manifest.tickRate

// clamp a controller axis into [-1, 1] — never trust a magnitude from a phone
/** @param {unknown} n @returns {number} */
export const clampAxis = (n) => Math.max(-1, Math.min(1, Number(n) || 0));

// one rule for the server and the phone: the aim stick exists only on a gamepad with aimStick: true
/** @param {ControlScheme | null | undefined} c */
export const hasAimStick = (c) => !!c && c.layout === "gamepad" && c.aimStick === true;

// Tilt steering (docs/20 §3): a gamepad with a move stick may accept the phone's tilt (from the iOS app)
// as the move stick's dx. It travels as ordinary input, clamped by readInput like any stick.
/** @param {ControlScheme | null | undefined} c */
export const hasTilt = (c) => !!c && c.layout === "gamepad" && c.stick === true && c.tilt === true;

/** The stick payload with dx taken from tilt while TILT is on (clamped; a bad reading is straight).
 * @template {{ dx: number, dy: number }} T @param {T} p @param {boolean} on @param {unknown} tilt @returns {T} */
export function withTilt(p, on, tilt) {
  if (!on) return p;
  const t = typeof tilt === "number" && Number.isFinite(tilt) ? Math.max(-1, Math.min(1, tilt)) : 0;
  return { ...p, dx: t };
}

// an `input` payload → four clamped axes; ax/ay (the aim stick) are 0 unless the scheme has one
/** @param {unknown} v @param {boolean} aim @returns {{ dx: number, dy: number, ax: number, ay: number }} */
export function readInput(v, aim) {
  const o = /** @type {Partial<InputMsg>} */ (v && typeof v === "object" ? v : {});
  return { dx: clampAxis(o.dx), dy: clampAxis(o.dy), ax: aim ? clampAxis(o.ax) : 0, ay: aim ? clampAxis(o.ay) : 0 };
}

// Gamepad layout: map each button to a slot. Explicit `slot`s win; unslotted buttons take the
// free slots in `slots` order (AIM_SLOTS for an aim-stick pad). Unknown/duplicate slots are treated
// as unslotted, and buttons past the last slot are dropped (conformance rejects both, so this is
// only a safety net).
/** @param {ControlButton[]} buttons @param {ControlSlot[]} [slots] @returns {{ button: ControlButton, slot: ControlSlot }[]} */
export function assignSlots(buttons, slots = CONTROL_SLOTS) {
  const taken = new Set();
  /** @type {(ControlSlot | null)[]} */
  const picked = buttons.map((b) => {
    if (b.slot && slots.includes(b.slot) && !taken.has(b.slot)) { taken.add(b.slot); return b.slot; }
    return null;
  });
  const free = slots.filter((s) => !taken.has(s));
  /** @type {{ button: ControlButton, slot: ControlSlot }[]} */
  const out = [];
  buttons.forEach((button, i) => {
    const slot = picked[i] || free.shift();
    if (slot) out.push({ button, slot });
  });
  return out;
}

// ---- always-on pad (docs/20 §1) ----
// A portrait page draws the landscape gamepad turned ±90°. Sticks measure in screen space, so their
// vector is rotated back into pad space before it is sent. Screen and pad vectors are { dx: right+,
// dy: down+ }. +90 = the pad turned clockwise (phone held with its top to the left).

/** @param {{ dx: unknown, dy: unknown }} v @param {number} deg 0, 90 or -90 (anything else = 0) */
export function turnVector(v, deg) {
  const dx = Number.isFinite(v && v.dx) ? /** @type {number} */ (v.dx) : 0;
  const dy = Number.isFinite(v && v.dy) ? /** @type {number} */ (v.dy) : 0;
  if (deg === 90) return { dx: dy, dy: -dx };
  if (deg === -90) return { dx: -dy, dy: dx };
  return { dx, dy };
}

/** Which way to draw the pad: landscape never turns; portrait follows the iOS app's grip hint, else the
 * phone's saved ⟲ choice, else +90. @param {{ portrait: boolean, saved?: unknown, native?: unknown }} o
 * @returns {0 | 90 | -90} */
export function padTurn(o) {
  if (!o.portrait) return 0;
  const ok = (/** @type {unknown} */ d) => d === 90 || d === -90;
  if (ok(o.native)) return /** @type {90 | -90} */ (o.native);
  if (ok(o.saved)) return /** @type {90 | -90} */ (o.saved);
  return 90;
}

// ---- phone panels (docs/22 §3) ----
// A game's getPanel(player) is untrusted text bound for one phone: coerce + cap everything here, once.
/** @param {unknown} v @param {number} n */
const str = (v, n) => noCtl(typeof v === "string" || typeof v === "number" ? String(v) : "", " ").slice(0, n);
/** @param {string} s @param {string} rep control characters (< 0x20, 0x7f) become `rep` */
const noCtl = (s, rep) => Array.from(s, (c) => { const k = c.charCodeAt(0); return k < 32 || k === 127 ? rep : c; }).join("");

/** A safe Panel from whatever a game returned, or null (no panel). Pure; never throws.
 * @param {unknown} p @returns {Panel | null} */
export function sanitizePanel(p) {
  if (!p || typeof p !== "object") return null;
  const o = /** @type {Record<string, any>} */ (p);
  /** @type {Panel} */
  const out = { key: str(o.key, 60) };
  if (o.title != null) out.title = str(o.title, 60);
  if (o.body != null) out.body = str(o.body, 300);
  if (o.big != null) out.big = str(o.big, 40);
  if (o.note != null) out.note = str(o.note, 120);
  if (Array.isArray(o.lines)) out.lines = o.lines.slice(0, 12).map((l) => str(l, 120));
  if (typeof o.timer === "number" && Number.isFinite(o.timer) && o.timer >= 0) out.timer = o.timer;
  if (Array.isArray(o.choices)) {
    out.choices = o.choices.slice(0, 12).filter((c) => c && typeof c === "object").map((c) => {
      /** @type {PanelChoice} */
      const ch = { id: str(c.id, 60), label: str(c.label, 60) };
      if (c.on) ch.on = true;
      if (c.off) ch.off = true;
      return ch;
    });
  }
  if (o.input && typeof o.input === "object") {
    const max = Number(o.input.max);
    /** @type {PanelInput} */
    const inp = { max: Number.isFinite(max) ? Math.max(1, Math.min(200, Math.floor(max))) : 200 };
    if (o.input.placeholder != null) inp.placeholder = str(o.input.placeholder, 60);
    if (o.input.submit != null) inp.submit = str(o.input.submit, 30);
    out.input = inp;
  }
  return out;
}

/** An action's string data, made safe for any game: control chars out, 200 chars max (docs/22 §3). Other types pass through.
 * @param {unknown} d */
export const cleanActionData = (d) => (typeof d === "string" ? noCtl(d, "").slice(0, 200) : d);

/** What one phone may see of a tick's state: only its own `players[]` entry (docs/28 §Per-phone slices). Pure, never throws.
 * @param {unknown} state @param {string} id @returns {{ players: object[] }} */
export function phoneSlice(state, id) {
  const list = state && typeof state === "object" ? /** @type {{ players?: unknown }} */ (state).players : null;
  if (!Array.isArray(list)) return { players: [] };
  const mine = list.find((p) => p && typeof p === "object" && p.id === id);
  return { players: mine ? [mine] : [] };
}

/** Input diet (docs/28 §Input diet): decides which sampled stick frames are worth a message. Pure; the caller supplies the clock.
 * Sends on change (capped at `hz`), a keep-alive while held, and exactly one zero frame on release (even inside the cap window).
 * `passthrough` (LAN, where messages are free) sends every held frame like the pre-diet 30 Hz loop; the release zero stays single.
 * A 5 ms tolerance on the gaps keeps a 20 Hz timer's jitter from halving the rate.
 * @param {{ hz?: number, keepAliveHz?: number, passthrough?: boolean }} [o] */
export function makeInputDiet({ hz = 20, keepAliveHz = 4, passthrough = false } = {}) {
  const minGap = 1000 / hz, keepGap = 1000 / keepAliveHz;
  /** @type {string | null} */ let lastKey = null;
  let lastAt = -Infinity, wasHeld = false;
  /** @param {InputMsg} p */
  const key = (p) => [p.dx, p.dy, p.ax, p.ay].map((v) => (Math.round((Number(v) || 0) * 100) / 100) + 0).join(",");
  return {
    /** @param {number} now @param {InputMsg} payload @param {boolean} held @returns {InputMsg | null} */
    next(now, payload, held) {
      if (!held && wasHeld) {
        wasHeld = false; lastAt = now;
        /** @type {InputMsg} */ const zero = { dx: 0, dy: 0 };
        if ("ax" in payload || "ay" in payload) { zero.ax = 0; zero.ay = 0; }
        lastKey = key(zero);
        return zero;
      }
      wasHeld = held;
      if (!held) return null;
      const k = key(payload), since = now - lastAt;
      if (passthrough || (k !== lastKey && since >= minGap - 5) || since >= keepGap) { lastKey = k; lastAt = now; return payload; }
      return null;
    },
  };
}

/**
 * How long to send no relay frames after the room service said the allowance is used up (docs/39 §3): the relay's
 * `left` seconds on our own monotonic clock. An old relay sends none: until the UTC day changes here.
 * @param {unknown} left @param {() => number} now monotonic ms
 * @returns {{ ms: number | null, on: () => boolean }} ms: how long it was at the start, null when not known
 */
export function quietFor(left, now) {
  if (!Number.isInteger(left)) {
    const day = () => Math.floor(Date.now() / 86_400_000), said = day();
    return { ms: null, on: () => day() === said };
  }
  const ms = Math.min(86_400, Math.max(0, /** @type {number} */ (left))) * 1000, end = now() + ms;
  return { ms, on: () => now() < end };
}

/** What a person reads when the room service has used up the day's free allowance (docs/39 §4).
 * @param {unknown} resetAt ms, when it starts again (the next 00:00 UTC) */
export function allowanceMessage(resetAt) {
  const at = Number(resetAt) || Math.ceil(Date.now() / 86_400_000) * 86_400_000;
  return `Today's free online time is used up. It starts again at ${new Date(at).toTimeString().slice(0, 5)}.`; // local time
}
