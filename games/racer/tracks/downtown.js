// @ts-check
// Downtown Neon (docs/29 §2) — night city blocks: a long start straight over a crossroads ramp, a tunnel
// on the climb up the east avenue, a high rooftop-level run along the north street, a jog through the
// side streets and a fast banked sweep home. Points are [x, y, z, bank°]; ground plane (x, y), z up.
// Banking is negative in these left-hand (counter-clockwise) corners: the inside (left) edge sits lower.

/** @type {import('../track.js').TrackDef} */
export const downtown = {
  id: "downtown", name: "Downtown Neon", time: "night", laps: 3, width: 12, dressing: "downtown",
  points: [
    [0, 0, 0], [110, 0, 0], [200, 0, 0.3], [250, 0, 0.5], [270, 0, 0.5], [280, 0, 0.5], [285.2, 0.7, 0.4, -8], [290.0, 2.7, 0.4, -8], [294.1, 5.9, 0.4, -8], [297.3, 10.0, 0.4, -8], [299.3, 14.8, 0.4, -8], [300.0, 20.0, 0], [300, 26, 0], [300, 44, -1],
    [300, 90, -3], [300, 150, -3], [298, 184, -1, -6], [282, 203, 2, -6], [258, 212, 3.5],
    [228, 201, 4, 4], [196, 215, 4, -4], [162, 211, 4], [132, 202, 3], [108, 170, 1], [100, 135, 0],
    [78, 112, -1], [35, 108, -1], [-28, 104, 0, -5], [-66, 82, 0, -7], [-82, 42, 0, -6], [-68, 10, 0, -3], [-36, -2, 0],
  ],
  ramps: [{ s: 90, len: 16, lift: 0.35 }],        // over the crossroads on the start straight
  boosts: [{ s: 335, lateral: 0, len: 14 }, { s: 800, lateral: 0, len: 14 }],
  itemRows: [{ s: 150 }, { s: 520 }, { s: 740 }],
  tunnels: [{ s: 345, len: 100 }],               // the east avenue dips underneath a plaza
};
