// @ts-check
// Which page `/` is, by device. One rule for the website's Worker and the app's server (docs/38 §1, docs/40 §4).

/** Whether `/` is the big screen (a computer) rather than the join page (a phone, or the installed controller, whose
 * start URL is /?app=1). An iPad looks like a Mac; the start screen links to /join for it (docs/38 §1).
 * @param {URL} url @param {(name: string) => string | null | undefined} header a request header by name */
export function wantsHostPage(url, header) {
  if (url.searchParams.has("app")) return false;
  const hint = header("Sec-CH-UA-Mobile");
  if (hint === "?1" || hint === "?0") return hint === "?0";
  return !/Mobi|Android|iPhone|iPad|iPod/i.test(header("User-Agent") || "");
}
