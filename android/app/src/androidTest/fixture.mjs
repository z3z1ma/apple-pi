// Host loopback is reachable as 10.0.2.2 only from the disposable emulator.
import { readFileSync } from "node:fs";
import { createServer } from "node:https";

const tls = { cert: readFileSync(process.argv[2]), key: readFileSync(process.argv[3]) };
let state = "initial";
createServer(tls, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "POST" && req.url === "/api/devices/launch") {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (JSON.parse(body).credential !== "x".repeat(43)) return res.writeHead(401).end();
    console.log(`Native launch: ${state}`);
    if (state === "offline" || state === "interrupted") {
      state = "interrupted";
      return req.socket.end(); // TLS EOF before any HTTP status, not an authentication failure.
    }
    return res.end(JSON.stringify({ code: (state === "initial" ? "a" : "b").repeat(43) }));
  }
  if (req.method === "POST" && req.url === "/restore" && state === "interrupted") {
    state = "restored";
    return res.writeHead(204).end();
  }
  const initial = state === "initial";
  if (req.method === "GET" && ((initial && req.url === "/task/1") || (state === "restored" && req.url === "/task/2"))) {
    console.log(`Workspace: ${state}`);
    if (initial) state = "offline";
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.end(`<!doctype html><script>
      if (location.hash === '#code=' + '${initial ? "a" : "b"}'.repeat(43)) {
        history.replaceState(null, '', '/task/2');
        document.title = '${initial ? "First launch" : "Reconnected"}';
        ApplePiMobile.postMessage('ready');
      }
    </script>`);
  }
  res.writeHead(404).end();
}).listen(8443, "127.0.0.1");
