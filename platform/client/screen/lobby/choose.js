// @ts-check
// The × at a name (docs/40 §4): for a person it opens REMOVE and BLOCK, one at a time and bound to that player's id; a bot goes at once.

/** @typedef {import('./view.js').PlayerView} PlayerView */

export const CHOOSE_MS = 8000;
export const PICK_CSS = `
  .pick { display:flex; z-index:12; pointer-events:auto; }
  .pick .whose { width:0; min-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:center;
    font:700 .8em/1.15 'Rajdhani', system-ui, sans-serif; color:#fff2dc; }
  .pick button { cursor:pointer; margin:0; border-radius:.4em; font:700 1em/1.1 'Rajdhani', system-ui, sans-serif; letter-spacing:.06em; white-space:nowrap; }
  .pick .rm { border:2px solid #FFB43B; background:#FFB43B; color:#091030; }
  .pick .bl { border:2px solid #E0305F; background:rgba(12,8,24,.95); color:#FF8FA8; }
  .pick button:focus-visible { outline:3px solid #46e3e8; outline-offset:1px; }
`;

/** What the × of `p` says of itself, before it is pressed. @param {any} kick @param {PlayerView} p */
export function labelKick(kick, p) {
  const says = p.bot ? `Remove ${p.name}` : `Remove or block ${p.name}`;
  kick.setAttribute("aria-label", says); kick.setAttribute("title", says);
  if (!p.bot && !kick.getAttribute("aria-expanded")) kick.setAttribute("aria-expanded", "false");
}

/** @param {(id: string, block: boolean) => void} onPick */
export function createChooser(onPick) {
  /** @type {{ id: string, box: any, tag: any, opener: any, connected: boolean, timer?: ReturnType<typeof setTimeout> } | null} */ let open = null;
  const make = (/** @type {string} */ t, /** @type {any} */ props) => /** @type {any} */ (Object.assign(document.createElement(t), props));
  const doc = () => /** @type {any} */ (globalThis.document);
  const elsewhere = (/** @type {any} */ e) => { if (open && e.target !== open.opener && !open.box.contains(e.target)) close(); };
  const key = (/** @type {any} */ e) => { if (e.key === "Escape") close(true); else arm(); };
  function arm() {
    if (!open) return;
    clearTimeout(open.timer);
    open.timer = setTimeout(() => close(), CHOOSE_MS); // the focus stays where the owner left it, not back on the ×
  }
  /** @param {boolean} [back] give the focus back to the × */
  function close(back) {
    if (!open) return;
    const { box, tag, opener, timer } = open;
    open = null;
    clearTimeout(timer); box.remove(); tag.classList.remove("choosing"); opener.setAttribute("aria-expanded", "false");
    doc().removeEventListener?.("pointerdown", elsewhere, true); doc().removeEventListener?.("keydown", key, true);
    if (back) opener.focus?.();
  }
  return {
    close,
    get id() { return open?.id ?? null; },
    get box() { return open?.box ?? null; },
    /** The × of `p` was pressed. @param {PlayerView} p @param {any} tag where the buttons go @param {any} opener the × */
    press(p, tag, opener) {
      const again = open?.id === p.id;
      close(again);
      if (again) return;
      if (p.bot) return onPick(p.id, false);
      const choice = (/** @type {string} */ cls, /** @type {string} */ text, /** @type {string} */ label, /** @type {boolean} */ block) => {
        const b = make("button", { className: cls, type: "button", textContent: text });
        b.setAttribute("aria-label", label);
        b.addEventListener("click", () => { close(); onPick(p.id, block); });
        return b;
      };
      const box = make("div", { className: "pick" }), remove = choice("rm", "REMOVE", `Remove ${p.name}, can join again`, false);
      box.setAttribute("role", "group"); box.setAttribute("aria-label", `${p.name}: remove or block`);
      box.append(make("span", { className: "whose", textContent: p.name }), remove, choice("bl", "BLOCK", `Block ${p.name} from this room`, true));
      tag.append(box); tag.classList.add("choosing"); opener.setAttribute("aria-expanded", "true");
      open = { id: p.id, box, tag, opener, connected: p.connected };
      doc().addEventListener?.("pointerdown", elsewhere, true); doc().addEventListener?.("keydown", key, true);
      arm();
      remove.focus?.();
    },
    /** The roster changed: whoever left or dropped takes their buttons along. @param {PlayerView[]} players */
    sync(players) {
      if (!open) return;
      const p = players.find((x) => x.id === open?.id);
      if (!p || (open.connected && !p.connected)) close();
      else open.connected = p.connected;
    },
  };
}
