// Offline Wi-Fi QR (docs/03 Wi-Fi QR): the WIFI: text, the per-OS SSID/password parsers, and the rule that
// the password is the host's alone — Review Focus 5.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { Room } from "../platform/server/rooms.js";
import { hubFromIo } from "../platform/server/hub.js";
import { wire } from "../platform/server/net.js";
import {
  wifiQrText, parseNetshInterfaces, parseNetshKey, parseIpconfigSummary, parseSystemProfiler, parseNmcli,
  currentSsid, savedPassword, makeWifi,
} from "../platform/server/wifi.js";

const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));

test("wifiQrText escapes \\ ; , : and \"", () => {
  assert.equal(wifiQrText({ ssid: 'a;b,c:d"e\\f', password: "p" }), 'WIFI:T:WPA;S:a\\;b\\,c\\:d\\"e\\\\f;P:p;H:false;;');
  assert.equal(wifiQrText({ ssid: "Home", password: 'x;y"z' }), 'WIFI:T:WPA;S:Home;P:x\\;y\\"z;H:false;;');
});

test("wifiQrText: WEP, and the open-network form has no P", () => {
  assert.equal(wifiQrText({ ssid: "Old", password: "12345", security: "WEP" }), "WIFI:T:WEP;S:Old;P:12345;H:false;;");
  const open = wifiQrText({ ssid: "Cafe", password: "ignored", security: "nopass" });
  assert.equal(open, "WIFI:T:nopass;S:Cafe;H:false;;");
  assert.ok(!open.includes("P:"));
});

const NETSH = `
There is 1 interface on the system:

    Name                   : Wi-Fi
    Description            : Intel(R) Wi-Fi 6 AX201 160MHz
    State                  : connected
    SSID                   : Casa Verde
    BSSID                  : aa:bb:cc:dd:ee:ff
    Network type           : Infrastructure
    Signal                 : 91%
`;
test("parseNetshInterfaces reads SSID, not BSSID", () => {
  assert.equal(parseNetshInterfaces(NETSH), "Casa Verde");
  assert.equal(parseNetshInterfaces("    State : disconnected\r\n    BSSID : aa:bb"), null);
  assert.equal(parseNetshInterfaces(""), null);
});

test("parseNetshKey reads Key Content; empty or absent → null", () => {
  const withKey = "Security settings\r\n-----------------\r\n    Authentication         : WPA2-Personal\r\n    Key Content            : hunter2 pass\r\n";
  assert.equal(parseNetshKey(withKey), "hunter2 pass");
  assert.equal(parseNetshKey("    Security key           : Present\r\n"), null);
  assert.equal(parseNetshKey("    Key Content            : \r\n"), null);
});

const IPCONFIG = `<dictionary> {
  BSSID : aa:bb:cc:dd:ee:ff
  IPv4 : <array> {
    0 : <dictionary> {
      Addresses : <array> {
        0 : 192.168.1.20
      }
    }
  }
  SSID : Casa Verde
  Security : WPA2_PSK
}`;
test("parseIpconfigSummary reads SSID; <redacted> → null", () => {
  assert.equal(parseIpconfigSummary(IPCONFIG), "Casa Verde");
  assert.equal(parseIpconfigSummary("  SSID : <redacted>\n"), null);
  assert.equal(parseIpconfigSummary("  BSSID : aa:bb\n"), null);
});

const PROFILER = `Wi-Fi:

      Interfaces:
        en0:
          Card Type: Wi-Fi  (0x14E4, 0x4387)
          Status: Connected
          Current Network Information:
            Casa Verde:
              PHY Mode: 802.11ax
              Channel: 36 (5GHz, 80MHz)
          Other Local Wi-Fi Networks:
            Neighbour:
`;
test("parseSystemProfiler takes the line after Current Network Information", () => {
  assert.equal(parseSystemProfiler(PROFILER), "Casa Verde");
  assert.equal(parseSystemProfiler("          Current Network Information:\n            <redacted>:\n"), null);
  assert.equal(parseSystemProfiler("Status: Off\n"), null);
});

