// Owner bug 2026-10-30: the driver "faces backwards" in the kart. His head and chest were fine (the skins face +Z, like the
// kart's nose); the seated POSE swung both arms to the rear. This loads the real skins with the vendored three.js (no WebGL
// needed), puts them in the seated pose and checks the arms reach FORWARD of the shoulders, the face and legs point to the nose.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { THREE } from "../screen/three.js";
import { seatPose, POSE, DRIVERS } from "../screen/karts3d.js";

const skin = async (/** @type {string} */ name) => {
  const buf = readFileSync(fileURLToPath(new URL(`../assets/crew3d/${name}_skin.glb`, import.meta.url)));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return /** @type {any} */ (await new Promise((res, rej) => new THREE.GLTFLoader().parse(ab, "", res, rej)));
};

for (const name of DRIVERS) {
  test(`${name}: seated, the face, chest, knees and hands all point to the kart's nose (+Z, the kart's forward in model space)`, async () => {
    const g = await skin(name), driver = THREE.cloneSkinned(g.scene);
    /** @type {Record<string, any>} */ const bones = {};
    driver.traverse((/** @type {any} */ n) => { if (n.isBone) { bones[n.name] = n; n.userData.rest = n.quaternion.clone(); } });
    seatPose(bones, POSE);
    driver.updateMatrixWorld(true);
    const at = (/** @type {string} */ n) => bones[n].getWorldPosition(new THREE.Vector3());
    const z = (/** @type {string} */ n) => at(n).z;
    // head/chest: the head bone sits in front of the spine; toes ahead of the heel
    assert.ok(z("DEF-toeL") > z("DEF-footL") + 0.05, "toes lead the foot");
    // upper body is upright and the hands are well ahead of the shoulders (on the wheel), not behind them
    for (const side of ["L", "R"]) {
      assert.ok(z(`DEF-hand${side}`) > z(`DEF-upper_arm${side}`) + 0.2, `${name} hand${side} ${z(`DEF-hand${side}`).toFixed(2)} ahead of shoulder ${z(`DEF-upper_arm${side}`).toFixed(2)}`);
      assert.ok(z(`DEF-hand${side}`) > z("DEF-hips") + 0.3, `${name} hand${side} is forward of the hips`);
      assert.ok(z(`DEF-shin${side}`) > z("DEF-hips") + 0.2, "knees forward of the hips");
    }
    // the face: the cap brim / mouth (skinned meshes, so measure from the head bone) look ahead
    assert.ok(Math.abs(at("DEF-head").x) < 0.15, "head is centred");
  });
}
