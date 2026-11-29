// @ts-check
// Pure helpers for the HUD (docs/24 §6, #227): team kits, crowd intensity, pop-up lifecycle, style-meter mapping, minimap
// colours. No DOM: the renderer (index.js) draws what these describe.

import { PITCH } from "../physics.js";

const clamp01 = (/** @type {number} */ v) => (v > 0 ? (v < 1 ? v : 1) : 0);
const fin = (/** @type {any} */ v) => typeof v === "number" && Number.isFinite(v);

/** Minimap colours (the neon stadium: navy panel, aqua line and view box). */
export const RADAR = { bg: "rgba(5,12,26,.82)", line: "rgba(70,227,232,.8)", view: "rgba(70,227,232,.14)" };

// ---------- court dimensions ----------

/** The court's size from state, else the sim's PITCH (never a hard-coded 1600×1000).
 * @param {any} st @returns {{ w: number, h: number, goal: number, depth: number }} */
export function courtDims(st) {
  const p = st && st.pitch ? st.pitch : {};
  const pos = (/** @type {any} */ v, /** @type {number} */ d) => (fin(v) && v > 0 ? v : d);
  return { w: pos(p.w, PITCH.w), h: pos(p.h, PITCH.h), goal: pos(p.goal, PITCH.goal), depth: pos(p.depth, PITCH.depth) };
}

// ---------- kits (display only: docs/23 §6) ----------

/** Team `red` is RED, `blue` BLUE. Picked to stand apart from the aqua / rose / amber neon stadium and from each other (CIEDE2000
 * vs rose 25 / 36, vs aqua 60 / 40, vs amber 32 / 61, red vs blue 46; blue not green for colour-blind players). These are the colours
 * the 3D shirts RENDER as under the warm floodlights + ACES (actors3d.js KITS holds the darker albedo that gets there). `keeper` is the darker shade a goalkeeper
 * wears, `edge` a dark rim for text on the HUD, `glow` the Gamebreaker rim light, `fx` the burst colour.
 * @type {Record<string, { fill: string, edge: string, name: string, keeper: string, glow: string, fx: string }>} */
export const KIT = {
  red: { fill: "#E5512F", edge: "#0a0d16", name: "RED", keeper: "#9A2A18", glow: "#ff6a4a", fx: "#ff7a5a" },
  blue: { fill: "#5A78EE", edge: "#0a0d16", name: "BLUE", keeper: "#2A3FA8", glow: "#6f8dff", fx: "#7f9bff" },
};
/** @param {string} team */
export const teamName = (team) => (KIT[team] ? KIT[team].name : String(team || "").toUpperCase());

/** A player name for canvas text: control characters stripped, capped (docs/03). @param {any} s @param {number} [max] */
export function safeName(s, max = 12) {
  if (s == null) return "";
  // eslint-disable-next-line no-control-regex
  return Array.from(String(s).replace(/[\u0000-\u001f\u007f-\u009f]/g, "")).slice(0, max).join("");
}

// ---------- crowd ----------

/** 0..1 crowd excitement: how close the ball is to either goal, lifted by a one-shot boost (a goal).
 * @param {number} ballX @param {number} courtW @param {number} [boost] */
export function crowdIntensity(ballX, courtW, boost = 0) {
  const b = fin(boost) ? clamp01(boost) : 0;
  if (!fin(ballX) || !(courtW > 0)) return b;
  const d = Math.abs(ballX - courtW / 2) / (courtW / 2);
  return Math.max(b, clamp01((d - 0.5) / 0.5));
}

// ---------- pop-ups ----------

export const POP_LIFE = 1.0, POP_MAX = 6;
/** @typedef {{ text: string, x: number, y: number, color: string, angle: number, size: number, dy: number, age?: number }} Popup */

/** @param {any} style @param {string} team */
const styleOf = (style, team) => (style && typeof style === "object" ? style[team] : undefined);

/** Style meter 0–100 for a team, or null when state has none (the HUD hides the bar). @param {any} style @param {string} team */
export function meterOf(style, team) {
  const m = styleOf(style, team);
  return m && fin(m.meter) ? m.meter : null;
}
/** Meter → bar fill 0..1. @param {number} v */
export const meterFill = (v) => (fin(v) ? clamp01(v / 100) : 0);

/** The pop-up an event asks for, or null. Defensive: these events come from later tickets.
 * @param {any} e @param {any} st latest state (may be null) @returns {Popup | null} */
export function popupFromEvent(e, st) {
  if (!e || typeof e !== "object") return null;
  const dims = courtDims(st);
  const bodyAt = (/** @type {any} */ id) => (st && Array.isArray(st.players) && id != null ? st.players.find((/** @type {any} */ p) => p.id === id) : null);
  const where = (/** @type {any[]} */ ...ids) => {
    if (fin(e.x) && fin(e.y)) return { x: e.x, y: e.y };
    for (const id of ids) { const p = bodyAt(id); if (p && fin(p.x) && fin(p.y)) return { x: p.x, y: p.y }; }
    if (st && st.ball && fin(st.ball.x) && fin(st.ball.y)) return { x: st.ball.x, y: st.ball.y };
    return { x: dims.w / 2, y: dims.h / 2 };
  };
  /** @param {string} text @param {string} color @param {number} angle @param {number} size @param {{x:number,y:number}} at @param {number} [dy] */
  const pop = (text, color, angle, size, at, dy = 0) => ({ text, color, angle, size, x: at.x, y: at.y, dy });
  if (e.t === "trick" && e.ok === true) {
    if (e.kind === "panna") return pop("PANNA! +20", "#ffe83e", -0.14, 1.25, where(e.by));
    if (e.kind === "rainbow") return pop("RAINBOW +15", "#3ef0ff", 0.12, 1.15, where(e.by));
    return null;
  }
  if (e.t === "skinned") return pop("SKINNED!", "#ff3ea5", 0.1, 1.2, where(e.on, e.by), 34);
  if (e.t === "wallpass") return pop("WALL PASS", "#7dff3e", -0.1, 1.05, where(e.by));
  if (e.t === "style") return fin(e.add) && e.add > 0 ? pop(`+${Math.round(e.add)} STYLE`, "#ffffff", -0.06, 0.8, where(e.by), -26) : null;
  if (e.t === "goal") {
    const total = fin(e.style) ? e.style : fin(e.total) ? e.total : (styleOf(st && st.style, e.team) || {}).bank;
    if (!fin(total) || total <= 0) return null;
    return pop(`STYLE +${Math.round(total)}`, "#ffd84a", -0.08, 1.3, { x: dims.w * (e.team === "red" ? 0.82 : 0.18), y: dims.h / 2 }, -40);
  }
  return null;
}

export function createPopups() {
  /** @type {Popup[]} */
  const list = [];
  return {
    list,
    /** @param {Popup} p */
    add(p) { list.push({ ...p, age: 0 }); while (list.length > POP_MAX) list.shift(); },
    /** @param {number} dt */
    step(dt) {
      for (const p of list) p.age = (p.age || 0) + dt;
      for (let i = list.length - 1; i >= 0; i--) if ((list[i].age || 0) >= POP_LIFE) list.splice(i, 1);
    },
  };
}

/** How a pop-up looks at its age: a slam-in scale, a rise, and a fade over the last 40 %.
 * @param {Popup} p @returns {{ alpha: number, scale: number, rise: number }} */
export function popupLook(p) {
  const t = clamp01((p.age || 0) / POP_LIFE);
  return { alpha: t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4, scale: 1 + 0.4 * (1 - clamp01(t / 0.25)) ** 2, rise: t * 60 };
}
