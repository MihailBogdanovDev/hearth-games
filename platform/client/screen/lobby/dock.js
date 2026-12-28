// @ts-check
// The row of small buttons under the lobby and what they open (docs/40 §4): the same over either picture. The page
// gives it what to do; it knows no socket.

/** @typedef {import('./view.js').LobbyView} LobbyView */
/** The host's Wi-Fi settings, as the server tells the host screen only.
 * @typedef {{ ssid: string, security: string, enabled: boolean, hasPassword: boolean, qr?: string | null }} WifiInfo */

const COPIED_MS = 2000;
const GLOBE = `<svg width="18" height="18" viewBox="0 0 30 30" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><circle cx="15" cy="15" r="11"/><ellipse cx="15" cy="15" rx="5" ry="11"/><path d="M4 15h22"/></svg>`;

const CSS = `
  #dockRow { position:absolute; left:40px; right:40px; top:672px; display:flex; justify-content:center; gap:12px; }
  #dockRow :is(button, a) { box-sizing:border-box; display:flex; gap:8px; align-items:center; height:36px; padding:0 18px; font:700 16px 'Rajdhani', system-ui, sans-serif; letter-spacing:.1em; text-transform:uppercase;
    color:var(--aqua); cursor:pointer; background:rgba(10,23,56,.8); border:2px solid rgba(70,227,232,.6); border-radius:9px; white-space:nowrap; text-decoration:none; }
  html:not([data-origin="tab"]) #feedbackBtn { display:none !important; } /* the website's: a room at home has nowhere to send it */
  #dockRow :is(button, a):is(:hover, :focus-visible) { background:rgba(70,227,232,.18); outline:none; border-color:var(--aqua); }
  #dockRow button:disabled { opacity:.6; cursor:wait; }
  #dockRow button[hidden] { display:none; }
  #dockRow #onlineBtn.on { background:var(--aqua); color:var(--deep); }
  #onlineNote { position:absolute; right:40px; top:28px; max-width:440px; text-align:right; font:700 15px/1.25 'Rajdhani'; color:var(--muted); letter-spacing:.04em; }
  #onlineNote.err { color:#FF8FA8; }
  .pop { display:none; position:absolute; left:300px; top:120px; width:680px; z-index:20; padding:22px 26px; border-radius:18px; background:linear-gradient(#0E1840, #091030);
    border:4px solid var(--amber); box-shadow:0 0 30px rgba(255,180,59,.45), inset 0 0 30px rgba(0,0,0,.6); }
  .pop.open { display:block; }
  .pop h3 { margin:0 0 4px; font:400 22px 'Bungee'; color:var(--amber); text-shadow:0 0 8px rgba(255,180,59,.7); }
  .pop .row { display:flex; gap:10px; margin-top:14px; align-items:center; justify-content:flex-end; }
  .pop .row .grow { flex:1; }
  .pop input[type=text], .pop input[type=password], .pop select { flex:1; min-width:0; font:600 20px 'Rajdhani'; padding:6px 10px; border-radius:8px; border:2px solid var(--line); background:var(--deep); color:var(--ink); }
  .pop input:focus, .pop select:focus { outline:none; border-color:var(--amber); box-shadow:0 0 12px rgba(255,180,59,.5); }
  #joinCard { text-align:center; }
  #joinCard p { margin:14px 0 2px; font:700 18px 'Rajdhani'; letter-spacing:.08em; color:var(--muted); }
  #joinCard b { display:block; font:700 32px/1.2 'Rajdhani'; letter-spacing:.04em; color:var(--aqua); text-shadow:0 0 10px var(--aqua); overflow-wrap:anywhere; }
  #joinCard #cardCode { font:400 56px/1.2 'Bungee'; letter-spacing:.1em; color:var(--ink); text-shadow:0 0 14px #FF8A1F; }
  #joinCard [hidden] { display:none; }
  #copyBox input { width:100%; margin-top:10px; }
  #wifiPanel .sub { margin:0 0 14px; font:700 15px/1.25 'Rajdhani'; letter-spacing:.04em; color:var(--muted); }
  #wifiPanel label { display:flex; align-items:center; gap:12px; margin:8px 0; font:700 18px 'Rajdhani'; letter-spacing:.08em; color:var(--ink); }
  #wifiPanel label > span { width:150px; flex:none; color:var(--muted); text-transform:uppercase; }
  #wifiPanel input[type=checkbox] { width:22px; height:22px; accent-color:var(--amber); }
  #wifiMsg { font:700 15px 'Rajdhani'; color:var(--amber); min-height:18px; }
`;

