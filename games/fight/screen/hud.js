// @ts-check
// Bonk Brawl HUD (docs/34 §7): the 2D layer drawn over the WebGL canvas, OUTSIDE the Comic post pass (so it stays crisp). One entry point, drawHud(g, w, h, st, o), draws whatever the broadcast
// state says: the pick screen (animals + the mode the chooser holds), the arcade top bars (health with its red recoverable part, a thin guard bar, name, animal, round pips, the clock), the Tag
// partner's portrait and bar under the active bar, the ult meter at the bottom (it pulses when full or a Last Stand is ready), the callouts and hit bursts fx.js holds, the ult cinematic's
// letterbox, the bracket card between matches and the champion with awards. Text drawn from the game is capped and stripped (capText): player names reach the canvas, never innerHTML.
// No announcer: every callout is text. Nothing here owns state.

import { ULT_IMPACT_S } from "./cam3d.js";

const INK = "#130e1d", PAPER = "#ece2d1", GOLD = "#ffd23f", DIM = "rgba(10,11,16,.72)";
const CHAR_COLOR = /** @type {Record<string, string>} */ ({ snaps: "#8fd16a", dart: "#e8c04a", riot: "#d98c5f", ringo: "#b8a2e8", silk: "#e88fb3", christy: "#7ed3e0" });
const ANIMALS = ["snaps", "dart", "riot", "ringo", "silk", "christy"];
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
 *   popups: any[], bursts: any[], flash?: { at: { x: number, y: number } | null, a: number } | null, cine?: { t: number } | null, replay?: { stage: string, angle: number } | null, reduced?: boolean }} HudOpts */

// ---------- small drawing helpers ----------

/** @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} w @param {number} h @param {number} r */
function rr(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
/** @param {CanvasRenderingContext2D} g @param {string} s @param {number} x @param {number} y @param {number} size @param {string} color @param {CanvasTextAlign} [align] @param {boolean} [outline] */
function txt(g, s, x, y, size, color, align = "left", outline = false) {
  g.font = `800 ${Math.max(8, Math.round(size))}px system-ui, -apple-system, "Segoe UI", sans-serif`; g.textAlign = align; g.textBaseline = "middle";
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
  g.fillStyle = INK;
  for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * r * 0.36, cy - r * 0.2, r * 0.1, 0, Math.PI * 2); g.fill(); }
  txt(g, grey ? "KO" : capText(char, 1).toUpperCase(), cx, cy + r * 0.38, r * 0.55, INK, "center");
}

/** @param {any} o @param {string} id @param {any} st */
function nameOf(o, id, st) {
  const n = o.names && o.names[id];
  if (n) return capText(n, 12);
  if (/^t\d+$/.test(id)) return `TEAM ${id.slice(1)}`; // a Tag entrant
  const ch = (st.bracket && st.bracket.chars && st.bracket.chars[id]) || (st.fighters || []).find((/** @type {any} */ f) => f.id === id)?.char || (st.pick && st.pick.picks || []).find((/** @type {any} */ f) => f.id === id)?.char;
  return ch ? `${cap1(capText(ch, 10))} (bot)` : "Bot";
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
      const py = gy + gh + 112 * u, r = 22 * u, out = partner.out === true, pbw = 260 * u, pbx = left ? x + 2 * r + 12 * u : x + barW - 2 * r - 12 * u - pbw;
      portrait(g, left ? x + r : x + barW - r, py, r, partner.char, out);
      healthBar(g, pbx, py - 9 * u, pbw, 18 * u, left, out ? 0 : partner.hpPct, out ? 0 : partner.red, false, 0);
      txt(g, out ? "KO" : "BENCH", left ? pbx + 6 * u : pbx + pbw - 6 * u, py + 24 * u, 15 * u, "#cfc8ba", al);
    }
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
    const x = ax + i * (cw + gap), y = 300 * u;
    rr(g, x, y, cw, 150 * u, 18 * u); g.fillStyle = DIM; g.fill(); g.lineWidth = 4 * u; g.strokeStyle = picked.has(c) ? GOLD : "rgba(236,226,209,.4)"; g.stroke();
    portrait(g, x + cw / 2, y + 62 * u, 40 * u, c);
    txt(g, cap1(c), x + cw / 2, y + 128 * u, 24 * u, PAPER, "center");
  });
  // each phone: name, animal, READY
  const list = p.picks || [], sw = 330 * u, sg = 24 * u;
  list.forEach((/** @type {any} */ k, /** @type {number} */ i) => {
    const row = Math.floor(i / 4), inRow = Math.min(4, list.length - row * 4), x = w / 2 - (inRow * sw + (inRow - 1) * sg) / 2 + (i % 4) * (sw + sg), y = 500 * u + row * 130 * u;
    rr(g, x, y, sw, 104 * u, 18 * u); g.fillStyle = DIM; g.fill(); g.lineWidth = 4 * u; g.strokeStyle = k.ready ? "#7ee06a" : "rgba(236,226,209,.5)"; g.stroke();
    portrait(g, x + 52 * u, y + 52 * u, 34 * u, k.char);
    txt(g, nameOf(o, k.id, st), x + 100 * u, y + 34 * u, 28 * u, PAPER, "left", true);
    txt(g, cap1(capText(k.char, 10)), x + 100 * u, y + 66 * u, 20 * u, "#cfc8ba", "left");
    txt(g, k.ready ? "READY" : "picking...", x + 100 * u, y + 90 * u, 18 * u, k.ready ? "#7ee06a" : "#b9b3a7", "left");
  });
  if (!list.length) txt(g, "Stick left / right: pick your animal. Any button: READY", w / 2, 560 * u, 32 * u, PAPER, "center");
  if (p.warm !== null && p.warm !== undefined) txt(g, `${Math.ceil(Number(p.warm) || 0)}`, w / 2, h - 110 * u, 96 * u, GOLD, "center", true);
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

