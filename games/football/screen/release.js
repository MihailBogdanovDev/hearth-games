// @ts-check
// Memory between matches. three.js frees a texture or geometry when it hears its "dispose" event, so every renderer that drew one stays registered on it until then.
// For an object that lives as long as the page, that keeps the finished match's renderer, scene and buffers (13-19 MB) for ever. So whatever is shared between
// matches must be disposed at the end of each: the object stays usable, and the next renderer uploads it again.

import { THREE } from "./three.js";

/** three.js (r186) has two such objects of its own, and `renderer.dispose()` leaves it registered on both: the geometry every Sprite shares, and the lookup texture
 * (`DFG_LUT`) every standard material samples. The texture is not exported: it is found through a standard material that `renderer` has drawn under `roots`.
 * Call before the scenes are emptied and before `renderer.dispose()`. @param {any} renderer @param {any[]} roots scenes to look through */
export function releaseShared(renderer, roots) {
  /** @type {Set<any>} */ const shared = new Set([new THREE.Sprite().geometry]);
  for (const root of roots) root.traverse?.((/** @type {any} */ o) => {
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) shared.add(m && renderer.properties?.get(m)?.uniforms?.dfgLUT?.value);
  });
  for (const x of shared) x?.dispose?.();
}
