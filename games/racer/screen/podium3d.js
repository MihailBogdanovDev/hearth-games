// @ts-check
// The podium scene (docs/29 §7): the top three karts with their crew on three steps, a camera that arcs in front of them,
// confetti, and a caption. The plan, the camera and the caption are pure; createStage builds the steps (one shared geometry
// per step, canvas-textured numbers when a canvas exists). The stage stands at the scene origin and the renderer hides the
// track while it is shown, so nothing else is in frame.

import { THREE } from "./three.js";

/** Step heights (m) for 1st, 2nd, 3rd; x offsets (m) from the centre. */
export const STEP_H = [1.6, 1.1, 0.7];
export const STEP_X = [0, -5.8, 5.8];
export const STEP_W = 5, STEP_D = 6;
export const KART_SCALE = 1.6; // karts and drivers are drawn this much larger on the steps so they read from the podium camera
const CAM_R = 15, CAM_H = 3.6, CAM_SWING = 0.7, LOOK_Y = 2.5;

/** @typedef {{ id: string, place: number, x: number, h: number }} Slot */
/** @typedef {{ place: number, name: string, color: string, driver: string, wins: number, time: number | null }} CaptionLine */

/** The top three finishers as podium slots: 1st centre and highest, 2nd left, 3rd right.
 * @param {{ id: string, pos?: number }[]} results @returns {Slot[]} */
export function podiumPlan(results) {
  if (!Array.isArray(results)) return [];
  const top = results.filter((r) => r && Number.isFinite(r.pos) && /** @type {number} */ (r.pos) >= 1 && /** @type {number} */ (r.pos) <= 3)
    .sort((a, b) => /** @type {number} */ (a.pos) - /** @type {number} */ (b.pos)).slice(0, 3);
  return top.map((r) => { const i = /** @type {number} */ (r.pos) - 1; return { id: r.id, place: i + 1, x: STEP_X[i], h: STEP_H[i] }; });
}

/** A slow arc in front of the podium (never round the back). @param {number} t seconds @returns {import('./cam3d.js').Shot} */
export function podiumShot(t) {
  const a = Math.sin(t * 0.35) * CAM_SWING;
  return { pos: { x: Math.sin(a) * CAM_R, y: CAM_H + Math.sin(t * 0.5) * 0.5, z: Math.cos(a) * CAM_R + 3 }, tgt: { x: 0, y: LOOK_Y, z: 0 }, fov: 42 };
}

/** @param {any} s state with results[] and tally @returns {CaptionLine[]} */
export function podiumCaption(s) {
  const tally = s?.tally || {};
  return podiumPlan(Array.isArray(s?.results) ? s.results : []).map((slot) => {
    const r = s.results.find((/** @type {any} */ x) => x.id === slot.id);
    return { place: slot.place, name: String(r.name ?? ""), color: String(r.color || "#fff"), driver: String(r.driver || "").toUpperCase(), wins: Number(tally[slot.id]) || 0, time: Number.isFinite(r.time) ? r.time : null };
  });
}

/** @param {string} text @param {string} bg @param {string} fg */
function numberTexture(text, bg, fg) {
  try {
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = bg; g.fillRect(0, 0, 128, 128);
    g.fillStyle = fg; g.font = "800 92px ui-sans-serif, system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, 64, 70);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  } catch { return null; }
}

/** The stage: a disc, three steps, a neon ring. Added hidden; the renderer shows it in the podium phase.
 * @param {any} scene @param {boolean} night */
export function createStage(scene, night) {
  const group = new THREE.Group();
  group.visible = false;
  const owned = /** @type {any[]} */ ([]);
  const own = (/** @type {any} */ o) => { owned.push(o); return o; };
  const floor = new THREE.Mesh(own(new THREE.CylinderGeometry(15, 15.6, 0.4, 48)), own(new THREE.MeshStandardMaterial({ color: night ? 0x141c3c : 0xdad2c0, roughness: 0.6, metalness: 0.2 })));
  floor.position.y = -0.2;
  const ring = new THREE.Mesh(own(new THREE.TorusGeometry(15.2, 0.12, 8, 64)), own(new THREE.MeshBasicMaterial({ color: night ? 0x46e3e8 : 0xffb43b })));
  ring.rotation.x = Math.PI / 2;
  group.add(floor, ring);
  // a key light from the front-right and a cool rim light from behind-left (the group is hidden outside the podium phase, so these are too)
  const key = new THREE.DirectionalLight(night ? 0xfff0dc : 0xfff2d6, night ? 4.2 : 3.2), rim = new THREE.DirectionalLight(night ? 0x7fb4ff : 0xffe0b0, night ? 3.4 : 1.6);
  key.position.set(7, 11, 14); rim.position.set(-6, 7, -12);
  group.add(key, rim);
  const tones = [0xffd84a, 0xc9d2e6, 0xd08a4a], labels = ["1", "2", "3"], geo = own(new THREE.BoxGeometry(STEP_W, 1, STEP_D));
  STEP_H.forEach((h, i) => {
    const tex = numberTexture(labels[i], "#10183a", "#" + tones[i].toString(16).padStart(6, "0"));
    const side = own(new THREE.MeshStandardMaterial({ color: tex ? 0xffffff : tones[i], map: tex, roughness: 0.5, metalness: 0.3, emissive: tones[i], emissiveIntensity: tex ? 0.05 : 0.25 }));
    const top = own(new THREE.MeshStandardMaterial({ color: tones[i], roughness: 0.4, metalness: 0.4, emissive: tones[i], emissiveIntensity: 0.18 }));
    const step = new THREE.Mesh(geo, [side, side, top, side, side, side]);
    step.scale.y = h; step.position.set(STEP_X[i], h / 2, 0);
    group.add(step);
  });
  scene.add(group);
  return {
    group,
    /** @param {boolean} on */
    show(on) { group.visible = on; },
    dispose() {
      scene.remove(group);
      for (const o of owned) { o.map?.dispose?.(); o.emissiveMap?.dispose?.(); o.dispose?.(); }
    },
  };
}
