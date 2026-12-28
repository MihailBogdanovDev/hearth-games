// @ts-check
// Renders the six phone pictures (docs/40 §5): platform/client/crew/<id>.webp, 512x640, see-through, waist up, in the Comic look. Needs Google Chrome and playwright-core:
//
//   npm i --no-save playwright-core
//   node platform/tools/alley/portraits.js [id ...]        CHROME=/path to another browser, PLAYWRIGHT=/path/to/playwright-core/index.mjs when it is not installed here
//
// A page from a server of our own draws a skin with the games' Comic module (loaded by URL, never imported: this is a build tool) at twice the size and scales it down. openStudio() is also handy for looking at a clip on a skin.
/* global document, window, OffscreenCanvas, createImageBitmap, FileReader */ // the page() part runs in the browser
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url)), OUT = join(ROOT, "platform/client/crew");
const W = 512, H = 640, MAX_BYTES = 60 * 1024, EDGE = 4;
const TYPES = /** @type {Record<string, string>} */ ({ ".js": "text/javascript", ".glb": "model/gltf-binary" });

/** @typedef {[number, number, number]} V3 */
/** What a shot shows. `pose`: joint -> degrees from the rest pose (axes as in wave.py), on top of the clip at `t`; `lean`: the same, added to what the clip does. `cam`: yaw (degrees, + looks at the
 * character's left side), pitch, and the frame: height of its middle and its size in metres.
 * @typedef {{ id: string, clip?: string, t?: number, pose?: Record<string, V3>, lean?: Record<string, V3>, cam: { yaw: number, pitch?: number, y: number, x?: number, size: number }, w?: number, h?: number, bg?: string, edge?: number }} Shot */

/** Fingers of one hand curled by `deg` a joint, the thumb by `thumb`. @param {"L" | "R"} side @param {number} deg @param {number} thumb @returns {Record<string, V3>} */
const curl = (side, deg, thumb) => Object.fromEntries([...["f_index", "f_middle", "f_ring", "f_pinky"].flatMap((f) => [1, 2, 3].map((i) => [`DEF-${f}.0${i}.${side}`, [deg * (i === 2 ? 1.2 : 1), 0, 0]])),
  ...[2, 3].map((i) => [`DEF-thumb.0${i}.${side}`, [thumb, 0, 0]])]);
/** @param {"L" | "R"} side @param {V3} up @param {V3} fore @param {V3} [hand] in that arm's own axes @returns {Record<string, V3>} */
const arm = (side, up, fore, hand = [0, 0, 0]) => ({ [`DEF-upper_arm.${side}`]: up, [`DEF-forearm.${side}`]: fore, [`DEF-hand.${side}`]: hand });

/** Each with a gesture of its own (docs/25 §1b, docs/36 §3), all cut at the belt with the eyes on one line. @type {Shot[]} */
export const PORTRAITS = [
  // fist to fist
  { id: "snaps", pose: { ...arm("R", [32, 0, 65], [113, 0, -14]), ...arm("L", [32, 0, -65], [113, 0, 14]), ...curl("R", 70, 30), ...curl("L", 70, 30) }, lean: { "DEF-head": [-3, -2, 6] }, cam: { yaw: -22, x: -0.01, y: 1.37, size: 1.16 } },
  // four fingers: that is the price
  { id: "dart", pose: { ...arm("R", [14, 80, -10], [86, 0, 0], [-12, 0, 0]), ...arm("L", [10, 20, -70], [95, 0, 0]), ...curl("R", 6, 0), ...curl("L", 45, 20) }, lean: { "DEF-head": [0, 0, 5] }, cam: { yaw: -16, x: -0.1, y: 1.15, size: 1.3 } },
  // the arm
  { id: "riot", pose: { ...arm("R", [10, 80, 26], [118, 0, 0]), ...curl("R", 75, 40) }, lean: { "DEF-head": [6, 0, 7] }, cam: { yaw: -20, x: -0.045, y: 1.46, size: 1.34 } },
  // who else?
  { id: "ringo", pose: { ...arm("R", [28, 30, 58], [100, 0, 0]), ...curl("R", 75, -10) }, lean: { "DEF-head": [-5, 0, -6] }, cam: { yaw: -22, x: -0.075, y: 1.48, size: 1.3 } },
  // a hand at the brim
  { id: "silk", pose: { ...arm("R", [8, 84, -16], [84, 0, 0], [0, 0, -6]), ...curl("R", 24, 10) }, lean: { "DEF-head": [5, 0, 7] }, cam: { yaw: -16, x: -0.05, y: 1.62, size: 1.32 } },
  // what time do you want it to be?
  { id: "christy", pose: { ...arm("L", [40, -60, -40], [112, 0, 0]), ...curl("L", 70, 40) }, lean: { "DEF-head": [-2, 0, 7] }, cam: { yaw: -14, x: 0.05, y: 1.47, size: 1.25 } },
];

