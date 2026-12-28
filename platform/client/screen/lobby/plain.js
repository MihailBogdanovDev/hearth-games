// @ts-check
// The plain lobby (docs/40 §4 "No 3D"): code, QR, players and games on the page's 1280x720 stage. It is a Picture, as
// the 3D alley will be: it gets one plain view and gives back clicks. It knows no socket.

import { createChooser, labelKick, PICK_CSS } from "./choose.js";

/** @typedef {import('./view.js').LobbyView} LobbyView */
/** @typedef {import('./view.js').PlayerView} PlayerView */
/** @typedef {import('./view.js').GameView} GameView */
/**
 * One type for the plain lobby and the 3D alley.
 * @typedef {{ update: (view: LobbyView) => void, react: (playerId: string, id: string) => void, setLights: (on: boolean, o?: { instant?: boolean }) => void,
 *   leaveForGame: () => Promise<void>, comeBack: () => void, pause: () => void, resume: () => void, dispose: () => void,
 *   standDown: () => void, on: (event: "game" | "kick" | "lost" | "slow", fn: (id: string, block?: boolean) => void) => void }} Picture
 *   setLights: instant means lit from the first frame, without the stutter
 *   standDown: no game is starting after all (refused, over, or it would not load): undo the pressed look
 *   "lost": it cannot draw any more; dispose() and mount again, or go plain. "slow", once: it goes on, but this computer is too weak for it (docs/40 §4).
 *   The plain lobby says neither
 */

const SEATS = 8, SAY_MS = 1600;
const WORDS = /** @type {Record<string, string>} */ ({ wave: "WAVE", cheer: "CHEER", dance: "DANCE", taunt: "TAUNT" });
const COLORS = ["#FF3D8B", "#FFB43B", "#46E3E8", "#8BE04E", "#B07CFF", "#FF7A3D", "#43A8F5", "#FF6AD5"];
// 8x8 pixel face in the player's colour: who they are until the character's picture is there
const FACE = ["..xxxx..", ".xxxxxx.", "xxxxxxxx", "xx.xx.xx", "xxxxxxxx", "xx.xx.xx", ".xx..xx.", "..xxxx.."];
const FACE_SVG = `<svg viewBox="0 0 8 8" aria-hidden="true" fill="var(--c)">${FACE.flatMap((row, y) => [...row].map((c, x) => (c === "x" ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : ""))).join("")}<rect x="2" y="3" width="1" height="1" fill="#091030"/><rect x="5" y="3" width="1" height="1" fill="#091030"/></svg>`;

