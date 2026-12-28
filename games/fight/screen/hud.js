// @ts-check
// Bonk Brawl HUD (docs/34 §7): the 2D layer drawn over the WebGL canvas, OUTSIDE the Comic post pass (so it stays crisp). One entry point, drawHud(g, w, h, st, o), draws whatever the broadcast
// state says: the pick screen (animals + the mode the chooser holds, each pick with its move card), the move names (docs/42 §7), the arcade top bars (health with its red recoverable part, a thin guard bar, name, animal, round pips, the clock), the Tag
// partner's portrait and bar under the active bar, the ult meter at the bottom (it pulses when full or a Last Stand is ready), the callouts and hit bursts fx.js holds, the ult cinematic's
// letterbox, the bracket card between matches and the champion with awards. Text drawn from the game is capped and stripped (capText): player names reach the canvas, never innerHTML.
// No announcer: every callout is text. Nothing here owns state.

import { ULT_IMPACT_S } from "./cam3d.js";
import { ultPair } from "./cine.js";
import { NAMES, moveName } from "../names.js";

const INK = "#130e1d", PAPER = "#ece2d1", GOLD = "#ffd23f", DIM = "rgba(10,11,16,.72)";
const CHAR_COLOR = /** @type {Record<string, string>} */ ({ snaps: "#8fd16a", dart: "#e8c04a", riot: "#d98c5f", ringo: "#b8a2e8", silk: "#e88fb3", christy: "#7ed3e0" });
const ANIMALS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
/** The two corners' colours (arena3d.js CORNER): side a is red, side b blue. */
export const CORNER = /** @type {Record<string, string>} */ ({ a: "#e5512f", b: "#5a78ee" });
/** A finisher's name is up for this long from the start of its scene (s). */
const FINISH_NAME_S = 1.1;
/** A star's top stays this far down (units of 1080): under the health bars and the called names. */
const STAR_TOP = 190;
/** Where a hit's star sits beside its victim (m): at this height over his feet, this far to the side of his middle (plus its own reach). */
const STAR_HEAD_M = 1.6, STAR_SIDE_M = 0.6;
/** The Tag partner's block under the active bar (units of 1080): how far down its middle is, its height above and below that, the portrait's radius, its bar's width and the gap between. */
const BENCH = { y: 207, up: 22, down: 33, r: 22, bar: 260, gap: 12 };
/** The small call-outs' rows (units of 1080): the first one's middle under the name, or in Tag (where the heads pass under the names) above the ult meter, and the step between rows. */
const CALL_TOP = 204, CALL_UNDER_BADGE = 278, CALL_TAG_BOTTOM = 970, CALL_STEP = 66;
/** Health colours: fine, hurt, in danger; the red recoverable part; the Last Stand red. */
const HP_OK = "#5ee06b", HP_MID = "#f0d23c", HP_LOW = "#ff8a2a", RECOVER = "#e0344f", LAST = "#ff2b3a";
/** Callout text heights as a fraction of the screen's height (docs/34 §7: at least 4 %). */
export const CALLOUT_H = { big: 0.12, mid: 0.08, small: 0.05 };

