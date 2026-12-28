// @ts-check
// Wrong Turn (docs/41): landscape pad. Acceleration is automatic. South DRIFT (hold + steer), north BRAKE (hold), and the
// trapper's two choices, west TRAP ◀ and east TRAP ▶ (tap). No tilt for now (below).

/** @type {import('../../shared/contract.js').ControlScheme} */
export const controls = {
  stick: true,
  layout: "gamepad",
  // no `tilt`: the TILT button it adds lies over the phone's trap line, and its place belongs to the platform
  tilt: false,
  buttons: [
    { id: "drift", label: "DRIFT", mode: "hold", color: "#e8663a", slot: "south" },
    { id: "left", label: "TRAP ◀", mode: "tap", color: "#6aa6c4", slot: "west" },
    { id: "right", label: "TRAP ▶", mode: "tap", color: "#c9a227", slot: "east" },
    { id: "brake", label: "BRAKE", mode: "hold", color: "#c0504d", slot: "north" },
  ],
  readout: ["pos", "trap"],
};
