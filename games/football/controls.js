// @ts-check
// Couch Cup (street 3v3 in the cage): stick to run (and ←/→ to pick a team), SHOOT held to charge,
// PASS + TACKLE taps. During team pick any button toggles READY. Landscape pad, FIFA-style face
// buttons: south = PASS, east = SHOOT (hold), west = TACKLE, north = TRICK (tap), and SWITCH (hop to
// the teammate nearest the ball) sits on the L1 shoulder. See docs/24 §9, docs/07 §controls.

/** @type {import('../../shared/contract.js').ControlScheme} */
export const controls = {
  stick: true,
  layout: "gamepad",
  buttons: [
    { id: "shoot", label: "SHOOT", mode: "hold", color: "#e8663a", slot: "east" },
    { id: "pass", label: "PASS", mode: "hold", color: "#6aa6c4", slot: "south" },
    { id: "tackle", label: "TACKLE", mode: "tap", color: "#7fa25c", slot: "west" },
    { id: "trick", label: "TRICK", mode: "tap", color: "#b06fd0", slot: "north" },
    { id: "switch", label: "SWITCH", mode: "tap", color: "#c9a227", slot: "l1" },
  ],
  readout: ["team", "score", "clock", "siuu"],
};
