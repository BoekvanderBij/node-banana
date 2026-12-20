// fork-only: server.js answers only on this computer (claude-canvas/listenLocal.js).
//   node --test claude-canvas/tests/listen_local.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import net from "node:net";
import os from "node:os";
import { createRequire } from "node:module";

const { listenLocal } = createRequire(import.meta.url)("../listenLocal.js");

const get = (host, port) => new Promise((resolve) => {
  const req = request({ host, port, path: "/", timeout: 2000 }, (res) => {
    let body = "";
    res.on("data", (d) => (body += d));
    res.on("end", () => resolve(body));
  });
  req.on("error", (e) => resolve(`error ${e.code}`));
  req.on("timeout", () => { req.destroy(); resolve("error timeout"); });
  req.end();
});

/** An HTTP upgrade, as Next's live reload makes: the server answers 101 and echoes what follows. */
const upgrade = (host, port) => new Promise((resolve) => {
  const s = net.connect(port, host, () => s.write("GET /hmr HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: test\r\n\r\nping"));
  let got = "";
  s.on("data", (d) => { got += d; if (got.includes("pong:ping")) { s.destroy(); resolve(got); } });
  s.on("error", (e) => resolve(`error ${e.code}`));
  setTimeout(() => { s.destroy(); resolve(got || "error timeout"); }, 2000);
});

test("answers on both loopback addresses, passes upgrades, and refuses the network", async () => {
  const server = createServer((req, res) => res.end(`hello from ${req.socket.remoteAddress}`));
  server.on("upgrade", (req, socket, head) => {
    socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: test\r\n\r\n");
    const reply = (d) => socket.write(`pong:${d}`);
    if (head.length) reply(head);
    socket.on("data", reply);
    socket.on("end", () => socket.end()); // an HTTP server keeps upgraded sockets half open
  });
  const [hosts, port] = await new Promise((r) => listenLocal(server, 0, (h, p) => r([h, p])));
  try {
    assert.ok(hosts.includes("127.0.0.1"));
    assert.match(await get("127.0.0.1", port), /^hello/);
    if (hosts.includes("::1")) {
      assert.match(await get("::1", port), /^hello/);
      assert.match(await get("localhost", port), /^hello/);
      assert.match(await upgrade("::1", port), /101 Switching Protocols[\s\S]*pong:ping/);
    }
    assert.match(await upgrade("127.0.0.1", port), /pong:ping/);
    const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal);
    if (lan) assert.match(await get(lan.address, port), /^error (ECONNREFUSED|timeout)/, `reachable on ${lan.address}`);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
