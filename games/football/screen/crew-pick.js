// @ts-check
// The crew switch (docs/36): the v2 skins are the default; ?crew=v1 on the big screen shows the first ones. The same file in the racer, football and fight. Pure, no DOM.

/** Characters that have a v2 skin in assets/crew3d_v2/. */
export const CREW_V2 = ["snaps", "dart", "riot", "ringo", "silk", "christy"];

/** @param {string | null | undefined} search location.search @returns {"v1" | "v2"} */
export const crewWanted = (search) => (new URLSearchParams(search || "").get("crew") === "v1" ? "v1" : "v2");

/** @param {string} id @param {"v1" | "v2"} [want] @returns {string} the skin's path under assets/ */
export const skinPath = (id, want = "v1") => (want === "v2" && CREW_V2.includes(id) ? `crew3d_v2/${id}_skin.glb` : `crew3d/${id}_skin.glb`);

/** Load one skin; a v2 file that fails warns once and the v1 skin is loaded instead, so a lost file never fails the game.
 * @param {(path: string) => Promise<any>} get loads a path under assets/ @param {string} id @param {"v1" | "v2"} [want] @returns {Promise<any>} */
export function loadSkin(get, id, want = "v1") {
  const path = skinPath(id, want), v1 = skinPath(id);
  if (path === v1) return get(v1);
  return get(path).catch((/** @type {any} */ err) => { console.warn(`crew v2: ${path} failed to load, using ${v1}.`, err instanceof Error ? err.message : err); return get(v1); });
}
