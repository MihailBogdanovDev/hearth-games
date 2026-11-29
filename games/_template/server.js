// @ts-check
// Template game — the copy-me skeleton. A working "move your dot + Ping" sandbox that
// implements the full contract (docs/07). Copy this folder to games/<your-id>/ and fill it in.
//
// The platform calls createGame(ctx) once when the host starts this game. Return an instance
// implementing the lifecycle. Touch the outside world ONLY through ctx.

/** @typedef {import('../../shared/contract.js').GameContext} GameContext */
/** @typedef {import('../../shared/contract.js').GameInstance} GameInstance */
/** @typedef {import('../../shared/contract.js').Player} Player */

const WORLD = { w: 1000, h: 600 };
const SPEED = 260;

/** @param {GameContext} ctx @returns {GameInstance} */
export function createGame(ctx) {
  /** @type {Map<string, { x: number, y: number, dx: number, dy: number, color: string, name: string, pulse: number }>} */
  const dots = new Map(); // your state, keyed by player id — never mutate the platform's record
  let status = "playing";

  /** @param {Player} p */
  function place(p) {
    dots.set(p.id, { x: WORLD.w / 2 + (p.slot - 2) * 60, y: WORLD.h / 2, dx: 0, dy: 0, color: p.color, name: p.name, pulse: 0 });
  }

  return {
    onPlayerJoin(p) { place(p); },
    onPlayerLeave(p) { dots.delete(p.id); },

    onInput(p, { dx, dy }) { const d = dots.get(p.id); if (d) { d.dx = dx; d.dy = dy; } }, // already clamped

    onAction(p, action /*, data */) {
      const d = dots.get(p.id);
      if (d && action === "ping") { d.pulse = 1; ctx.broadcastEvent({ t: "ping", x: d.x, y: d.y, color: d.color }); }
    },

    tick(dt) {
      for (const d of dots.values()) {
        d.x = Math.max(16, Math.min(WORLD.w - 16, d.x + d.dx * SPEED * dt));
        d.y = Math.max(16, Math.min(WORLD.h - 16, d.y + d.dy * SPEED * dt));
        d.pulse = Math.max(0, d.pulse - dt * 2);
      }
    },

    getState() {
      return {
        w: WORLD.w, h: WORLD.h, status,
        dots: [...dots.entries()].map(([id, d]) => ({ id, x: d.x, y: d.y, color: d.color, name: d.name, pulse: d.pulse })),
      };
    },

    // Phone panels (docs/22 §3): set `panel: true` in controls.js, then return THIS player's private UI.
    // The platform polls ~10×/s and sends it to that phone only when it changed. Tap/typing arrive as
    // onAction(p, "choose", choiceId) and onAction(p, "text", string) — validate both here.
    // getPanel(p) {
    //   return { key: "round1", title: "Pick one", big: "Secret word", timer: 20,
    //     choices: [{ id: "a", label: "Option A" }, { id: "b", label: "Option B", off: true }],
    //     input: { max: 40, placeholder: "type here", submit: "Send" } };
    // },

    isOver() { return status !== "playing"; }, // this sandbox never ends on its own — host taps "End"
    end() { dots.clear(); },
  };
}