const HTML = `
  <div id="onlineNote"></div>
  <div id="dockRow">
    <button id="copyBtn" type="button" hidden>Copy watch link</button>
    <button id="addBot" type="button" hidden>+ Bot</button>
    <button id="cardBtn" type="button" hidden>Can't scan?</button>
    <button id="onlineBtn" type="button">${GLOBE}<span id="onlineTxt">Play online</span></button>
    <button id="wifiBtn" type="button">Wi-Fi QR</button>
    <a id="feedbackBtn" href="/feedback" target="_blank" rel="noopener">Feedback</a>
  </div>
  <div id="joinCard" class="pop" role="dialog" aria-label="Can't scan?">
    <h3>Can't scan?</h3>
    <p>On your phone, open</p><b id="cardAddress"></b>
    <p id="cardPlainLabel"></p><b id="cardPlain"></b>
    <p>and type the code</p><b id="cardCode"></b>
    <div class="row"><button class="btn" data-close type="button">Close</button></div>
  </div>
  <div id="copyBox" class="pop" role="dialog" aria-label="Watch link">
    <h3>Watch link</h3>
    <input id="copyText" type="text" readonly />
    <div class="row"><button class="btn" data-close type="button">Close</button></div>
  </div>
  <div id="wifiPanel" class="pop" role="dialog" aria-label="Wi-Fi QR settings">
    <h3>Wi-Fi QR</h3>
    <p class="sub">Lets phones join this Wi-Fi from a camera scan. Stays on this computer, for this session only; it is never sent to phones or watchers.</p>
    <label><span>Wi-Fi name</span><input type="text" id="wfSsid" maxlength="32" autocomplete="off" spellcheck="false" /></label>
    <label><span>Password</span><input type="password" id="wfPass" maxlength="63" autocomplete="off" spellcheck="false" /><button class="btn" id="wfShow" type="button">Show</button></label>
    <label><span>Security</span><select id="wfSec"><option value="WPA">WPA / WPA2 / WPA3</option><option value="WEP">WEP</option><option value="nopass">Open (no password)</option></select></label>
    <label><span>Show on screen</span><input type="checkbox" id="wfOn" /></label>
    <div class="row"><button class="btn" id="wfFetch" type="button">Fetch from this computer</button><span class="grow" id="wifiMsg"></span><button class="btn" data-close type="button">Close</button><button class="btn" id="wfSave" type="button">Save</button></div>
  </div>`;

/**
 * @param {HTMLElement} root an empty box over the stage
 * @param {{ online: (on: boolean) => void, addBot: () => void, wifi: (p: Record<string, unknown>) => void }} actions
 */
