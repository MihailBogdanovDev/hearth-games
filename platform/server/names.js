// @ts-check
// Name filter for every join (docs/22 §6, docs/03). A word blocklist over a normalised form of the name:
// leetspeak undone (0→o 1→i 3→e 4→a 5→s @→a $→s), non-letters dropped, repeats collapsed. Deliberately
// blunt: a rejected name just asks for another one. Memory only; no list is ever sent to a client.

const LEET = /** @type {Record<string, string>} */ ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "@": "a", "$": "s", "7": "t", "!": "i" });

// BLOCK is matched anywhere in the normalised name ("xx_fuck_yy"); WHOLE only as the whole name or a whole word
// (so Scunthorpe, grape, Pakistan, raccoon pass). Both sides are repeat-collapsed like the name.
const BLOCK = [
  "fuck", "shit", "bitch", "whore", "slut", "nigger", "nigga", "faggot", "retard", "spastic", "tranny",
  "cocksucker", "motherfucker", "bastard", "asshole", "dickhead", "pussy", "twat", "wank", "bollock",
  "rapist", "nazi", "hitler", "paedo", "molest", "porn", "cumshot", "blowjob", "handjob", "jizz", "dildo",
];
const WHOLE = [
  "ass", "cock", "dick", "cum", "tit", "tits", "fag", "nig", "sex", "anus", "penis", "vagina", "boob", "boobs",
  "cunt", "cunts", "rape", "pedo", "kike", "chink", "gook", "spic", "coon", "wetback", "beaner", "paki",
];

/** @param {string} s @returns {string} lowercase letters only, leetspeak undone */
function letters(s) {
  let out = "";
  for (const ch of String(s).normalize("NFKD").toLowerCase()) out += LEET[ch] ?? ch;
  return out.replace(/[^a-z]/g, "");
}
/** Runs of one letter collapsed to one: "fuuuck" -> "fuck". @param {string} s */
export const normalizeName = (s) => letters(s).replace(/(.)\1+/g, "$1");
// Short whole-word entries keep their double letters (a collapsed "boob" would be "Bob"), so for those a run
// is only capped at two: "asssss" -> "ass".
const cap2 = (/** @type {string} */ s) => letters(s).replace(/(.)\1{2,}/g, "$1$1");

const collapse = (/** @type {string} */ w) => w.replace(/(.)\1+/g, "$1");
const BLOCK_N = BLOCK.map(collapse);

/** Is this name one we refuse? @param {unknown} name */
export function badName(name) {
  const raw = String(name ?? "");
  if (BLOCK_N.some((w) => normalizeName(raw).includes(w))) return true;
  const words = raw.toLowerCase().split(/[^a-z0-9@$!]+/);
  return [raw, ...words].some((w) => WHOLE.includes(cap2(w)));
}
