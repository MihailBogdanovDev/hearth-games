// @ts-check
// Sofa Speedway 2D HUD on the transparent canvas over the WebGL one (docs/29 §7): per viewport the place, lap x/3, item
// slot, drift-tier bar and speed, plus banners (GO, LAP, FINAL LAP, WRONG WAY, RESPAWN); the pick screen over a slow orbit;
// the results table. The top half is pure (models, banners, rows) and unit-tested; the draw functions take a 2D context.

import { kartsOf } from "./lerp.js";

export const SPEED_SHOW = 1.3; // docs/29 §3: 30 m/s is 108 km/h, shown ×1.3 for feel
export const NAME_MAX = 16;
const BANNER = { go: 0.9, lap: 1.5, final: 2.2, respawn: 1.2, finish: 3, swap: 1.3 };
export const ITEMS = {
  nitro: { label: "NITRO", color: "#46E3E8" }, oil: { label: "OIL", color: "#8A8F9E" }, boombox: { label: "BOOMBOX", color: "#FFB43B" },
  paint: { label: "PAINT", color: "#FF3D8B" }, drone: { label: "DRONE", color: "#B07CFF" }, shield: { label: "SHIELD", color: "#7FE08A" },
};
export const TIER_COLORS = ["#46E3E8", "#FFB43B", "#FF3D8B"];
export const DRIVER_NAMES = { snaps: "SNAPS", dart: "DART", riot: "RIOT", ringo: "RINGO", silk: "SILK", christy: "CHRISTY" };
export const FIELDS = [4, 6, 8];

/** @param {number | null | undefined} s */
export const fmtTime = (s) => (s === null || s === undefined || !Number.isFinite(s) ? "–" : `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`);
/** @param {number} n */
export const ordinal = (n) => (!(n >= 1) ? "–" : `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`);
/** @param {unknown} name */
export const capName = (name) => String(name ?? "").slice(0, NAME_MAX);
/** A lobby bot's name carries a BOT tag. @param {unknown} name @param {boolean} [bot] */
export const label = (name, bot) => (bot ? `${capName(name)} · BOT` : capName(name));
/** @param {number} v m/s */
export const speedShown = (v) => Math.round(Math.abs(Number.isFinite(v) ? v : 0) * 3.6 * SPEED_SHOW);

/** Everything the HUD shows for one kart, with defaults for fields an older server does not send yet.
 * @param {any} k @param {any} s */
export function hudModel(k, s) {
  const laps = Number.isFinite(s?.laps) ? s.laps : 3, field = kartsOf(s).length;
  const racing = s?.phase === "race" || s?.phase === "results" || s?.phase === "podium";
  return {
    place: racing && k.pos >= 1 ? k.pos : 0, field,
    lap: Math.max(1, Math.min(laps, (Number.isFinite(k.lap) ? k.lap : 0) + 1)), laps,
    item: typeof k.item === "string" && k.item in ITEMS ? /** @type {keyof typeof ITEMS} */ (k.item) : null,
    tier: Math.max(0, Math.min(3, Math.floor(Number.isFinite(k.driftTier) ? k.driftTier : 0))),
    speed: speedShown(k.v), boost: Number.isFinite(k.boost) && k.boost > 0, wrongWay: !!k.wrongWay, finished: !!k.finished,
    name: label(k.name, k.human === false || k.bot), color: String(k.color || "#fff"),
  };
}

/** Race order rows for the standings block. @param {any} s */
export function standings(s) {
  return [...kartsOf(s)].sort((a, b) => (a.pos || 99) - (b.pos || 99) || a.seat - b.seat)
    .map((k) => ({ id: k.id, place: k.pos || 0, name: label(k.name, k.human === false || k.bot), color: String(k.color || "#fff"), lap: Math.max(1, (k.lap || 0) + 1), finished: !!k.finished }));
}

