// `/` is the big screen on a computer and the join page on a phone, on the website and in the app (docs/38 §1, docs/40 §4).
import test from "node:test";
import assert from "node:assert/strict";
import { get } from "node:http";
import { wantsHostPage } from "../shared/frontpage.js";
import { startServer } from "../platform/server/app.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36";

test("wantsHostPage: the client hint wins over the user agent, and ?app always means join", () => {
  const wants = (query, headers) => { const h = new Headers(headers); return wantsHostPage(new URL("https://h.test/" + query), (n) => h.get(n)); };
  assert.equal(wants("", {}), true);
  for (const ua of ["x Mobi x", "Android", "iPhone", "iPad", "iPod"]) assert.equal(wants("", { "user-agent": ua }), false, ua);
  assert.equal(wants("", { "user-agent": IPHONE, "sec-ch-ua-mobile": "?0" }), true);
  assert.equal(wants("", { "user-agent": MAC, "sec-ch-ua-mobile": "?1" }), false);
  assert.equal(wants("?app=1", { "user-agent": MAC, "sec-ch-ua-mobile": "?0" }), false);
});

test("the app's /: a phone goes to the join page, a computer gets the big screen, HEARTH_LAN_SCREEN=1 always does", async () => {
  const s = await startServer({ port: 0, log: () => {} });
  const was = process.env.HEARTH_LAN_SCREEN;
  delete process.env.HEARTH_LAN_SCREEN;
  /** @param {string} path @param {string} ua @returns {Promise<{ status?: number, to?: string, body: string }>} */
  const at = (path, ua) => new Promise((res, rej) => {
    get({ port: s.port, path, headers: { "user-agent": ua } }, (r) => {
      let body = "";
      r.on("data", (d) => { body += d; });
      r.on("end", () => res({ status: r.statusCode, to: r.headers.location, body }));
    }).on("error", rej);
  });
  try {
    assert.deepEqual([(await at("/", IPHONE)).status, (await at("/", IPHONE)).to], [302, "/controller/"]);
    assert.equal((await at("/?c=ABCD", IPHONE)).to, "/controller/?c=ABCD");
    assert.match((await at("/", MAC)).body, /id="roster"|id="picture"/);
    process.env.HEARTH_LAN_SCREEN = "1";
    assert.equal((await at("/", IPHONE)).status, 200);
  } finally {
    if (was === undefined) delete process.env.HEARTH_LAN_SCREEN; else process.env.HEARTH_LAN_SCREEN = was;
    await s.close();
  }
});
