// @ts-check
// Bonk Brawl debug view (Canvas 2D, only with ?debug=1): the stage line, fighters as boxes on it (x, y), the active
// hitboxes, projectiles, hpPct / ult / guard bars and round + clock text. The play-test surface until the 3D screen is
// done (docs/34 §7). Pure draw: no state of its own.

import { MOVES } from "../moves.js";
import { CAST } from "../cast.js";

const PX = 100;          // px per metre
const BODY_H = 1.6;      // = hit.js BODY_H
const PUSH_W = 0.6;      // = fighter.js PUSH_W

/** @param {CanvasRenderingContext2D} g @param {number} w @param {number} h @param {any} s broadcast state */
export function drawDebug(g, w, h, s) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = "#15110c"; g.fillRect(0, 0, w, h);
  const half = s.stage?.half ?? 4.5;
  const k = Math.min(w / (half * 2 * PX + 160), h / 560);
  const gy = 120; // ground line, px below the centre (world y up)
  g.setTransform(k, 0, 0, k, w / 2, h / 2 + gy * k);
  g.strokeStyle = "#8a6d3b"; g.lineWidth = 4;
  g.beginPath(); g.moveTo(-half * PX, 0); g.lineTo(half * PX, 0); g.stroke();
  g.beginPath(); g.moveTo(-half * PX, 0); g.lineTo(-half * PX, -BODY_H * PX); g.moveTo(half * PX, 0); g.lineTo(half * PX, -BODY_H * PX); g.stroke();
  g.textAlign = "center"; g.fillStyle = "#ece2d1";
  /** @type {any} */ const m = s.match;
  g.font = "28px system-ui, sans-serif";
  if (m) {
    g.fillText(`R${m.round}  ${m.phase}  ${Math.ceil(m.clock)}s${m.sudden ? "  SUDDEN" : ""}`, 0, -gy - 130);
    g.font = "18px system-ui, sans-serif";
    g.fillText(`wins ${m.wins.a} - ${m.wins.b}  (first to ${m.toWin})`, 0, -gy - 100);
    if (m.result) g.fillText(`${String(m.result.by).toUpperCase()} - ${m.result.winner ?? ""}`, 0, -gy - 76);
  } else {
    g.fillText(String(s.phase ?? ""), 0, -gy - 130);
  }
  /** @type {any[]} */ const fs = s.fighters ?? [];
  fs.forEach((f, i) => {
    const x = f.x * PX, y = -f.y * PX, col = i === 0 ? "#e8663a" : "#6aa6c4";
    g.globalAlpha = f.state === "ko" || f.state === "knockdown" ? 0.4 : 1;
    g.fillStyle = col; g.fillRect(x - (PUSH_W / 2) * PX, y - BODY_H * PX, PUSH_W * PX, BODY_H * PX);
    g.fillStyle = "#ece2d1"; g.fillRect(x + f.facing * 0.15 * PX - 4, y - BODY_H * PX + 14, 8, 8); // the facing "eye"
    g.globalAlpha = 1;
    const mv = f.move ? MOVES[/** @type {import('../moves.js').MoveId} */ (f.move)] : null;
    if (f.hitOn && mv && f.move !== "SIG_PROJ" && f.move !== "SIG_COUNTER") { // = hit.js hitbox()
      const reach = mv.reach * (CAST[/** @type {import('../cast.js').CharId} */ (f.char)]?.reach ?? 1), edge = f.x + (f.facing * PUSH_W) / 2, far = edge + f.facing * reach;
      g.fillStyle = "rgba(255,70,70,0.55)"; g.fillRect(Math.min(edge, far) * PX, y - BODY_H * PX, Math.abs(far - edge) * PX, BODY_H * PX);
    }
    g.fillStyle = "#ece2d1"; g.font = "14px system-ui, sans-serif";
    g.fillText(`${f.char} ${f.state}${f.move ? ` ${f.move} ${f.mt}` : ""}${f.combo > 1 ? ` x${f.combo}` : ""}`, x, y - BODY_H * PX - 12);
    const bx = f.side === "a" || i === 0 ? -half * PX : half * PX - 260, by = 60;
    const bar = (/** @type {number} */ yy, /** @type {number} */ frac, /** @type {string} */ c, /** @type {string} */ label) => {
      g.fillStyle = "#2a2118"; g.fillRect(bx, by + yy, 260, 12);
      g.fillStyle = c; g.fillRect(bx, by + yy, 260 * Math.max(0, Math.min(1, frac)), 12);
      g.fillStyle = "#ece2d1"; g.textAlign = "left"; g.fillText(label, bx + 4, by + yy + 11); g.textAlign = "center";
    };
    bar(0, f.hpPct / 100, f.lastStand === "ready" ? "#d33" : "#7fa25c", `${f.char} HP ${f.hpPct}%${f.lastStand === "ready" ? " LAST STAND" : ""}`);
    bar(18, f.ult / 100, "#b06ab3", `ULT ${f.ult}`);
    bar(36, f.guard / 100, "#c9a227", `GUARD ${f.guard}`);
  });
  g.fillStyle = "#ece2d1";
  for (const p of s.projectiles ?? []) g.fillRect(p.x * PX - 15, -p.y * PX - 15, 30, 30);
}
