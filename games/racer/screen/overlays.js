// @ts-check
// The 2D effects over the GL canvas (docs/29 §1, §7): boost speed lines and the paint-bomb splat inside one viewport, hit
// flashes, the photo-finish replay panel and the podium caption. Geometry comes from fx-model.js / photofinish.js / podium3d.js;
// everything here only draws. Reduced motion callers skip the moving ones (speed lines, flashes).

import { speedLines, splatBlobs } from "./fx-model.js";
import { drawText, INK, GOLD, DIM, PANEL, fmtTime } from "./hud3d.js";
import { PHOTO_LEN } from "./photofinish.js";

const FLASH_T = 0.35, TURRET_FLASH = 0.25;

/** Hit flashes per kart: a brief white-hot tint over that kart's viewport (not for blocked hits; never under reduced motion). */
export function createFlashes() {
  /** @type {Map<string, number>} */ const until = new Map();
  /** @type {Map<string, number>} */ const power = new Map(); // a rally turret hit is a gentle tint: the bots shoot a lot
  return {
    /** @param {any} e @param {number} now @param {boolean} reduced */
    push(e, now, reduced) {
      if (reduced || !e || e.t !== "hit" || e.blocked || typeof e.id !== "string") return;
      until.set(e.id, now + FLASH_T); power.set(e.id, e.kind === "turret" ? TURRET_FLASH : 1);
    },
    /** @param {string} id @param {number} now */
    alpha(id, now) { const u = until.get(id); return u && u > now ? 0.55 * (power.get(id) ?? 1) * ((u - now) / FLASH_T) : 0; },
  };
}

/** @param {CanvasRenderingContext2D} g @param {import('./layout3d.js').Rect} v @param {number} boost 0..1 @param {number} clock */
export function drawSpeedLines(g, v, boost, clock) {
  const lines = speedLines(boost, clock);
  if (!lines.length) return;
  const cx = v.x + v.w / 2, cy = v.y + v.h * 0.5, R = Math.hypot(v.w, v.h) / 2;
  g.save();
  g.beginPath(); g.rect(v.x, v.y, v.w, v.h); g.clip();
  g.lineCap = "round"; g.lineWidth = Math.max(1.5, Math.min(v.w, v.h) / 220);
  for (const l of lines) {
    g.strokeStyle = `rgba(214,244,255,${l.alpha.toFixed(3)})`;
    g.beginPath();
    g.moveTo(cx + Math.cos(l.a) * R * l.r0, cy + Math.sin(l.a) * R * l.r0);
    g.lineTo(cx + Math.cos(l.a) * R * l.r1, cy + Math.sin(l.a) * R * l.r1);
    g.stroke();
  }
  g.restore();
}

/** The paint splat: pink blobs with a few drips, over the splatted kart's viewport only.
 * @param {CanvasRenderingContext2D} g @param {import('./layout3d.js').Rect} v @param {string} id @param {number} left seconds left */
export function drawSplat(g, v, id, left) {
  const blobs = splatBlobs(left, id);
  if (!blobs.length) return;
  const m = Math.min(v.w, v.h);
  g.save();
  g.beginPath(); g.rect(v.x, v.y, v.w, v.h); g.clip();
  for (const b of blobs) {
    const x = v.x + b.x * v.w, y = v.y + b.y * v.h, r = b.r * m;
    g.globalAlpha = 0.9 * b.alpha;
    g.fillStyle = "#ff3d8b"; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#ff7fb2"; g.beginPath(); g.arc(x - r * 0.25, y - r * 0.25, r * 0.4, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#ff3d8b"; g.fillRect(x - r * 0.12, y, r * 0.24, r * (1.2 + b.x)); // a drip
  }
  g.restore();
}

/** A colour flash over a viewport. @param {CanvasRenderingContext2D} g @param {import('./layout3d.js').Rect} v @param {number} alpha */
export function drawFlash(g, v, alpha) {
  if (!(alpha > 0.01)) return;
  g.fillStyle = `rgba(255,244,214,${Math.min(0.6, alpha).toFixed(3)})`; g.fillRect(v.x, v.y, v.w, v.h);
}

/** Where the photo-finish panel sits (same numbers as drawPhotoFinish). @param {number} W @param {number} H */
export function photoFinishRect(W, H) {
  const k = Math.max(0.7, Math.min(W / 1280, H / 720)), w = Math.min(W * 0.6, 760 * k);
  return { x: (W - w) / 2, y: H * 0.1, w, h: 150 * k, r: 16 * k };
}

