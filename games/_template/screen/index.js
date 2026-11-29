// @ts-check
// The big-screen renderer. The shell mounts this when the game starts and feeds it the
// broadcast state + one-shot events. You only draw — the shell owns the socket + lobby.
// See docs/07 §"The screen-side contract".

/** @param {HTMLElement} root @returns {import('../../../shared/contract.js').GameScreen} */
export function mount(root) {
  const canvas = document.createElement("canvas");
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.display = "block";
  root.appendChild(canvas);
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  /** @type {{ x: number, y: number, color: string, life: number }[]} */
  let bursts = [];

  function fit() {
    const r = root.getBoundingClientRect();
    canvas.width = Math.max(1, r.width) * devicePixelRatio;
    canvas.height = Math.max(1, r.height) * devicePixelRatio;
  }
  fit();

  return {
    render(state) {
      const s = Math.min(canvas.width / state.w, canvas.height / state.h);
      const ox = (canvas.width - state.w * s) / 2, oy = (canvas.height - state.h * s) / 2;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = "#15110c";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.setTransform(s, 0, 0, s, ox, oy);

      g.strokeStyle = "#2a2118";
      g.lineWidth = 1;
      for (let x = 0; x <= state.w; x += 50) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, state.h); g.stroke(); }
      for (let y = 0; y <= state.h; y += 50) { g.beginPath(); g.moveTo(0, y); g.lineTo(state.w, y); g.stroke(); }

      for (const b of bursts) {
        g.globalAlpha = Math.max(0, b.life);
        g.beginPath(); g.arc(b.x, b.y, 44 * (1 - b.life) + 8, 0, Math.PI * 2);
        g.strokeStyle = b.color; g.lineWidth = 3; g.stroke();
      }
      g.globalAlpha = 1;

      for (const d of state.dots) {
        g.beginPath(); g.arc(d.x, d.y, 18 + d.pulse * 10, 0, Math.PI * 2);
        g.fillStyle = d.color; g.fill();
        g.fillStyle = "#ece2d1"; g.font = "14px system-ui, sans-serif"; g.textAlign = "center";
        g.fillText(d.name, d.x, d.y - 28);
      }
      bursts = bursts.filter((b) => (b.life -= 0.03) > 0);
    },
    onEvent(e) { if (e.t === "ping") bursts.push({ x: e.x, y: e.y, color: e.color, life: 1 }); },
    resize() { fit(); },
    unmount() { if (canvas.parentNode) canvas.parentNode.removeChild(canvas); },
  };
}
