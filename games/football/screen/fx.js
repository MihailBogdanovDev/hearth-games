// @ts-check
// Pure helpers for the Couch Cup renderer (no DOM): interpolate between 30 Hz states, particles and screen-shake for
// juice, canvas sizing, the HUD scale and the edge arrows.

const SNAP_DIST = 120;    // anything that jumps further than this between ticks is teleported
const SHAKE_MAX = 18;
const SHAKE_DECAY = 0.86;

/** @param {any} a @param {any} b @param {number} t */
function lerpXY(a, b, t) {
  if (!a || Math.hypot(b.x - a.x, b.y - a.y) > SNAP_DIST) return b;
  const out = { ...b, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  if (typeof a.z === "number" && typeof b.z === "number") out.z = a.z + (b.z - a.z) * t; // the ball's arc
  return out;
}

/** @param {string | null} owner */
const isKeeper = (owner) => typeof owner === "string" && owner.startsWith("keeper:");

/** Frame state between `prev` and `next` (draw one tick behind). A phase change snaps everything;
 * a keeper catch/throw or a ball jump over 120u snaps only the ball (players keep moving smoothly).
 * `snap` says which, so the renderer can reset the trail.
 * @param {any} prev @param {any} next @param {number} a 0..1 */
export function lerpState(prev, next, a) {
  if (!prev || prev.phase !== next.phase) return { ...next, snap: { all: true, ball: true } };
  const t = Math.max(0, Math.min(1, a));
  const ballSnap = isKeeper(prev.ball.owner) !== isKeeper(next.ball.owner)
    || Math.hypot(next.ball.x - prev.ball.x, next.ball.y - prev.ball.y) > SNAP_DIST;
  const before = new Map(prev.players.map((/** @type {any} */ p) => [p.id, p]));
  const keepers = next.keepers || [];
  return {
    ...next,
    ball: ballSnap ? next.ball : lerpXY(prev.ball, next.ball, t),
    players: next.players.map((/** @type {any} */ p) => lerpXY(before.get(p.id), p, t)),
    keepers: keepers.map((/** @type {any} */ k) => lerpXY((prev.keepers || []).find((/** @type {any} */ o) => o.team === k.team), k, t)),
    snap: { all: false, ball: ballSnap },
  };
}

export function createParticles() {
  /** @type {{ x: number, y: number, vx: number, vy: number, life: number, max: number, color: string }[]} */
  const list = [];
  return {
    list,
    /** @param {number} x @param {number} y @param {string} color @param {number} n @param {number} speed
     * @param {number} life seconds @param {() => number} rng */
    burst(x, y, color, n, speed, life, rng) {
      for (let i = 0; i < n; i++) {
        const ang = rng() * Math.PI * 2, v = speed * (0.4 + 0.6 * rng());
        list.push({ x, y, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v, life, max: life, color });
      }
    },
    /** @param {number} dt */
    step(dt) {
      for (const p of list) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92; p.life -= dt; }
      for (let i = list.length - 1; i >= 0; i--) if (list[i].life <= 0) list.splice(i, 1);
    },
  };
}

export function createShake() {
  const s = {
    amp: 0,
    /** @param {number} amount */
    kick(amount) { s.amp = Math.min(SHAKE_MAX, s.amp + amount); },
    /** One frame's offset, then decay by elapsed time (×0.86 per 1/60 s, so 120 Hz matches 60 Hz).
     * @param {() => number} rng @param {number} [dt] seconds */
    step(rng, dt = 1 / 60) {
      if (s.amp < 0.2) { s.amp = 0; return { x: 0, y: 0 }; }
      const o = { x: (rng() * 2 - 1) * s.amp, y: (rng() * 2 - 1) * s.amp };
      s.amp *= SHAKE_DECAY ** (Math.max(0, dt) * 60);
      return o;
    },
  };
  return s;
}

/** Integer backing-store size (a fractional DPR would otherwise never match and reallocate every frame).
 * @param {number} w CSS px @param {number} h CSS px @param {number} dpr */
export function canvasSize(w, h, dpr) {
  return { cw: Math.max(1, Math.round(Math.max(1, w) * dpr)), ch: Math.max(1, Math.round(Math.max(1, h) * dpr)) };
}

/** Interpolation progress since the latest state, over the nominal tick (not the jittery arrival gap).
 * @param {number} now ms @param {number} tLatest ms @param {number} tickRate Hz */
export function frameAlpha(now, tLatest, tickRate) {
  return Math.max(0, Math.min(1, ((now - tLatest) * tickRate) / 1000));
}

/** Add a rounded-rect path: native roundRect where supported (Safari 16+), else four arcTo corners.
 * @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} w @param {number} h @param {number} r */
export function roundRectPath(g, x, y, w, h, r) {
  if (typeof g.roundRect === "function") { g.roundRect(x, y, w, h, r); return; }
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** A stable sprite look (hair/skin variant 1..5) for a player id. @param {string} id */
export function spriteVariant(id) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + (ch.codePointAt(0) || 0)) >>> 0;
  return id ? (h % 5) + 1 : 1;
}

/** HUD scale for the screen size: 1 at 1280×800, clamped to 0.6..1.6. @param {number} W @param {number} H */
export function hudScale(W, H) {
  return Math.max(0.6, Math.min(1.6, Math.min(W / 1280, H / 800) || 0));
}

/** @typedef {{ W: number, H: number }} View @typedef {{ x0: number, y0: number, x1: number, y1: number }} Rect */

/** Where to draw an edge arrow for an off-screen point, or null when it's on screen. An arrow that would
 * land inside an `avoid` rect (the HUD) slides down below it.
 * @param {{ x: number, y: number }} pt @param {View} view @param {number} margin @param {Rect[]} [avoid] */
export function edgeArrow(pt, view, margin, avoid = []) {
  if (pt.x >= 0 && pt.x <= view.W && pt.y >= 0 && pt.y <= view.H) return null;
  const x = Math.max(margin, Math.min(view.W - margin, pt.x));
  let y = Math.max(margin, Math.min(view.H - margin, pt.y));
  for (const r of avoid) if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) y = r.y1 + margin / 2;
  return { x, y, angle: Math.atan2(pt.y - view.H / 2, pt.x - view.W / 2) };
}
