// @ts-check
// Hilltop Fair (docs/31 §2) — day, a perimeter loop run clockwise round a fairground on a hill, written with layout.js
// (straights and arcs; the two free straights are solved so the loop closes). Lap ≈ 1,320 m, 9 m of climb.
// N: fairground straight. NE: Fairground Sweep. E: orchard esses, river jump. SE: Lakeside Carousel + kink. S: climb west to the
// windmill. SW: Windmill Hairpin + Mill Hook (inward). W: water-tower run north. NW: barn chicane, home sweeper.
// Banking is per arc (R +, L -): sweep 6, carousel 12, kink 5, hook 4, home sweeper 6; esses, hairpin and chicane flat.
import { turtle } from "../layout.js";

export const fair = turtle({
  id: "fair", name: "Hilltop Fair", time: "day", laps: 3, width: 14, dressing: "fair",
  segs: [
    { L: 120, mark: "start" },                                       // 0 fairground straight (east)
    { dir: "R", a: 90, r: 50, bank: 6, mark: "T1" },                 // 1 Fairground Sweep -> south
    { L: 55, mark: "row1" },                                         // 2
    { dir: "R", a: 45, r: 45, mark: "esses" },                       // 3 Orchard esses
    { dir: "L", a: 45, r: 45 },                                      // 4
    { L: 175, mark: "river" },                                       // 5 River run + jump (south)
    { dir: "R", a: 170, r: 34, bank: 12, mark: "carousel" },         // 6 Lakeside Carousel -> NNW
    { L: 25, mark: "cexit" },                                        // 7
    { dir: "L", a: 80, r: 70, bank: 5, mark: "kink" },               // 8 Lakeside kink -> west
    { L: 150, mark: "climb" },                                       // 9 Windmill climb (west, free)
    { dir: "R", a: 180, r: 24, mark: "hairpin" },                    // 10 Windmill Hairpin -> east
    { L: 30, mark: "hook0" },                                        // 11
    { dir: "L", a: 90, r: 40, bank: 4, mark: "hook" },               // 12 Mill Hook -> north
    { L: 150, mark: "tower" },                                       // 13 Water-tower run (north, free)
    { dir: "R", a: 50, r: 32, mark: "chicane" },                     // 14 Barn chicane
    { dir: "L", a: 50, r: 32 },                                      // 15
    { L: 30 },                                                       // 16
    { dir: "R", a: 90, r: 55, bank: 6, mark: "final" },              // 17 home sweeper -> east
    { L: 30, mark: "home" },                                         // 18
  ],
  free: [9, 13],
  z: [["start", 0], ["esses", 0], ["river", -0.5], ["carousel", -3], ["kink", -3], ["climb", -2.5], [1000, 6], [1080, 6], [1250, 1], ["home", 0]],
  w: [["start", 17], ["row1", 16], ["esses", 14], ["river", 15], ["carousel", 18], ["kink", 16], ["climb", 15], ["hairpin", 16], ["hook", 15], ["tower", 15], ["chicane", 14], ["final", 15], ["home", 17]],
  ramps: [{ s: "river", ds: 35, len: 16, lift: 0.35 }],
  boosts: [{ s: "climb", ds: 75, lateral: 0, len: 14 }, { s: "cexit", ds: 2, lateral: 4.5, len: 10 }],
  itemRows: [{ s: "row1", ds: 20, count: 5 }, { s: "climb", ds: 17, count: 5 }, { s: "tower", ds: 60, count: 5 }],
  aprons: [{ s: "hairpin", ds: -3, len: 80, side: "right", width: 7, ease: 12, factor: 0.9 }],
});
