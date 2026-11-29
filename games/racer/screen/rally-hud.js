// @ts-check
// Co-Driver Rally on the big screen (rally.js): per team viewport a name tag ("MIKE drives + ANNA calls"), the pace-note callout when a
// BOT co-driver is calling (a human co-driver's notes stay on their phone: the driver has to hear them), the big role card at the
// start, and the bot co-driver's voice (browser speechSynthesis: built in, offline-safe; the pure queue is rally.js nextCall).

import { createVoice, nextCall } from "../rally.js";
import { drawText, INK, GOLD, DIM, PANEL } from "./hud3d.js";

export const CARD_SHOW = 4;          // s of racing the role card stays up (it is up all countdown)

/** What a viewport shows for one rally kart: the seat tag, the bot's callout (null if none) and the role card (null once it is over).
 * @param {any} kart @param {any} st */
export function rallyModel(kart, st) {
  const t = kart?.team;
  if (!t) return null;
  const tag = `${String(t.driver)} drives  +  ${String(t.co)} calls`;
  const note = Array.isArray(t.notes) && t.notes.length && Number.isFinite(t.notes[0].d) && t.notes[0].d <= 260 ? t.notes[0] : null;
  const racing = st?.phase === "race", early = st?.phase === "countdown" || (racing && (st?.raceTime ?? 99) < CARD_SHOW);
  const lines = [
    t.driverBot ? "DRIVER: BOT (it drives your kart)" : `DRIVER: ${String(t.driver)} · stick steers · DRIFT · BRAKE`,
    t.coBot ? "CO-DRIVER: BOT · calls the corners out loud, shoots, uses items" : `CO-DRIVER: ${String(t.co)} · reads notes · stick aims · DRIFT fires · ITEM`,
    "CAM on both phones swaps seats",
  ];
  return { tag, callout: note && st?.phase === "race" ? { text: `${String(note.text)} · ${Math.max(0, Math.round(note.d / 10) * 10)}`, d: note.d } : null, card: early ? { title: "CO-DRIVER RALLY", lines } : null };
}

/** The panels drawRallyHud paints in a viewport (the bot's callout, the role card), same numbers. @param {import('./layout3d.js').Rect} v @param {any} st @param {any} kart
 * @returns {{ x: number, y: number, w: number, h: number, r: number }[]} */
export function rallyPanels(v, st, kart) {
  const m = rallyModel(kart, st), /** @type {{ x: number, y: number, w: number, h: number, r: number }[]} */ out = [];
  if (!m) return out;
  const k = Math.max(0.6, Math.min(v.w, v.h) / 450), cx = v.x + v.w / 2;
  if (m.callout) { const w = Math.min(v.w * 0.7, 380 * k), h = 58 * k; out.push({ x: cx - w / 2, y: v.y + v.h * 0.16, w, h, r: 14 * k }); }
  if (m.card) { const w = Math.min(v.w * 0.86, 560 * k), h = 150 * k; out.push({ x: cx - w / 2, y: v.y + v.h * 0.6, w, h, r: 18 * k }); }
  return out;
}

/** @param {CanvasRenderingContext2D} g @param {import('./layout3d.js').Rect} v @param {any} st @param {any} kart @param {number} clock */
export function drawRallyHud(g, v, st, kart, clock) {
  const m = rallyModel(kart, st);
  if (!m) return;
  const k = Math.max(0.6, Math.min(v.w, v.h) / 450), cx = v.x + v.w / 2;
  drawText(g, m.tag, cx, v.y + 16 * k, 15 * k, DIM, "center", 700, v.w * 0.5);
  if (m.callout) {
    const w = Math.min(v.w * 0.7, 380 * k), h = 58 * k, y = v.y + v.h * 0.16;
    g.fillStyle = PANEL; g.beginPath(); g.roundRect(cx - w / 2, y, w, h, 14 * k); g.fill();
    drawText(g, m.callout.text, cx, y + h / 2, 38 * k, GOLD, "center", 800, w - 24 * k);
  }
  if (m.card) {
    const w = Math.min(v.w * 0.86, 560 * k), h = 150 * k, x = cx - w / 2, y = v.y + v.h * 0.6;  // low, clear of the countdown digit
    g.fillStyle = "rgba(8,12,28,.82)"; g.beginPath(); g.roundRect(x, y, w, h, 18 * k); g.fill();
    drawText(g, m.card.title, cx, y + 26 * k, 28 * k, GOLD, "center", 800, w - 20 * k);
    m.card.lines.forEach((ln, i) => drawText(g, ln, cx, y + (62 + i * 30) * k, 17 * k, i === 2 ? DIM : INK, "center", 700, w - 24 * k));
    void clock;
  }
}

/** The bot co-driver's voice. `speak(text)` is injected (the shell passes speechSynthesis; tests pass a spy). One voice queue per
 * kart; only karts whose co-driver is a bot and whose driver is human carry `team.notes`. @param {(text: string) => void} speak */
export function createRallyVoice(speak) {
  /** @type {Map<string, ReturnType<typeof createVoice>>} */ const voices = new Map();
  return {
    /** @param {any} st the latest state @param {number} now seconds on a monotonic clock */
    step(st, now) {
      if (st?.mode !== "rally" || st.phase !== "race") return;
      for (const k of Array.isArray(st.karts) ? st.karts : []) {
        const notes = k?.team?.notes;
        if (!Array.isArray(notes) || !notes.length) continue;
        let v = voices.get(k.id);
        if (!v) voices.set(k.id, v = createVoice());
        const say = nextCall(v, notes.map((/** @type {any} */ n) => ({ id: n.id, d: n.d, say: String(n.say) })), Number.isFinite(k.lap) ? k.lap : 0, Number.isFinite(k.v) ? k.v : 0, now);
        if (say) speak(say);
      }
    },
    reset() { voices.clear(); },
  };
}

/** speechSynthesis as a `speak`: short, a touch fast, never queued (a late call is worse than none). Muted by `__hearthMuted`.
 * @returns {(text: string) => void} */
export function browserSpeak() {
  return (text) => {
    try {
      const ss = /** @type {any} */ (globalThis).speechSynthesis, U = /** @type {any} */ (globalThis).SpeechSynthesisUtterance;
      if (!ss || !U || /** @type {any} */ (globalThis).__hearthMuted === true) return;
      ss.cancel();
      const u = new U(String(text));
      u.rate = 1.2; u.pitch = 0.9; u.volume = 1; u.lang = "en-US";
      ss.speak(u);
    } catch { /* cosmetic */ }
  };
}
