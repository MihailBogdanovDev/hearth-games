// @ts-check
// A colour from the host goes into `background:` styles, where url(…) would call out to any address.

const COLOR = /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([\d\s.,%/]*\))$/i;

/** @param {unknown} c @returns {string} `c` if it is a plain colour, else "" */
export const safeColor = (c) => (typeof c === "string" && COLOR.test(c) ? c : "");
