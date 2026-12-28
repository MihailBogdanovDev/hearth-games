// @ts-check
// Everything in the alley that has to be read (docs/40 §4): the crooked name sign, the room code in bulbs, the QR posters and the games board.
// The QRs are drawn flat, crisp and with four squares of white, so a phone reads them from the sofa.

import { ON_SECONDS } from "./lights.js";

/** @typedef {import('./kit.js').Kit} Kit */
/** @typedef {import('../lobby/view.js').GameView} GameView */
/** @typedef {{ name: any, board: any, poster: any, wifi: any, games: any }} Places groups to hang things on, each facing the camera with its middle at 0, 0 */

export const MAX_POSTERS = 6;
/** Sizes in metres. */
export const BOARD = { w: 7.3, h: 1.56 }, POSTER = { w: 1.74, h: 2.243 }, WIFI = { w: 1.4, h: 1.62 }, GAMES = { w: 1.76, h: 3.22 };
const LETTERS = 6, CAP = 1.12, CELL_H = 1.32, CELL_W = 1.12; // a letter is CAP high in a cell with room for its glow
const INK = "#130e1d", CREAM = "#fff2dc", PAPER = "#ffe9c2", RED = "#e8344e", AMBER = "#ffb93f";
const BUNGEE = "Bungee, 'Arial Black', system-ui, sans-serif", MONOTON = "Monoton, Bungee, system-ui, sans-serif", RAJDHANI = "Rajdhani, system-ui, sans-serif";

/** Text no wider than `max`: squeezed, then as it is. @param {CanvasRenderingContext2D} g @param {string} s @param {number} x @param {number} y @param {number} max */
function fitText(g, s, x, y, max) {
  const w = g.measureText(s).width;
  g.save(); g.translate(x, y); if (w > max) g.scale(max / w, 1);
  g.fillText(s, 0, 0); g.restore();
}

/**
 * The squares of a QR picture, read back so they can be drawn crisp at any size: the first corner square is seven wide.
 * @param {{ width: number, data: ArrayLike<number> }} img RGBA @returns {{ n: number, dark: (x: number, y: number) => boolean } | null}
 */
export function readSquares({ width: w, data }) {
  const dark = (/** @type {number} */ x, /** @type {number} */ y) => data[(y * w + x) * 4 + 3] > 127 && data[(y * w + x) * 4] < 128;
  for (let i = 0; i < w / 4; i++) {
    if (!dark(i, i)) continue;
    let run = 0;
    while (i + run < w && dark(i + run, i)) run++;
    const n = Math.round((w - 2 * i) / (run / 7)), cell = (w - 2 * i) / n;
    if (n < 21 || n > 177 || (n - 17) % 4) return null;
    return { n, dark: (x, y) => dark(Math.floor(i + (x + 0.5) * cell), Math.floor(i + (y + 0.5) * cell)) };
  }
  return null;
}

/** A QR in a white square of `size`, with its border of four. @param {CanvasRenderingContext2D} g @param {any} img @param {number} x @param {number} y @param {number} size */
export function drawQr(g, img, x, y, size) {
  g.fillStyle = "#fff"; g.fillRect(x, y, size, size);
  const c = document.createElement("canvas"), w = c.width = c.height = img.naturalWidth || img.width || 1;
  const q = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d", { willReadFrequently: true }));
  q.drawImage(img, 0, 0);
  const sq = readSquares({ width: w, data: q.getImageData(0, 0, w, w).data });
  if (!sq) { const b = size * 0.1; g.imageSmoothingEnabled = false; g.drawImage(img, x + b, y + b, size - 2 * b, size - 2 * b); return; }
  const cell = Math.floor(size / (sq.n + 8)), at = Math.round((size - cell * sq.n) / 2);
  g.fillStyle = INK;
  for (let j = 0; j < sq.n; j++) for (let i = 0; i < sq.n; i++) if (sq.dark(i, j)) g.fillRect(x + at + i * cell, y + at + j * cell, cell, cell);
}

/** Some browsers (fingerprinting resistance) give back something else than was drawn: then nothing can be placed by reading a canvas. */
function readsBack() {
  const c = document.createElement("canvas"); c.width = 2; c.height = 1;
  const g = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d", { willReadFrequently: true }));
  g.fillStyle = "#123456"; g.fillRect(0, 0, 1, 1);
  const d = g.getImageData(0, 0, 2, 1).data;
  return [0x12, 0x34, 0x56, 255].every((v, i) => Math.abs(d[i] - v) <= 2) && d[7] === 0;
}