/** m:ss, rounded up like a ring clock. @param {number} s */
export function clockText(s) { const n = Math.max(0, Math.ceil(Number.isFinite(s) ? s - 1e-9 : 0)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`; }
/** Text from the game or a player, made safe for the screen and capped: control characters become spaces, markup characters go. @param {unknown} s @param {number} max */
export function capText(s, max) { return String(s ?? "").replace(/\p{Cc}/gu, " ").replace(/[<>&"]/g, "").trim().slice(0, max); }
/** The health bar's segments as fractions of the bar: `hp` is drawn 0..hp, the red recoverable part from hp to `redTo` (= hp + red, never past 1). @param {number} hpPct @param {number} red */
export function barFill(hpPct, red) {
  const c = (/** @type {number} */ v) => Math.max(0, Math.min(1, (Number.isFinite(v) ? v : 0) / 100)), hp = c(hpPct);
  return { hp, redTo: Math.min(1, hp + c(red)) };
}
/** The round pips: one per round needed to win the match, true for a round won. @param {number} wins @param {number} toWin */
export function pips(wins, toWin) {
  const n = Math.max(1, Math.min(5, Math.round(Number.isFinite(toWin) ? toWin : 2)));
  return Array.from({ length: n }, (_, i) => i < (Number.isFinite(wins) ? wins : 0));
}
/** The ult meter's glow, 0..1 at time `t` (s): 0 unless the meter is full (100) or a Last Stand is ready; then a steady 2 Hz pulse. @param {number} ult 0..100 @param {number} t @param {boolean} [lastStandReady] */
export function meterPulse(ult, t, lastStandReady = false) {
  if (!(lastStandReady || ult >= 100)) return 0;
  return 0.5 + 0.5 * Math.sin((Number.isFinite(t) ? t : 0) * Math.PI * 4);
}
/** A callout for a server event, or null: `text`, how long it stays (`ms`), `big` (centre of the screen) or small (over the fighter it concerns, `at` the event's spot), `row` (big ones stack),
 * `color`. COMBO only from 3 hits up; LAST STAND only when the charge becomes ready (not when it is spent).
 * @param {any} e @returns {{ text: string, ms: number, big: boolean, row: number, color: string, id?: string, at?: { x: number, y: number } } | null} */
export function callout(e) {
  if (!e || typeof e.t !== "string") return null;
  const at = Number.isFinite(e.x) && Number.isFinite(e.y) ? { x: e.x, y: e.y } : undefined;
  const big = (/** @type {string} */ text, /** @type {number} */ ms, /** @type {string} */ color, row = 0) => ({ text, ms, big: true, row, color });
  const small = (/** @type {string} */ text, /** @type {string} */ color, /** @type {string | undefined} */ id, ms = 900) => ({ text, ms, big: false, row: 0, color, id: typeof id === "string" ? id : undefined, at });
  switch (e.t) {
    case "round": return Number.isFinite(e.round) ? big(`ROUND ${e.round | 0}`, 1000, PAPER) : null;
    case "fight": return big("FIGHT!", 800, GOLD);
    case "ko": return big("KO!", 1800, "#ff5a4d");
    case "timeup": return big("TIME!", 1600, GOLD);
    case "perfect": return big("PERFECT", 1800, "#7ee0ff", 1);
    case "sudden": return big("SUDDEN DEATH", 1500, "#ff5a4d");
    case "lastStand": return e.on ? small("LAST STAND!", "#ff5a4d", e.id, 1400) : null;
    case "combo": return Number.isFinite(e.n) && e.n >= 3 ? small(`COMBO ×${e.n | 0}`, GOLD, e.on) : null;
    case "tech": return small("TECH!", "#7ee0ff", e.on);
    case "counter": return small("COUNTER!", GOLD, e.on);
    case "guardCrush": return small("GUARD CRUSH", "#ff9d4d", e.on, 1100);
    case "wall": return small("WALL!", "#9fe870", e.on);
    default: return null;
  }
}
/** The state the HUD shows during the ult cinematic: the damage is already in the server's state, but the bars (and the round pips) hold their values from before the hit until the shot ends (R23).
 * @param {any} st the live state @param {any} prev the last state before the cinematic began @returns {any} */
export function heldState(st, prev) {
  if (!st || !prev || !Array.isArray(st.fighters)) return st;
  const was = new Map((prev.fighters || []).map((/** @type {any} */ f) => [f.id, f]));
  return {
    ...st,
    fighters: st.fighters.map((/** @type {any} */ f) => { const p = /** @type {any} */ (was.get(f.id)); return p ? { ...f, hpPct: p.hpPct, red: p.red } : f; }),
    match: st.match && prev.match ? { ...st.match, wins: prev.match.wins } : st.match,
  };
}

const cap1 = (/** @type {string} */ s) => s.charAt(0).toUpperCase() + s.slice(1);

/** @typedef {{ clock: number, names: Record<string, string>, project: (p: { x: number, y: number, z: number }) => { x: number, y: number } | null,
 *   popups: any[], bursts: any[], bodies?: any[], calls?: { id: string, text: string, age: number }[], flash?: { at: { x: number, y: number } | null, a: number } | null, cine?: { t: number } | null, replay?: { stage: string, angle: number } | null, reduced?: boolean }} HudOpts */

// ---------- small drawing helpers ----------

/** @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} w @param {number} h @param {number} r */
function rr(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
const fontOf = (/** @type {number} */ size) => `800 ${Math.max(8, Math.round(size))}px system-ui, -apple-system, "Segoe UI", sans-serif`;
/** Fit text into `maxW`: shrink from `size` down to `min`, then cut with an ellipsis. @param {CanvasRenderingContext2D} g @param {string} s @param {number} maxW @param {number} size @param {number} min */
function fit(g, s, maxW, size, min) {
  const wide = (/** @type {string} */ t, /** @type {number} */ px) => { g.font = fontOf(px); return g.measureText(t).width; };
  let px = Math.round(size);
  while (px > Math.round(min) && wide(s, px) > maxW) px--;
  if (wide(s, px) <= maxW) return { s, px };
  const c = [...s];
  while (c.length > 1 && wide(`${c.join("")}…`, px) > maxW) c.pop();
  return { s: `${c.join("")}…`, px };
}
/** @param {CanvasRenderingContext2D} g @param {string} s @param {number} x @param {number} y @param {number} size @param {string} color @param {CanvasTextAlign} [align] @param {boolean} [outline] */
function txt(g, s, x, y, size, color, align = "left", outline = false) {
  g.font = fontOf(size); g.textAlign = align; g.textBaseline = "middle";
  if (outline) { g.lineWidth = Math.max(2, size * 0.16); g.lineJoin = "round"; g.strokeStyle = INK; g.strokeText(s, x, y); }
  g.fillStyle = color; g.fillText(s, x, y);
}
/** @param {CanvasRenderingContext2D} g @param {number} cx @param {number} cy @param {number} r @param {number} spikes @param {number} inner @param {number} rot @param {number} [wob] */
function star(g, cx, cy, r, spikes, inner, rot, wob = 0) {
  g.beginPath();
  for (let i = 0; i < spikes * 2; i++) { const a = rot + (i * Math.PI) / spikes, rad = i % 2 ? r * inner : r * (1 + wob * (((i * 7) % 5) - 2) / 10); g.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad); }
  g.closePath();
}
/** A simple cartoon portrait: the animal's colour, eyes, the initial. @param {CanvasRenderingContext2D} g @param {number} cx @param {number} cy @param {number} r @param {string} char @param {boolean} [grey] */
function portrait(g, cx, cy, r, char, grey = false) {
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fillStyle = grey ? "#6b6760" : CHAR_COLOR[char] || "#ffd9a0"; g.fill(); g.lineWidth = Math.max(2, r * 0.1); g.strokeStyle = INK; g.stroke();
  const img = grey ? null : faceImage(char), head = HEAD[char];
  if (img && head) { // his head, inside the ring
    g.save(); g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.clip(); g.drawImage(img, head[0] - head[2] / 2, Math.max(0, head[1] - head[2] / 2), head[2], head[2], cx - r, cy - r, 2 * r, 2 * r); g.restore();
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    return;
  }
  g.fillStyle = INK;
  for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * r * 0.36, cy - r * 0.2, r * 0.1, 0, Math.PI * 2); g.fill(); }
  txt(g, grey ? "KO" : capText(char, 1).toUpperCase(), cx, cy + r * 0.38, r * 0.55, INK, "center");
}

/** Where each head is in his picture (512 x 640): the middle, then the side of the square round it. */
const HEAD = /** @type {Record<string, [number, number, number]>} */ ({ snaps: [250, 155, 300], dart: [308, 262, 270], riot: [276, 170, 300], ringo: [324, 160, 290], silk: [276, 172, 280], christy: [216, 185, 230] });
/** @type {Map<string, HTMLImageElement>} the pictures, kept for the page */ const faces = new Map();
/** A character's picture once it is there; null before that, for a name we do not know, and in tests (no Image): then the drawn badge stands in. @param {string} char */
export function faceImage(char) {
  if (typeof Image === "undefined" || !Object.hasOwn(HEAD, char)) return null;
  let img = faces.get(char);
  if (!img) { img = new Image(); img.src = new URL(`../assets/faces/${char}.webp`, import.meta.url).href; faces.set(char, img); }
  return img.complete && img.naturalWidth ? img : null;
}

/** @param {any} o @param {string} id @param {any} st */
function nameOf(o, id, st) {
  const n = o.names && o.names[id];
  if (n) return capText(n, 12);
  if (/^t\d+$/.test(id)) return `TEAM ${id.slice(1)}`; // a Tag entrant
  const ch = (st.bracket && st.bracket.chars && st.bracket.chars[id]) || (st.fighters || []).find((/** @type {any} */ f) => f.id === id)?.char || (st.pick && st.pick.picks || []).find((/** @type {any} */ f) => f.id === id)?.char;
  return ch ? `${cap1(capText(ch, 10))} (bot)` : "Bot";
}

/** The small stick arrow before a name on a move card: a dot (stick at rest), sideways (toward: points at the other side) or up. @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} s @param {string} slot @param {boolean} mirror */
function stickArrow(g, x, y, s, slot, mirror) {
  if (slot === "ULT") return; // a button of its own, no stick
  const r = s / 2, m = mirror ? -1 : 1;
  g.beginPath();
  if (slot === "S_OWN") g.arc(x, y, r * 0.55, 0, Math.PI * 2);
  else { // an arrow pointing toward (+x, mirrored) or up: [along, across]
    const up = slot === "S_UP";
    [[1, 0], [0.05, -0.85], [0.05, -0.32], [-1, -0.32], [-1, 0.32], [0.05, 0.32], [0.05, 0.85]].forEach(([p, q], i) => {
      const px = x + (up ? q : p * m) * r, py = y + (up ? -p : q) * r;
      if (i) g.lineTo(px, py); else g.moveTo(px, py);
    });
    g.closePath();
  }
  g.lineWidth = Math.max(2, s * 0.22); g.lineJoin = "round"; g.strokeStyle = INK; g.stroke(); g.fillStyle = PAPER; g.fill();
}
/** An animal's four names, each with its arrow, the finisher in gold. `x` is the card's outer edge, `right` mirrors it. @param {CanvasRenderingContext2D} g @param {string} char @param {number} x @param {number} y the first row's middle @param {number} size @param {number} pitch @param {boolean} [right] */
function moveCard(g, char, x, y, size, pitch, right = false) {
  const names = /** @type {Record<string, Record<string, string>>} */ (NAMES)[char]; if (!names) return;
  const m = right ? -1 : 1;
  ["S_OWN", "S_FWD", "S_UP", "ULT"].forEach((slot, i) => {
    stickArrow(g, x + m * size * 0.45, y + i * pitch, size * 0.9, slot, right);
    txt(g, names[slot], x + m * size * 1.3, y + i * pitch, size, slot === "ULT" ? GOLD : PAPER, right ? "right" : "left", true);
  });
}

// ---------- the fight HUD ----------

/** One health bar: anchored at its inner end (toward the clock) so damage eats toward the screen's edge. @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} w @param {number} h @param {boolean} left the left-hand bar @param {number} hpPct @param {number} red @param {boolean} last Last Stand ready @param {number} pulse */
function healthBar(g, x, y, w, h, left, hpPct, red, last, pulse) {
  const f = barFill(hpPct, red);
  rr(g, x, y, w, h, h * 0.3); g.fillStyle = "rgba(0,0,0,.6)"; g.fill();
  const seg = (/** @type {number} */ from, /** @type {number} */ to, /** @type {string} */ color) => {
    if (to <= from) return;
    const sx = left ? x + w - to * w : x + from * w; g.fillStyle = color; g.fillRect(sx, y + 3, Math.max(1, (to - from) * w), h - 6);
  };
  seg(0, f.hp, last ? LAST : f.hp < 0.25 ? HP_LOW : f.hp < 0.5 ? HP_MID : HP_OK);
  seg(f.hp, f.redTo, RECOVER);
  if (last && pulse > 0) { g.globalAlpha = 0.35 * pulse; seg(0, f.hp, "#fff"); g.globalAlpha = 1; }
  rr(g, x, y, w, h, h * 0.3); g.lineWidth = 4; g.strokeStyle = INK; g.stroke();
}

/** The fighters a side's HUD shows: the active one, and its Tag partner (the other member of the side). While nobody is active (the 30 t
 * auto-in window after a KO, or the team is out) the bars stay on the last active one: the member still on stage (the bench waits past the edge).
 * @param {any} st @param {string} side */
function sideOf(st, side) {
  const all = (st.fighters || []).filter((/** @type {any} */ f) => f.side === side);
  const half = Number(st.stage?.half) || 4.5;
  const act = all.find((/** @type {any} */ f) => f.active !== false) || all.find((/** @type {any} */ f) => Math.abs(Number(f.x) || 0) <= half + 1e-6) || all[0];
  return { act, partner: all.length > 1 ? all.find((/** @type {any} */ f) => f !== act) : null };
}

/** @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} w @param {number} h @param {HudOpts} o */
function fightHud(g, st, u, w, h, o) {
  const cx = w / 2, m = st.match, barW = Math.max(200 * u, cx - 170 * u - 48 * u), barH = 46 * u, y0 = 34 * u;
  ["a", "b"].forEach((side, i) => {
    const { act: f, partner } = sideOf(st, side); if (!f) return;
    const left = i === 0, x = left ? 48 * u : w - 48 * u - barW;
    const last = f.lastStand === "ready", pulse = meterPulse(f.ult, o.clock, last);
    healthBar(g, x, y0, barW, barH, left, f.hpPct, f.red, last, pulse);
    // guard: a thin bar right under health, the same anchor
    const gf = Math.max(0, Math.min(1, (Number(f.guard) || 0) / 100)), gy = y0 + barH + 6 * u, gh = 9 * u, gw = barW * 0.7, gx = left ? x + barW - gw : x;
    rr(g, gx, gy, gw, gh, gh / 2); g.fillStyle = "rgba(0,0,0,.55)"; g.fill();
    if (gf > 0) { rr(g, left ? gx + gw - gw * gf : gx, gy, Math.max(gh, gw * gf), gh, gh / 2); g.fillStyle = gf < 0.3 ? "#ff6a4d" : "#c9a227"; g.fill(); }
    // name and animal at the outer end, the round pips at the inner end
    const nameX = left ? x : x + barW, al = /** @type {CanvasTextAlign} */ (left ? "left" : "right");
    txt(g, nameOf(o, f.id, st), nameX, gy + gh + 26 * u, 32 * u, PAPER, al, true);
    txt(g, cap1(capText(f.char, 10)).toUpperCase(), nameX, gy + gh + 56 * u, 22 * u, CHAR_COLOR[f.char] || "#cfc8ba", al, true);
    if (m) pips(m.wins ? m.wins[side] : 0, m.toWin).forEach((won, k) => {
      g.beginPath(); g.arc(left ? x + barW - 14 * u - k * 28 * u : x + 14 * u + k * 28 * u, gy + gh + 22 * u, 10 * u, 0, Math.PI * 2);
      g.fillStyle = won ? GOLD : "rgba(0,0,0,.55)"; g.fill(); g.lineWidth = 3 * u; g.strokeStyle = won ? INK : "rgba(236,226,209,.55)"; g.stroke();
    });
    // Tag: the partner's portrait and bar under the active bar
    if (partner) {
      const py = BENCH.y * u, r = BENCH.r * u, out = partner.out === true, pbw = BENCH.bar * u, pbx = left ? x + 2 * r + BENCH.gap * u : x + barW - 2 * r - BENCH.gap * u - pbw;
      portrait(g, left ? x + r : x + barW - r, py, r, partner.char, out);
      healthBar(g, pbx, py - 9 * u, pbw, 18 * u, left, out ? 0 : partner.hpPct, out ? 0 : partner.red, false, 0);
      txt(g, out ? "KO" : "BENCH", left ? pbx + 6 * u : pbx + pbw - 6 * u, py + 24 * u, 15 * u, "#cfc8ba", al);
    }
  });
  // the move cards, while round 1 is being announced: on the floor between the feet and the ult meters, the one place where no body is at 16:9 or 4:3
  if (m && m.phase === "intro" && m.round === 1) ["a", "b"].forEach((side, i) => {
    const { act: f } = sideOf(st, side); if (!f) return;
    const cardW = 330 * u, x = i ? w - 48 * u - cardW : 48 * u;
    rr(g, x, h - 232 * u, cardW, 156 * u, 18 * u); g.fillStyle = DIM; g.fill(); g.lineWidth = 4 * u; g.strokeStyle = CORNER[side]; g.stroke();
    moveCard(g, f.char, i ? x + cardW - 18 * u : x + 18 * u, h - 208 * u, 30 * u, 36 * u, i === 1);
  });
  // the clock box
  const bw = 250 * u;
  rr(g, cx - bw / 2, 20 * u, bw, 96 * u, 22 * u); g.fillStyle = DIM; g.fill(); g.lineWidth = 4 * u; g.strokeStyle = PAPER; g.stroke();
  txt(g, m && m.sudden ? "SUDDEN" : m ? `ROUND ${Math.max(1, m.round | 0)}` : "", cx, 42 * u, 22 * u, GOLD, "center");
  txt(g, m ? (m.sudden ? "POW!" : clockText(m.clock)) : "", cx, 82 * u, 52 * u, PAPER, "center");
  // the ult meters, bottom corners
  ["a", "b"].forEach((side, i) => {
    const { act: f } = sideOf(st, side); if (!f) return;
    const left = i === 0, mw = Math.min(560 * u, w * 0.3), mh = 28 * u, x = left ? 48 * u : w - 48 * u - mw, y = h - 64 * u;
    const last = f.lastStand === "ready", full = f.ult >= 100, pulse = meterPulse(f.ult, o.clock, last);
    rr(g, x, y, mw, mh, mh / 2); g.fillStyle = "rgba(0,0,0,.6)"; g.fill();
    const fl = last || full ? 1 : Math.max(0, Math.min(1, (Number(f.ult) || 0) / 100));
    if (fl > 0) { rr(g, left ? x : x + mw - Math.max(mh, mw * fl), y, Math.max(mh, mw * fl), mh, mh / 2); g.fillStyle = last ? LAST : full ? GOLD : "#b06ab3"; g.fill(); }
    if (pulse > 0) { rr(g, x - 4 * u, y - 4 * u, mw + 8 * u, mh + 8 * u, mh / 2 + 4 * u); g.globalAlpha = 0.4 + 0.6 * pulse; g.lineWidth = 6 * u; g.strokeStyle = last ? LAST : GOLD; g.stroke(); g.globalAlpha = 1; }
    rr(g, x, y, mw, mh, mh / 2); g.lineWidth = 4 * u; g.strokeStyle = INK; g.stroke();
    txt(g, last ? "LAST STAND" : full ? "ULT READY" : "ULT", left ? x + 16 * u : x + mw - 16 * u, y + mh / 2, 18 * u, full || last ? INK : PAPER, left ? "left" : "right");
  });
}

/** A special's name as it starts: under its side's bar, between the pips and the clock, never over the bodies (docs/42 §7). Drawn after the bursts, which pass through that row for 0.3 s.
 * @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} cx @param {HudOpts} o */
function calledNames(g, st, u, cx, o) {
  ["a", "b"].forEach((side, i) => {
    const call = (o.calls || []).filter((c) => (st.fighters || []).some((/** @type {any} */ f) => f.id === c.id && f.side === side)).at(-1);
    if (call) txt(g, call.text, cx + (i ? 130 : -130) * u, 160 * u, 40 * u, CORNER[side], i ? "left" : "right", true);
  });
}

// ---------- cards ----------

/** @param {CanvasRenderingContext2D} g @param {number} w @param {number} h */
function veil(g, w, h, a = 0.55) { g.fillStyle = `rgba(6,7,12,${a})`; g.fillRect(0, 0, w, h); }

/** The pick screen: the title, the mode the chooser holds, the six animals, and each phone's pick. @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} w @param {number} h @param {HudOpts} o */
function pickScreen(g, st, u, w, h, o) {
  const p = st.pick; if (!p) return;
  veil(g, w, h, 0.5);
  txt(g, "BONK BRAWL", w / 2, 96 * u, 96 * u, GOLD, "center", true);
  // the mode: two pills, the chosen one lit, and who chooses
  const tag = (p.mode || st.mode) === "tag", pw = 200 * u, ph = 56 * u, my = 190 * u;
  ["DUEL", "TAG"].forEach((label, k) => {
    const on = (k === 1) === tag, x = w / 2 + (k ? 14 * u : -14 * u - pw);
    rr(g, x, my - ph / 2, pw, ph, ph / 2); g.fillStyle = on ? GOLD : "rgba(10,11,16,.7)"; g.fill(); g.lineWidth = 4 * u; g.strokeStyle = on ? INK : "rgba(236,226,209,.5)"; g.stroke();
    txt(g, label, x + pw / 2, my, 30 * u, on ? INK : "#b9b3a7", "center");
  });
  txt(g, p.chooser ? `${nameOf(o, p.chooser, st)} picks the mode: stick up or down` : "", w / 2, my + 52 * u, 22 * u, "#cfc8ba", "center");
  // the six animals
  const cw = 150 * u, gap = 22 * u, ax = w / 2 - (ANIMALS.length * cw + (ANIMALS.length - 1) * gap) / 2, picked = new Set((p.picks || []).map((/** @type {any} */ k) => k.char));
  ANIMALS.forEach((c, i) => {
    const x = ax + i * (cw + gap), y = 272 * u, ch = 206 * u, img = faceImage(c);
    rr(g, x, y, cw, ch, 18 * u); g.fillStyle = DIM; g.fill();
    if (img) { // his picture from the head to the belt, over his colour, the name under it
      g.save(); rr(g, x, y, cw, ch, 18 * u); g.clip();
      g.globalAlpha = 0.4; g.fillStyle = CHAR_COLOR[c]; g.fillRect(x, y, cw, ch); g.globalAlpha = 1;
      g.drawImage(img, 0, 0, 512, 570, x, y + 4 * u, cw, cw * (570 / 512));
      g.fillStyle = "#0d0e14"; g.fillRect(x, y + ch - 40 * u, cw, 40 * u);
      g.restore();
    } else portrait(g, x + cw / 2, y + 84 * u, 48 * u, c);
    rr(g, x, y, cw, ch, 18 * u); g.lineWidth = (picked.has(c) ? 7 : 4) * u; g.strokeStyle = picked.has(c) ? GOLD : "rgba(236,226,209,.4)"; g.stroke();
    txt(g, cap1(c), x + cw / 2, y + ch - 20 * u, 26 * u, picked.has(c) ? GOLD : PAPER, "center");
  });
  // each phone: name, animal, READY, and its move card
  const list = p.picks || [], sw = 330 * u, sg = 24 * u;
  list.forEach((/** @type {any} */ k, /** @type {number} */ i) => {
    const row = Math.floor(i / 4), inRow = Math.min(4, list.length - row * 4), x = w / 2 - (inRow * sw + (inRow - 1) * sg) / 2 + (i % 4) * (sw + sg), y = 500 * u + row * 240 * u;
    const taken = !k.ready && k.taken === true; // moved off a character someone else readied on
    rr(g, x, y, sw, 226 * u, 18 * u); g.fillStyle = DIM; g.fill(); g.lineWidth = 4 * u; g.strokeStyle = k.ready ? "#7ee06a" : taken ? LAST : "rgba(236,226,209,.5)"; g.stroke();
    portrait(g, x + 52 * u, y + 54 * u, 42 * u, k.char);
    const name = fit(g, nameOf(o, k.id, st), sw - 112 * u, 28 * u, 20 * u);
    txt(g, name.s, x + 100 * u, y + 34 * u, name.px, PAPER, "left", true);
    txt(g, cap1(capText(k.char, 10)), x + 100 * u, y + 66 * u, 20 * u, "#cfc8ba", "left");
    txt(g, k.ready ? "READY" : "picking...", x + 100 * u, y + 90 * u, 18 * u, k.ready ? "#7ee06a" : "#b9b3a7", "left");
    if (taken) txt(g, "TAKEN", x + sw - 18 * u, y + 76 * u, 34 * u, "#ff5a4d", "right", true); // right of the character's name, under the player's
    moveCard(g, k.char, x + 30 * u, y + 122 * u, 22 * u, 28 * u);
  });
  if (!list.length) txt(g, "Stick left / right: pick your animal. Any button: READY", w / 2, 560 * u, 32 * u, PAPER, "center");
  if (p.warm !== null && p.warm !== undefined) txt(g, `${Math.ceil(Number(p.warm) || 0)}`, w / 2 + pw + 84 * u, my, 72 * u, GOLD, "center", true); // beside the pills: the cards own the bottom
}

/** The bracket card: columns of rounds, the winner of each match bold, the current one outlined. @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} cx @param {number} cy @param {number} k scale @param {HudOpts} o */
function bracketCard(g, st, u, cx, cy, k, o) {
  const br = st.bracket; if (!br || !br.rounds || !br.rounds.length) return;
  const cols = br.rounds.length, firstN = br.rounds[0].length;
  k = Math.min(k * 2.1, k * (1500 / (cols * 300)), k * (520 / (firstN * 116))); // a two-fighter night is one match: draw it big
  const colW = 300 * u * k, mh = 86 * u * k, totalH = firstN * (mh + 30 * u * k), totalW = cols * colW;
  const x0 = cx - totalW / 2, y0 = cy - totalH / 2;
  br.rounds.forEach((/** @type {any[]} */ round, /** @type {number} */ r) => {
    const span = totalH / round.length, left = round.length;
    txt(g, left === 1 ? "FINAL" : left === 2 ? "SEMIFINALS" : "QUARTERFINALS", x0 + r * colW + (colW - 30 * u * k) / 2 + 10 * u * k, y0 - 22 * u * k, 18 * u * k, "#cfc8ba", "center");
    round.forEach((/** @type {any} */ m, /** @type {number} */ j) => {
      const x = x0 + r * colW + 10 * u * k, y = y0 + span * j + (span - mh) / 2, curr = br.cur && br.cur.r === r && br.cur.m === j;
      rr(g, x, y, colW - 40 * u * k, mh, 12 * u * k); g.fillStyle = "rgba(10,11,16,.9)"; g.fill(); g.lineWidth = (curr ? 5 : 2) * u; g.strokeStyle = curr ? GOLD : "rgba(236,226,209,.4)"; g.stroke();
      [m.a, m.b].forEach((id, row) => {
        const won = m.winner && id === m.winner, lost = m.winner && id && !won, name = id ? nameOf(o, id, st) : "?";
        txt(g, name, x + 14 * u * k, y + (row ? 62 : 24) * u * k, 24 * u * k, won ? GOLD : lost ? "#8d877b" : id ? PAPER : "#7a7569", "left");
      });
    });
  });
}

/** Between matches: how the match ended, then the bracket. @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} w @param {number} h @param {HudOpts} o */
function overCard(g, st, u, w, h, o) {
  veil(g, w, h, 0.62);
  const r = st.match && st.match.result;
  if (r) {
    const how = { ko: "KNOCKOUT", time: "TIME UP", sudden: "SUDDEN DEATH" }[/** @type {"ko"} */ (r.by)] || "FINISH";
    txt(g, how, w / 2, 250 * u, 76 * u, GOLD, "center", true);
    if (r.winner) txt(g, `${nameOf(o, r.winner, st)} wins`, w / 2, 328 * u, 42 * u, PAPER, "center", true);
  }
  txt(g, "TONIGHT'S BRACKET", w / 2, 410 * u, 24 * u, "#cfc8ba", "center");
  bracketCard(g, st, u, w / 2, h * 0.7, 1, o);
}

/** The champion, the awards, the bracket small. @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} w @param {number} h @param {HudOpts} o */
function championCard(g, st, u, w, h, o) {
  const br = st.bracket; veil(g, w, h, 0.66);
  txt(g, "CHAMPION", w / 2, 120 * u, 96 * u, GOLD, "center", true);
  if (br && br.champion) txt(g, nameOf(o, br.champion, st), w / 2, 214 * u, 64 * u, PAPER, "center", true);
  const aw = st.crowd && st.crowd.awards;
  if (aw) {
    if (aw.pundit) { txt(g, "BEST PUNDIT", w / 2 - 260 * u, 300 * u, 22 * u, GOLD, "center"); txt(g, nameOf(o, aw.pundit, st), w / 2 - 260 * u, 338 * u, 34 * u, PAPER, "center", true); }
    if (aw.fan) { txt(g, "LOUDEST FAN", w / 2 + 260 * u, 300 * u, 22 * u, GOLD, "center"); txt(g, nameOf(o, aw.fan, st), w / 2 + 260 * u, 338 * u, 34 * u, PAPER, "center", true); }
  }
  bracketCard(g, st, u, w / 2, h * 0.74, 0.62, o);
}

// ---------- juice ----------

/** @typedef {{ x0: number, x1: number, y0?: number, y1: number }} Box room a star keeps out of, canvas px */

/** Keep a star of radius `r` on screen and under the top rows, and move it off any box it would touch: under one in the upper half, over one in the lower.
 * @param {number} x @param {number} y @param {number} r @param {number} w @param {number} h @param {Box[]} boxes */
function clearSpot(x, y, r, w, h, boxes) {
  const u = h / 1080, reach = 1.1 * r + 6 * u; // the spikes and the outline
  x = Math.max(reach, Math.min(w - reach, x)); y = Math.max(STAR_TOP * u + reach, y);
  for (const b of [...boxes].sort((p, q) => p.y1 - q.y1)) if (x + reach > b.x0 && x - reach < b.x1 && y - reach < b.y1 && y + reach > (b.y0 ?? 0)) y = b.y1 <= h / 2 ? b.y1 + reach : (b.y0 ?? 0) - reach;
  return { x, y: Math.min(h - reach, y) };
}
/** Where a hit's star goes, canvas px, or null: beside the victim's head on the side away from the attacker. `victim.y` is the height of his feet, `away` -1 left / 1 right.
 * @param {HudOpts["project"]} project @param {{ x: number, y: number }} victim @param {number} away @param {number} r @param {number} w @param {number} h @param {Box[]} boxes */
export function burstSpot(project, victim, away, r, w, h, boxes) {
  const s = project({ x: victim.x, y: victim.y + STAR_HEAD_M, z: 0 }), m = project({ x: victim.x + 1, y: victim.y + STAR_HEAD_M, z: 0 }); if (!s || !m) return null;
  return clearSpot(s.x * w + away * (STAR_SIDE_M * Math.abs(m.x - s.x) * w + 1.1 * r), s.y * h, r, w, h, boxes);
}
/** The side a star takes: away from the attacker, or behind the victim's back when they are on one spot. @param {any} victim @param {any} att */
const awayFrom = (victim, att) => (att && Math.abs(victim.x - att.x) > 0.05 ? Math.sign(victim.x - att.x) : -(victim.facing || -1));

/** The callouts: the big ones stacked in the middle of the screen, the small ones in their player's corner at the outer edge: under the name, in Tag above the ult meter. A small one takes
 * the first free row of its corner when it appears and keeps it until it ends. Returns the room the small ones and the Tag partners take, for the stars to keep out of.
 * @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} w @param {number} h @param {HudOpts} o */
function callouts(g, st, u, w, h, o) {
  const size = h * CALLOUT_H.small, /** @type {Box[]} */ boxes = [], /** @type {{ a: number, text: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign }[]} */ draws = [];
  const sideOfId = (/** @type {string} */ id) => ((st.fighters || []).find((/** @type {any} */ f) => f.id === id)?.side === "b" ? "b" : "a");
  const tags = /** @type {Record<string, boolean>} */ ({});
  for (const side of ["a", "b"]) {
    tags[side] = !!sideOf(st, side).partner;
    const bw = (BENCH.bar + 2 * BENCH.r + BENCH.gap) * u;
    if (tags[side]) boxes.push({ x0: side === "b" ? w - 48 * u - bw : 48 * u, x1: side === "b" ? w - 48 * u : 48 * u + bw, y0: (BENCH.y - BENCH.up) * u, y1: (BENCH.y + BENCH.down) * u });
  }
  for (const p of o.popups) {
    const life = (p.ms || 1000) / 1000, a = Math.max(0, Math.min(1, (life - p.age) / Math.min(0.35, life * 0.4)));
    const pop = o.reduced ? 1 : 1 + 0.35 * Math.max(0, 1 - p.age / 0.14), text = capText(p.text, 20);
    if (p.big) { draws.push({ a, text, x: w / 2, y: h * 0.34 + (p.row || 0) * h * 0.14, size: h * (p.row ? CALLOUT_H.mid : CALLOUT_H.big) * pop, color: p.color, align: /** @type {CanvasTextAlign} */ ("center") }); continue; }
    const side = sideOfId(p.id), right = side === "b";
    if (p.lane === undefined) {
      const taken = new Set(o.popups.filter((q) => !q.big && q.lane !== undefined && sideOfId(q.id) === side).map((q) => q.lane));
      let lane = 0; while (taken.has(lane)) lane++;
      p.lane = lane;
    }
    const top = right && o.replay?.stage === "replay" ? CALL_UNDER_BADGE : CALL_TOP;
    const x = right ? w - 48 * u : 48 * u, y = (tags[side] ? CALL_TAG_BOTTOM - CALL_STEP * p.lane : top + CALL_STEP * p.lane) * u;
    g.font = fontOf(size * 1.35); const tw = g.measureText(text).width;
    boxes.push({ x0: right ? x - tw : x, x1: right ? x : x + tw, y0: y - 40 * u, y1: y + 40 * u });
    draws.push({ a, text, x, y, size: size * pop, color: p.color, align: /** @type {CanvasTextAlign} */ (right ? "right" : "left") });
  }
  return { boxes, draw() { for (const d of draws) { g.globalAlpha = d.a; txt(g, d.text, d.x, d.y, d.size, d.color || PAPER, d.align, true); g.globalAlpha = 1; } } };
}

/** The comic hit burst beside the head of the one hit: a small spiky star for a light, a bigger one with POW for the rest (fx.js scales it). It goes with the drawn body.
 * @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} w @param {number} h @param {HudOpts} o @param {Box[]} boxes */
function bursts(g, st, u, w, h, o, boxes) {
  const bodies = o.bodies || st.fighters || [];
  for (const b of o.bursts) {
    const f = bodies.find((/** @type {any} */ q) => q.id === b.on), victim = f ? { x: f.x, y: Math.max(0, f.y || 0) } : b.victim; if (!victim) continue;
    b.away ??= awayFrom(f || victim, bodies.find((/** @type {any} */ q) => q.id === b.by)); // the side holds while the star is up
    const full = 110 * b.scale * u, s = burstSpot(o.project, victim, b.away, full, w, h, boxes); if (!s) continue;
    const life = b.life || 0.3, t = Math.min(1, b.age / life), pop = o.reduced ? 1 : t < 0.2 ? 0.6 + 2 * t : 1 - (t - 0.2) * 0.2, r = full * pop, { x, y } = s;
    g.globalAlpha = Math.max(0, 1 - Math.max(0, t - 0.65) / 0.35);
    star(g, x, y, r, 12, 0.58, b.tilt || 0, 0.5); g.fillStyle = b.word ? GOLD : "#ff9d4d"; g.fill(); g.lineWidth = Math.max(3, 6 * u * b.scale); g.strokeStyle = INK; g.lineJoin = "round"; g.stroke();
    if (b.word) txt(g, b.word, x, y, r * 0.7, "#fff", "center", true);
    g.globalAlpha = 1;
  }
}

/** The ult cinematic's dressing: letterbox bars, the finisher's name as the shot starts, and the POW (above the one hit, on the side away from the attacker) when the shot reaches the impact (with reduced motion: full size at once, no tilt). @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} w @param {number} h @param {HudOpts} o @param {Box[]} boxes */
function cinematic(g, st, u, w, h, o, boxes) {
  const c = o.cine; if (!c) return;
  const slide = o.reduced ? 1 : Math.min(1, c.t / 0.15, Math.max(0, (2.5 - c.t) / 0.15)), bar = h * 0.09 * slide;
  g.fillStyle = "#000"; g.fillRect(0, 0, w, bar); g.fillRect(0, h - bar, w, bar);
  if (c.t < FINISH_NAME_S) {
    const att = (st.fighters || []).find((/** @type {any} */ f) => f.active !== false && f.state === "ult"), name = att && moveName(att.char, "ULT");
    if (name) txt(g, name, w / 2, h * 0.86, h * 0.09, CORNER[att.side] || PAPER, "center", true);
  }
  if (c.t >= ULT_IMPACT_S) {
    const two = ultPair(st), def = two?.def, s = def && o.project({ x: def.x, y: 1.2, z: 0 });
    if (s) {
      const k = o.reduced ? 1 : Math.min(1, (c.t - ULT_IMPACT_S) / 0.1), away = awayFrom(def, two?.att);
      const { x, y } = clearSpot(s.x * w + away * 220 * u, s.y * h - 160 * u, 140 * u, w, h, boxes);
      star(g, x, y, 140 * u * (0.6 + 0.4 * k), 14, 0.55, o.reduced ? 0 : 0.1, 0.5); g.fillStyle = GOLD; g.fill(); g.lineWidth = 5 * u; g.strokeStyle = INK; g.stroke(); txt(g, "POW", x, y, 100 * u, "#fff", "center", true);
    }
  }
}

// ---------- entry ----------

/** Draw the whole HUD for a state. The canvas is cleared first. @param {CanvasRenderingContext2D} g @param {number} w canvas pixels @param {number} h @param {any} st @param {HudOpts} o */
export function drawHud(g, w, h, st, o) {
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h);
  if (!st) return;
  const u = h / 1080;
  if (st.phase === "pick") { pickScreen(g, st, u, w, h, o); return; }
  if (st.phase === "champion") { championCard(g, st, u, w, h, o); return; }
  const calls = callouts(g, st, u, w, h, o); // measured first: the stars keep out of their room
  if (o.cine) cinematic(g, st, u, w, h, o, calls.boxes);
  if ((st.fighters || []).length >= 2) fightHud(g, st, u, w, h, o);
  if (o.flash && o.flash.a > 0) { // a white flash: on a heavy hit at the spot, or the whole screen (the ult's start)
    g.globalAlpha = Math.min(1, o.flash.a);
    const s = o.flash.at && o.project({ x: o.flash.at.x, y: Math.max(0.6, o.flash.at.y || 1), z: 0 });
    if (s) { const r = 190 * u, gr = g.createRadialGradient(s.x * w, s.y * h, 0, s.x * w, s.y * h, r); gr.addColorStop(0, "rgba(255,255,255,.95)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.beginPath(); g.arc(s.x * w, s.y * h, r, 0, Math.PI * 2); g.fill(); }
    else { g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); }
    g.globalAlpha = 1;
  }
  bursts(g, st, u, w, h, o, calls.boxes); calls.draw(); calledNames(g, st, u, w / 2, o);
  if (o.replay && o.replay.stage === "replay") { rr(g, w - 250 * u, 190 * u, 210 * u, 48 * u, 14 * u); g.fillStyle = "rgba(229,72,58,.92)"; g.fill(); txt(g, "REPLAY", w - 145 * u, 214 * u, 28 * u, "#fff", "center"); }
  if (st.phase === "over" && !o.replay) overCard(g, st, u, w, h, o);
}
