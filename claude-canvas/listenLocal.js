// fork-only: Node Banana answers only on this computer.
//
// The server listens on 127.0.0.1. "localhost" points to [::1] first on a Mac, so a small forwarder on [::1] passes
// those connections to the same server: Next's live reload attaches to that one server, and every local client
// (browser tabs, nb.py, the PhotoCraft add-on) reaches it. No other machine on the network does.
// NB_LISTEN_HOST=0.0.0.0 opens it to the network again (then without the forwarder).
const net = require("net");

function listenLocal(server, port, onReady) {
  const host = process.env.NB_LISTEN_HOST || "127.0.0.1";
  server.listen(port, host, () => {
    const actual = server.address().port;
    if (host !== "127.0.0.1") return onReady && onReady([host], actual);
    const forward = net.createServer((client) => {
      const up = net.connect(actual, "127.0.0.1");
      client.pipe(up);
      up.pipe(client);
      const end = () => { client.destroy(); up.destroy(); };
      client.on("error", end);
      up.on("error", end);
      client.on("close", end);
      up.on("close", end);
    });
    forward.on("error", (e) => {
      console.warn(`> No IPv6 loopback (${e.code}): localhost answers on 127.0.0.1 only`);
      if (onReady) onReady([host], actual);
    });
    forward.listen(actual, "::1", () => onReady && onReady([host, "::1"], actual));
    server.on("close", () => forward.close());
  });
}

module.exports = { listenLocal };
