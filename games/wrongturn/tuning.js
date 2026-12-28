// @ts-check
// Wrong Turn's numbers (docs/41). Distances in m, times in s. Those marked * may be tuned by the fairness run.

export const ROAD_W = 14, HALF = 7;                  // road width; how far left or right of the middle a fork road starts
export const FORK_D = 395, FORK_LEN = 435;           // straight-line and driven length of a fork road
export const FIRST_LEN = 530;                        // start plus the first shared road
export const SHARED_LEN = 290;                       // the other shared roads
export const SPRINT_LEN = 350, RUNOFF = 60;          // sprint to the line; road after the line
export const FORKS = 5;

export const SIGN_AT = 260, LOCK_AT = 130, CLUE_AT = 60; // metres the leader is from the fork
export const TRAP_S = 100, DEBRIS_LEN = 8;           // where the trap lies in the road; length of its debris

export const CAUGHT = { pace: 0.4, t: 2.5 };         // * costs 2.0 s
export const CLIPPED = { pace: 0.6, t: 0.6 };        // * costs 0.5 s
export const TRAP_BOOST = 2;                         // * seconds of boost for the trapper
export const HOME_PACE = 1.055;                      // * saves 0.7 s on a fork road

export const COUNTDOWN = 3, DNF_AFTER = 20, RESULTS_LEN = 8;
export const RACE_MAX = 360;                         // a race nobody has finished ends here