/** Runs in the page: sets window.shoot(shot) up. */
async function page() {
  const at = (/** @type {string} */ f) => `/games/fight/screen/${f}.js`;
  const [{ THREE }, comicMod, crew, { createSprings }] = await Promise.all(["three", "comic", "crew-glsl", "spring"].map((f) => import(at(f))));
  const canvas = document.createElement("canvas");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping;
  const comic = comicMod.createComic({ renderer });
  // the look paints its ink on a backdrop; here the backdrop is the ink itself and what is neither skin nor line stays see-through
  const f = comic.post.fragmentShader, end = "oCol = vec4(col, 1.0);";
  if (f.split(end).length !== 2) throw new Error("portraits: comic.js writes its last colour another way now");
  comic.post.fragmentShader = f.replace(end, "float al = isSky ? line * thin : 1.0; oCol = vec4((isSky ? ink : col) * al, al);");
  Object.assign(comicMod.PALETTE, { backdrop: [0.0745, 0.0549, 0.1137], grade: 0.04 });
  comicMod.STYLE.inkPx = 2.1;
  const loader = new THREE.GLTFLoader(), art = "/platform/client/screen/alley/assets/";
  /** @type {any} */ let last = null;
  const clips = Object.fromEntries((await loader.loadAsync(`${art}anims.glb`)).animations.map((/** @type {any} */ c) => [c.name, c]));
  /** Draws a shot and keeps it in `last` for encode(). @param {Shot} s @returns {Promise<void>} */
  const shoot = async (s) => {
    const w = (s.w || 512) * 2, h = (s.h || 640) * 2;
    renderer.setPixelRatio(1); renderer.setSize(w, h, false);
    const scene = new THREE.Scene(), root = (await loader.loadAsync(`${art}crew/${s.id}_skin.glb`)).scene;
    scene.add(root); root.updateMatrixWorld(true);
    root.traverse((/** @type {any} */ o) => {
      o.frustumCulled = false;
      if (o.isSkinnedMesh) o.bind(o.skeleton, o.matrixWorld);   // dart's rig is scaled: bind to where the mesh really is
      if (o.name === "tail_kart") o.visible = false;
      if (o.isMesh) { if (crew.isCrewMaterial(o.material)) crew.crewMaterial(o.material); comic.patchMaterial(o.material, { clean: true }); }
    });
    const springs = createSprings(root, s.id, { tails: true, ground: 0 }), rest = new Map(), mixer = new THREE.AnimationMixer(root);
    root.traverse((/** @type {any} */ o) => { if (o.isBone) rest.set(o.name, o.quaternion.clone()); });
    const quat = (/** @type {V3} */ d) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...d.map((x) => x * Math.PI / 180), "ZYX"));   // Blender's XYZ: x first
    const bone = (/** @type {string} */ n) => root.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(n));
    mixer.clipAction(clips[s.clip || "Idle_Loop"]).play(); mixer.setTime(s.t || 0);
    for (const [n, d] of Object.entries(s.pose || {})) { const b = bone(n); b.quaternion.copy(rest.get(b.name)).multiply(quat(d)); }
    for (const [n, d] of Object.entries(s.lean || {})) bone(n).quaternion.multiply(quat(d));
    const head = bone("DEF-head"), held = head.quaternion.clone();   // Silk's springs turn the head: start each step from the pose
    for (let i = 0; i < 120; i++) { head.quaternion.copy(held); root.updateMatrixWorld(true); springs?.update?.(1 / 60); }
    root.updateMatrixWorld(true);
    // key light from the camera's left and above, a blue and a rose rim from behind, so dark clothes stand out on a dark phone
    const { yaw, pitch = 4, y, x = 0, size } = s.cam, dir = (/** @type {number} */ a, /** @type {number} */ e) => new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    const rad = Math.PI / 180, cam = new THREE.PerspectiveCamera(22, w / h, 0.5, 30), look = new THREE.Vector3(0, y, 0), a = yaw * rad;
    look.add(new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)).multiplyScalar(x));
    cam.position.copy(look).addScaledVector(dir(a, pitch * rad), size / 2 / Math.tan(11 * rad)); cam.lookAt(look);
    const lamp = (/** @type {number} */ c, /** @type {number} */ k, /** @type {number} */ az, /** @type {number} */ el) => { const l = new THREE.DirectionalLight(c, k); l.position.copy(dir(a + az * rad, el * rad)).multiplyScalar(5).add(look); l.target.position.copy(look); scene.add(l, l.target); };
    lamp(0xffe6b8, 12, -28, 34);
    scene.add(new THREE.HemisphereLight(0x8a96c8, 0x4a4060, 1.6));
    comic.begin(); comic.draw(scene, cam); comic.finish(w, h);
    if (renderer.getContext().getError()) throw new Error("WebGL error");
    const full = await createImageBitmap(canvas), c = new OffscreenCanvas(w / 2, h / 2), g = /** @type {any} */ (c.getContext("2d"));
    if (s.bg) { g.fillStyle = s.bg; g.fillRect(0, 0, w, h); }
    g.imageSmoothingQuality = "high";
    if (s.edge) { // a cream edge outside the ink, like a cut-out sticker: dark clothes and hair keep their shape on a dark phone
      const cut = new OffscreenCanvas(w / 2, h / 2), e = /** @type {any} */ (cut.getContext("2d"));
      e.imageSmoothingQuality = "high"; e.drawImage(full, 0, 0, w / 2, h / 2); e.globalCompositeOperation = "source-in"; e.fillStyle = "#fff2dc"; e.fillRect(0, 0, w, h);
      for (let i = 0; i < 24; i++) g.drawImage(cut, Math.cos(i * Math.PI / 12) * s.edge, Math.sin(i * Math.PI / 12) * s.edge);
    }
    g.drawImage(full, 0, 0, w / 2, h / 2);
    mixer.stopAllAction();
    last = c;
  };
  /** The last shot as a file, and how many pixel columns of that file are empty at its left and right side. @param {string} type @param {number} quality */
  const encode = async (type, quality) => {
    const blob = await last.convertToBlob({ type, quality }), pic = await createImageBitmap(blob), w = pic.width, h = pic.height;
    const g = /** @type {any} */ (new OffscreenCanvas(w, h).getContext("2d")); g.drawImage(pic, 0, 0);
    const px = g.getImageData(0, 0, w, h).data, empty = (/** @type {number} */ x) => { for (let y = 0; y < h; y++) if (px[(y * w + x) * 4 + 3]) return false; return true; };
    let left = 0, right = 0;
    while (left < w && empty(left)) left++;
    while (right < w && empty(w - 1 - right)) right++;
    const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.readAsDataURL(blob); });
    return { data, left, right };
  };
  Object.assign(window, { shoot, encode });
}

