// @ts-check
// Knockout bracket (docs/33 §2): single elimination, padded with bots to 2/4/8, seeded so humans meet humans first.
// Pure + plain JSON. Bot-vs-bot matches are resolved by a sim the caller passes (server.js: quickSim, the real bout sim, headless).
// Rounds: a bout is first to 2, the final first to 3 (round clock: server.js ROUND_LEN / TAG_ROUND_LEN).

/** @typedef {{ a: string | null, b: string | null, winner: string | null, bots: number }} Match */
/** @typedef {{ size: number, rounds: Match[][], cur: { r: number, m: number } | null, champion: string | null, entrants: { id: string, bot: boolean, members?: string[] }[] }} Bracket */

export const MAX_FIGHTERS = 8;

/** Rounds a bout is fought over: 3 for the final, else 2. @param {{ final: boolean }} m */
export const roundsFor = (m) => (m.final ? 3 : 2);

/**
 * @param {{ id: string, bot: boolean, members?: string[] }[]} entrants humans and any bots; padded with `bot<n>` bots to 2/4/8
 * @param {{ byes?: boolean }} _opts byes are not used (empty slots are bots)
 * @param {() => number} _rng reserved: seeding is deterministic (join order)
 * @returns {Bracket}
 */
export function createBracket(entrants, _opts, _rng) {
  const all = entrants.slice(0, MAX_FIGHTERS).map((e) => ({ id: e.id, bot: !!e.bot, ...(e.members ? { members: e.members } : {}) })); // Tag: an entrant is a team {id, members}
  const size = all.length <= 2 ? 2 : all.length <= 4 ? 4 : 8;
  let n = 0;
  const used = new Set(all.map((e) => e.id));
  while (all.length < size) { let id; do id = `bot${++n}`; while (used.has(id)); used.add(id); all.push({ id, bot: true }); }
  // humans first, then bots; consecutive pairs fight: H-H, H-H, ..., (odd human) H-bot, bot-bot ...
  const hum = all.filter((e) => !e.bot), bots = all.filter((e) => e.bot);
  const order = [];
  for (let i = 0; i < hum.length; i += 2) order.push(hum[i], hum[i + 1] ?? bots.shift());
  order.push(...bots);
  /** @type {Bracket} */
  const b = { size, rounds: [], cur: null, champion: null, entrants: all };
  const m0 = [];
  for (let i = 0; i < size; i += 2) m0.push({ a: order[i].id, b: order[i + 1].id, winner: null, bots: 0 });
  b.rounds.push(m0);
  for (let k = size / 4; k >= 1; k /= 2) b.rounds.push(Array.from({ length: k }, () => ({ a: null, b: null, winner: null, bots: 0 })));
  recount(b);
  return b;
}

/** @param {Bracket} b @param {string | null} id */
const isBot = (b, id) => !!id && !!b.entrants.find((e) => e.id === id)?.bot;
/** @param {Bracket} b */
function recount(b) { for (const r of b.rounds) for (const m of r) m.bots = (isBot(b, m.a) ? 1 : 0) + (isBot(b, m.b) ? 1 : 0); }

/** An entrant (a fighter whose phone left) is a bot from now on. @param {Bracket} b @param {string} id @param {boolean} [bot] */
export function setBot(b, id, bot = true) {
  const e = b.entrants.find((x) => x.id === id);
  if (e) { e.bot = bot; recount(b); }
}

/**
 * The next bout to fight, or null when the night is decided. Bot-vs-bot matches on the way are resolved by `sim`.
 * @param {Bracket} b @param {(a: string, b: string, final: boolean) => string} sim returns the winner's id
 * @returns {{ a: string, b: string, final: boolean, r: number, m: number } | null}
 */
export function nextBout(b, sim) {
  for (;;) {
    let r = -1, m = -1;
    outer: for (let i = 0; i < b.rounds.length; i++) for (let j = 0; j < b.rounds[i].length; j++) if (b.rounds[i][j].winner === null) { r = i; m = j; break outer; }
    if (r < 0) { b.cur = null; return null; }
    const mt = b.rounds[r][m];
    const a = /** @type {string} */ (mt.a), c = /** @type {string} */ (mt.b), final = r === b.rounds.length - 1;
    b.cur = { r, m };
    if (isBot(b, a) && isBot(b, c)) { report(b, sim(a, c, final)); continue; }
    return { a, b: c, final, r, m };
  }
}

/** Record the current match's winner and advance them. @param {Bracket} b @param {string} winnerId */
export function report(b, winnerId) {
  if (!b.cur) throw new Error("no current match");
  const { r, m } = b.cur, mt = b.rounds[r][m];
  if (winnerId !== mt.a && winnerId !== mt.b) throw new Error("winner is not in the current match");
  mt.winner = winnerId;
  if (r + 1 < b.rounds.length) { const nx = b.rounds[r + 1][m >> 1]; if (m % 2 === 0) nx.a = winnerId; else nx.b = winnerId; } else b.champion = winnerId;
  recount(b);
  b.cur = null;
}