/** @typedef {{ text: string, color: string, big: boolean, until: number }} Banner */
/** Short banners driven by server events: GO for everyone; LAP n, FINAL LAP, RESPAWN, FINISHED per kart (newest wins). */
export function createBanners() {
  /** @type {Map<string, Banner>} */ const perKart = new Map();
  /** @type {Banner | null} */ let all = null;
  return {
    /** @param {any} e @param {number} now */
    push(e, now) {
      if (!e || typeof e !== "object") return;
      const id = typeof e.id === "string" ? e.id : null;
      if (e.t === "go") all = { text: "GO!", color: "#7fe08a", big: true, until: now + BANNER.go };
      else if (e.t === "lap" && id && Number.isFinite(e.lap)) perKart.set(id, { text: `LAP ${e.lap + 1}`, color: "#f4efe6", big: false, until: now + BANNER.lap });
      else if (e.t === "finallap" && id) perKart.set(id, { text: "FINAL LAP", color: "#ffd84a", big: true, until: now + BANNER.final });
      else if (e.t === "respawn" && id) perKart.set(id, { text: "RESPAWN", color: "#9fd3ff", big: false, until: now + BANNER.respawn });
      else if (e.t === "finish" && id) perKart.set(id, { text: "FINISH!", color: "#ffd84a", big: true, until: now + BANNER.finish });
      else if (e.t === "swap" && id) perKart.set(id, { text: "SWAP!", color: "#ffd84a", big: true, until: now + BANNER.swap }); // Co-Driver Rally seat swap
    },
    /** @param {string} id @param {number} now @returns {Banner | null} */
    active(id, now) {
      const c = [perKart.get(id), all].filter((b) => b && b.until > now);
      return /** @type {Banner | null} */ (c.sort((a, b) => /** @type {Banner} */ (b).until - /** @type {Banner} */ (a).until)[0] || null);
    },
  };
}

/** The pick screen's content. @param {any} s */
export function pickModel(s) {
  const p = s?.pick ?? {}, karts = kartsOf(s);
  const humans = karts.filter((k) => k.human).sort((a, b) => a.seat - b.seat);
  const field = FIELDS.includes(p.field) ? p.field : 8;
  const rally = p.mode === "rally", role = rally && (p.role === "drive" || p.role === "codrive") ? p.role : null;
  return {
    track: String(s?.trackName ?? p.trackId ?? s?.trackId ?? ""),
    field, items: p.items !== false,
    mode: rally ? "CO-DRIVER RALLY" : "RACE",
    explain: !rally ? "everyone drives their own kart" : role === "drive" ? "you drive · a BOT co-driver calls the corners and shoots"
      : role === "codrive" ? "you co-drive · a BOT driver drives your kart: read the notes, aim, fire, use items"
        : "two phones, one kart: the driver drives, the co-driver calls the corners, aims the turret and uses items",
    rows: humans.map((k) => ({ name: rally && k.team ? `${capName(k.team.driver)} + ${capName(k.team.co)}` : label(k.name, false), color: String(k.color || "#fff"), driver: DRIVER_NAMES[/** @type {keyof typeof DRIVER_NAMES} */ (p.drivers?.[k.id] ?? k.driver)] ?? "SNAPS", ready: !!p.ready?.[k.id], wins: s?.tally?.[k.id] || 0 })),
    bots: Math.max(0, field - humans.length),
  };
}

/** Results rows: finishers by time, then the rest by race position. @param {any} s */
export function resultRows(s) {
  if (Array.isArray(s?.results) && s.results.length) { // the server's final ranking (T3): pos, time (null = DNF), bestLap
    return [...s.results].sort((a, b) => a.pos - b.pos).map((r) => ({ place: r.pos, name: label(r.name, r.human === false), color: String(r.color || "#fff"), time: r.time === null || r.time === undefined ? "DNF" : fmtTime(r.time), best: fmtTime(r.bestLap), wins: s?.tally?.[r.id] || 0 }));
  }
  const ks = [...kartsOf(s)].sort((a, b) => (a.finished === b.finished ? (a.finished ? a.time - b.time : (a.pos || 99) - (b.pos || 99)) : a.finished ? -1 : 1));
  return ks.map((k, i) => ({ place: i + 1, name: label(k.name, k.human === false || k.bot), color: String(k.color || "#fff"), time: k.finished ? fmtTime(k.time) : "DNF", best: fmtTime(k.bestLap), wins: s?.tally?.[k.id] || 0 }));
}

// ---------------------------------------------------------------------------------------------
// Drawing. Sizes scale with k = min(w, h) / 450 so the HUD reads in a full screen and in a quarter.

const FONT = "ui-sans-serif, system-ui, sans-serif";
export const INK = "#f4efe6", GOLD = "#ffd84a", WARN = "#ff5a4a", PANEL = "rgba(8,12,28,.72)", DIM = "#aab2d0";