const CSS = `
  #brand { position:absolute; left:40px; top:22px; white-space:nowrap; font:400 43.7px/1 'Monoton', system-ui, sans-serif; word-spacing:.25em; color:var(--pink);
    text-shadow:0 0 6px var(--pink), 0 0 22px var(--pink), 0 0 54px rgba(255,61,139,.6); }
  #brand .fl { animation:bFlick 5s steps(1) infinite; }
  @keyframes bFlick { 0%,100% { opacity:1; } 70% { opacity:1; } 71% { opacity:.6; } 73% { opacity:1; } }

  /* marquee: the room code, bulb-lit */
  #mq { position:absolute; left:40px; top:90px; width:930px; height:240px; border-radius:18px; background:linear-gradient(#0E1840, #091030);
    border:4px solid var(--line); box-shadow:0 0 30px rgba(255,180,59,.25), inset 0 0 40px rgba(0,0,0,.6); }
  .bulb { position:absolute; width:10px; height:10px; border-radius:50%; background:var(--amber); box-shadow:0 0 8px 2px rgba(255,180,59,.8); animation:bBulb 1.2s steps(1) infinite; }
  .bulb.o { animation-delay:.6s; }
  @keyframes bBulb { 0% { opacity:1; } 50% { opacity:.4; } }
  #mq .l1 { position:absolute; top:26px; left:0; right:0; text-align:center; font:700 24px 'Rajdhani'; letter-spacing:.5em; text-indent:.5em; color:var(--amber); text-shadow:0 0 10px rgba(255,180,59,.8); }
  #code { position:absolute; top:54px; left:0; right:0; height:160px; display:flex; align-items:center; justify-content:center; font:400 150px/1 'Bungee', system-ui, sans-serif;
    color:var(--ink); letter-spacing:.06em; text-shadow:0 0 6px var(--amber), 0 0 26px #FF8A1F, 0 0 60px rgba(255,138,31,.6); white-space:nowrap; }
  #code span { display:inline-block; animation:bNeon 6s steps(1) infinite; animation-delay:var(--dl); }
  @keyframes bNeon { 0%,100% { opacity:1; } 40% { opacity:1; } 41% { opacity:.8; } 43% { opacity:1; } }

  /* the QR cards; with the Wi-Fi step, two of them: 1 join the Wi-Fi, 2 scan to play */
  #qrp, #wqp { position:absolute; top:90px; height:240px; border-radius:18px; background:#0A1130; text-align:center; padding-top:12px; }
  #qrp { left:990px; width:250px; border:4px solid var(--aqua); box-shadow:0 0 22px rgba(70,227,232,.5), inset 0 0 22px rgba(70,227,232,.2); }
  #wqp { display:none; left:780px; width:220px; border:4px solid var(--amber); box-shadow:0 0 22px rgba(255,180,59,.5), inset 0 0 22px rgba(255,180,59,.2); }
  #qrp h4, #wqp h4 { margin:0 0 8px; font:400 15px/20px 'Bungee'; color:var(--aqua); text-shadow:0 0 8px var(--aqua); }
  #wqp h4 { font-size:13px; color:var(--amber); text-shadow:0 0 8px var(--amber); }
  #qr, #wq { width:188px; height:188px; margin:0 auto; padding:8px; background:var(--ink); border-radius:8px; }
  #wq { width:140px; height:140px; }
  #qr img, #wq img { width:100%; height:100%; display:block; image-rendering:pixelated; }
  #wqp p { margin:8px 8px 0; font:700 14px/1.1 'Rajdhani'; color:var(--muted); letter-spacing:.04em; }
  #wqp #wSsid { margin-top:6px; color:var(--ink); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  #picture.wifi #wqp { display:block; }
  #picture.wifi #mq { width:720px; }
  #picture.wifi #qrp { left:1010px; width:230px; }
  #qr.watching { display:flex; align-items:center; justify-content:center; background:transparent; font:400 24px/1.4 'Bungee'; color:var(--aqua); text-shadow:0 0 8px var(--aqua); }
  #picture.watching #qrp h4 { visibility:hidden; }

  /* the players, eight seats */
  #ros { position:absolute; left:40px; top:340px; width:1200px; }
  .rh { display:flex; gap:14px; align-items:baseline; margin-bottom:8px; font:400 16px/20px 'Bungee'; color:var(--amber); text-shadow:0 0 8px rgba(255,180,59,.7); }
  .rh em { font-style:normal; color:var(--ink); }
  #roster { display:grid; grid-template-columns:repeat(8, minmax(0, 1fr)); gap:8px; }
  .plate { position:relative; height:144px; display:flex; flex-direction:column; align-items:center; }
  .plate[data-player] { border:2px solid var(--c); border-radius:8px; background:linear-gradient(rgba(255,255,255,.1), rgba(255,255,255,.02)); box-shadow:0 0 12px var(--c); padding-top:4px; }
  .plate.join { animation:bJoin .5s cubic-bezier(.2,1.25,.4,1) both; }
  @keyframes bJoin { from { opacity:0; transform:translateY(24px); } }
  .plate[data-off] { box-shadow:none; }
  .plate[data-off] > :is(.pic, .pn, .bdg, .tag) { opacity:.45; }
  .plate .ph { position:absolute; inset:0; border:2px dashed rgba(70,227,232,.3); border-radius:8px; display:flex; align-items:center; justify-content:center;
    font:700 16px 'Rajdhani'; letter-spacing:.3em; color:rgba(70,227,232,.45); }
  .pic { position:relative; width:80px; height:100px; flex:none; }
  .pic svg { position:absolute; left:16px; top:26px; width:48px; height:48px; shape-rendering:crispEdges; }
  .pic img { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; }
  .pic.has svg { display:none; }
  .pn { display:flex; align-items:center; justify-content:center; width:100%; height:36px; margin-top:2px; padding:0 3px; border:0; background:none; color:var(--ink);
    font:400 12px/1.25 'Bungee', system-ui, sans-serif; text-shadow:0 0 8px var(--c); overflow:hidden; overflow-wrap:anywhere; text-align:center; }
  button.pn { cursor:pointer; }
  .pn:focus-visible { outline:2px solid var(--ink); outline-offset:-2px; }
  .plate[data-off] .pn::after { content:" ..."; }
  .bdg { position:absolute; top:-9px; left:8px; font:400 10px 'Bungee'; color:var(--deep); background:var(--c); border-radius:4px; padding:1px 5px; }
  .crown { position:absolute; top:-13px; left:50%; margin-left:-9px; font-size:17px; filter:drop-shadow(0 0 6px var(--amber)); }
  .tag { position:absolute; left:6px; top:84px; font:700 12px 'Rajdhani'; letter-spacing:.1em; color:var(--c); border:1.5px solid var(--c); border-radius:4px; padding:0 4px; background:var(--deep); }
  .kick { position:absolute; top:5px; right:5px; width:24px; height:24px; border:none; border-radius:50%; background:#E0305F; color:var(--ink); font-size:17px; line-height:1;
    cursor:pointer; padding:0; opacity:0; pointer-events:none; }
  .plate:is(:hover, :focus-within, .open) .kick { opacity:1; pointer-events:auto; }
  .kick:focus-visible { outline:2px solid var(--ink); }
  .plate.choosing .kick { opacity:1; pointer-events:auto; z-index:13; }
  ${PICK_CSS}
  /* over the plate down to the name, the × on its corner */
  .plate .pick { position:absolute; left:3px; right:3px; top:3px; bottom:39px; flex-direction:column; gap:3px; padding:3px; border-radius:8px; background:rgba(9,16,48,.95); }
  .plate .pick .whose { flex:none; width:auto; min-width:0; height:24px; padding:0 26px 0 2px; font-size:14px; line-height:24px; }
  .plate .pick .rm { flex:1; min-height:0; font-size:20px; }
  .plate .pick .bl { flex:none; margin-top:6px; height:22px; font-size:14px; }
  .say { position:absolute; left:50%; top:40px; transform:translate(-50%, 8px); padding:3px 10px; border-radius:8px; background:var(--c); color:var(--deep);
    font:400 15px 'Bungee'; white-space:nowrap; opacity:0; pointer-events:none; transition:opacity .15s, transform .15s; }
  .say.on { opacity:1; transform:translate(-50%, 0); }

  /* the games */
  #shelf { position:absolute; left:40px; top:528px; width:1200px; height:110px; display:flex; gap:12px; justify-content:center; }
  .cab { position:relative; flex:0 1 190px; min-width:0; display:flex; flex-direction:column; padding:4px 4px 3px; border:2px solid var(--c); border-radius:10px; cursor:pointer;
    background:linear-gradient(#111C48, #0A1130); color:var(--ink); text-align:center; font-family:'Rajdhani', system-ui, sans-serif; box-shadow:0 0 12px var(--c); transition:transform .12s; }
  .cab:not(:disabled):is(:hover, :focus-visible), .cab.sel { transform:translateY(-6px); outline:none; }
  .cab.sel { box-shadow:0 0 0 3px var(--c), 0 0 26px var(--c); }
  .cab:disabled { cursor:default; }
  .cab.dim { box-shadow:none; border-color:var(--line); }
  .cab.dim .art { filter:saturate(.35) brightness(.6); }
  .cab .art { display:grid; place-items:center; width:100%; flex:1; min-height:0; border-radius:6px; background:center/cover no-repeat linear-gradient(135deg, #0B1B3A, #16235A);
    font:400 30px 'Bungee'; color:var(--c); }
  .cab .nm { display:block; width:100%; margin-top:2px; font:700 16px/18px 'Rajdhani'; letter-spacing:.06em; text-transform:uppercase; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .cab small { display:block; width:100%; font:700 12px/14px 'Rajdhani'; letter-spacing:.06em; color:var(--muted); text-wrap:balance; }
  .cab .age { position:absolute; top:7px; left:7px; font:700 11px/13px 'Rajdhani'; letter-spacing:.1em; text-transform:uppercase; color:var(--ink); background:rgba(9,16,48,.85); border-radius:4px; padding:0 5px; }
  .cab .age:empty { display:none; }
  .cab .why { color:var(--amber); }
  .cab .net { position:absolute; top:-9px; right:8px; font:400 10px 'Bungee'; background:var(--aqua); color:var(--deep); border-radius:4px; padding:2px 5px; }
  .shelf-empty { font:700 20px 'Rajdhani'; letter-spacing:.2em; color:rgba(70,227,232,.6); padding-top:40px; }

  @media (prefers-reduced-motion: reduce) {
    #brand .fl, .bulb, #code span, .plate.join { animation:none !important; }
    .cab, .say { transition:none; }
  }
`;

