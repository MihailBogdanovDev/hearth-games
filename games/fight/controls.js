// @ts-check
// Bonk Brawl phone pad (docs/34 §3): stick = walk / dash / jump and picks the variant; face diamond PUNCH (south),
// HEAVY (east), SPECIAL (west), ULT (north); BLOCK (r1) is the only hold (BLOCK held + PUNCH = grab). `tip` says what to do now; `ult` is the meter %.

/** @type {import('../../shared/contract.js').ControlScheme} */
export const controls = {
  stick: true,
  layout: "gamepad",
  buttons: [
    { id: "punch", label: "PUNCH", mode: "tap", color: "#e8663a", slot: "south" },
    { id: "heavy", label: "HEAVY", mode: "tap", color: "#c0504d", slot: "east" },
    { id: "special", label: "SPECIAL", mode: "tap", color: "#6aa6c4", slot: "west" },
    { id: "ult", label: "ULT", mode: "tap", color: "#b06ab3", slot: "north" },
    { id: "block", label: "BLOCK", mode: "hold", color: "#c9a227", slot: "r1" },
  ],
  readout: ["tip", "ult"],
};
