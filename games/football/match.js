// @ts-check
// The match state machine for Couch Cup (docs/13 §Core loop, docs/24 §1): phases, clock, score,
// first to GOALS_TO_WIN or CLOCK seconds, sudden death ("golden") on a tie.
// A goal runs celebrate (3 s) → replay (7 s) → kickoff, or → fulltime when it ends the match; the clock
// is frozen in both. Pure — advanced only by step(dt); server.js reacts to the phase changes it returns.

/** @typedef {import('./teams.js').Team} Team */
/** @typedef {"pick" | "kickoff" | "play" | "celebrate" | "replay" | "golden" | "fulltime"} Phase */
/** @typedef {{ matchLen: number, pickLen: number, endLinger: number, goalsToWin?: number }} MatchOpts  seconds */

export const GOALS_TO_WIN = 5;   // first to 5 …
export const CLOCK = 240;        // … or 4:00; a tie then is sudden death
const KICKOFF_LEN = 1.5;
export const CELEBRATE_LEN = 3;  // team celebration (the SIUU window), clock frozen
export const REPLAY_LEN = 7;     // instant replay (broadcast angle, then the low angle), clock frozen

/** @param {MatchOpts} opts */
export function createMatch({ matchLen, pickLen, endLinger, goalsToWin = GOALS_TO_WIN }) {
  const m = {
    /** @type {Phase} */ phase: "pick",
    phaseLeft: pickLen,
    clock: matchLen,
    golden: false,
    /** the goal that was just scored ends the match (golden goal / first to N): celebrate → replay → fulltime */
    endsMatch: false,
    score: { red: 0, blue: 0 },
    /** @type {Team} */ kickoffTeam: "red",
    /** @type {{ team: Team, scorer: string } | null} */ lastGoal: null,
    /** @type {{ winner: Team | "draw", red: number, blue: number } | null} */ result: null,

    /** @param {number} dt @param {{ canStart: boolean, players: number }} at @returns {Phase | null} */
    step(dt, { canStart, players }) {
      if (!(dt > 0) || !Number.isFinite(dt)) return null;
      const before = m.phase;
      switch (m.phase) {
        case "pick":
          m.phaseLeft -= dt;
          if (canStart) to("kickoff");
          else if (m.phaseLeft <= 0) {
            if (players >= 2) to("kickoff");
            else m.phaseLeft = pickLen;
          }
          break;
        case "kickoff":
          m.phaseLeft -= dt;
          if (m.phaseLeft <= 0) to(m.golden ? "golden" : "play");
          break;
        case "play":
          m.clock = Math.max(0, m.clock - dt);
          if (m.clock <= 0) {
            if (m.score.red !== m.score.blue) to("fulltime");
            else { m.golden = true; to("kickoff"); }
          }
          break;
        case "celebrate":
          m.phaseLeft -= dt;
          if (m.phaseLeft <= 0) to("replay");
          break;
        case "replay":
          m.phaseLeft -= dt;
          if (m.phaseLeft <= 0) to(m.endsMatch ? "fulltime" : "kickoff");
          break;
        case "fulltime":
          m.phaseLeft -= dt;
          break;
      }
      return m.phase !== before ? m.phase : null;
    },

    /** Counts only in live play. @param {Team} team @param {string} scorer */
    goal(team, scorer) {
      if (m.phase !== "play" && m.phase !== "golden") return false;
      m.score[team]++;
      m.lastGoal = { team, scorer };
      m.kickoffTeam = team === "red" ? "blue" : "red";
      m.endsMatch = m.phase === "golden" || m.score[team] >= goalsToWin;
      to("celebrate");
      return true;
    },

    finish() { if (m.phase !== "fulltime") to("fulltime"); },
    isOver() { return m.phase === "fulltime" && m.phaseLeft <= 0; },
  };

  /** @param {Phase} phase */
  function to(phase) {
    m.phase = phase;
    m.phaseLeft = phase === "kickoff" ? KICKOFF_LEN : phase === "celebrate" ? CELEBRATE_LEN : phase === "replay" ? REPLAY_LEN : phase === "fulltime" ? endLinger : 0;
    if (phase === "fulltime") {
      m.endsMatch = false;
      const { red, blue } = m.score;
      m.result = { winner: red > blue ? "red" : blue > red ? "blue" : "draw", red, blue };
    }
  }

  return m;
}
