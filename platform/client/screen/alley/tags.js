// @ts-check
// The names in the alley (docs/40 §3, §4): page elements over the picture, so mouse, keyboard and screen readers work. A tag lies at its owner's
// spot from the first moment, also while they still choose. No two of them lie on each other: a name too wide for its place is drawn narrower, never smaller.

import { arrange } from "../lobby/plain.js";
import { createChooser, labelKick, PICK_CSS } from "../lobby/choose.js";

/** @typedef {import('../lobby/view.js').PlayerView} PlayerView */
/** @typedef {{ kind: "spot" | "none", x: number, y: number, seat: number }} Where kind: at the spot, or not to be seen; x, y: the feet in the picture */

export const TAGS_CSS = `
  .alley .whos { position:absolute; inset:0; overflow:hidden; pointer-events:none; }
  .alley .who { position:absolute; left:0; top:0; width:max-content; will-change:transform; }
  .alley .who[data-gone] { visibility:hidden; }
  .alley .who .pn { position:relative; display:block; width:max-content; height:auto; margin:0; overflow:visible; overflow-wrap:normal;
    padding:.02em .42em .06em; border:.13em solid var(--c); border-radius:.34em; background:rgba(12,8,24,.9); color:#fff2dc; text-shadow:none; pointer-events:auto;
    font:700 1em/1.12 'Rajdhani', system-ui, sans-serif; letter-spacing:.02em; white-space:nowrap; text-align:center; transform-origin:0 0; }
  .alley .who button { cursor:pointer; }
  .alley .who .pn:focus-visible { outline:3px solid #46e3e8; outline-offset:1px; }
  .alley .who .pn[data-note]::after { content:attr(data-note); display:block; margin-top:-.1em; font-size:.68em; color:#ffd98a; letter-spacing:.03em; }
  .alley .who[data-host] .pn { padding-left:1.55em; }
  .alley .who[data-host] .pn::before { content:"👑"; position:absolute; left:.3em; top:.1em; font-size:.86em; }
  .alley .who[data-off] .pn { border-style:dashed; color:#b9b4c6; }
  .alley .who .kick { position:absolute; left:auto; right:-.5em; top:-.55em; width:1.1em; height:1.1em; padding:0; border:0; border-radius:50%;
    background:#e0305f; color:#fff2dc; font:700 1em/1.1em 'Rajdhani', system-ui, sans-serif;
    opacity:0; pointer-events:none; }
  .alley .who .kick::before { content:"×"; }
  .alley .who:is(:hover, :focus-within, .open) { z-index:9; }
  .alley .who:is(:hover, :focus-within, .open) .kick { opacity:1; pointer-events:auto; }
  .alley .who.choosing { z-index:10; }
  .alley .who.choosing .kick { opacity:1; pointer-events:auto; }
  .alley .who .kick:focus-visible { outline:3px solid #46e3e8; }
  ${PICK_CSS}
  .alley .who .pick { position:absolute; left:50%; bottom:calc(100% + .6em); width:max-content; display:grid; grid-template-columns:auto auto; gap:.1em 1.2em; align-items:center; padding:.3em; border-radius:.55em;
    border:2px solid var(--c); background:rgba(12,8,24,.95); transform:translateX(calc(-50% + var(--dx, 0px))); }
  .alley .who .pick .whose { grid-column:1 / -1; }
  .alley .who .pick.below { bottom:auto; top:calc(100% + .35em); }
  .alley .who .pick .rm { padding:.22em .6em; font-size:1.15em; }
  .alley .who .pick .bl { padding:.2em .45em; font-size:.85em; }
`;
const DOCK = 40; // px from the bottom, on a page 720 high, that belong to the page's row of buttons
export const FONT = 26; // px on a picture 1080 high; docs/40 asks for 24

/**
 * Where each tag goes: its left upper corner and how much narrower it is drawn. Pure.
 * @param {{ W: number, H: number, spots: number[][], rows: number[], tags: (Where & { w: number, h: number })[] }} o
 *   spots: the feet of each spot in the picture; rows: which row each is in; w, h: a tag's own size
 * @returns {{ x: number, y: number, k: number }[]}
 */
export function layoutTags({ W, H, spots, rows, tags }) {
  const u = H / 1080, floor = H - DOCK * Math.min(W / 1280, H / 720);
  const room = spots.map(([x], i) => Math.min(...spots.map(([o], j) => (j !== i && rows[j] === rows[i] ? Math.abs(o - x) : Infinity))) - 8 * u);
  const first = tags.filter((t) => t.kind === "spot" && rows[t.seat] === 0);
  const front = Math.min(floor, ...first.map((t) => Math.min(floor - t.h, t.y))); // where the names of the first row begin
  return tags.map((t) => {
    const most = room[t.seat] ?? 260 * u, k = t.w > most ? most / t.w : 1, w = t.w * k, low = (rows[t.seat] ? front - 4 * u : floor) - t.h;
    return { x: Math.max(8 * u, Math.min(W - 8 * u - w, t.x - w / 2)), y: Math.max(8 * u, Math.min(low, t.y)), k };
  });
}