/** @typedef {{ file: Buffer, left: number, right: number }} Picture left, right: empty pixel columns at that side */
/** Chrome with the page open: shoot() draws, encode() gives the last shot as a file. @returns {Promise<{ shoot: (s: Shot) => Promise<void>, encode: (type?: string, quality?: number) => Promise<Picture>, close: () => Promise<void> }>} */
export async function openStudio() {
  const PLAYWRIGHT = "playwright-core"; // a name tsc does not follow: it is not a dependency
  const { chromium } = await import(process.env.PLAYWRIGHT || PLAYWRIGHT).catch(() => { throw new Error("portraits needs playwright-core: npm i --no-save playwright-core"); });
  const server = createServer((req, res) => {
    const p = resolve(join(ROOT, decodeURIComponent(new URL(req.url || "/", "http://x").pathname)));
    if (p === resolve(ROOT)) { res.setHeader("content-type", "text/html"); res.end('<!doctype html><link rel="icon" href="data:,">'); return; }
    try { if (!p.startsWith(resolve(ROOT) + sep)) throw new Error("outside"); const b = readFileSync(p); res.setHeader("content-type", TYPES[extname(p)] || "application/octet-stream"); res.end(b); } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(undefined)));
  const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }), args: process.platform === "darwin" ? ["--use-angle=metal"] : [] });
  const close = async () => { await browser.close(); server.close(); };
  try {
    const tab = await browser.newPage();
    tab.on("console", (/** @type {any} */ m) => { if (["error", "warning"].includes(m.type())) console.error(m.text().slice(0, 500)); });
    await tab.goto(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/`);
    await tab.evaluate(page);
    return {
      close,
      shoot: (s) => tab.evaluate((/** @type {any} */ x) => /** @type {any} */ (window).shoot(x), s),
      async encode(type = "image/png", quality = 1) {
        const { data, left, right } = await tab.evaluate((/** @type {any} */ x) => /** @type {any} */ (window).encode(...x), [type, quality]);
        return { file: Buffer.from(data, "base64"), left, right };
      },
    };
  } catch (e) { await close(); throw e; }
}

async function main() {
  const only = process.argv.slice(2), studio = await openStudio();
  mkdirSync(OUT, { recursive: true });
  try {
    for (const s of PORTRAITS) {
      if (only.length && !only.includes(s.id)) continue;
      await studio.shoot({ ...s, w: W, h: H, edge: EDGE });
      let q = 0.92, p = await studio.encode("image/webp", q);
      while (p.file.length > MAX_BYTES && q > 0.5) p = await studio.encode("image/webp", q -= 0.06);
      // node cannot decode a WebP, so the rule that nothing is cut off at the sides is kept here and not in a test
      if (!p.left || !p.right) throw new Error(`${s.id}: cut off at a side (empty columns left ${p.left}, right ${p.right}), not written; give it a larger size or another x`);
      writeFileSync(join(OUT, `${s.id}.webp`), p.file);
      console.log(`${s.id.padEnd(8)} ${(p.file.length / 1024).toFixed(0)} KB  quality ${q.toFixed(2)}  empty columns left ${p.left}, right ${p.right}`);
    }
  } finally { await studio.close(); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
