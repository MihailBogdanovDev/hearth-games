// @ts-check
// What the big-screen page checks before it acts on the host's messages (on /watch the host is a stranger). Pure, so node can test it.

/** A turn counter for slow loads: `const current = turn()` … after an await, `current()` is false if anyone took a turn since. */
export function latest() {
  let n = 0;
  return () => { const mine = ++n; return () => mine === n; };
}

/** Whether a game id may go into an import() path: a plain name that the shelf lists.
 * @param {unknown} id @param {{ id?: unknown }[] | null} games null before the first ROOM: GAME_START can beat it, and the name alone decides */
export const onShelf = (id, games) => typeof id === "string" && /^[a-z0-9_-]+$/.test(id) && (!games || games.some((g) => g.id === id));

/** The only kind of picture source the host may name (the QR codes). @param {unknown} src */
export const isDataImage = (src) => typeof src === "string" && src.startsWith("data:image/");