/** Where `n` posters go on the board, as parts of it: up to three wide ones under each other, else two columns. @param {number} n @returns {{ x: number, y: number, w: number, h: number }[]} */
export function slots(n) {
  const cols = n > 3 ? 2 : 1, top = 0.085, gap = 0.02, h = (1 - top - gap * 2) / 3, w = (1 - gap * 1.9 * (cols - 1)) / cols;
  return Array.from({ length: Math.min(n, MAX_POSTERS) }, (_, i) => ({ x: (i % cols) * (w + gap * 1.9), y: top + Math.floor(i / cols) * (h + gap), w, h }));
}

/** @param {Kit} K @param {Places} at @param {{ viewer?: boolean }} [o] */
export function createSigns(K, at, o = {}) {
  const viewer = !!o.viewer, { picture } = K, plain = !readsBack();

  // ---------- the name: two lines of neon, the second hanging by one hook ----------
  const nameText = () => picture(1400, 700, (g) => {
    const line = (/** @type {string} */ s, /** @type {number} */ y, /** @type {number} */ size, /** @type {string} */ col, /** @type {string} */ hot) => {
      g.save();
      g.font = `400 ${size}px ${MONOTON}`; g.textAlign = "center"; g.textBaseline = "middle";
      const k = Math.min(1, 1270 / g.measureText(s).width);
      g.translate(700, y); g.scale(k, 1);
      g.shadowColor = col; g.fillStyle = col;
      for (const b of [44, 18]) { g.shadowBlur = b; g.fillText(s, 0, 0); }
      g.shadowBlur = 0; g.fillStyle = hot; g.globalAlpha = 0.5; g.fillText(s, 0, 0);
      g.restore();
    };
    line("BACK  ALLEY", 182, 212, "#ff1f7d", "#ffd9e8"); line("ARCADE", 532, 246, "#08cdf6", "#dcfcff");
  });
  const name = K.sheet(2, { map: nameText(), add: true, order: 4, mirror: true });
  name.set(0, at.name, { w: 5.13, h: 1.283, x: -0.1, y: 0.32, z: 0.06, rz: 0.014, uv: [0, 0.5, 1, 1] });
  name.set(1, at.name, { w: 4.2, h: 1.05, x: 0.22, y: -0.5, z: 0.1, rz: -0.042, uv: [0, 0, 1, 0.5] });
  const nameArea = [[-2.5, 0.68], [2.4, -0.86]].map(([x, y]) => new K.THREE.Vector3(x, y, 0.1).applyMatrix4(at.name.matrixWorld)); // the letters, without their glow
  name.wire(0, 0xffffff, { power: "sign", i: 0, off: 0.07 });
  name.wire(1, 0xffffff, { power: "sign", i: 1, off: 0.07 });

  // ---------- the code: every letter made of bulbs ----------
  let code = "";
  const codeText = () => picture(LETTERS * 256, 302, (g, _w, h) => {
    const cap = h * (CAP / CELL_H), size = cap / 0.72, base = (h + cap) / 2;
    [...code].forEach((ch, i) => {
      if (plain) { // no bulbs: large letters, which are read just as well
        g.save(); g.font = `400 ${size}px ${BUNGEE}`; g.textAlign = "center"; g.fillStyle = "#fff0b8";
        g.translate(i * 256 + 128, base); g.scale(Math.min(1.08, 216 / g.measureText(ch).width), 1); g.fillText(ch, 0, 0); g.restore();
        return;
      }
      const m = document.createElement("canvas"); m.width = 256; m.height = h;
      const q = /** @type {CanvasRenderingContext2D} */ (m.getContext("2d", { willReadFrequently: true }));
      q.font = `400 ${size}px ${BUNGEE}`; q.textAlign = "center"; q.fillStyle = "#fff";
      q.save(); q.translate(128, base); q.scale(Math.min(1.08, 216 / q.measureText(ch).width), 1); q.fillText(ch, 0, 0); q.restore();
      const px = q.getImageData(0, 0, 256, h).data;
      const paint = (/** @type {string} */ col, /** @type {number} */ alpha, /** @type {number} */ blur) => {
        q.globalCompositeOperation = "source-in"; q.fillStyle = col; q.fillRect(0, 0, 256, h);
        g.save(); g.globalAlpha = alpha; if (blur) { g.shadowColor = col; g.shadowBlur = blur; } g.drawImage(m, i * 256, 0); g.restore();
      };
      paint("#ff7a18", 0.55, 20); paint("#ff9a2e", 0.9, 0);
      const step = 17.5;
      for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < 256; x += step) {
        if (px[(Math.floor(y) * 256 + Math.floor(x)) * 4 + 3] < 150) continue;
        const X = i * 256 + x, r = g.createRadialGradient(X, y, 1, X, y, 8.6);
        r.addColorStop(0, "#fffef6"); r.addColorStop(0.6, "#fff0b8"); r.addColorStop(1, "rgba(255,190,90,0)");
        g.fillStyle = r; g.beginPath(); g.arc(X, y, 8.6, 0, 7); g.fill();
      }
    });
  });
  const letters = K.sheet(LETTERS, { map: codeText(), add: true, order: 5, mirror: true });
  for (let i = 0; i < LETTERS; i++) letters.wire(i, 0xffffff, { power: "letter", i, off: 0 });
  /** @type {any[]} */ let codeArea = [];
  function placeCode() {
    const n = code.length;
    codeArea = [];
    for (let i = 0; i < LETTERS; i++) {
      const x = (i - (n - 1) / 2) * (n > 5 ? CELL_W : CELL_W * 1.16);
      letters.set(i, at.board, i < n ? { w: CELL_W, h: CELL_H, x, y: 0, z: 0.05, uv: [i / LETTERS, 0, (i + 1) / LETTERS, 1] } : undefined);
      if (i < n) for (const [sx, sy] of [[-1, -1], [1, 1]]) codeArea.push(new K.THREE.Vector3(x + (sx * CELL_W * 0.84) / 2, (sy * CAP) / 2, 0.05).applyMatrix4(at.board.matrixWorld));
    }
  }

  // ---------- the QR posters ----------
  /** @typedef {{ url: string | null, img: any, sheet: import('./kit.js').Sheet, draw: () => any, area: any[] }} Paper */
  /** @param {CanvasRenderingContext2D} g @param {number} w @param {number} h @param {string} col @param {string} stripe @param {number} x */
  function stripes(g, w, h, col, stripe, x) {
    g.fillStyle = col; g.fillRect(0, 0, w, h);
    g.save(); g.beginPath(); g.rect(0, 0, w, h); g.clip(); g.fillStyle = stripe;
    for (let i = -4; i * x < w; i++) { g.beginPath(); g.moveTo(i * x, h); g.lineTo((i + 0.5) * x, h); g.lineTo((i + 0.5) * x + h * 0.4, 0); g.lineTo(i * x + h * 0.4, 0); g.fill(); }
    g.restore();
  }
  /** A number in a circle: first the Wi-Fi, then the game. @param {CanvasRenderingContext2D} g @param {string} n @param {number} x @param {number} y @param {number} r @param {string} col */
  function step(g, n, x, y, r, col) {
    g.fillStyle = CREAM; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    g.fillStyle = col; g.font = `400 ${r * 1.5}px ${BUNGEE}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(n, x, y + r * 0.08); g.textBaseline = "alphabetic";
  }
  /** No code to scan yet: a phone, waiting. @param {CanvasRenderingContext2D} g @param {number} x @param {number} y @param {number} s */
  function phone(g, x, y, s) {
    g.fillStyle = "#0000001a"; g.fillRect(x - s * 0.26, y - s * 0.44, s * 0.52, s * 0.88);
    g.fillStyle = PAPER; g.fillRect(x - s * 0.21, y - s * 0.36, s * 0.42, s * 0.66); g.beginPath(); g.arc(x, y + s * 0.37, s * 0.035, 0, 7); g.fill();
  }
  const posterText = () => picture(900, 1160, (g, w, h) => {
    g.fillStyle = PAPER; g.fillRect(0, 0, w, h);
    stripes(g, w, 236, RED, "#cb2440", 104);
    g.fillStyle = CREAM; g.textAlign = "center";
    if (viewer) {
      stripes(g, w, h, "#1b5f8c", "#1a5580", 150);
      g.fillStyle = CREAM; g.textAlign = "center"; g.font = `400 128px ${BUNGEE}`; fitText(g, "YOU'RE", w / 2, 760, 780); g.font = `400 150px ${BUNGEE}`; fitText(g, "WATCHING", w / 2, 912, 780);
      g.strokeStyle = CREAM; g.lineWidth = 30; g.beginPath(); g.ellipse(w / 2, 370, 250, 150, 0, 0, 7); g.stroke();
      g.beginPath(); g.arc(w / 2, 370, 78, 0, 7); g.fill();
      return;
    }
    const two = !!wifi.url, x = two ? w / 2 + 88 : w / 2;
    g.font = `400 118px ${BUNGEE}`; fitText(g, "SCAN", x, 116, 640);
    g.font = `400 88px ${BUNGEE}`; fitText(g, "TO GET IN", x, 206, two ? 600 : 780);
    if (two) step(g, "2", 116, 118, 78, RED);
    if (poster.img) drawQr(g, poster.img, 20, 256, 860); else phone(g, w / 2, 256 + 430, 640);
    g.fillStyle = RED; g.fillRect(0, h - 32, w, 32);
  });
  const wifiText = () => picture(700, 810, (g, w, h) => {
    g.fillStyle = PAPER; g.fillRect(0, 0, w, h);
    stripes(g, w, 128, "#1b6fa0", "#185f8b", 84);
    g.fillStyle = CREAM; g.textAlign = "center"; g.font = `400 60px ${BUNGEE}`; fitText(g, "JOIN THE WI-FI", w / 2 + 56, 86, 520);
    step(g, "1", 66, 64, 48, "#1b6fa0");
    if (wifi.img) drawQr(g, wifi.img, 45, 138, 610);
    g.fillStyle = INK; g.font = `700 50px ${RAJDHANI}`; fitText(g, ssid, w / 2, h - 18, 640);
  });
  let ssid = "";
  /** @type {Paper} */ const wifi = { url: null, img: null, sheet: K.sheet(1, { map: null, mirror: true }), draw: wifiText, area: [] };
  /** @type {Paper} */ const poster = { url: null, img: null, sheet: K.sheet(1, { map: null, mirror: true }), draw: posterText, area: [] };
  wifi.sheet.picture(wifiText()); poster.sheet.picture(posterText());
  // the paper is lit by its lamp but never flickers with it: the QR must be readable at any moment
  for (const p of [wifi, poster]) p.sheet.wire(0, 0xffffff, { power: "sign", i: 9, off: 0.1 });
  const onPaper = (/** @type {any} */ g, /** @type {number} */ s, /** @type {number} */ y) => [[-1, -1], [1, 1]].map(([a, b]) => new K.THREE.Vector3((a * s) / 2, y + (b * s) / 2, 0.02).applyMatrix4(g.matrixWorld));
  const posterArea = poster.sheet.set(0, at.poster, { ...POSTER, x: 0, y: 0, z: 0.02 });
  const qrArea = onPaper(at.poster, (860 / 900) * POSTER.w * 0.757, POSTER.h / 2 - ((256 + 430) / 1160) * POSTER.h); // the smallest it gets: 25 squares of 33

  /** @param {Paper} p @param {string | null} url */
  function setPaper(p, url) {
    if (p.url === url) return;
    p.url = url; p.img = null;
    p.sheet.picture(p.draw());
    if (!url) return;
    const img = new Image();
    img.onload = () => { if (gone || p.url !== url) return; p.img = img; p.sheet.picture(p.draw()); };
    img.src = url;
  }

  // ---------- the games board ----------
  /** @type {GameView[]} */ let games = [];
  let empty = false, key = "", hot = "";
  /** @type {Map<string, any>} */ const thumbs = new Map();
  const PX = 440; // pixels a metre
  /** @param {CanvasRenderingContext2D} g @param {GameView} v @param {number} x @param {number} y @param {number} w @param {number} h */
  function card(g, v, x, y, w, h) {
    const narrow = w < 500, img = v.thumb ? thumbs.get(v.thumb) : null, b = 10, dim = v.soon || (!viewer && !v.enabled);
    g.save();
    g.fillStyle = v.id === hot && !dim ? "#fff0b8" : dim ? "#6b5138" : AMBER; g.fillRect(x, y, w, h);
    x += b; y += b; w -= 2 * b; h -= 2 * b;
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    g.fillStyle = "#1b1636"; g.fillRect(x, y, w, h);
    const strip = narrow ? h * 0.43 : h * 0.34, ph = h - strip * 0.86;
    if (img?.ok) { const k = Math.max(w / img.el.width, ph / img.el.height), iw = img.el.width * k, ih = img.el.height * k; g.drawImage(img.el, x + (w - iw) / 2, y + (ph - ih) / 2, iw, ih); }
    else { g.fillStyle = AMBER; g.font = `400 ${ph * 0.6}px ${BUNGEE}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(v.name.slice(0, 1), x + w / 2, y + ph / 2); g.textBaseline = "alphabetic"; }
    if (dim) { g.fillStyle = "#120d20b8"; g.fillRect(x, y, w, h); }
    g.fillStyle = "#130e1d"; g.beginPath(); g.moveTo(x, y + h - strip * 0.94); g.lineTo(x + w, y + h - strip * 1.06); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.fill();
    g.textAlign = "center";
    const c = x + w / 2, words = v.name.toUpperCase().split(" "), half = Math.ceil(words.length / 2);
    g.fillStyle = dim ? "#b9a88f" : CREAM;
    if (narrow && words.length > 1) { g.font = `400 46px ${BUNGEE}`; fitText(g, words.slice(0, half).join(" "), c, y + h - 96, w - 22); fitText(g, words.slice(half).join(" "), c, y + h - 52, w - 22); }
    else { g.font = `400 ${narrow ? 46 : 74}px ${BUNGEE}`; fitText(g, words.join(" "), c, y + h - (narrow ? 72 : 58), w - 34); }
    g.fillStyle = dim ? AMBER : "#7df0f2"; g.font = `700 ${narrow ? 38 : 47}px ${RAJDHANI}`;
    fitText(g, (!v.soon && v.note.split(" · ")[0]) || v.players, c, y + h - 15, w - 26); // why it will not start, or who can play
    if (v.soon) { // a ribbon across the picture
      const rh = narrow ? 64 : 84;
      g.save(); g.translate(c, y + ph * 0.46); g.rotate(-0.09);
      g.fillStyle = INK; g.fillRect(-w, -rh / 2 - 6, 2 * w, rh + 12); g.fillStyle = AMBER; g.fillRect(-w, -rh / 2, 2 * w, rh);
      g.fillStyle = INK; g.font = `400 ${narrow ? 46 : 64}px ${BUNGEE}`; g.textAlign = "center"; fitText(g, "COMING SOON", 0, rh * 0.27, w - 30);
      g.restore();
    }
    let right = x + w - 12;
    for (const [s, col] of /** @type {[string, string][]} */ ([[v.content === "family" ? "" : v.content.toUpperCase(), RED], [v.online ? "ONLINE" : "", "#1b6fa0"]])) {
      if (!s) continue;
      g.font = `400 ${narrow ? 30 : 36}px ${BUNGEE}`;
      const tw = g.measureText(s).width + 26, th = narrow ? 44 : 52;
      g.fillStyle = CREAM; g.fillRect(right - tw - 4, y + 10, tw + 8, th + 8); g.fillStyle = col; g.fillRect(right - tw, y + 14, tw, th);
      g.fillStyle = CREAM; g.textAlign = "center"; g.fillText(s, right - tw / 2, y + 14 + th * 0.76);
      right -= tw + 16;
    }
    g.restore();
  }
  const gamesText = () => picture(Math.round(GAMES.w * PX), Math.round(GAMES.h * PX), (g, w, h) => {
    g.fillStyle = INK; g.fillRect(0, 0, w, h);
    g.fillStyle = AMBER; g.textAlign = "center"; g.font = `400 84px ${BUNGEE}`; g.shadowColor = "#ff8a1f"; g.shadowBlur = 22; g.fillText("GAMES", w / 2, h * 0.062); g.shadowBlur = 0;
    slots(games.length).forEach((s, i) => card(g, games[i], s.x * w, s.y * h, s.w * w, s.h * h));
    if (!games.length && !empty) for (const s of slots(3)) { g.fillStyle = "#6b5138"; g.fillRect(s.x * w, s.y * h, s.w * w, s.h * h); g.fillStyle = "#1b1636"; g.fillRect(s.x * w + 10, s.y * h + 10, s.w * w - 20, s.h * h - 20); } // closed: empty frames
    if (empty) { g.fillStyle = CREAM; g.font = `400 72px ${BUNGEE}`; ["NO GAMES", "INSTALLED", "YET"].forEach((t, i) => g.fillText(t, w / 2, h * 0.42 + i * 90)); }
  });
  const board = K.sheet(1, { map: gamesText(), mirror: true });
  const gamesArea = board.set(0, at.games, { ...GAMES, x: 0, y: 0, z: 0.02 });
  board.wire(0, 0xffffff, { power: "sign", i: 9, off: 0.09 });
  /** @param {string} src */
  function thumb(src) {
    if (thumbs.has(src)) return;
    const t = { ok: false, el: new Image() };
    thumbs.set(src, t);
    t.el.onload = () => { t.ok = true; if (!gone) board.picture(gamesText()); };
    t.el.onerror = () => { thumbs.delete(src); }; // the next view asks again
    t.el.src = src;
  }
  const drawGames = () => {
    const now = JSON.stringify([empty, hot, games.map((g) => [g.id, g.name, g.thumb, g.players, g.note, g.enabled, g.soon, g.online, g.content])]);
    if (now === key) return;
    key = now; board.picture(gamesText());
  };

  let gone = false;
  placeCode();
  return {
    /** Seconds until all of it is lit. */ settle: ON_SECONDS,
    /** The canvas cannot be read: the page lays the real QRs over the posters. */ plain,
    /** @param {string} c 4 to 6 letters, or "" before there is a room */
    setCode(c) { c = c.slice(0, LETTERS); if (c === code) return; code = c; letters.picture(codeText()); placeCode(); },
    /** @param {string | null} url */
    setQr(url) { setPaper(poster, viewer ? null : url); },
    /** The Wi-Fi step: a second poster above, and both get a number. @param {string | null} url @param {string} [name] the network's name */
    setWifi(url, name = "") {
      if (wifi.url === url && ssid === name) return;
      const was = !!wifi.url;
      if (ssid !== name) { ssid = name; if (url && wifi.url === url) wifi.sheet.picture(wifiText()); }
      setPaper(wifi, url);
      wifi.area = url ? wifi.sheet.set(0, at.wifi, { ...WIFI, x: 0, y: 0, z: 0.02 }) : (wifi.sheet.set(0, at.wifi), []);
      if (was !== !!url) poster.sheet.picture(posterText());
    },
    /** @param {GameView[]} list more than six are left to the plain lobby @param {boolean} [open] there is a room, so an empty list is news */
    setGames(list, open = false) {
      games = list.slice(0, MAX_POSTERS); empty = open && !list.length;
      for (const g of games) if (g.thumb) thumb(g.thumb);
      drawGames();
    },
    /** The poster somebody points at. @param {string} id "" for none */
    point(id) { hot = id; drawGames(); },
    /** Draw every text again: its font came late. */
    redraw() { name.picture(nameText()); letters.picture(codeText()); wifi.sheet.picture(wifiText()); poster.sheet.picture(posterText()); board.picture(gamesText()); },
    /** Corners in the world of what must stay readable. @returns {Record<string, any[]>} */
    areas: () => ({
      name: nameArea, code: codeArea, poster: posterArea, qr: qrArea, games: gamesArea, ...(wifi.url && { wifi: wifi.area }),
      board: [[-1, -1], [1, 1]].map(([a, b]) => new K.THREE.Vector3((a * BOARD.w) / 2, (b * BOARD.h) / 2, 0.05).applyMatrix4(at.board.matrixWorld)),
    }),
    /** The white square of each QR, for a picture too coarse to show one. @returns {{ url: string, corners: any[] }[]} */
    qrs: () => [{ p: poster, g: at.poster, size: POSTER, w: 900, h: 1160, x: 20, y: 256, s: 860 }, { p: wifi, g: at.wifi, size: WIFI, w: 700, h: 810, x: 45, y: 138, s: 610 }].filter(({ p }) => p.url)
      .map(({ p, g, size, w, h, x, y, s }) => ({ url: /** @type {string} */ (p.url), corners: [[x, y], [x + s, y + s]].map(([a, b]) => new K.THREE.Vector3((a / w - 0.5) * size.w, (0.5 - b / h) * size.h, 0.02).applyMatrix4(g.matrixWorld)) })),
    /** @returns {{ id: string, corners: any[] }[]} */
    posters: () => slots(games.length).map((s, i) => ({ id: games[i].id, corners: [[s.x, s.y], [s.x + s.w, s.y + s.h]].map(([x, y]) => new K.THREE.Vector3((x - 0.5) * GAMES.w, (0.5 - y) * GAMES.h, 0.02).applyMatrix4(at.games.matrixWorld)) })),
    dispose() { gone = true; thumbs.clear(); },
  };
}