/** The photo-finish panel: a side view of the line (vertical, right) with both karts sliding in, then the margin.
 * @param {CanvasRenderingContext2D} g @param {number} W @param {number} H @param {ReturnType<typeof import('./photofinish.js').photoFrame>} f
 * @param {{ name: string, color: string }[]} who [winner-or-a, b] looked up by the caller @param {number} elapsed @param {boolean} reduced */
export function drawPhotoFinish(g, W, H, f, who, elapsed, reduced) {
  const k = Math.max(0.7, Math.min(W / 1280, H / 720)), w = Math.min(W * 0.6, 760 * k), h = 150 * k, x = (W - w) / 2, y = H * 0.1;
  const fade = Math.min(1, Math.max(0, (PHOTO_LEN - elapsed) / 0.25), elapsed / 0.15 + 0.05);
  g.save();
  g.globalAlpha = fade;
  g.fillStyle = PANEL; g.beginPath(); g.roundRect(x, y, w, h, 16 * k); g.fill();
  drawText(g, "PHOTO FINISH", x + 18 * k, y + 22 * k, 20 * k, GOLD, "left", 800);
  const lineX = x + w * 0.78, scale = (w * 0.7) / 14, top = y + 40 * k, lane = (h - 56 * k) / 2;
  g.fillStyle = "rgba(255,255,255,.12)"; g.fillRect(x + 12 * k, top, w - 24 * k, h - 52 * k);
  const cell = 9 * k;
  for (let i = 0; i < Math.floor((h - 52 * k) / cell); i++) { g.fillStyle = i % 2 ? "#111" : "#fff"; g.fillRect(lineX - cell / 2, top + i * cell, cell, cell); }
  const marks = [f.a, f.b];
  const same = Math.abs(f.a.lat - f.b.lat) < 0.5;
  marks.forEach((m, i) => {
    const laneOf = same ? i : m.lat > marks[1 - i].lat ? 1 : 0;
    const cx = lineX - Math.max(-3, Math.min(14, m.d)) * scale, cy = top + lane * (laneOf + 0.5);
    g.fillStyle = who[i]?.color || INK; g.beginPath(); g.roundRect(cx - 34 * k, cy - 11 * k, 56 * k, 22 * k, 8 * k); g.fill();
    g.fillStyle = "#fff"; g.beginPath(); g.arc(cx + 14 * k, cy, 4 * k, 0, Math.PI * 2); g.fill();
  });
  const label = f.frozen ? `${who[f.winner === f.a.id ? 0 : 1]?.name || ""} by ${f.gap.toFixed(2)} s` : reduced ? "" : "REPLAY ½×";
  if (label) drawText(g, label, x + w - 18 * k, y + 22 * k, 17 * k, f.frozen ? GOLD : DIM, "right", 800);
  g.restore();
}

/** The podium caption under the 3D steps: three lines (place, name, driver, cup wins).
 * @param {CanvasRenderingContext2D} g @param {number} W @param {number} H @param {import('./podium3d.js').CaptionLine[]} lines @param {number} left seconds until the next race */
export function drawPodiumCaption(g, W, H, lines, left) {
  const k = Math.max(0.7, Math.min(W / 1280, H / 720));
  drawText(g, "PODIUM", W / 2, 54 * k, 46 * k, GOLD, "center", 800);
  const cw = Math.min(W / 3.2, 300 * k), y = H - 96 * k;
  lines.forEach((l, i) => {
    const slot = l.place === 1 ? 0 : l.place === 2 ? -1 : 1, cx = W / 2 + slot * cw;
    g.fillStyle = PANEL; g.beginPath(); g.roundRect(cx - cw / 2 + 6 * k, y - 30 * k, cw - 12 * k, 64 * k, 14 * k); g.fill();
    g.fillStyle = l.color; g.fillRect(cx - cw / 2 + 6 * k, y - 22 * k, 5 * k, 48 * k);
    drawText(g, `${l.place}  ${l.name}`, cx - cw / 2 + 24 * k, y - 8 * k, 22 * k, l.place === 1 ? GOLD : INK, "left", 800, cw - 40 * k);
    drawText(g, `${l.driver}${l.wins ? ` · ${l.wins} win${l.wins > 1 ? "s" : ""}` : ""}${l.time !== null ? ` · ${fmtTime(l.time)}` : ""}`, cx - cw / 2 + 24 * k, y + 16 * k, 14 * k, DIM, "left", 600, cw - 40 * k);
    void i;
  });
  if (left > 0) drawText(g, `next race in ${Math.ceil(left)}`, W / 2, H - 22 * k, 15 * k, DIM, "center", 500);
}
