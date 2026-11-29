// @ts-check
// startServer() is the platform as a function (docs/28 §Components "Desktop shell"): free-port fallback, clean close, no shared state.
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { startServer } from "../platform/server/app.js";

const quiet = () => {};

/** @param {number} port @returns {Promise<net.Server>} */
const occupy = (port) => new Promise((res, rej) => {
  const s = net.createServer();
  s.once("error", rej);
  s.listen(port, () => res(s));
});
/** @param {net.Server} s */
const closeNet = (s) => new Promise((res) => s.close(() => res(undefined)));

test("a busy port falls back to a free one and still serves /", async () => {
  const blocker = await occupy(0);
  const busy = /** @type {net.AddressInfo} */ (blocker.address()).port;
  const s = await startServer({ port: busy, log: quiet });
  try {
    assert.notEqual(s.port, busy);
    assert.equal(s.url, `http://127.0.0.1:${s.port}/`);
    const r = await fetch(s.url);
    assert.equal(r.status, 200);
  } finally { await s.close(); await closeNet(blocker); }
});

test("close() frees the port", async () => {
  const s = await startServer({ port: 0, log: quiet });
  await s.close();
  await closeNet(await occupy(s.port));
});

test("two servers in one process do not share a room", async () => {
  const a = await startServer({ port: 0, log: quiet });
  const b = await startServer({ port: 0, log: quiet });
  try {
    assert.notEqual(a.port, b.port);
    assert.notEqual(a.room, b.room);
  } finally { await a.close(); await b.close(); }
});