/** The callouts: the big ones stacked in the middle of the screen, the small ones over the fighter they concern. @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} w @param {number} h @param {HudOpts} o */
function callouts(g, st, u, w, h, o) {
  for (const p of o.popups) {
    const life = (p.ms || 1000) / 1000, a = Math.max(0, Math.min(1, (life - p.age) / Math.min(0.35, life * 0.4)));
    const pop = o.reduced ? 1 : 1 + 0.35 * Math.max(0, 1 - p.age / 0.14);
    let x = w / 2, y = h * 0.34 + (p.row || 0) * h * 0.14, size = h * (p.row ? CALLOUT_H.mid : CALLOUT_H.big);
    if (!p.big) {
      const f = p.id && (st.fighters || []).find((/** @type {any} */ q) => q.id === p.id), pos = f ? { x: f.x, y: f.y } : p.at ? { x: p.at.x, y: p.at.y - 0.9 } : null; // an event's y is the body height (fighter y + 0.9)
      const scr = pos && o.project({ x: pos.x, y: 2.1 + Math.max(0, pos.y || 0), z: 0 });
      x = scr ? scr.x * w : w / 2; y = (scr ? scr.y * h : h * 0.3) - (o.reduced ? 0 : (p.rise || 0) * u); size = h * CALLOUT_H.small;
    }
    g.globalAlpha = a; txt(g, capText(p.text, 20), x, y, size * pop, p.color || PAPER, "center", true); g.globalAlpha = 1;
  }
}

/** The comic hit burst: a spiky star with POW / BAM, scaled 0.5 / 1 / 2 for light / heavy / ult. @param {CanvasRenderingContext2D} g @param {number} u @param {number} w @param {number} h @param {HudOpts} o */
function bursts(g, u, w, h, o) {
  for (const b of o.bursts) {
    const at = b.at, s = at && o.project({ x: at.x, y: Math.max(0.6, at.y || 1), z: 0 }); if (!s) continue;
    const life = b.life || 0.5, t = Math.min(1, b.age / life), pop = o.reduced ? 1 : t < 0.2 ? 0.6 + 2 * t : 1 - (t - 0.2) * 0.2, r = 110 * b.scale * u * pop, x = s.x * w, y = s.y * h;
    g.globalAlpha = Math.max(0, 1 - Math.max(0, t - 0.65) / 0.35);
    star(g, x, y, r, 12, 0.58, b.tilt || 0, 0.5); g.fillStyle = b.word === "POW" ? GOLD : "#ff9d4d"; g.fill(); g.lineWidth = Math.max(3, 6 * u * b.scale); g.strokeStyle = INK; g.lineJoin = "round"; g.stroke();
    txt(g, b.word, x, y, r * 0.7, "#fff", "center", true);
    g.globalAlpha = 1;
  }
}

/** The ult cinematic's dressing: letterbox bars, and the POW when the shot reaches the impact. @param {CanvasRenderingContext2D} g @param {any} st @param {number} u @param {number} w @param {number} h @param {HudOpts} o */
function cinematic(g, st, u, w, h, o) {
  const c = o.cine; if (!c) return;
  const slide = o.reduced ? 1 : Math.min(1, c.t / 0.15, Math.max(0, (2.5 - c.t) / 0.15)), bar = h * 0.09 * slide;
  g.fillStyle = "#000"; g.fillRect(0, 0, w, bar); g.fillRect(0, h - bar, w, bar);
  if (c.t >= ULT_IMPACT_S) {
    const def = (st.fighters || []).find((/** @type {any} */ f) => f.active !== false && (f.state === "hitstun" || f.state === "knockdown" || f.state === "ko")), s = def && o.project({ x: def.x, y: 1.2, z: 0 });
    if (s) { const k = Math.min(1, (c.t - ULT_IMPACT_S) / 0.1); star(g, s.x * w, s.y * h, 240 * u * (0.6 + 0.4 * k), 14, 0.55, 0.1, 0.5); g.fillStyle = GOLD; g.fill(); g.lineWidth = 8 * u; g.strokeStyle = INK; g.stroke(); txt(g, "POW", s.x * w, s.y * h, 170 * u, "#fff", "center", true); }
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
  if (o.cine) cinematic(g, st, u, w, h, o);
  if ((st.fighters || []).length >= 2) fightHud(g, st, u, w, h, o);
  if (o.flash && o.flash.a > 0) { // a white flash: on a heavy hit at the spot, or the whole screen (the ult's start)
    g.globalAlpha = Math.min(1, o.flash.a);
    const s = o.flash.at && o.project({ x: o.flash.at.x, y: Math.max(0.6, o.flash.at.y || 1), z: 0 });
    if (s) { const r = 190 * u, gr = g.createRadialGradient(s.x * w, s.y * h, 0, s.x * w, s.y * h, r); gr.addColorStop(0, "rgba(255,255,255,.95)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.beginPath(); g.arc(s.x * w, s.y * h, r, 0, Math.PI * 2); g.fill(); }
    else { g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); }
    g.globalAlpha = 1;
  }
  bursts(g, u, w, h, o); callouts(g, st, u, w, h, o);
  if (o.replay && o.replay.stage === "replay") { rr(g, w - 250 * u, 190 * u, 210 * u, 48 * u, 14 * u); g.fillStyle = "rgba(229,72,58,.92)"; g.fill(); txt(g, "REPLAY", w - 145 * u, 214 * u, 28 * u, "#fff", "center"); }
  if (st.phase === "over" && !o.replay) overCard(g, st, u, w, h, o);
}
