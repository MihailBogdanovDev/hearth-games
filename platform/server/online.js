// @ts-check
// Runtime "Play online" state (docs/22 §1): off | starting | on | error, driven by the host's toggle.
// Going online starts a tunnel and re-codes the room to 6 characters (players keep their seats: identity
// is the token). Going offline stops the tunnel and keeps the code. A public URL fixed at boot
// (HEARTH_PUBLIC_URL, from `npm run share`) is "on" for the whole run and can't be toggled.

import { linkRoom } from "./registry-link.js";
import { startTunnel } from "./tunnel.js";

export const ONLINE_CODE_LENGTH = 6;

/**
 * @typedef {{ status: "off" | "starting" | "on" | "error", url: string | null, message: string }} OnlineState
 * @param {{ room: { recode: (n: number) => void }, startTunnel: (o: { onDied: (m: string) => void }) => Promise<{ url: string, stop: () => void }>,
 *   fixedUrl?: string | null, changed?: () => void }} o `changed` runs after every state change
 */
export function makeOnline({ room, startTunnel, fixedUrl = null, changed = () => {} }) {
  /** @type {OnlineState} */
  const state = fixedUrl ? { status: "on", url: fixedUrl, message: "" } : { status: "off", url: null, message: "" };
  /** @type {{ stop: () => void } | null} */ let tunnel = null;
  let gen = 0; // bumps on every request, so a slow start that was cancelled can't switch itself on later

  /** @param {Partial<OnlineState>} s */
  const set = (s) => { Object.assign(state, { url: null, message: "" }, s); changed(); };

  return {
    state,
    /** @param {boolean} on */
    async set(on) {
      if (fixedUrl) return;
      if (on) {
        if (state.status === "starting" || state.status === "on") return;
        const me = ++gen;
        set({ status: "starting" });
        try {
          const t = await startTunnel({
            onDied: (message) => { if (me === gen && tunnel) { tunnel = null; set({ status: "error", message }); } },
          });
          if (me !== gen) return t.stop(); // switched off while starting
          tunnel = t;
          room.recode(ONLINE_CODE_LENGTH);
          set({ status: "on", url: t.url });
        } catch (e) {
          if (me === gen) set({ status: "error", message: e instanceof Error ? e.message : String(e) });
        }
      } else {
        gen++;
        const t = tunnel; tunnel = null;
        if (t) t.stop();
        if (state.status !== "off") set({ status: "off" });
      }
    },
    /** Stop the tunnel (server exit). */
    stop() { gen++; const t = tunnel; tunnel = null; if (t) t.stop(); },
  };
}

/**
 * How "Play online" goes online (docs/28 §Room registry): through the room registry when one is configured
 * (the relay origin becomes the join origin, `https://<origin>/<CODE>`), else the Cloudflare quick tunnel.
 * Returns the `startTunnel`-shaped function makeOnline wants, plus which mode that is.
 * @param {{ registryUrl: string | null, port: () => number, hub: import("./hub.js").Hub,
 *   room: { code: string, setCode: (c: string) => void }, onCode?: (code: string) => void, log?: (...a: unknown[]) => void,
 *   linkFn?: typeof linkRoom, tunnelFn?: typeof startTunnel }} o
 */
export function makeStarter({ registryUrl, port, hub, room, onCode, log, linkFn = linkRoom, tunnelFn = startTunnel }) {
  /** @typedef {{ onDied: (m: string) => void }} StartOpts */
  if (!registryUrl) {
    return { mode: /** @type {"registry" | "tunnel"} */ ("tunnel"), start: (/** @type {StartOpts} */ { onDied }) => tunnelFn({ port: port(), onDied }) };
  }
  return {
    mode: /** @type {"registry" | "tunnel"} */ ("registry"),
    start: async (/** @type {StartOpts} */ { onDied }) => {
      const link = await linkFn({ url: registryUrl, hub, room, log, onCode, onDied });
      return { url: registryUrl, stop: link.stop };
    },
  };
}
