// @ts-check
// What the alley is made of (docs/40 §6 "Look"): boxes, cans and balls that share one draw per shape, brick walls in one mesh, and flat lit things in
// batches. Everything electric is an element with a brightness, so one loop dims the whole front. No file is loaded; dispose() frees every piece.

import { brightness, chase } from "./lights.js";

/** Objects on this layer are also drawn into the puddles. */
export const MIRROR = 1;
const BRICK_M = 3; // metres of wall in one repeat of the brick picture

/** @typedef {"sign" | "letter" | "lamp" | "chase" | "always"} Power */
/** @typedef {{ power?: Power, i?: number, off?: number, k?: number }} Electric what drives it, its index there, how much is left when it is off, its full strength */
/** @typedef {{ rx?: number, ry?: number, rz?: number }} Turn */
/** @typedef {{ t: number, since: number, on: boolean, reduced: boolean }} Moment `since`: seconds since the switch was last turned, either way */

/** A repeatable random number: the alley looks the same every time. */
export function dice(seed = 7) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

/** @param {any} THREE */
export function createKit(THREE) {
  const scene = new THREE.Scene(), root = new THREE.Object3D(), rnd = dice();
  root.updateMatrixWorld();
  /** @type {Set<any>} */ const own = new Set();
  /** @template T @param {T} x @returns {T} */
  const keep = (x) => { own.add(x); return x; };
  const drop = (/** @type {any} */ x) => { if (own.delete(x)) x.dispose(); };

  // ---------- pictures drawn in code ----------
  /** @param {number} w @param {number} h @param {(g: CanvasRenderingContext2D, w: number, h: number) => void} draw */
  function picture(w, h, draw) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(/** @type {CanvasRenderingContext2D} */ (c.getContext("2d")), w, h);
    const t = keep(new THREE.CanvasTexture(c));
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }
  const linear = (/** @type {any} */ c) => { const x = new THREE.Color(c); return [x.r, x.g, x.b]; };

  // ---------- solid things: one instanced mesh per shape (the ink tells instances apart) ----------
  const FORMS = {
    box: () => new THREE.BoxGeometry(1, 1, 1),
    can: () => new THREE.CylinderGeometry(1, 1, 1, 12),
    ball: () => new THREE.SphereGeometry(1, 12, 9),
    taper: () => new THREE.CylinderGeometry(0.3, 1, 1, 12),
  };
  /** @typedef {{ m: any, c: number[], el?: Element }} Part */
  /** @typedef {{ base: number[], power: Power, i: number, off: number, k: number, was: number, write: (r: number, g: number, b: number) => void }} Element */
  /** @type {Map<string, Part[]>} */ const parts = new Map();
  /** @type {Element[]} */ const electric = [];

  /** A place to build in: its own axes, fixed. @param {any} p @param {number} x @param {number} y @param {number} z @param {number} [ry] @param {number} [rz] */
  function place(p, x, y, z, ry = 0, rz = 0) {
    const o = new THREE.Object3D();
    o.position.set(x, y, z); o.rotation.set(0, ry, rz);
    (p ?? root).add(o); o.updateMatrixWorld(true);
    return o;
  }
  /** @param {any} p @param {number} x @param {number} y @param {number} z @param {Turn} [o] @param {number[]} [s] */
  function matrix(p, x, y, z, o = {}, s = [1, 1, 1]) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rx || 0, o.ry || 0, o.rz || 0, "YXZ")), new THREE.Vector3(...s));
    return m.premultiply((p ?? root).matrixWorld);
  }
  const part = (/** @type {string} */ key, /** @type {Part} */ q) => { const l = parts.get(key) ?? []; l.push(q); parts.set(key, l); return q; };

  /** @param {any} p @param {number} w @param {number} h @param {number} d @param {any} color @param {number} x @param {number} y @param {number} z @param {Turn} [o] */
  const box = (p, w, h, d, color, x, y, z, o) => part("box", { m: matrix(p, x, y, z, o, [w, h, d]), c: linear(color) });
  /** @param {any} p @param {number} r @param {number} h @param {any} color @param {number} x @param {number} y @param {number} z @param {Turn} [o] */
  const can = (p, r, h, color, x, y, z, o) => part("can", { m: matrix(p, x, y, z, o, [r, h, r]), c: linear(color) });
  /** A can that is a third as wide at the top. @param {any} p @param {number} r @param {number} h @param {any} color @param {number} x @param {number} y @param {number} z @param {Turn} [o] */
  const taper = (p, r, h, color, x, y, z, o) => part("taper", { m: matrix(p, x, y, z, o, [r, h, r]), c: linear(color) });
  /** @param {any} p @param {number[]} r @param {any} color @param {number} x @param {number} y @param {number} z @param {Turn} [o] */
  const ball = (p, r, color, x, y, z, o) => part("ball", { m: matrix(p, x, y, z, o, r), c: linear(color) });
  /** A pipe or cable between two points. @param {number[]} a @param {number[]} b @param {number} r @param {any} color */
  function rod(a, b, r, color) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    part("can", { m: new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), q, new THREE.Vector3(r, len, r)), c: linear(color) });
  }

  /** @param {any} color @param {Electric} e @param {Element["write"]} write @returns {Element} */
  function wire(color, e, write) {
    const el = { base: linear(color), power: e.power ?? "always", i: e.i ?? 0, off: e.off ?? 0.05, k: e.k ?? 1, was: -1, write };
    electric.push(el);
    return el;
  }
  /** A solid that shines by itself: a bulb, a neon tube. @param {"box" | "ball"} form @param {any} p @param {number[]} s @param {any} color @param {number} x @param {number} y @param {number} z @param {Electric & Turn} [e] */
  const shine = (form, p, s, color, x, y, z, e = {}) => part(`${form}!`, { m: matrix(p, x, y, z, e, s), c: [0, 0, 0], el: wire(color, e, () => {}) });

  /** @type {{ pos: number[], nrm: number[], uv: number[], col: number[], idx: number[] }} */ const walls = { pos: [], nrm: [], uv: [], col: [], idx: [] };
  /** A brick block: bricks of one size on every side. @param {any} p @param {number} w @param {number} h @param {number} d @param {any} tint @param {number} x @param {number} y @param {number} z @param {Turn} [o] */
  function brick(p, w, h, d, tint, x, y, z, o) {
    const g = new THREE.BoxGeometry(w, h, d), m = matrix(p, x, y, z, o), n = walls.pos.length / 3, c = linear(tint);
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, v = new THREE.Vector3(), r = new THREE.Matrix3().getNormalMatrix(m);
    for (let i = 0; i < P.count; i++) {
      const across = Math.abs(N.getX(i)) > 0.5 ? d : w, up = Math.abs(N.getY(i)) > 0.5 ? d : h;
      walls.uv.push((U.getX(i) * across + x) / BRICK_M, (U.getY(i) * up + y - h / 2) / BRICK_M);
      v.fromBufferAttribute(P, i).applyMatrix4(m); walls.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(N, i).applyMatrix3(r).normalize(); walls.nrm.push(v.x, v.y, v.z);
      walls.col.push(...c);
    }
    for (const i of g.index.array) walls.idx.push(n + i);
    g.dispose();
  }
  const brickPicture = () => picture(512, 512, (g, w, h) => {
    g.fillStyle = "#4a4350"; g.fillRect(0, 0, w, h);
    const bw = 64, bh = 32;
    for (let y = 0, r = 0; y < h; y += bh, r++) for (let i = 0; i < 8; i++) {
      const k = 150 + rnd() * 75 + (rnd() < 0.07 ? 30 : 0) - (rnd() < 0.06 ? 60 : 0), x = i * bw + (r % 2 ? bw / 2 : 0);
      g.fillStyle = `rgb(${k | 0},${(k * 0.97) | 0},${k | 0})`;
      for (const at of [x, x - w]) g.fillRect(at + 2, y + 2, bw - 4, bh - 4); // the last brick of a shifted row goes on at the left edge
    }
  });

  /** @param {any} geometry @param {any} material @param {{ mirror?: boolean, order?: number }} [o] */
  function mesh(geometry, material, o = {}) {
    const x = new THREE.Mesh(keep(geometry), keep(material));
    if (o.mirror) x.layers.enable(MIRROR);
    if (o.order) x.renderOrder = o.order;
    scene.add(x);
    return x;
  }
  const solid = (/** @type {any} */ o = {}) => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, ...o });
  /** A flat colour that no light, ink dot or shadow touches. @param {any} [o] */
  function flat(o = {}) { const m = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, ...o }); m.userData.look = { glow: true }; return m; }

  // ---------- flat lit things ----------
  /** @typedef {{ w: number, h: number, x: number, y: number, z: number, uv?: number[] } & Turn} Rect */
  /**
   * Flat rectangles with one picture and a brightness each, in one draw. `add`: light on top of what is behind; `see`: the picture's own holes stay open.
   * @param {number} count @param {{ map: any, add?: boolean, see?: boolean, order?: number, mirror?: boolean, look?: any }} o
   */
  function sheet(count, o) {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(count * 12), nrm = new Float32Array(count * 12), uv = new Float32Array(count * 8), col = new Float32Array(count * 16).fill(1);
    const attr = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nrm, 3), uv: new THREE.BufferAttribute(uv, 2), color: new THREE.BufferAttribute(col, 4) };
    for (const [k, a] of Object.entries(attr)) g.setAttribute(k, a);
    g.setIndex(Array.from({ length: count }, (_, i) => [0, 2, 1, 1, 2, 3].map((n) => i * 4 + n)).flat());
    const m = flat({ map: o.map, vertexColors: true, transparent: !!(o.add || o.see), depthWrite: !(o.add || o.see), blending: o.add ? THREE.AdditiveBlending : THREE.NormalBlending });
    if (o.look) m.userData.look = o.look;
    const x = mesh(g, m, o);
    x.frustumCulled = false;
    const api = {
      mesh: x,
      /** Put rectangle `i` somewhere (no size: gone). @param {number} i @param {any} p @param {Rect} [r] @returns {any[]} its corners in the world */
      set(i, p, r) {
        const f = r ? matrix(p, r.x, r.y, r.z, r) : null, [u0, v0, u1, v1] = r?.uv ?? [0, 0, 1, 1], out = [];
        const n = f ? new THREE.Vector3(0, 0, 1).transformDirection(f) : new THREE.Vector3();
        for (let c = 0; c < 4; c++) {
          const v = new THREE.Vector3(((c % 2) - 0.5) * (r?.w ?? 0), (0.5 - (c >> 1)) * (r?.h ?? 0), 0);
          if (f) v.applyMatrix4(f);
          pos.set([v.x, v.y, v.z], (i * 4 + c) * 3); nrm.set([n.x, n.y, n.z], (i * 4 + c) * 3);
          uv.set([c % 2 ? u1 : u0, c >> 1 ? v0 : v1], (i * 4 + c) * 2);
          out.push(v);
        }
        attr.position.needsUpdate = attr.normal.needsUpdate = attr.uv.needsUpdate = true;
        return out;
      },
      /** @param {number} i @param {number} r @param {number} gr @param {number} b @param {number} [a] */
      paint(i, r, gr, b, a = 1) { for (let c = 0; c < 4; c++) col.set([r, gr, b, a], (i * 4 + c) * 4); attr.color.needsUpdate = true; },
      /** Wire rectangle `i`. @param {number} i @param {any} color @param {Electric} e */
      wire: (i, color, e) => wire(color, e, (r, gr, b) => api.paint(i, r, gr, b)),
      /** A new picture; the old one is freed. @param {any} t */
      picture(t) { const old = m.map; m.map = t; if (old !== t) drop(old); },
    };
    return api;
  }

  /** The soft round glow of a lamp, for sheets that add light. */
  const glowPicture = () => picture(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 2, 64, 64, 63);
    for (const [at, a] of [[0, 0.8], [0.3, 0.36], [0.65, 0.1], [1, 0]]) r.addColorStop(at, `rgba(255,255,255,${a})`);
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  });

  /** @type {{ light: any, el: Element }[]} */ const lamps = [];
  /** A real light with its power. @param {any} l @param {number[]} at @param {Electric} e @param {number[]} [to] */
  function light(l, at, e, to) {
    l.position.set(...at);
    l.layers.enable(MIRROR); // the puddle's picture must have the same lights: their number is part of every shader
    scene.add(l);
    if (to) { l.target.position.set(...to); scene.add(l.target); }
    const full = l.intensity;
    lamps.push({ light: l, el: wire(0xffffff, { off: 0, ...e }, (r) => { l.intensity = full * r; }) });
    return l;
  }

  /** Make the meshes. Call once, when everything solid has been put down. */
  function build() {
    for (const [key, list] of parts) {
      const glows = key.endsWith("!"), form = /** @type {keyof typeof FORMS} */ (key.replace("!", ""));
      const x = new THREE.InstancedMesh(keep(FORMS[form]()), keep(glows ? flat() : solid()), list.length), c = new THREE.Color();
      x.name = key; x.frustumCulled = false; x.layers.enable(MIRROR);
      keep(x);
      list.forEach((q, i) => {
        x.setMatrixAt(i, q.m); x.setColorAt(i, c.setRGB(q.c[0], q.c[1], q.c[2]));
        if (q.el) q.el.write = (r, g, b) => { x.instanceColor.setXYZ(i, r, g, b); x.instanceColor.needsUpdate = true; };
      });
      scene.add(x);
    }
    parts.clear();
    const g = new THREE.BufferGeometry();
    for (const [k, a, n] of /** @type {[string, number[], number][]} */ ([["position", walls.pos, 3], ["normal", walls.nrm, 3], ["uv", walls.uv, 2], ["color", walls.col, 3]])) g.setAttribute(k, new THREE.Float32BufferAttribute(a, n));
    g.setIndex(walls.idx);
    const map = brickPicture();
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    mesh(g, solid({ map, vertexColors: true }), { mirror: true }).name = "brick";
  }

  /** Every light at one moment. @param {Moment} now */
  function shineAll(now) {
    for (const e of electric) {
      const kind = e.power === "chase" ? "lamp" : e.power;
      let p = 1;
      if (kind !== "always") p = now.on ? brightness(kind, e.i, now.t, now.since, now.reduced) : now.reduced ? 0 : Math.max(0, 1 - now.since * 5);
      if (e.power === "chase") p *= chase(e.i, now.t, now.reduced);
      const b = e.k * (e.off + (1 - e.off) * p);
      if (Math.abs(b - e.was) < 1e-4) continue;
      e.was = b;
      e.write(e.base[0] * b, e.base[1] * b, e.base[2] * b);
    }
  }

  return { THREE, scene, rnd, keep, drop, picture, place, matrix, box, can, taper, ball, rod, shine, brick, mesh, solid, flat, sheet, glowPicture, light, wire, build, shineAll,
    dispose() { for (const x of own) x.dispose(); own.clear(); electric.length = 0; scene.clear(); } };
}
/** @typedef {ReturnType<typeof createKit>} Kit */
/** @typedef {ReturnType<Kit["sheet"]>} Sheet */
