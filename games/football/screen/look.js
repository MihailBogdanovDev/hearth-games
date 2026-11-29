// @ts-check
// Comic is the default look, `?look=plain` the way back (docs/30 §8): the one switch, kept apart from comic.js so reading the flag loads nothing.

/** Comic is the default look (docs/30 §8); `?look=plain` turns it off, and then nothing from comic.js loads and the game draws as it did before. Any other value, or none, is Comic. @param {string | null | undefined} search location.search */
export const comicWanted = (search) => new URLSearchParams(search || "").get("look") !== "plain";