export function mountDock(root, actions) {
  root.innerHTML = HTML;
  root.prepend(Object.assign(document.createElement("style"), { textContent: CSS }));
  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (root.querySelector(`#${id}`));
  const input = (/** @type {string} */ id) => /** @type {HTMLInputElement} */ ($(id));
  const btn = (/** @type {string} */ id) => /** @type {HTMLButtonElement} */ ($(id));

  /** @type {string | null} */ let watchUrl = null;
  /** @type {WifiInfo | null} */ let wifiInfo = null;
  let onlineOn = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} */ let copied;

  /** One box open at a time; a password never stays in a shut one. @param {string} [id] */
  function pop(id) {
    const card = isOpen("joinCard");
    for (const el of root.querySelectorAll(".pop")) el.classList.toggle("open", el.id === id);
    if (id !== "wifiPanel") {
      input("wfPass").value = ""; input("wfPass").type = "password";
      $("wfShow").textContent = "Show"; $("wifiMsg").textContent = "";
    }
    // a keyboard goes where the eyes go: into "Can't scan?", and back to its button
    if (id === "joinCard") /** @type {HTMLElement} */ ($("joinCard").querySelector(".btn")).focus();
    else if (card && !id) $("cardBtn").focus();
  }
  const isOpen = (/** @type {string} */ id) => $(id).classList.contains("open");
  root.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => pop()));
  const onKey = (/** @type {KeyboardEvent} */ e) => { if (e.key === "Escape") pop(); };
  addEventListener("keydown", onKey);

  $("addBot").addEventListener("click", () => actions.addBot());
  $("onlineBtn").addEventListener("click", () => actions.online(!onlineOn));
  $("cardBtn").addEventListener("click", () => pop(isOpen("joinCard") ? undefined : "joinCard"));
  $("copyBtn").addEventListener("click", async () => {
    const url = watchUrl;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url); // missing on a plain http page, or refused
      clearTimeout(copied);
      $("copyBtn").textContent = "Link copied";
      copied = setTimeout(() => { $("copyBtn").textContent = "Copy watch link"; }, COPIED_MS);
    } catch {
      input("copyText").value = url;
      pop("copyBox");
      input("copyText").select();
    }
  });
  $("wifiBtn").addEventListener("click", () => {
    if (isOpen("wifiPanel")) return pop();
    const w = wifiInfo || { ssid: "", security: "WPA", enabled: true, hasPassword: false };
    input("wfSsid").value = w.ssid; input("wfSec").value = w.security; input("wfOn").checked = !!w.enabled;
    input("wfPass").value = ""; input("wfPass").placeholder = w.hasPassword ? "(saved for this session)" : "";
    pop("wifiPanel");
    input("wfSsid").focus();
  });
  $("wfShow").addEventListener("click", () => { const p = input("wfPass"), show = p.type === "password"; p.type = show ? "text" : "password"; $("wfShow").textContent = show ? "Hide" : "Show"; });
  $("wfFetch").addEventListener("click", () => {
    $("wifiMsg").textContent = "asking this computer… (a system prompt may appear)";
    actions.wifi({ ssid: input("wfSsid").value.trim(), fetch: true });
  });
  $("wfSave").addEventListener("click", () => {
    const p = /** @type {Record<string, unknown>} */ ({ ssid: input("wfSsid").value.trim(), security: input("wfSec").value, enabled: input("wfOn").checked });
    if (input("wfPass").value) p.password = input("wfPass").value; // blank keeps what the server already holds
    actions.wifi(p);
    pop();
  });

  /** Writes only what changed: a press and its release must find the same nodes. @param {string} id @param {string} v */
  const text = (id, v) => { if ($(id).textContent !== v) $(id).textContent = v; };

  return {
    /** @param {LobbyView} view @param {{ online?: { status?: string, message?: string } | null, wifi?: WifiInfo | null }} host */
    update(view, { online, wifi }) {
      const o = online || { status: "off" };
      onlineOn = o.status === "on";
      btn("onlineBtn").disabled = o.status === "starting";
      $("onlineBtn").classList.toggle("on", onlineOn);
      text("onlineTxt", o.status === "starting" ? "Starting…" : onlineOn ? "Online · turn off" : "Play online");
      $("onlineNote").classList.toggle("err", o.status === "error");
      text("onlineNote", o.status === "starting" ? "starting… (a few seconds)" : o.status === "error" ? o.message || "could not go online" : "");

      wifiInfo = wifi || null;
      const need = !!wifiInfo && !onlineOn && wifiInfo.enabled && !wifiInfo.qr;
      text("wifiBtn", need ? "Wi-Fi QR · set up" : "Wi-Fi QR");

      watchUrl = view.watchUrl;
      $("copyBtn").hidden = !watchUrl;
      if (!watchUrl && isOpen("copyBox")) pop();
      $("addBot").hidden = !view.code || view.players.length >= 8;
      const card = view.joinCard;
      $("cardBtn").hidden = !card;
      if (!card) { if (isOpen("joinCard")) pop(); return; }
      text("cardAddress", card.address);
      text("cardPlainLabel", card.plain ? `${card.plainLabel}:` : "");
      text("cardPlain", card.plain || "");
      $("cardPlainLabel").hidden = $("cardPlain").hidden = !card.plain;
      text("cardCode", card.code);
    },
  };
}