const HTML = `
  <div id="brand">BACK ALL<span class="fl">E</span>Y ARCADE</div>
  <div id="mq"><div class="l1">ROOM CODE</div><div id="code">····</div></div>
  <div id="wqp"><h4>① JOIN THE WI-FI</h4><div id="wq" title="Scan to join the Wi-Fi"></div><p id="wSsid"></p><p>point your camera here first</p></div>
  <div id="qrp"><h4 id="qrH">SCAN TO JOIN</h4><div id="qr"></div></div>
  <div id="ros"><div class="rh"><span>PLAYERS</span><em id="count">0 / ${SEATS}</em></div><div id="roster"></div></div>
  <div id="shelf"></div>`;

/** Writes only what changed: a press and its release must find the same nodes. @param {Element} el @param {string} v */
const text = (el, v) => { if (el.textContent !== v) el.textContent = v; };

/** @param {string} tag @param {Record<string, string>} [props] */
const make = (tag, props) => Object.assign(document.createElement(tag), props);

/** Puts `els` into `box` in this order, moving only what is out of place (a moved element loses the focus). The alley uses it too.
 * @param {Element} box @param {Element[]} els */
export function arrange(box, els) {
  for (const c of [...box.children]) if (!els.includes(c)) c.remove();
  els.forEach((el, i) => { if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null); });
}

