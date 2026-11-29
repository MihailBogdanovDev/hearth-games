// @ts-check
// Add to Home Screen decisions for the phone controller (docs/11 Addendum A). Pure, so node tests
// can import it; the page wires the DOM around it.

/** @typedef {"none" | "prompt" | "ios" | "manual"} InstallMode */

const DAY_MS = 24 * 3600e3;

/** iPhone/iPad Safari never fires beforeinstallprompt; iPadOS reports itself as a touch Mac.
 * @param {{ userAgent?: string, platform?: string, maxTouchPoints?: number }} nav */
export function isIOS(nav) {
  if (/iPhone|iPad|iPod/.test(nav.userAgent || "")) return true;
  return nav.platform === "MacIntel" && (nav.maxTouchPoints || 0) > 1;
}

/** Which install path this phone gets. Only a secure origin ever yields hasPrompt, so `secure` needs no check here.
 * @param {{ standalone: boolean, inApp: boolean, ios: boolean, secure: boolean, hasPrompt: boolean }} s
 * @returns {InstallMode} */
export function installMode({ standalone, inApp, ios, hasPrompt }) {
  if (standalone || inApp) return "none";
  if (hasPrompt) return "prompt";
  if (ios) return "ios";
  return "manual";
}

/** Show the automatic banner unless the player dismissed it in the last 24 h.
 * @param {{ mode: InstallMode, lastDismissedAt: number | null | undefined, now: number }} s */
export function shouldNag({ mode, lastDismissedAt, now }) {
  if (mode === "none") return false;
  return !(typeof lastDismissedAt === "number" && lastDismissedAt > 0 && now - lastDismissedAt < DAY_MS);
}
