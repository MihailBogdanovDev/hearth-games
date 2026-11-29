// Test helper (not a test): a stub three.js for Node, which has no WebGL. Put it on globalThis.__FIGHT_THREE__ before importing screen/three.js.
// Everything accepts any call, read and write; scene-graph classes are real enough to count what would be drawn.

/** A value that accepts any property read, call, construction and assignment. */
export function stub() {
  /** @type {Record<string | symbol, any>} */ const store = {};
  return new Proxy(function () {}, {
    get(_t, k) {
      if (k === "then" || k === Symbol.iterator) return undefined;
      if (k === Symbol.toPrimitive) return () => 0;
      return (store[k] ??= stub());
    },
    set(_t, k, v) { store[k] = v; return true; },
    apply() { return stub(); },
    construct() { return stub(); },
  });
}

class Obj {
  constructor() { this.children = []; this.parent = null; this.visible = true; this.userData = {}; this.position = stub(); this.rotation = stub(); this.scale = stub(); this.quaternion = stub(); this.matrixWorld = stub(); this.matrix = stub(); }
  updateMatrix() {}
  add(...o) { for (const c of o) { c.parent = this; this.children.push(c); } return this; }
  remove(...o) { for (const c of o) { this.children = this.children.filter((x) => x !== c); c.parent = null; } return this; }
  traverse(f) { f(this); for (const c of this.children) c.traverse(f); }
  getObjectByName() { return null; }
  updateMatrixWorld() {}
}
class Mesh extends Obj { constructor(geometry, material) { super(); this.isMesh = true; this.geometry = geometry ?? stub(); this.material = material ?? stub(); } }
export const counts = { instDisposed: 0, instMade: 0, renderers: 0, disposed: 0 };
class InstancedMesh extends Mesh { constructor(g, m, count) { super(g, m); this.isInstancedMesh = true; this.count = count; this.instanceMatrix = stub(); counts.instMade++; } setMatrixAt() {} setColorAt() {} dispose() { counts.instDisposed++; } }
class Renderer { constructor() { counts.renderers++; return new Proxy(stub(), { get: (t, p) => (p === "dispose" ? () => { counts.disposed++; } : p === "getPixelRatio" ? () => 1 : t[p]) }); } }
class Sprite extends Obj { constructor(m) { super(); this.isSprite = true; this.material = m ?? stub(); } }
class Points extends Obj { constructor() { super(); this.isPoints = true; } }
class Light extends Obj { constructor(...args) { super(); this.isLight = true; this.args = args; this.target = new Obj(); } }
/** A material that remembers its options (tests read what the code asked for). */
class Mat { constructor(opts) { const s = stub(); s.opts = opts; return s; } }

const clip = (name) => ({ name, duration: 1, tracks: [], clone() { return clip(name); } });
/** A GLTFLoader whose files hold the clips `names` (every .glb answers with them; skins answer with a scene only). */
export function gltfLoader(names) {
  return class { loadAsync(url) { const skin = /_skin\.glb$/.test(String(url)); return Promise.resolve({ animations: skin ? [] : names.map(clip), scene: new Obj() }); } };
}

/** @param {{ clips?: string[], touched?: Set<string>, failLoad?: boolean, failRenderer?: boolean }} [log] */
export function makeThree(log = {}) {
  const cls = /** @type {Record<string, any>} */ ({ Scene: class extends Obj {}, Group: Obj, Object3D: Obj, Mesh, InstancedMesh, Sprite, Points, SpotLight: Light, PointLight: Light, HemisphereLight: Light, DirectionalLight: Light, AmbientLight: Light, GLTFLoader: log.failLoad ? class { loadAsync() { return Promise.reject(new Error("404")); } } : gltfLoader(log.clips ?? []), cloneSkinned: () => new Obj(), MeshStandardMaterial: Mat, WebGLRenderer: log.failRenderer ? class { constructor() { throw new Error("no WebGL"); } } : Renderer });
  return new Proxy({}, { get(_t, k) { if (typeof k === "string") log.touched?.add(k); if (typeof k === "string" && k in cls) return cls[k]; return stub(); } });
}

/** Everything one render would draw under `root` (visible meshes, instanced meshes, sprites, points): each is one draw call. @param {any} root */
export function countDraws(root) {
  let n = 0;
  const walk = (/** @type {any} */ o) => { if (o.visible === false) return; if (o.isMesh || o.isSprite || o.isPoints) n++; for (const c of o.children || []) walk(c); };
  walk(root);
  return n;
}

const ctx2d = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 10 }) : k === "createLinearGradient" || k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
/** A document whose canvases draw nowhere. */
export function installDom() {
  /** @type {any} */ (globalThis).document = { createElement: () => ({ style: {}, width: 0, height: 0, getContext: () => ctx2d, addEventListener() {}, parentNode: null, remove() {} }) };
  /** @type {any} */ (globalThis).devicePixelRatio = 1;
}