/** @param {HTMLElement} root an empty box over the stage @returns {Picture} */
export function mountPlain(root) {
  const style = make("style", { textContent: CSS });
  root.innerHTML = HTML;
  root.prepend(style);
  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (root.querySelector(`#${id}`));
  const codeEl = $("code"), roster = $("roster"), shelf = $("shelf");

  /** @type {Record<string, ((id: string, block?: boolean) => void)[]>} */ const handlers = { game: [], kick: [] };
  const emit = (/** @type {"game" | "kick"} */ ev, /** @type {string} */ id, /** @type {boolean} */ block = false) => { for (const fn of handlers[ev]) fn(id, block); };
  const chooser = createChooser((id, block) => emit("kick", id, block));

  /** @type {Map<string, { el: HTMLElement, p?: PlayerView, char: string | null | undefined, timer?: ReturnType<typeof setTimeout> }>} */ const seats = new Map();
  /** @type {Map<string, { b: HTMLButtonElement, art: HTMLElement, name: HTMLElement, why: HTMLElement, age: HTMLElement, net: HTMLElement }>} */
  const cabs = new Map();
  const empty = Array.from({ length: SEATS }, (_, i) => {
    const el = make("div", { className: "plate" });
    el.append(make("div", { className: "ph", textContent: `P${i + 1}  ...` }));
    return el;
  });
  let first = true, lastCode = "";

  /** The code as big as its board takes. */
  function fitCode() {
    codeEl.style.fontSize = "150px";
    const room = codeEl.clientWidth - 60, wide = [...codeEl.children].reduce((w, c) => w + /** @type {HTMLElement} */ (c).offsetWidth, 0);
    if (room > 0 && wide > room) codeEl.style.fontSize = `${Math.floor((150 * room) / wide)}px`;
  }
  /** @param {string} code */
  function setCode(code) {
    if (code !== lastCode) {
      lastCode = code;
      codeEl.replaceChildren(...[...(code || "····")].map((ch, i) => {
        const span = make("span", { textContent: ch });
        span.style.setProperty("--dl", (i * 0.7).toFixed(1) + "s");
        return span;
      }));
    }
    fitCode();
  }

  /** The marquee's bulbs, chasing in two phases. @param {number} width of the board */
  function bulbs(width) {
    const mq = $("mq"), W = width - 8, H = 240 - 8;
    mq.querySelectorAll(".bulb").forEach((b) => b.remove());
    const add = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ odd) => {
      const b = make("i", { className: "bulb" + (odd ? " o" : "") });
      b.style.left = `${x}px`; b.style.top = `${y}px`;
      mq.append(b);
    };
    for (let x = 12, k = 0; x < W - 8; x += 28, k++) { add(x, 5, k % 2); add(x, H - 15, k % 2); }
    for (let y = 33, k = 1; y < H - 28; y += 28, k++) { add(5, y, k % 2); add(W - 15, y, k % 2); }
  }

  /** @param {HTMLElement} box @param {string} alt @param {string | null} src */
  function showQr(box, alt, src) {
    if ((box.querySelector("img")?.getAttribute("src") ?? null) === src && !box.textContent) return;
    box.replaceChildren();
    if (src) box.append(Object.assign(new Image(), { alt, src }));
  }

  /** @param {PlayerView} p @param {number} i @param {boolean} viewer */
  function seat(p, i, viewer) {
    let s = seats.get(p.id);
    if (!s) {
      const el = make("div", { className: "plate" + (first ? "" : " join") });
      el.dataset.player = p.id;
      const pic = make("div", { className: "pic" });
      pic.innerHTML = FACE_SVG;
      // the name is a button for the owner of the screen: pointing at it, tapping it or tabbing to it shows the ×
      const name = make(viewer ? "span" : "button", { className: "pn", ...(!viewer && { type: "button" }) });
      el.append(make("span", { className: "bdg" }), pic, name, make("span", { className: "say" }));
      if (!viewer) {
        const kick = make("button", { className: "kick", type: "button", textContent: "×" });
        kick.addEventListener("click", () => { const now = seats.get(p.id)?.p; if (now) chooser.press(now, el, kick); });
        name.addEventListener("click", () => el.classList.toggle("open"));
        el.addEventListener("focusout", (e) => { if (!el.contains(/** @type {Node | null} */ (e.relatedTarget))) el.classList.remove("open"); });
        el.append(kick);
      }
      el.addEventListener("animationend", () => el.classList.remove("join")); // or it would slide in again after every game
      seats.set(p.id, s = { el, char: null });
    }
    s.p = p;
    const { el } = s, q = (/** @type {string} */ sel) => /** @type {HTMLElement} */ (el.querySelector(sel));
    el.style.setProperty("--c", p.color);
    el.dataset.char = p.char || "";
    el.toggleAttribute("data-off", !p.connected);
    text(q(".bdg"), `P${i + 1}`);
    text(q(".pn"), p.name); // textContent: a name is anyone's text
    const kick = el.querySelector(".kick");
    if (kick) labelKick(kick, p);
    const extra = (/** @type {string} */ cls, /** @type {boolean} */ on, /** @type {string} */ text, /** @type {string} */ title) => {
      const was = el.querySelector(`.${cls}`);
      if (on && !was) el.append(make("span", { className: cls, textContent: text, title }));
      else if (!on) was?.remove();
    };
    extra("crown", p.host, "👑", "VIP");
    extra("tag", p.bot, "BOT", "");
    if (s.char !== p.char) {
      s.char = p.char;
      const pic = q(".pic");
      pic.querySelector("img")?.remove();
      pic.classList.remove("has");
      const char = p.char;
      if (char) {
        const img = document.createElement("img");
        img.alt = img.title = char;
        // a picture replaced since it was asked for may still answer; one that failed is asked for again after a change
        img.addEventListener("load", () => { if (pic.querySelector("img") === img) pic.classList.add("has"); });
        img.addEventListener("error", () => img.remove());
        img.setAttribute("src", `/crew/${char}.webp`);
        pic.append(img);
      }
    }
    return el;
  }

  /** @param {LobbyView} view */
  function players(view) {
    $("count").textContent = `${view.players.length} / ${SEATS}`;
    chooser.sync(view.players);
    const els = empty.map((blank, i) => (view.players[i] ? seat(view.players[i], i, view.viewer) : blank));
    arrange(roster, els);
    for (const [id, s] of seats) if (!els.includes(s.el)) { clearTimeout(s.timer); seats.delete(id); }
    if (view.code) first = false; // those already there when the page opens do not arrive
  }

  /** One card's parts, made once. @param {string} id */
  function cab(id) {
    let c = cabs.get(id);
    if (c) return c;
    const b = document.createElement("button");
    b.className = "cab"; b.type = "button";
    const art = make("span", { className: "art" }), name = make("span", { className: "nm" }), line = make("small"), why = make("span");
    const age = make("span", { className: "age" }), net = make("span", { className: "net", textContent: "ONLINE" });
    line.append(why);
    b.append(art, name, line, age, net);
    b.addEventListener("click", () => { standDown(); b.classList.add("sel"); emit("game", id); });
    cabs.set(id, c = { b, art, name, why, age, net });
    return c;
  }

  const standDown = () => { for (const c of cabs.values()) c.b.classList.remove("sel"); };

  /** @param {LobbyView} view */
  function games(view) {
    if (!view.games.length) {
      cabs.clear();
      shelf.replaceChildren(...(view.code ? [make("span", { className: "shelf-empty", textContent: "NO GAMES INSTALLED YET" })] : []));
      return;
    }
    const els = view.games.map((g, i) => {
      const { b, art, name, why, age, net } = cab(g.id);
      b.style.setProperty("--c", COLORS[i % COLORS.length]);
      b.classList.toggle("dim", g.soon || (!view.viewer && !g.enabled)); // still a button: the server says why it will not start
      b.disabled = view.viewer;
      b.title = g.title;
      text(art, g.thumb ? "" : g.name.slice(0, 1));
      // set as a property: inside a style="" string a quote in the path could add declarations
      art.style.backgroundImage = g.thumb ? `url("${encodeURI(g.thumb)}")` : "";
      text(name, g.name);
      text(why, g.note || g.players); // why it will not start, or who sits out
      why.className = g.note ? "why" : "";
      text(age, g.content);
      net.hidden = !g.online;
      return b;
    });
    arrange(shelf, els);
  }

  let wifi = false;
  bulbs(930);
  // the code is measured: again once its font is there
  void document.fonts?.ready.then(fitCode);

  return {
    update(view) {
      const step = !!view.wifiQr;
      root.classList.toggle("wifi", step);
      root.classList.toggle("watching", view.viewer);
      if (step !== wifi) { wifi = step; bulbs(step ? 720 : 930); }
      setCode(view.code);
      $("qrH").textContent = step ? "② SCAN TO PLAY" : "SCAN TO JOIN";
      const qr = $("qr");
      qr.classList.toggle("watching", view.viewer);
      if (view.viewer) { qr.textContent = "YOU'RE WATCHING"; qr.removeAttribute("title"); }
      else { showQr(qr, "join QR", view.qr); qr.title = "Scan to join"; }
      showQr($("wq"), "Wi-Fi QR", view.wifiQr);
      $("wSsid").textContent = view.ssid;
      players(view);
      games(view);
    },
    react(playerId, id) {
      const s = seats.get(playerId), word = Object.hasOwn(WORDS, id) ? WORDS[id] : "";
      if (!s || !word) return;
      const say = /** @type {HTMLElement} */ (s.el.querySelector(".say"));
      say.textContent = `${word}!`;
      say.classList.add("on");
      clearTimeout(s.timer);
      s.timer = setTimeout(() => say.classList.remove("on"), SAY_MS);
    },
    // nothing here moves on its own: the lights and the walk are the alley's
    setLights() {},
    leaveForGame: async () => {},
    comeBack: standDown,
    standDown,
    pause() {},
    resume() {},
    dispose() {
      chooser.close();
      for (const s of seats.values()) clearTimeout(s.timer);
      seats.clear(); cabs.clear();
      handlers.game.length = handlers.kick.length = 0;
      root.replaceChildren();
    },
    on(event, fn) { handlers[event]?.push(fn); },
  };
}
