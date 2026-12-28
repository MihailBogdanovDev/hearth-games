// @ts-check
// The back alley (docs/40, layout A): it ends at the arcade, seen from the front. QR pillar at the left, games board at the right, eight spots between.

import { createKit } from "./kit.js";
import { createSigns, BOARD, POSTER, WIFI, GAMES } from "./signs.js";
import { ON_SECONDS } from "./lights.js";
import * as P from "./props.js";

/** What the camera frames on the arcade's front, in metres: at least this wide and this high at every shape of screen. */
const WIDE = 14.4, BOTTOM = -2.2, HIGH = 8.5;
const EYE = 3.3, FAR = 13.6; // height of the camera and its distance from the front
/** Two staggered rows, the best places first; between them the door stays in sight. */
const SPOTS = [[-0.74, 3.65], [0.74, 3.65], [-2.2, 3.55], [2.2, 3.55], [-1.48, 2.2], [1.48, 2.2], [-2.94, 2.15], [2.94, 2.15]];
const SWAY = 0.32; // metres the camera drifts to each side
const SIDE_X = 4.33, SIDE_Z = 3.0;

/**
 * @param {any} THREE @param {{ viewer?: boolean }} [o]
 */
export function buildScene(THREE, o = {}) {
  const K = createKit(THREE), { scene } = K;
  scene.fog = new THREE.Fog(0x141033, 24, 70);
  const at = {
    name: K.place(null, 0, 4.63, 0.05), board: K.place(null, 0, 2.13 + BOARD.h / 2, 0.9),
    poster: K.place(null, -SIDE_X, 0.79 + POSTER.h / 2, SIDE_Z, 0, -0.012), wifi: K.place(null, -SIDE_X, 3.5 + WIFI.h / 2, SIDE_Z + 0.02, 0, 0.012), games: K.place(null, SIDE_X, 1.24 + GAMES.h / 2, SIDE_Z),
  };
  P.sky(K);
  const wet = P.wetGround(K);
  const door = P.front(K, at.board); P.pillar(K, -SIDE_X, SIDE_Z); P.gamesCase(K, at.games); P.clutter(K);
  const fanAt = P.houses(K);
  const lights = P.cables(K);
  const signs = createSigns(K, at, o);
  const glow = K.glowPicture(), cat = P.cat(K, 4.2, 1.05, 4.4), fan = P.fans(K, fanAt), steam = P.steam(K, 3.62, 0.5);

  // light in the air and on the ground
  const halos = /** @type {[number, any, import('./kit.js').Electric][]} */ ([
    [0xff2f86, { w: 9.5, h: 3.4, x: -0.6, y: 4.9, z: 0.03 }, { power: "sign", i: 0, k: 0.34 }], [0x19c8f0, { w: 7.5, h: 2.8, x: 1.4, y: 4.05, z: 0.04 }, { power: "sign", i: 1, k: 0.3 }],
    [0xff8a2e, { w: 11, h: 4.2, x: 0, y: 2.9, z: 0.12 }, { power: "sign", i: 9, k: 0.4 }], [0xff9a45, { w: 5, h: 4, x: 0, y: 1.1, z: 0.4 }, { power: "sign", i: 9, k: 0.22 }],
    [0xffd9a0, { w: 3.6, h: 3.4, x: -SIDE_X, y: 2.5, z: SIDE_Z + 0.01 }, { power: "lamp", i: 1, k: 0.4 }], [0xffb93f, { w: 4.4, h: 5.4, x: SIDE_X, y: 2.8, z: SIDE_Z - 0.4 }, { power: "sign", i: 9, k: 0.3 }],
    [0xffb060, { w: 8.5, h: 3.6, x: 0, y: 0.02, z: 2.9, rx: -Math.PI / 2 }, { power: "sign", i: 9, k: 0.34 }],
    [0xffc27a, { w: 3.4, h: 2.4, x: 0, y: 0.025, z: 1.3, rx: -Math.PI / 2 }, { off: 1, k: 0.6 }], [0xffd9a0, { w: 1.7, h: 0.8, x: 0, y: 2.03, z: 0.8 }, { off: 1, k: 0.55 }],
  ]);
  const air = K.sheet(halos.length, { map: glow, add: true, order: 2 });
  halos.forEach(([color, rect, e], i) => { air.set(i, null, rect); air.wire(i, color, { off: 0, ...e }); });

  const spot = (/** @type {any} */ c, /** @type {number} */ i, /** @type {number} */ angle) => new THREE.SpotLight(c, i, 40, angle, 0.5, 1.5);
  const point = (/** @type {any} */ c, /** @type {number} */ i, /** @type {number} */ r) => new THREE.PointLight(c, i, r, 1.5);
  const hemi = new THREE.HemisphereLight(0x8a96c8, 0x1c1a26, 0.9);
  hemi.layers.enable(1); scene.add(hemi);
  K.light(spot(0x9fb0ff, 190, 0.9), [-3.6, 8, 9], { off: 1 }, [0.5, 2, 0]); // the moon
  K.light(point(0xffc27a, 7, 3.4), [0, 1.8, 1.2], { off: 1 }); // the lamp over the door never goes out
  K.light(spot(0xffd7a0, 420, 0.42), [0, 7, 10], { power: "sign", i: 9 }, [0, 0.6, 2.2]);
  K.light(point(0xffb060, 13, 6), [0, 2.4, 2.0], { power: "sign", i: 9 });
  K.light(point(0xff4a94, 11, 7), [-3, 5.0, 1.7], { power: "sign", i: 0 });
  K.light(point(0x4bd8ff, 9, 7), [3, 4.6, 1.7], { power: "sign", i: 1 });
  K.build();

  const camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.5, 120);
  camera.position.set(0, EYE, FAR);
  /** The camera looks level and shifts its picture instead of tilting, so walls stay upright and the posters square. @param {number} w @param {number} h */
  function fit(w, h) {
    const high = Math.max(HIGH, (WIDE * h) / w), more = high - HIGH, middle = BOTTOM - more * 0.32 + high / 2; // a tall screen: a third more ground, two thirds more sky
    camera.fov = (2 * Math.atan(high / 2 / FAR) * 180) / Math.PI; camera.aspect = w / h;
    size = [w, h, h / high, ((EYE - middle) / high) * h];
    sway(0);
  }
  let size = [16, 9, 1, 0];
  /** Move the camera sideways while the posters stay where they are in the picture: a phone can read them, and their buttons fit. @param {number} x */
  function sway(x) {
    camera.position.x = x;
    camera.setViewOffset(size[0], size[1], (-x * FAR / (FAR - SIDE_Z)) * size[2], size[3], size[0], size[1]);
    camera.updateMatrixWorld();
  }
  fit(16, 9);

  return {
    scene, camera, fit, signs, wet, cat,
    /** What must not be cut off at the top: points in the world. */
    edges: { lights, roof: [-1, 1].map((s) => new THREE.Vector3((s * P.ROOF.w) / 2, P.ROOF.y, P.ROOF.z)) },
    kit: K, spots: SPOTS, entry: [[-3.4, 10.6], [3.4, 10.6]], door: [0, -0.5], // the entries: just outside the picture on the widest screen
    /** Where people pass on their way in or out, so that nobody walks past the QR or the games: in front of them one only sees the ground. */
    lanes: [[-1.35, 8], [1.35, 8]],
    /** What stands in the way of people: [x, z, radius]. */
    blocks: [[-4, 2.65, 0.66], [-4.7, 2.65, 0.66], [3.85, 2.9, 0.48], [4.7, 2.9, 0.5], [4.25, 4.4, 0.62], [5.2, 4.4, 0.62], [3.42, 4.72, 0.3], [3.3, 4.3, 0.24], [-3.36, 4.75, 0.22], [-4.02, 4.36, 0.3], [-4.72, 4.1, 0.45]],
    /** Open the door: 0 shut .. 1 open. */
    swing: door,
    /** The games on the board and where: corners in the world. */
    posters: () => signs.posters(),
    /** One moment of the alley. @param {import('./kit.js').Moment} now @param {number} dt */
    tick(now, dt) {
      const t = now.reduced ? 0 : now.t;
      const up = now.reduced ? 1 : Math.min(1, now.since / ON_SECONDS);
      hemi.intensity = 0.9 * (0.46 + 0.54 * (now.on ? up : 1 - up)); // the whole alley is a little brighter while the arcade is open
      K.shineAll(now); fan(t); cat.tick(t, dt, now.reduced); steam(t + 3);
      sway(now.reduced ? 0 : Math.sin(t * 0.21) * SWAY);
    },
    dispose() { signs.dispose(); K.dispose(); },
  };
}
/** @typedef {ReturnType<typeof buildScene>} Alley */
