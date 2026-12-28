// @ts-check
// Everything the big screen writes (docs/41 §7). `hudFor` is pure: what one view says, never anything about the trapped
// side. Nothing covers the road while anyone races: signs and the one message stay in the top fifth of a view, the place
// badge in its bottom left corner. The full-screen cards (ready, countdown, results) come when nobody is driving.
// Names come from players: capped, and only ever drawn as canvas text.

import { ROADS } from "../route.js";
import { SIGN_AT } from "../tuning.js";

/** @typedef {import('./layout3d.js').Rect} Rect */
/** @typedef {{ name: string, home: string }} Sign */
/** @typedef {{ name: string, color: string, place: string, timer: string | null, message: string | null, signs: { left: Sign, right: Sign } | null }} Hud */

const ORDINAL = ["1st", "2nd", "3rd", "4th"], NAME_MAX = 16, GO_FOR = 1, TRAP_SET_FOR = 2, GOT_FOR = 2;
const JOB = "YOU'RE LAST! TRAP ONE ON YOUR PHONE";
export const INK = "#fff6e0", PANEL = "rgba(12,14,24,0.86)";
const AMBER = "#ffcf4a", DIM = "#aab2c5";
const nameOf = (/** @type {unknown} */ v) => String(v ?? "").slice(0, NAME_MAX);
const charOf = (/** @type {string} */ id) => String(id).charAt(0).toUpperCase() + String(id).slice(1);
const homeOf = (/** @type {string} */ driver) => Object.values(ROADS).find((r) => r.home === driver)?.name ?? null;
const clock = (/** @type {number} */ t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
/** @param {number} px @param {number} [weight] */
const font = (px, weight = 700) => `${weight} ${Math.round(px)}px Rajdhani, ui-sans-serif, system-ui, sans-serif`;

/** Note when each person's trap was set (race time): their phone goes from the job to TRAP SET.
 * @param {Map<string, number>} setAt @param {any} prev @param {any} next two states, one after the other */
export function noteTrapSet(setAt, prev, next) {
  if (next.phase !== "race") { setAt.clear(); return; }
  for (const p of next.players ?? []) {
    if (p.trap === "TRAP SET" && prev?.players?.find((/** @type {any} */ q) => q.id === p.id)?.trap?.startsWith("YOU'RE LAST")) setAt.set(p.id, next.raceTime);
  }
}

/** What a trap that just caught someone says to this kart: the trapper or the caught driver. The later of two.
 * @param {any} st @param {string} id */
function gotText(st, id) {
  let text = null, at = -Infinity;
  for (const t of st.traps) {
    const got = t.got;
    if (!got || got.at <= at || st.raceTime - got.at >= GOT_FOR || (id !== got.by && id !== got.id)) continue;
    at = got.at;
    text = id === got.by ? `YOUR TRAP GOT ${nameOf(got.name).toUpperCase()}!` : `${nameOf(t.trapper).toUpperCase()}'S TRAP!`;
  }
  return text;
}

/** @param {any} st the game state @param {string} id the kart whose view this is
 * @param {number} [setAt] when this person's trap was set (noteTrapSet) @returns {Hud} */
export function hudFor(st, id, setAt) {
  const k = st.karts?.find((/** @type {any} */ c) => c.id === id);
  /** @type {Hud} */
  const hud = { name: nameOf(k?.name), color: String(k?.color || INK), place: k ? ORDINAL[k.pos - 1] ?? "" : "", timer: null, message: null, signs: null };
  if (!k || st.phase !== "race") return hud;
  const caught = gotText(st, id); // a finished trapper hears of it too
  if (k.finished) { hud.message = caught; return hud; }
  if (st.endsIn !== null) hud.timer = `${Math.max(1, Math.ceil(st.endsIn))} s to finish`;
  // legs alternate: shared road 2n leads to fork n, then fork road n; after the last one, the sprint
  const n = k.leg / 2, approaching = k.leg % 2 === 0 && n < st.forks.length;
  const out = approaching ? st.traps[n].phase : "idle"; // the job is out: the leader is near enough
  // while choosing, the trapper sees the fork they are trapping, on whatever road: they may still be on the one behind,
  // or see the signs of another fork with the roads the other way round
  const phone = st.players?.find((/** @type {any} */ p) => p.id === id)?.trap, job = phone?.startsWith("YOU'RE LAST");
  const trapped = job ? st.traps.findIndex((/** @type {any} */ t) => t.phase === "choosing") : -1; // one at a time: forks are far apart
  const signsAt = trapped >= 0 ? trapped : approaching && (k.toFork <= SIGN_AT || (out !== "idle" && out !== "gone")) ? n : -1;
  if (signsAt >= 0) {
    const sign = (/** @type {keyof typeof ROADS} */ road) => ({ name: ROADS[road].name, home: ROADS[road].home });
    hud.signs = { left: sign(st.forks[signsAt].left), right: sign(st.forks[signsAt].right) };
  }
  // the job comes first, on any road: an iPhone does not buzz, and whoever is last may still be on the fork behind
  if (job) hud.message = JOB;
  else if (caught) hud.message = caught;
  else if (phone === "TRAP SET" && setAt !== undefined && st.raceTime - setAt < TRAP_SET_FOR) hud.message = "TRAP SET";
  if (hud.message || k.leg % 2) return hud; // otherwise a fork road has nothing to say
  if (st.raceTime < GO_FOR) { hud.message = "GO!"; return hud; }
  const own = approaching ? st.traps[n] : null;
  if (own?.phase === "armed") hud.message = "ONE ROAD IS TRAPPED";
  else {
    const open = own?.phase === "choosing" ? own : st.traps.find((/** @type {any} */ t) => t.phase === "choosing");
    if (open && !(phone === "TRAP SET" && open.trapper === k.name)) hud.message = `${nameOf(open.trapper)} is setting a trap`;
  }
  return hud;
}

/** @type {Map<string, any>} the faces, kept for the page */ const faces = new Map();
/** The picture of the character who lives on a road, or null where there is no Image (tests). @param {string} home */
export function faceImage(home) {
  if (typeof Image === "undefined") return null;
  let img = faces.get(home);
  if (!img) { img = new Image(); img.src = new URL(`../assets/faces/${home}.webp`, import.meta.url).href; faces.set(home, img); }
  return img;
}

/** The square round the head of a portrait, drawn at (x, y). @param {CanvasRenderingContext2D} g @param {string} home
 * @param {number} x @param {number} y @param {number} size */
export function drawFace(g, home, x, y, size) {
  g.fillStyle = "#e9e4d6"; g.fillRect(x, y, size, size);
  const img = faceImage(home);
  if (img?.complete && img.naturalWidth) {
    const w = img.naturalWidth * 0.8;
    g.drawImage(img, (img.naturalWidth - w) / 2, img.naturalHeight * 0.04, w, w, x, y, size, size);
  }
}

/** @param {CanvasRenderingContext2D} g @param {string} text @param {number} x @param {number} y @param {number} px
 * @param {string} [color] @param {CanvasTextAlign} [align] @param {number} [max] */
function write(g, text, x, y, px, color = INK, align = "center", max) {
  g.font = font(px); g.fillStyle = color; g.textAlign = align; g.textBaseline = "middle";
  g.fillText(text, x, y, max);
}

/** One side's sign: a big arrow on the outside, the face, the road's name. A narrow box (two views side by side, beside
 * the shell's buttons) puts the name under the arrow and face, so it stays large. @param {CanvasRenderingContext2D} g
 * @param {Sign} sign @param {Rect} b @param {-1 | 1} out which way the arrow points */
function drawSign(g, sign, b, out) {
  const road = Object.values(ROADS).find((r) => r.name === sign.name);
  g.fillStyle = road?.color ?? "#555a66"; g.fillRect(b.x, b.y, b.w, b.h);
  const stacked = b.w < b.h * 3.2, pad = b.h * 0.08, row = stacked ? b.h * 0.56 : b.h, face = row - 2 * pad, arrow = row * 0.62;
  /** From the outer edge inwards. @param {number} d */
  const at = (d) => (out < 0 ? b.x + d : b.x + b.w - d);
  g.fillStyle = "#fff";
  g.beginPath(); g.moveTo(at(pad), b.y + row / 2); g.lineTo(at(pad + arrow), b.y + pad); g.lineTo(at(pad + arrow), b.y + row - pad); g.closePath(); g.fill();
  const faceAt = 2 * pad + arrow;
  drawFace(g, sign.home, out < 0 ? at(faceAt) : at(faceAt + face), b.y + pad, face);
  const from = stacked ? pad : faceAt + face + pad, room = b.w - from - pad;
  write(g, sign.name, at(from + room / 2), b.y + (stacked ? (row + b.h) / 2 : b.h / 2), Math.min(b.h * (stacked ? 0.42 : 0.56), room / 4.6), "#fff", "center", room);
}

/** One view's words. `right` and `below`: the shell's buttons sit over the top right of the page, so a view under them
 * ends its top band at `right`, except for what fits below their bottom edge.
 * @param {CanvasRenderingContext2D} g @param {Rect} rect @param {Hud} hud @param {number} [right] @param {number} [below] */
export function drawHud(g, rect, hud, right = rect.x + rect.w, below = 0) {
  const pad = rect.h * 0.008, x0 = rect.x + pad, x1 = Math.min(rect.x + rect.w, right) - pad, sh = rect.h * 0.12;
  // in the middle of the view if there is room for it beside the buttons, else in the middle of what is left
  const centre = rect.x + rect.w / 2, half = Math.min(centre - x0, x1 - centre), mid = half >= sh * 3.4 ? centre : (x0 + x1) / 2;
  const room = mid === centre ? half : (x1 - x0) / 2;
  let y = rect.y + pad;
  if (hud.signs) {
    const w = Math.min(room - pad, sh * 4.6);
    drawSign(g, hud.signs.left, { x: mid - pad - w, y, w, h: sh }, -1);
    drawSign(g, hud.signs.right, { x: mid + pad, y, w, h: sh }, 1);
    y += sh + pad;
  }
  const text = hud.message ?? hud.timer;
  if (text) {
    const h = rect.h * 0.062;
    let at = mid, max = 2 * room, px = h * 0.8;
    const under = Math.max(y, below + pad);
    if (right < rect.x + rect.w && under + h <= rect.y + rect.h * 0.2) { y = under; at = centre; max = rect.w - 2 * pad; }
    g.font = font(px);
    const wide = g.measureText(text).width;
    if (wide + h > max) { px *= (max - h) / wide; g.font = font(px); } // smaller, never squeezed
    const w = Math.min(max, g.measureText(text).width + h);
    g.fillStyle = PANEL; g.fillRect(at - w / 2, y, w, h);
    write(g, text, at, y + h / 2, px, AMBER, "center", w - h / 2);
  }
  // whose view it is, and the place
  const w = Math.min(rect.w * 0.16, rect.h * 0.24), h = Math.min(rect.h * 0.12, w * 0.7), bx = rect.x + pad, by = rect.y + rect.h - pad - h;
  g.fillStyle = PANEL; g.fillRect(bx, by, w, h);
  g.fillStyle = hud.color; g.fillRect(bx, by, w, h * 0.1);
  if (hud.place) {
    write(g, hud.place, bx + w / 2, by + h * 0.44, h * 0.56, INK, "center", w - 2 * pad);
    write(g, hud.name, bx + w / 2, by + h * 0.82, h * 0.26, hud.color, "center", w - 2 * pad);
  } else write(g, hud.name, bx + w / 2, by + h * 0.55, h * 0.36, hud.color, "center", w - 2 * pad);
}

/** The free quarter with three views: the order, as text. @param {CanvasRenderingContext2D} g @param {Rect} r @param {any} st */
export function drawStandings(g, r, st) {
  g.fillStyle = "#141a2a"; g.fillRect(r.x, r.y, r.w, r.h);
  const row = r.h * 0.13, legs = 2 * st.forks.length;
  write(g, "STANDINGS", r.x + r.w / 2, r.y + row, row * 0.7, AMBER);
  [...st.karts].sort((a, b) => a.pos - b.pos).slice(0, 4).forEach((k, i) => {
    const y = r.y + row * (2.4 + i * 1.25);
    write(g, ORDINAL[k.pos - 1] ?? "", r.x + r.w * 0.16, y, row * 0.65, DIM);
    write(g, nameOf(k.name), r.x + r.w * 0.28, y, row * 0.7, k.color, "left", r.w * 0.4);
    const at = k.finished ? "finished" : k.leg >= legs ? "last straight" : `fork ${Math.floor(k.leg / 2) + 1} of ${st.forks.length}`;
    write(g, at, r.x + r.w * 0.92, y, row * 0.5, DIM, "right");
  });
}

/** @param {CanvasRenderingContext2D} g @param {number} W @param {number} H @param {number} left seconds */
export function drawCountdown(g, W, H, left) {
  const size = H * 0.2;
  g.fillStyle = PANEL; g.fillRect(W / 2 - size / 2, H / 2 - size / 2, size, size);
  write(g, String(Math.max(1, Math.ceil(left))), W / 2, H / 2, size * 0.8, AMBER);
}

/** Before a race: who is in, their character and home road, and who is still to press. `marks` says where each kart
 * stands on screen (0..1); without it the cards are spaced evenly. @param {CanvasRenderingContext2D} g @param {number} W
 * @param {number} H @param {any} st @param {{ id: string, x: number }[]} marks */
export function drawReady(g, W, H, st, marks) {
  const karts = [...st.karts].sort((a, b) => a.y - b.y), u = H / 720;
  g.fillStyle = PANEL; g.fillRect(W / 2 - 300 * u, 66 * u, 600 * u, 150 * u);
  write(g, "WRONG TURN", W / 2, 100 * u, 48 * u, AMBER);
  write(g, "Every fork, pick your road. Last place traps one.", W / 2, 142 * u, 22 * u, DIM);
  write(g, karts.length < 2 ? "Two racers needed: join, or add a bot in the lobby" : "PRESS DRIFT WHEN READY", W / 2, 184 * u, (karts.length < 2 ? 25 : 34) * u, INK, "center", 570 * u);
  const w = Math.min(W * 0.23, 270 * u), h = 150 * u, top = H - h - 16 * u;
  karts.forEach((k, i) => {
    const x = W * (marks.find((m) => m.id === k.id)?.x ?? (i + 0.5) / karts.length), road = homeOf(k.driver), mid = x - w / 2;
    g.fillStyle = PANEL; g.fillRect(mid, top, w, h);
    g.fillStyle = k.color; g.fillRect(mid, top, w, 8 * u);
    write(g, nameOf(k.name), x, top + 32 * u, 30 * u, k.color, "center", w - 12 * u);
    write(g, charOf(k.driver), x, top + 62 * u, 24 * u, INK);
    write(g, road ? `home: ${road}` : "no home road yet", x, top + 90 * u, 22 * u, road ? AMBER : DIM, "center", w - 12 * u);
    const wins = st.tally?.[k.id] ?? 0;
    write(g, `wins: ${wins}`, x, top + 116 * u, 19 * u, DIM);
    write(g, k.human === false ? "BOT" : st.ready?.[k.id] ? "READY" : "not ready", x, top + 138 * u, 20 * u, st.ready?.[k.id] ? "#7ee08a" : DIM);
  });
  const waiting = karts.filter((k) => k.human !== false && !st.ready?.[k.id]).map((k) => nameOf(k.name));
  const watching = (st.players ?? []).filter((/** @type {any} */ p) => p.pos === "watching").map((/** @type {any} */ p) => nameOf(p.name));
  const lines = [waiting.length && karts.length >= 2 ? `waiting for ${waiting.join(", ")}` : "", watching.length ? `watching this race: ${watching.join(", ")}` : ""].filter(Boolean);
  lines.forEach((text, i) => {
    const y = top - (24 + 34 * (lines.length - 1 - i)) * u;
    g.font = font(22 * u);
    const tw = Math.min(W * 0.9, g.measureText(text).width + 24 * u);
    g.fillStyle = PANEL; g.fillRect(W / 2 - tw / 2, y - 16 * u, tw, 32 * u);
    write(g, text, W / 2, y, 22 * u, INK, "center", tw - 12 * u);
  });
}

/** Under the table when people watched: who drives next, and with more than four who sits out; on two lines if one is
 * too long. @param {CanvasRenderingContext2D} g @param {any} st @param {number} max @param {number} px @returns {string[]} */
function nextLines(g, st, max, px) {
  const next = (st.next ?? []).map(nameOf), out = (st.out ?? []).map(nameOf);
  if (!next.length) return [];
  const first = `next race: ${next.join(", ")}`;
  if (!out.length) return [first];
  const drive = `${first} drive${next.length > 1 ? "" : "s"}`, watch = `${out.join(", ")} watch${out.length > 1 ? "" : "es"}`;
  g.font = font(px);
  return g.measureText(`${drive}, ${watch}`).width <= max ? [`${drive}, ${watch}`] : [drive, watch];
}

/** The table after a race. @param {CanvasRenderingContext2D} g @param {number} W @param {number} H @param {any} st */
export function drawResults(g, W, H, st) {
  const u = Math.min(H / 720, W / 1280), rows = st.results ?? [], w = 860 * u;
  const after = nextLines(g, st, w - 40 * u, 26 * u), h = (230 + 56 * rows.length + (after.length ? 6 + 34 * after.length : 0)) * u, x = (W - w) / 2, y = (H - h) / 2;
  g.fillStyle = PANEL; g.fillRect(x, y, w, h);
  const won = rows[0] && rows[0].time !== null;
  write(g, won ? `${nameOf(rows[0].name)} WINS` : "NO WINNER", W / 2, y + 50 * u, 56 * u, AMBER, "center", w - 40 * u);
  const col = [x + 40 * u, x + 130 * u, x + 430 * u, x + 700 * u, x + w - 50 * u];
  const head = y + 108 * u;
  write(g, "character", col[2], head, 20 * u, DIM, "left");
  write(g, "time", col[3], head, 20 * u, DIM, "right");
  write(g, "wins", col[4], head, 20 * u, DIM, "right");
  rows.forEach((/** @type {any} */ r, /** @type {number} */ i) => {
    const ry = y + (148 + 56 * i) * u;
    write(g, ORDINAL[r.pos - 1] ?? "", col[0], ry, 30 * u, INK, "left");
    write(g, nameOf(r.name), col[1], ry, 32 * u, r.color, "left", 280 * u);
    write(g, charOf(r.driver), col[2], ry, 26 * u, DIM, "left");
    write(g, r.time === null ? "did not finish" : clock(r.time), col[3], ry, 28 * u, r.time === null ? DIM : INK, "right");
    write(g, String(st.tally?.[r.id] ?? 0), col[4], ry, 30 * u, AMBER, "right");
  });
  after.forEach((text, i) => write(g, text, W / 2, y + h - (76 + 34 * (after.length - 1 - i)) * u, 26 * u, AMBER, "center", w - 40 * u));
  write(g, "Next race in a moment. Then press DRIFT when ready.", W / 2, y + h - 36 * u, 24 * u, INK);
}

/** @param {CanvasRenderingContext2D} g @param {number} W @param {number} H @param {string} text */
export function drawNotice(g, W, H, text) {
  g.fillStyle = "#141a2a"; g.fillRect(0, 0, W, H);
  write(g, text, W / 2, H / 2, 28);
}
