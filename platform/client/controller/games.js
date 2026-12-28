// @ts-check
/* global document */
// The host's list on the phone (docs/20 §2): built once and changed in place. A LOBBY comes with every character pick, and a button that is
// replaced between touch and release loses the tap.

/** @param {string} tag @param {string} [className] @param {string} [text] @returns {any} */
function make(tag, className = "", text = "") {
  const el = document.createElement(tag);
  el.className = className; el.textContent = text;
  return el;
}
const say = (/** @type {any} */ el, /** @type {string} */ text) => { if (el.textContent !== text) el.textContent = text; };
/** Puts `wanted` into `box` in that order, without moving what is in place already. @param {any} box @param {any[]} wanted */
function order(box, wanted) {
  for (const el of [...box.children]) if (!wanted.includes(el)) el.remove();
  wanted.forEach((el, i) => { if (box.children[i] !== el) box.insertBefore(el, box.children[i] ?? null); });
}

/**
 * @param {HTMLElement} panel
 * @param {{ onStart: (id: string) => void, onKick: (playerId: string) => void, onAddBot: () => void }} on
 */
export function mountHostList(panel, { onStart, onKick, onAddBot }) {
  const grid = make("div", "games"), row = make("div", "bots"), add = make("button", "addbot", "+ Add bot"), err = make("div");
  err.id = "aerr"; // a refusal is written here, and stays until the next press in this list
  add.onclick = () => { err.textContent = ""; onAddBot(); };
  panel.append(make("div", "tag", "★ You're the host"), make("h2", "", "Pick a game"), grid, row, err);
  /** @type {Map<string, any>} */ const games = new Map();
  /** @type {Map<string, any>} */ const chips = new Map();

  /** @param {string} id */
  function game(id) {
    const b = make("button", "game"), go = make("span", "go", "START"), th = make("span", "thumb"), info = make("span", "info"), name = make("span"), sm = make("small"), line = make("span"), badge = make("span", "badge", " · 🌍 great online");
    sm.append(line, badge); info.append(name, sm);
    b.append(th, info, go);
    b.onclick = () => { err.textContent = ""; onStart(id); };
    return { b, th, name, line, badge, go };
  }

  return {
    /** @param {{ games?: any[], players?: any[] }} lobby */
    render(lobby) {
      const people = (lobby.players || []).length;
      order(grid, (lobby.games || []).map((gm) => {
        let it = games.get(gm.id);
        if (!it) games.set(gm.id, it = game(gm.id));
        const art = typeof gm.thumbnail === "string" && gm.thumbnail.startsWith("/games/") ? `url("${encodeURI(gm.thumbnail)}")` : "";
        if (it.art !== art) it.th.style.backgroundImage = it.art = art;
        say(it.name, String(gm.name || gm.id));
        say(it.line, `${gm.minPlayers}–${gm.maxPlayers} players${gm.bots ? " · bots ok" : ""}${people < gm.minPlayers ? " · need more" : ""}`);
        it.b.disabled = !!gm.comingSoon;
        say(it.go, gm.comingSoon ? "COMING SOON" : "START");
        it.badge.hidden = !(gm.tags || []).includes("online");
        return it.b;
      }));
      const bots = (lobby.players || []).filter((p) => p.bot).map((p) => {
        let c = chips.get(p.id);
        if (!c) { chips.set(p.id, c = make("button", "chip")); c.onclick = () => { err.textContent = ""; onKick(p.id); }; }
        say(c, `${String(p.name).slice(0, 12)} ✕`);
        return c;
      });
      order(row, [...bots, add]);
    },
  };
}