/** @param {{ viewer: boolean, onKick: (id: string, block: boolean) => void }} o */
export function createTags({ viewer, onKick }) {
  const make = (/** @type {string} */ tag, /** @type {any} */ props) => /** @type {any} */ (Object.assign(document.createElement(tag), props));
  const root = make("div", { id: "roster", className: "whos" });
  /** @typedef {{ el: any, name: any, p?: PlayerView, w: number, h: number, said: string, x: number, y: number, put: string }} Tag */
  /** @type {Map<string, Tag>} */ const tags = new Map();
  const chooser = createChooser(onKick);
  let size = 0;
  const measure = () => { for (const t of tags.values()) { t.w = t.name.offsetWidth || 0; t.h = t.name.offsetHeight || 0; t.put = ""; } };

  /** @param {string} id @returns {Tag} */
  function tag(id) {
    const el = make("div", { className: "who" }), name = make(viewer ? "span" : "button", { className: "pn", ...(!viewer && { type: "button" }) });
    el.dataset.player = id; el.append(name);
    if (!viewer) { // for the owner of the screen: pointing at a name, tapping it or tabbing to it shows the ×
      const kick = make("button", { className: "kick", type: "button" });
      kick.addEventListener("click", () => { const p = tags.get(id)?.p; if (p) chooser.press(p, el, kick); });
      name.addEventListener("click", () => el.classList.toggle("open"));
      el.addEventListener("focusout", (/** @type {any} */ e) => { if (!el.contains(e.relatedTarget)) el.classList.remove("open"); });
      el.append(kick);
    }
    const t = /** @type {Tag} */ ({ el, name, w: 0, h: 0, said: "", x: NaN, y: NaN, put: "" });
    tags.set(id, t);
    return t;
  }
  /** The open buttons stay in the picture, over their name or, where there is no room above, under it; over a name they go aside of the signs.
   * @param {number} W @param {() => { l: number, r: number, t: number, b: number }[]} signs */
  function fit(W, signs) {
    const t = tags.get(chooser.id ?? ""), box = chooser.box;
    if (!t || !box || !Number.isFinite(t.x)) return;
    const wide = box.offsetWidth || 0, high = box.offsetHeight || 0, gap = ((FONT * size) / 1080) * 0.6;
    const mid = t.x + (parseFloat(t.el.style.width) || t.w) / 2, below = t.y < high + gap + 8;
    let left = mid - wide / 2;
    if (!below) for (const s of signs()) {
      if (s.t < t.y - gap && s.b > t.y - gap - high && s.l < left + wide && s.r > left) left = s.l + s.r < 2 * mid ? s.r + 4 : s.l - 4 - wide;
    }
    left = Math.max(8, Math.min(W - 8 - wide, left));
    box.style.setProperty("--dx", `${(left - (mid - wide / 2)).toFixed(1)}px`);
    box.classList.toggle("below", below);
  }
  return {
    root, measure,
    /** @param {PlayerView[]} players */
    update(players) {
      chooser.sync(players);
      for (const id of [...tags.keys()]) if (!players.some((p) => p.id === id)) tags.delete(id);
      arrange(root, players.map((p) => {
        const t = tags.get(p.id) ?? tag(p.id), note = !p.connected ? "reconnecting…" : p.char === null ? "… is choosing" : "";
        const said = [p.name, note, p.host].join("|");
        t.p = p;
        t.el.dataset.char = p.char || ""; t.el.toggleAttribute("data-off", !p.connected); t.el.toggleAttribute("data-host", p.host);
        t.el.style.setProperty("--c", p.color);
        if (said === t.said) return t.el;
        t.said = said;
        t.name.textContent = p.name; // textContent: a name is anyone's text
        if (note) t.name.setAttribute("data-note", note); else t.name.removeAttribute("data-note");
        t.name.setAttribute("aria-label", [p.name, p.host ? "host" : "", note.replace("… ", "")].filter(Boolean).join(", "));
        const kick = t.el.querySelector(".kick");
        if (kick) labelKick(kick, p);
        return t.el;
      }));
      measure();
    },
    /** Put every tag where its owner is.
     * @param {number} W @param {number} H @param {number[][]} spots @param {number[]} rows @param {(id: string) => Where} where @param {number} dt
     * @param {() => { l: number, r: number, t: number, b: number }[]} [signs] what in the picture the open buttons must not lie on */
    place(W, H, spots, rows, where, dt, signs = () => []) {
      if (H !== size) { size = H; root.style.fontSize = `${((FONT * H) / 1080).toFixed(2)}px`; measure(); }
      const all = [...tags], at = all.map(([id]) => where(id));
      const put = layoutTags({ W, H, spots, rows, tags: at.map((a, i) => ({ ...a, w: all[i][1].w, h: all[i][1].h })) });
      all.forEach(([, t], i) => {
        const hide = at[i].kind === "none", p = put[i], jump = hide || !(dt > 0) || !Number.isFinite(t.x), ease = 1 - Math.exp(-dt * 30);
        if (jump) { t.x = hide ? NaN : p.x; t.y = p.y; } else { t.x += (p.x - t.x) * ease; t.y += (p.y - t.y) * ease; }
        const now = hide ? "none" : `${t.x.toFixed(1)},${t.y.toFixed(1)},${p.k.toFixed(3)}`;
        if (now === t.put) return;
        t.put = now;
        t.el.toggleAttribute("data-gone", hide);
        if (hide) return;
        t.el.style.transform = `translate(${t.x.toFixed(1)}px,${t.y.toFixed(1)}px)`; t.el.style.width = `${(t.w * p.k).toFixed(1)}px`;
        t.name.style.transform = p.k < 1 ? `scaleX(${p.k.toFixed(3)})` : "";
      });
      fit(W, signs);
    },
    dispose() { chooser.close(); tags.clear(); root.remove(); },
  };
}
