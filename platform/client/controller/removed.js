// @ts-check
// The big screen took this phone out (docs/40): after REMOVE one button joins again, after BLOCK there is none.
// The page closes the line itself, so nothing comes back without that press.

export const REMOVED_TEXT = "You were taken out of the room.";
export const BLOCKED_TEXT = "You can't come back to this room.";
export const UNREACHED_TEXT = "Can't reach the room. Try again.";
export const AGAIN_MS = 10000;
const AGAIN = "Join again";

/**
 * @template {{ joined: { code: string } }} T what it takes to join again
 * @param {{ screen: any, text: any, again: any, socket: { close: () => void, rejoin: () => void },
 *   leave: () => T | null, back: (was: T) => void }} o leave: take the page out of the room and give what it joined with
 */
export function createRemoval({ screen, text, again, socket, leave, back }) {
  let was = /** @type {T | null} */ (null);
  let wait = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
  const ready = (/** @type {string} */ say) => { clearTimeout(wait); again.disabled = false; again.textContent = AGAIN; text.textContent = say; };
  again.onclick = () => {
    if (!was || again.disabled) return;
    again.disabled = true; again.textContent = "Joining…";
    wait = setTimeout(() => ready(UNREACHED_TEXT), AGAIN_MS);
    back(was);
    socket.rejoin();
  };
  return {
    get out() { return !screen.hidden; },
    /** @param {boolean} blocked @param {unknown} [code] the room's code as it is now */
    show(blocked, code) {
      was = leave() ?? was;
      if (was && typeof code === "string" && /^[A-Z0-9]{4,6}$/.test(code)) was = { ...was, joined: { ...was.joined, code } };
      socket.close();
      ready(blocked ? BLOCKED_TEXT : REMOVED_TEXT);
      again.hidden = blocked || !was;
      screen.hidden = false;
    },
    hide() { clearTimeout(wait); screen.hidden = true; },
  };
}
