// @ts-check
// Pure helpers for the screen page's remote-watch bits (docs/35), so node can test them.

export const VERSION_NOTE = "The host is running a different version of Back Alley Arcade, so the picture may look wrong. Ask them to update.";

/** Banner copy when the host's build and this page's build are both known and differ, else null. @param {unknown} hostBuild @param {unknown} pageBuild @returns {string | null} */
export function versionNote(hostBuild, pageBuild) {
  const ok = (/** @type {unknown} */ v) => typeof v === "string" && v !== "";
  return ok(hostBuild) && ok(pageBuild) && hostBuild !== pageBuild ? VERSION_NOTE : null;
}

/** The "watch from anywhere" link the host screen copies: `<site>/watch?c=<code>`, or null. @param {{ status?: string, url?: string | null } | null | undefined} online @param {string} code @param {boolean} viewer @returns {string | null} */
export function watchLink(online, code, viewer) {
  if (viewer || !online || online.status !== "on" || !online.url) return null;
  return `${online.url}/watch?c=${code}`;
}