/** @param {CanvasRenderingContext2D} g @param {string} s @param {number} x @param {number} y @param {number} size
 * @param {string} [color] @param {CanvasTextAlign} [align] @param {number} [weight] @param {number} [maxW] */
export function drawText(g, s, x, y, size, color = INK, align = "left", weight = 700, maxW = Infinity) {
  g.font = `${weight} ${size}px ${FONT}`;
  if (Number.isFinite(maxW)) {
    const w = g.measureText(s).width;
    if (w > maxW) { size = Math.max(size * 0.6, (size * maxW) / w); g.font = `${weight} ${size}px ${FONT}`; }
  }
  g.textAlign = align; g.textBaseline = "middle";
  g.lineWidth = Math.max(2, size / 6); g.lineJoin = "round"; g.strokeStyle = "rgba(0,0,0,.6)"; g.strokeText(s, x, y);
  g.fillStyle = color; g.fillText(s, x, y);
}

/** @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} w @param {number} h @param {number} r @param {string} [fill] */
function panel(g, x, y, w, h, r, fill = PANEL) { g.fillStyle = fill; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); }

/** The rectangles drawViewportHud paints panels on in one viewport (item slot, place + lap, the three drift bars, the speedometer), with their corner radius: what a
 * translucent panel must hide (the Comic speed lines are clipped around them). Same numbers as drawViewportHud (a test paints it and compares).
 * @param {import('./layout3d.js').Rect} v @returns {{ x: number, y: number, w: number, h: number, r: number }[]} */
export function hudPanels(v) {
  const k = Math.max(0.6, Math.min(v.w, v.h) / 450), x = v.x + 14 * k, y = v.y + 14 * k, slot = 70 * k, px = x + slot + 10 * k;
  const bw = Math.min(54 * k, (v.w - 150 * k - 40 * k) / 3.4), bh = 10 * k, by = v.y + v.h - 34 * k, bx = v.x + (v.w - 150 * k) / 2 - (3 * bw + 2 * 6 * k) / 2;
  return [
    { x, y, w: slot, h: slot, r: 14 * k }, { x: px, y, w: 150 * k, h: slot, r: 14 * k },
    ...[0, 1, 2].map((i) => ({ x: bx + i * (bw + 6 * k), y: by, w: bw, h: bh, r: 5 * k })),
    { x: v.x + v.w - 150 * k, y: v.y + v.h - 70 * k, w: 136 * k, h: 54 * k, r: 12 * k },
  ];
}

/** The racing HUD for one viewport.
 * @param {CanvasRenderingContext2D} g @param {import('./layout3d.js').Rect} v @param {any} s @param {any} kart @param {Banner | null} banner @param {number} clock */