test("parseNmcli picks the active row and unescapes colons", () => {
  assert.equal(parseNmcli("no:Neighbour\nyes:Casa Verde\nno:Other\n"), "Casa Verde");
  assert.equal(parseNmcli("yes:Cafe\\: 5G\n"), "Cafe: 5G");
  assert.equal(parseNmcli("no:A\nno:B\n"), null);
  assert.equal(parseNmcli(""), null);
});

/** exec fake: maps "file arg arg" prefixes to output; anything else rejects. */
const fakeExec = (/** @type {Record<string,string>} */ table, /** @type {string[]} */ seen = []) => async (/** @type {string} */ file, /** @type {string[]} */ args) => {
  const key = [file, ...args].join(" ");
  seen.push(key);
  for (const k of Object.keys(table)) if (key.startsWith(k)) return table[k];
  throw new Error("nope: " + key);
};

test("currentSsid per OS with injected exec", async () => {
  assert.equal(await currentSsid({ platform: "win32", exec: fakeExec({ "netsh wlan show interfaces": NETSH }) }), "Casa Verde");
  assert.equal(await currentSsid({ platform: "linux", exec: fakeExec({ "nmcli -t": "yes:Casa Verde\n" }) }), "Casa Verde");
  const ports = "Hardware Port: Ethernet\nDevice: en5\n\nHardware Port: Wi-Fi\nDevice: en1\nEthernet Address: aa\n";
  const seen = [];
  assert.equal(await currentSsid({ platform: "darwin", exec: fakeExec({ "networksetup -listallhardwareports": ports, "ipconfig getsummary en1": IPCONFIG }, seen) }), "Casa Verde");
  assert.ok(seen.includes("ipconfig getsummary en1"), "uses the Wi-Fi device from networksetup");
  // ipconfig redacted → falls through to system_profiler
  assert.equal(await currentSsid({ platform: "darwin", exec: fakeExec({ "networksetup": ports, "ipconfig": "  SSID : <redacted>", "system_profiler": PROFILER }) }), "Casa Verde");
  // everything redacted / failing → null
  assert.equal(await currentSsid({ platform: "darwin", exec: fakeExec({ "ipconfig": "  SSID : <redacted>" }) }), null);
  assert.equal(await currentSsid({ platform: "win32", exec: fakeExec({}) }), null);
  assert.equal(await currentSsid({ platform: "freebsd", exec: fakeExec({}) }), null);
});

test("savedPassword per OS; the SSID is an argv element, never a shell string", async () => {
  const seen = [];
  const ssid = 'Evil"; calc & "';
  const exec = async (/** @type {string} */ f, /** @type {string[]} */ a) => { seen.push([f, a]); return f === "netsh" ? "    Key Content            : pw1\r\n" : "pw2\n"; };
  assert.equal(await savedPassword(ssid, { platform: "win32", exec }), "pw1");
  assert.equal(await savedPassword(ssid, { platform: "darwin", exec }), "pw2");
  assert.deepEqual(seen[0], ["netsh", ["wlan", "show", "profile", `name=${ssid}`, "key=clear"]]);
  assert.deepEqual(seen[1], ["security", ["find-generic-password", "-D", "AirPort network password", "-a", ssid, "-w"]]);
  assert.equal(await savedPassword("x", { platform: "win32", exec: fakeExec({}) }), null);
});

test("makeWifi validates, fetches on request only, and never exposes the password", async () => {
  const wifi = makeWifi({ platform: "win32", exec: fakeExec({ "netsh wlan show interfaces": NETSH, "netsh wlan show profile": "Key Content : s3cret!\n" }) });
  assert.equal((await wifi.hostView()).qr, null);
  await wifi.detect();
  let v = await wifi.hostView();
  assert.equal(v.ssid, "Casa Verde");
  assert.equal(v.qr, null, "no password yet → no QR");
  assert.equal(v.hasPassword, false);
  assert.ok(await wifi.handle({ ssid: "" }), "empty ssid refused");
  assert.ok(await wifi.handle({ ssid: "x".repeat(33) }));
  assert.ok(await wifi.handle({ password: "x".repeat(64) }));
  assert.ok(await wifi.handle({ security: "WPA3" }));
  assert.ok(await wifi.handle({ ssid: "a\nb" }));
  assert.equal(await wifi.handle({ fetch: true }), null);
  v = await wifi.hostView();
  assert.equal(v.hasPassword, true);
  assert.match(String(v.qr), /^data:image\/png;base64,/);
  assert.ok(!JSON.stringify(v).includes("s3cret!"));
  await wifi.handle({ enabled: false });
  assert.equal((await wifi.hostView()).qr, null);
  await wifi.handle({ enabled: true, security: "nopass" });
  assert.ok((await wifi.hostView()).qr, "open network needs no password");
});

