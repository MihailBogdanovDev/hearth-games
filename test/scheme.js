// @ts-check
// The controls-scheme rules every game's controls.js must meet (docs/07 §controls). Shared by
// conformance (every real game) and aimstick.test.js (synthetic schemes). Not a test file itself.
import { CONTROL_SLOTS, AIM_SLOTS } from "../shared/protocol.js";

/** @param {import('../shared/protocol.js').ControlScheme} c @returns {string[]} problems, empty when fine */
export function schemeProblems(c) {
  const out = [];
  const buttons = c.buttons || [];
  if (c.panel !== undefined && typeof c.panel !== "boolean") out.push("panel is boolean when present"); // docs/22 §3
  if (!(typeof c.stick === "boolean" || Array.isArray(c.buttons) || c.panel === true)) out.push("declares stick and/or buttons (or panel)");
  for (const b of buttons) {
    if (typeof b.id !== "string") out.push("button has an id");
    if (!["hold", "tap"].includes(b.mode || "tap")) out.push(`button ${b.id} mode is hold|tap`);
  }
  if (!(c.layout === undefined || c.layout === "gamepad")) out.push(`layout is "gamepad" or omitted`);
  const slots = buttons.map((b) => b.slot).filter((s) => s !== undefined);
  for (const s of slots) if (!CONTROL_SLOTS.includes(/** @type {any} */ (s))) out.push(`slot "${s}" is one of ${CONTROL_SLOTS.join("|")}`);
  if (new Set(slots).size !== slots.length) out.push("no two buttons share a slot");
  if (c.layout === "gamepad" && buttons.length > CONTROL_SLOTS.length) out.push("gamepad fits 6 buttons max");
  if (c.aimStick !== undefined) {
    if (typeof c.aimStick !== "boolean") out.push("aimStick is boolean when present");
    else if (c.aimStick) {
      if (c.layout !== "gamepad") out.push(`aimStick needs layout "gamepad"`);
      if (c.stick !== true) out.push("aimStick needs stick: true (the move stick)");
      for (const s of slots) if (!AIM_SLOTS.includes(/** @type {any} */ (s))) out.push(`slot "${s}": the aim stick leaves only ${AIM_SLOTS.join("|")}`);
      if (buttons.length > AIM_SLOTS.length) out.push("aim stick fits 2 buttons max");
    }
  }
  if (c.tilt !== undefined) { // docs/20 §3
    if (typeof c.tilt !== "boolean") out.push("tilt is boolean when present");
    else if (c.tilt) {
      if (c.layout !== "gamepad") out.push(`tilt needs layout "gamepad"`);
      if (c.stick !== true) out.push("tilt needs stick: true (it replaces the move stick's dx)");
    }
  }
  return out;
}