export function drawViewportHud(g, v, s, kart, banner, clock) {
  const m = hudModel(kart, s), k = Math.max(0.6, Math.min(v.w, v.h) / 450), x = v.x + 14 * k, y = v.y + 14 * k;
  // top-left: item slot + place + lap
  const slot = 70 * k, item = m.item ? ITEMS[m.item] : null;
  panel(g, x, y, slot, slot, 14 * k, item ? "rgba(8,12,28,.85)" : PANEL);
  g.strokeStyle = item ? item.color : "rgba(255,255,255,.25)"; g.lineWidth = 3 * k; g.beginPath(); g.roundRect(x, y, slot, slot, 14 * k); g.stroke();
  drawText(g, item ? item.label : "ITEM", x + slot / 2, y + slot / 2, (item ? 14 : 13) * k, item ? item.color : DIM, "center", 800, slot - 8 * k);
  const px = x + slot + 10 * k;
  panel(g, px, y, 150 * k, slot, 14 * k);
  g.fillStyle = m.color; g.fillRect(px, y + 12 * k, 5 * k, slot - 24 * k);
  drawText(g, m.place ? ordinal(m.place) : "–", px + 16 * k, y + slot * 0.4, 38 * k, m.place === 1 ? GOLD : INK, "left", 800);
  drawText(g, `LAP ${m.lap}/${m.laps}`, px + 16 * k, y + slot * 0.8, 17 * k, INK, "left", 700);
  if (m.field > 1 && m.place) drawText(g, `/${m.field}`, px + 138 * k, y + slot * 0.4, 16 * k, DIM, "right", 600);
  // bottom-centre: drift tier bar
  const bw = Math.min(54 * k, (v.w - 150 * k - 40 * k) / 3.4), bh = 10 * k, by = v.y + v.h - 34 * k, bx = v.x + (v.w - 150 * k) / 2 - (3 * bw + 2 * 6 * k) / 2;
  for (let i = 0; i < 3; i++) {
    panel(g, bx + i * (bw + 6 * k), by, bw, bh, 5 * k, "rgba(8,12,28,.7)");
    if (m.tier > i) panel(g, bx + i * (bw + 6 * k), by, bw, bh, 5 * k, TIER_COLORS[i]);
  }
  if (m.tier) drawText(g, "DRIFT", bx + (3 * bw + 12 * k) / 2, by - 12 * k, 14 * k, TIER_COLORS[m.tier - 1], "center", 800);
  // bottom-right: speed
  panel(g, v.x + v.w - 150 * k, v.y + v.h - 70 * k, 136 * k, 54 * k, 12 * k);
  drawText(g, String(m.speed), v.x + v.w - 62 * k, v.y + v.h - 43 * k, 36 * k, m.boost ? "#46E3E8" : INK, "right", 800);
  drawText(g, "km/h", v.x + v.w - 24 * k, v.y + v.h - 40 * k, 14 * k, DIM, "right", 600);
  // centre messages
  const cx = v.x + v.w / 2, cy = v.y + v.h * 0.28;
  if (m.wrongWay) { g.globalAlpha = 0.65 + 0.35 * Math.sin(clock * 9); drawText(g, "WRONG WAY", cx, cy, 46 * k, WARN, "center", 800); g.globalAlpha = 1; }
  else if (banner) drawText(g, banner.text, cx, banner.big ? v.y + v.h * 0.34 : cy, (banner.big ? 84 : 38) * k, banner.color, "center", 800, v.w * 0.9);
  else if (m.finished && s.phase === "race") drawText(g, `FINISHED · ${ordinal(m.place)}`, cx, cy, 40 * k, GOLD, "center", 800);
}

/** The standings block that fills the minimap quarter's corner (the GL minimap is drawn under it).
 * @param {CanvasRenderingContext2D} g @param {import('./layout3d.js').Rect} v @param {any} s */
export function drawStandings(g, v, s) {
  const rows = standings(s), k = Math.max(0.6, Math.min(v.w, v.h) / 450), rh = Math.min(26 * k, (v.h - 40 * k) / Math.max(1, rows.length));
  const w = 190 * k, x = v.x + 10 * k, y = v.y + 10 * k;
  panel(g, x, y, w, 26 * k + rows.length * rh, 10 * k);
  drawText(g, "STANDINGS", x + 12 * k, y + 14 * k, 13 * k, DIM, "left", 800);
  rows.forEach((r, i) => {
    const ry = y + 26 * k + i * rh + rh / 2;
    drawText(g, String(r.place || i + 1), x + 14 * k, ry, 14 * k, r.place === 1 ? GOLD : INK, "left", 800);
    g.fillStyle = r.color; g.beginPath(); g.arc(x + 40 * k, ry, 5 * k, 0, Math.PI * 2); g.fill();
    drawText(g, r.name, x + 52 * k, ry, 14 * k, INK, "left", 600, w - 60 * k);
  });
}

