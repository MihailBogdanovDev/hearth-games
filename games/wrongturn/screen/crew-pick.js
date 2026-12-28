// @ts-check
// The crew skins (docs/36; from the racer's crew-pick.js, without its v1 switch: this game ships only the v2 files). Pure, no DOM.

/** Load every character's skin. One that will not load is drawn as another that did, with one warning, so a lost file does
 * not take the 3D view down. @param {(path: string) => Promise<any>} get loads a path under assets/ @param {string[]} ids
 * @returns {Promise<Record<string, any>>} */
export async function loadSkins(get, ids) {
  const got = await Promise.allSettled(ids.map((id) => get(`crew3d_v2/${id}_skin.glb`)));
  const spare = got.find((r) => r.status === "fulfilled");
  if (!spare) throw /** @type {PromiseRejectedResult} */ (got[0]).reason;
  const missing = ids.filter((_, i) => got[i].status === "rejected");
  if (missing.length) console.warn(`wrongturn: no skin for ${missing.join(", ")}, drawing another character instead.`);
  return Object.fromEntries(ids.map((id, i) => { const r = got[i]; return [id, r.status === "fulfilled" ? r.value : spare.value]; }));
}
