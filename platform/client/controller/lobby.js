// @ts-check
// The phone between games (docs/40 §5): choose a character, then wait and react. `phoneLobby` decides, `mountPhoneLobby`
// draws. The imports are relative so they resolve the same from /controller/, from the relay's root and in Node.
/* global document, window */
import { CREW, REACTIONS } from "../../../shared/crew.js";
import { safeColor } from "./safe.js";

/**
 * @typedef {{ id: string, name: string, color?: string, char?: string | null }} Seat
 * @typedef {{ view: "choose" | "wait" | "none", cards: { id: string, name: string, marked: boolean, tag: string, dots: string[] }[],
 *   char: string | null, waitingFor: string, host: boolean }} Model
 */

/** `me` is my public id. "none" until a roster has my seat in it, so a reload never flashes the choice; also for an
 * app too old to send characters.
 * @param {{ lobby: { status?: string, admin?: string | null, players?: Seat[] } | null, me: string | null,
 *   remembered: string | null, changing: boolean }} s @returns {Model} */
export function phoneLobby({ lobby, me, remembered, changing }) {
  const players = lobby?.players ?? [], mine = players.find((p) => p.id === me);
  const host = !!me && lobby?.admin === me;
  const admin = lobby?.admin ? players.find((p) => p.id === lobby.admin) : undefined;
  const char = mine?.char ?? null;
  const view = lobby?.status !== "lobby" || !mine || mine.char === undefined ? "none" : !char || changing ? "choose" : "wait";
  const cards = CREW.map(({ id, name }) => ({
    id, name, marked: id === (char ?? remembered), tag: id !== (char ?? remembered) ? "" : char ? "you" : "last time",
    dots: players.filter((p) => p.id !== me && p.char === id).map((p) => safeColor(p.color)).filter(Boolean),
  }));
  const waitingFor = host ? "" : admin ? `Waiting for ${String(admin.name).slice(0, 12)} to pick a game…` : "waiting for the host to pick a game…";
  return { view, cards, char, waitingFor, host };
}

/** @param {string} tag @param {string} cls @param {string} [text] */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}
/** @param {string} cls @param {() => void} onTap */
function button(cls, onTap) {
  const b = /** @type {HTMLButtonElement} */ (el("button", cls));
  b.type = "button";
  b.addEventListener("click", onTap);
  return b;
}
const picture = (/** @type {string} */ cls) => Object.assign(/** @type {HTMLImageElement} */ (el("img", cls)), { alt: "", draggable: false });

/** Builds both views once and updates them in place, so a roster never takes a button from under a finger.
 * @param {HTMLElement} root
 * @param {{ onPick: (id: string) => void, onReact: (id: string) => void, onChange: () => void }} on */
export function mountPhoneLobby(root, { onPick, onReact, onChange }) {
  const choose = el("div", "choose"), grid = el("div", "cards");
  const cards = CREW.map(({ id, name }) => {
    const b = button("card", () => { for (const c of cards) c.b.classList.toggle("sent", c.b === b); onPick(id); });
    b.dataset.char = id;
    const img = picture("");
    img.src = `/crew/${id}.webp`;
    const dots = el("span", "dots"), label = el("span", "label");
    const tag = el("em", "");
    label.append(el("b", "", name), tag);
    b.append(img, label, dots);
    grid.append(b);
    return { b, dots, tag };
  });
  choose.append(el("h2", "", "Who are you tonight?"), grid);

  const wait = el("div", "waiting"), pic = picture("pic"), cname = el("h2", "cname"), reacts = el("div", "reacts");
  const rbtns = REACTIONS.map((id) => {
    const b = button("react", () => { b.classList.add("sent"); onReact(id); });
    b.dataset.react = id;
    b.textContent = id[0].toUpperCase() + id.slice(1);
    reacts.append(b);
    return b;
  });
  const change = button("change", onChange), forWhat = el("p", "forwhat");
  change.textContent = "Change character";
  forWhat.setAttribute("aria-live", "polite");
  wait.append(pic, cname, reacts, change, forWhat);
  root.append(choose, wait);
  root.addEventListener("touchstart", () => {}, { passive: true }); // iOS shows :active only where touches are heard

  let resting = 0;
  return {
    /** @param {Model} m @param {string} [pending] the pick the server has not answered yet: its card stays lit */
    render(m, pending) {
      root.hidden = m.view === "none";
      root.dataset.view = m.view;
      root.classList.toggle("host", m.host);
      choose.hidden = m.view !== "choose";
      wait.hidden = m.view !== "wait";
      m.cards.forEach((c, i) => {
        const { b, dots, tag } = cards[i];
        tag.textContent = c.tag;
        b.classList.toggle("marked", c.marked);
        b.classList.toggle("sent", CREW[i].id === pending);
        const others = c.dots.length;
        b.setAttribute("aria-label", c.name + (c.tag && `, ${c.tag}`) + (others ? `, also picked by ${others}` : ""));
        dots.replaceChildren(...c.dots.map((color) => { const d = el("i", ""); d.style.background = color; return d; }));
      });
      const me = CREW.find((c) => c.id === m.char);
      if (me && pic.getAttribute("src") !== `/crew/${me.id}.webp`) pic.src = `/crew/${me.id}.webp`;
      cname.textContent = me?.name ?? "";
      forWhat.textContent = m.waitingFor;
      forWhat.hidden = !m.waitingFor;
    },
    /** The four reactions rest for `ms`, and show it. @param {number} ms */
    cooldown(ms) {
      clearTimeout(resting);
      reacts.style.setProperty("--rest", `${ms}ms`);
      for (const b of rbtns) { b.disabled = true; b.classList.add("rest"); }
      resting = window.setTimeout(() => { for (const b of rbtns) { b.disabled = false; b.classList.remove("rest", "sent"); } }, ms);
    },
  };
}