// ---- over the wire ----
async function rig() {
  const httpServer = createServer(), io = new Server(httpServer), room = new Room(hubFromIo(io));
  const games = new Map();
  const wifi = makeWifi({ platform: "linux", exec: fakeExec({}) });
  const roomInfo = async () => ({ code: room.code, players: room.roster() });
  const hostRoomInfo = async () => ({ ...(await roomInfo()), wifi: await wifi.hostView() });
  wire({ hub: room.hub, room, games, roomInfo, hostRoomInfo, wifi });
  const port = await new Promise((res) => httpServer.listen(0, () => res(/** @type {any} */ (httpServer.address()).port)));
  const clients = [];
  const open = (/** @type {object} */ headers) => { const c = connect(`http://localhost:${port}`, { forceNew: true, extraHeaders: headers }); clients.push(c); return c; };
  const remote = (n = 1) => open({ "x-forwarded-for": `203.0.113.${n}` });
  const next = (c, ev) => new Promise((r) => c.once(ev, r));
  const host = open(); host.emit("hello"); const first = await next(host, "room");
  return { room, wifi, remote, next, host, first, done() { room.endGame(); clients.forEach((c) => c.close()); io.close(); httpServer.close(); } };
}

test("MSG.WIFI is honoured only from the host (a phone and a viewer are ignored)", async () => {
  const t = await rig();
  try {
    assert.ok(t.first.wifi, "the host's room has a wifi field");
    const phone = t.remote(); phone.emit("join", { code: t.room.code, name: "Ann", token: "a" }); await t.next(phone, "joined");
    const viewer = t.remote(2); viewer.emit("hello", { watch: true, code: t.room.code }); await t.next(viewer, "room");
    phone.emit("wifi", { ssid: "Hacked", password: "x" });
    viewer.emit("wifi", { ssid: "Hacked", password: "x" });
    await tick();
    assert.equal(t.wifi.state.ssid, "");
    t.host.emit("wifi", { ssid: "Casa", password: "pw123456" });
    await tick();
    assert.equal(t.wifi.state.ssid, "Casa");
    t.host.emit("wifi", { ssid: "x".repeat(40) });
    assert.match((await t.next(t.host, "join-err")).reason, /1–32/);
  } finally { t.done(); }
});

test("roomInfo for viewers has no wifi, and the password is in no payload but the host's QR image", async () => {
  const t = await rig();
  try {
    const PW = "Sup3r-Secret-Pw";
    t.host.emit("wifi", { ssid: "Casa", password: PW });
    await tick();
    const phone = t.remote(); const phoneSeen = []; phone.onAny((ev, d) => phoneSeen.push([ev, d]));
    phone.emit("join", { code: t.room.code, name: "Ann", token: "a" }); await t.next(phone, "joined");
    const viewer = t.remote(2); const viewerSeen = []; viewer.onAny((ev, d) => viewerSeen.push([ev, d]));
    viewer.emit("hello", { watch: true, code: t.room.code });
    const vinfo = await t.next(viewer, "room");
    assert.equal("wifi" in vinfo, false, "roomInfo for viewers has no wifi");
    t.room.broadcastLobby();
    await tick();
    for (const [ev, d] of [...phoneSeen, ...viewerSeen]) {
      assert.ok(!JSON.stringify(d).includes(PW), `${ev} leaks the password`);
      assert.ok(!JSON.stringify(d).includes("Casa") || ev !== "room", `${ev} carries the SSID`);
    }
    const hostInfo = await new Promise((res) => { t.host.emit("hello"); t.host.once("room", res); });
    assert.ok(/** @type {any} */ (hostInfo).wifi.qr.startsWith("data:image/png"));
    assert.equal(/** @type {any} */ (hostInfo).wifi.hasPassword, true);
    assert.ok(!JSON.stringify(hostInfo).includes(PW), "even the host is only sent the QR image");
  } finally { t.done(); }
});
