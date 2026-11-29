// @ts-check
// The phone control scheme. The controller shell builds the UI from this — you get a
// working controller for free. `stick` -> input {dx,dy}; each button -> action {id}.
// mode "hold" streams down/up; mode "tap" fires once. See docs/07 §"The controls contract".

/** @type {import('../../shared/contract.js').ControlScheme} */
export const controls = {
  stick: true,
  buttons: [
    { id: "ping", label: "Ping", mode: "tap", color: "#6aa6c4" },
  ],
  // panel: true, // docs/22 §3: private full-screen phone panel (getPanel in server.js) instead of the gamepad
  readout: [], // optional state fields (from state.players[me]) to show on the phone
};