/** The pick screen over the orbit. @param {CanvasRenderingContext2D} g @param {number} W @param {number} H @param {any} s @param {number} clock */
export function drawPick(g, W, H, s, clock) {
  const m = pickModel(s), k = Math.max(0.7, Math.min(W / 1280, H / 720));
  drawText(g, "SOFA SPEEDWAY", W / 2, 70 * k, 54 * k, GOLD, "center", 800);
  const w = 620 * k, h = (180 + Math.max(1, m.rows.length) * 46) * k, x = (W - w) / 2, y = H - h - 40 * k;
  panel(g, x, y, w, h, 20 * k, "rgba(8,12,28,.82)");
  drawText(g, `◀  ${m.track}  ▶`, W / 2, y + 36 * k, 34 * k, INK, "center", 800, w - 40 * k);
  drawText(g, `${m.field} karts${m.bots ? ` · ${m.bots} bots` : ""}  ·  items ${m.items ? "ON" : "OFF"}`, W / 2, y + 70 * k, 16 * k, DIM, "center", 600);
  drawText(g, `MODE  ${m.mode}`, W / 2, y + 100 * k, 22 * k, m.mode === "RACE" ? INK : GOLD, "center", 800, w - 40 * k);
  drawText(g, m.explain, W / 2, y + 126 * k, 13 * k, DIM, "center", 600, w - 24 * k);
  m.rows.forEach((r, i) => {
    const ry = y + 156 * k + i * 46 * k;
    g.fillStyle = r.color; g.beginPath(); g.arc(x + 34 * k, ry, 9 * k, 0, Math.PI * 2); g.fill();
    drawText(g, r.name, x + 54 * k, ry, 21 * k, r.color, "left", 800, 250 * k);
    drawText(g, r.driver, x + 330 * k, ry, 19 * k, INK, "left", 700, 150 * k);
    const pulse = r.ready ? 1 : 0.55 + 0.45 * Math.sin(clock * 4);
    g.globalAlpha = pulse; drawText(g, r.ready ? "READY ✓" : "…", x + w - 28 * k, ry, 19 * k, r.ready ? GOLD : DIM, "right", 800); g.globalAlpha = 1;
  });
  if (!m.rows.length) drawText(g, "waiting for a driver", W / 2, y + 156 * k, 20 * k, DIM, "center", 600);
  drawText(g, "stick ◀▶ track · ▲▼ driver · BRAKE mode · CAM field size · ITEM items on/off · DRIFT ready", W / 2, y + h - 24 * k, 13 * k, DIM, "center", 600, w - 24 * k);
}

/** The countdown digit. @param {CanvasRenderingContext2D} g @param {number} W @param {number} H @param {number} left */
export function drawCountdown(g, W, H, left) {
  const n = Math.max(1, Math.ceil(left)), f = n - left, k = Math.max(0.7, Math.min(W / 1280, H / 720));
  g.globalAlpha = 1 - 0.5 * Math.max(0, f - 0.7) / 0.3;
  drawText(g, String(n), W / 2, H * 0.4, 150 * k * (1.35 - 0.35 * Math.min(1, f * 3)), GOLD, "center", 800);
  g.globalAlpha = 1;
}

/** The results table (T7 brings the 3D podium). @param {CanvasRenderingContext2D} g @param {number} W @param {number} H @param {any} s */
export function drawResults(g, W, H, s) {
  const rows = resultRows(s).slice(0, 8), k = Math.max(0.7, Math.min(W / 1280, H / 720));
  const w = 700 * k, rh = 44 * k, h = 130 * k + rows.length * rh, x = (W - w) / 2, y = (H - h) / 2;
  panel(g, x, y, w, h, 20 * k, "rgba(8,12,28,.9)");
  drawText(g, "RESULTS", W / 2, y + 36 * k, 32 * k, GOLD, "center", 800);
  const cols = [x + 28 * k, x + 70 * k, x + 380 * k, x + 500 * k, x + w - 26 * k];
  ["", "driver", "total", "best", "wins"].forEach((t, i) => drawText(g, t, cols[i], y + 70 * k, 13 * k, DIM, i === 4 ? "right" : "left", 600));
  rows.forEach((r, i) => {
    const ry = y + 100 * k + i * rh;
    drawText(g, String(r.place), cols[0], ry, 22 * k, r.place === 1 ? GOLD : INK, "left", 800);
    drawText(g, r.name, cols[1], ry, 20 * k, r.color, "left", 700, 290 * k);
    drawText(g, r.time, cols[2], ry, 19 * k, r.time === "DNF" ? WARN : INK, "left", 700);
    drawText(g, r.best, cols[3], ry, 17 * k, INK, "left", 500);
    drawText(g, String(r.wins), cols[4], ry, 20 * k, INK, "right", 700);
  });
  drawText(g, `next race in ${Math.max(0, Math.ceil(s.resultsLeft ?? 0))}`, W / 2, y + h - 22 * k, 15 * k, DIM, "center", 500);
}

/** @param {CanvasRenderingContext2D} g @param {number} W @param {number} H */
export function drawUnavailable(g, W, H) {
  g.fillStyle = "#0a1738"; g.fillRect(0, 0, W, H);
  g.fillStyle = INK; g.font = `700 ${Math.max(18, Math.min(W / 24, 36))}px ${FONT}`; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText("3D not available on this device", W / 2, H * 0.45);
}
