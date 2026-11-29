// @ts-check
// Sofa Speedway v2 (docs/29 §6, controller-research §4.1): GAS is automatic in a race (the server accelerates a kart unless
// BRAKE is held). Pad: south DRIFT (the right thumb's rest; hold + steer to drift, tap in the air = trick), east ITEM (tap =
// throw, hold = drop behind), west BRAKE (hold = brake, then reverse; BRAKE + DRIFT at a crawl = manual reset), north CAM
// (chase <-> bumper). On the pick screen the stick cycles tracks (left/right) and your driver (up/down), DRIFT toggles
// READY, ITEM toggles items, CAM cycles the field size (4 / 6 / 8 karts). Button labels are static per game (platform
// P9), so "DRIFT" doubles as READY. Landscape pad; TILT steers in the iOS app.
// Co-Driver Rally (rally.js) reuses the same pad: BRAKE on the pick screen cycles the mode; in a rally race the DRIVER keeps
// stick / DRIFT / BRAKE, the CO-DRIVER's stick aims the turret, DRIFT fires, ITEM uses the item, and CAM (both, within 1 s) swaps seats.

/** @type {import('../../shared/contract.js').ControlScheme} */
export const controls = {
  stick: true,
  layout: "gamepad",
  tilt: true, // steer by tilting the phone in the iOS app (docs/20 §3)
  buttons: [
    { id: "drift", label: "DRIFT", mode: "hold", color: "#e8663a", slot: "south" },
    { id: "item", label: "ITEM", mode: "hold", color: "#6aa6c4", slot: "east" },
    { id: "brake", label: "BRAKE", mode: "hold", color: "#c0504d", slot: "west" },
    { id: "cam", label: "CAM", mode: "tap", color: "#c9a227", slot: "north" },
  ],
  readout: ["pos", "lap", "item", "mode"], // `mode`: "RACE", or the rally seat line (rally.js modeLine)
};
