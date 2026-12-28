// Just enough DOM for the lobby picture's own tests: elements, classes, attributes, simple selectors and a tag-only innerHTML.

export class El {
  /** @param {string} tag */
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = /** @type {El[]} */ ([]);
    this.parent = /** @type {El | null} */ (null);
    this.attrs = /** @type {Record<string, string>} */ ({});
    this.dataset = /** @type {Record<string, string>} */ ({});
    this.style = { setProperty(k, v) { this[k] = v; } };
    this.listeners = /** @type {Record<string, ((e: any) => void)[]>} */ ({});
    this.className = "";
    this.text = "";
    this.hidden = false;
    this.disabled = false;
    this.clientWidth = 0;
    this.offsetWidth = 0;
  }
  get classList() {
    const all = () => this.className.split(/\s+/).filter(Boolean);
    const set = (c, on) => { this.className = [...all().filter((x) => x !== c), ...(on ? [c] : [])].join(" "); return on; };
    return { contains: (c) => all().includes(c), add: (c) => set(c, true), remove: (c) => set(c, false), toggle: (c, on = !all().includes(c)) => set(c, !!on) };
  }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(""); }
  set textContent(v) { this.replaceChildren(); this.text = String(v); }
  set innerHTML(html) {
    this.textContent = "";
    const open = [/** @type {El} */ (this)];
    for (const [, close, tag, attrs, self, text] of String(html).matchAll(/<(\/?)([\w-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
      const top = open[open.length - 1];
      if (text !== undefined) { if (text.trim()) top.text += text; continue; }
      if (close) { open.pop(); continue; }
      const el = new El(tag);
      for (const [, k, v] of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) el.setAttribute(k, v);
      top.append(el);
      if (!self) open.push(el);
    }
  }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === "class") this.className = String(v); if (k === "id") this.id = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  toggleAttribute(k, on) { if (on) this.setAttribute(k, ""); else this.removeAttribute(k); }
  append(...els) { for (const el of els) this.insertBefore(el, null); }
  prepend(el) { this.insertBefore(el, this.children[0] || null); }
  insertBefore(el, before) {
    el.remove();
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, el);
    el.parent = this;
  }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  replaceChildren(...els) { for (const c of [...this.children]) c.remove(); this.text = ""; this.append(...els); }
  contains(el) { return el === this || this.children.some((c) => c.contains(el)); }
  /** @returns {El[]} every element below, in document order */
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) {
    return this.all().filter((e) => (sel[0] === "#" ? e.id === sel.slice(1) : sel[0] === "." ? e.classList.contains(sel.slice(1)) : e.tagName === sel.toUpperCase()));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
  dispatch(ev, e = {}) { for (const fn of this.listeners[ev] || []) fn({ target: this, ...e }); }
}

/** `src` and friends are attributes too, as in a browser. */
for (const k of ["src", "alt", "title"]) {
  Object.defineProperty(El.prototype, k, { get() { return this.attrs[k] ?? ""; }, set(v) { this.attrs[k] = String(v); }, configurable: true });
}

/** Puts `document` and `Image` in place for one test file. */
export function installDom() {
  Object.assign(globalThis, { addEventListener() {}, document: { createElement: (t) => new El(t) }, Image: class extends El { constructor() { super("img"); } } });
}
