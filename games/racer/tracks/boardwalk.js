// @ts-check
// Sunset Boardwalk (docs/29 §2) — day, a beach circuit: a sweeping S along the beachfront, a right onto the
// pier (3 m up, a long narrow straight into the sea), a launch off the ramp at its end down to the sand,
// a hairpin round the sandbar and back along the pier's side over a small dune crest (+2 m), then a
// chicane through the market street and one long fast sweep home. Width 14 (wide enough for the hairpin).
// Points are [x, y, z, bank°]; ground plane (x, y), z up. Clockwise lap: right-hand corners bank positive
// (the inside, right edge sits lower), left-hand ones negative.

/** @type {import('../track.js').TrackDef} */
export const boardwalk = {
  id: "boardwalk", name: "Sunset Boardwalk", time: "day", laps: 3, width: 14, dressing: "boardwalk",
  points: [
    [100, 40, 0], [150, 40, 0], [196, 60, 0, -3], [246, 62, 0, 0], [292, 36, 0, 3], [338, 10, 0, 4],
    [378, -8, 0.4, 6], [396, -34, 1.2, 4], [400, -70, 2.6], [400, -110, 3], [400, -145, 3], [400, -165, 2.2], [400, -184, 0.9],
    [400, -200, 0],
    [399.1, -206.7, 0], [396.5, -213.0, 0, 9], [392.4, -218.4, 0, 9], [387.0, -222.5, 0, 9], [380.7, -225.1, 0, 9], [374.0, -226.0, 0, 9], [367.3, -225.1, 0, 9], [361.0, -222.5, 0, 9], [355.6, -218.4, 0, 9], [351.5, -213.0, 0, 9], [348.9, -206.7, 0], [348.0, -200.0, 0], [348, -186, 0.1],
    [348, -168, 0.5], [348, -140, 2], [348, -115, 1.2], [344, -96, 0, -4],
    [314, -74, 0, -4], [284, -80, 0], [254, -96, 0, 4], [216, -80, 0, -4], [180, -88, 0, 3], [140, -90, 0],
    [96, -86, 0, 4], [52, -78, 0, 6], [10, -60, 0, 6], [-8, -20, 0, 6], [8, 18, 0, 5], [52, 40, 0],
  ],
  ramps: [{ s: 432, len: 18, lift: 0.45 }],        // the pier-end launch, before the road drops to the sand
  boosts: [{ s: 395, lateral: 0, len: 14 }, { s: 600, lateral: 0, len: 14 }],
  itemRows: [{ s: 150 }, { s: 400 }, { s: 880 }],
  tunnels: [],
};
