// Host loopback is reachable as 10.0.2.2 only from the disposable emulator.
import { createHash, createHmac, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";

function serve(port, cert, key, managed) {
  const mode = managed ? "Managed" : "Direct";
  const origin = `https://10.0.2.2:${port}`;
  const pin = createHash("sha256").update(new X509Certificate(cert).raw).digest("base64url");
  const secret = createHash("sha256").update("apple-pi/pair/v2:0123456789ABCDEFGHJKMNPQ").digest("base64url");
  const mac = (message) => createHmac("sha256", secret).update(message).digest("base64url");
  const credential = "x".repeat(43);
  const id = "emulator",
    claim = "c".repeat(43),
    match = "123456";
  let state = "initial",
    webOrigin,
    code;
  createServer({ cert, key }, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const data = body ? JSON.parse(body) : {};
      if (managed && req.url === "/api/devices/pair") {
        if (data.code !== mac(`apple-pi/request/v2:${origin}:${pin}`)) return res.writeHead(401).end();
        const proof = mac(`apple-pi/response/v2:${origin}:${pin}:${id}:${claim}:${match}`);
        // Alter a signed field, keeping the response syntactically valid.
        const tamper = data.name === "Tamper";
        console.log(`Managed proof: ${tamper ? "tampered" : "valid"}`);
        return res.end(
          JSON.stringify({ id, claim, match: tamper ? "654321" : match, expiresAt: Date.now() + 60000, proof }),
        );
      }
      if (managed && req.url === "/api/devices/claim" && data.claim === claim)
        return res.end(JSON.stringify({ status: "approved", id, credential }));
      if (req.url === "/api/devices/launch") {
        if (data.credential !== credential) return res.writeHead(401).end();
        console.log(`${mode} native launch: ${state}`);
        if (state === "offline" || state === "interrupted") {
          state = "interrupted";
          return req.socket.end(); // TLS EOF before any HTTP status, not an authentication failure.
        }
        if (managed && (!Number.isInteger(data.webPort) || data.webPort < 1024 || data.webPort > 65535))
          return res.writeHead(400).end();
        webOrigin = managed ? `http://127.0.0.1:${data.webPort}` : origin;
        code = (state === "initial" ? "a" : "b").repeat(43);
        return res.end(JSON.stringify({ code }));
      }
      if (req.url === "/restore" && state === "interrupted") {
        state = "restored";
        return res.writeHead(204).end();
      }
      if (
        req.url === "/api/session" &&
        code &&
        data.code === code &&
        req.headers.origin === webOrigin &&
        req.headers.host === new URL(webOrigin).host
      ) {
        console.log(`${mode} session: ${state}`);
        code = undefined;
        if (state === "initial") state = "offline";
        return res.writeHead(204).end();
      }
    }
    const initial = state === "initial";
    if (
      req.method === "GET" &&
      code &&
      req.headers.host === new URL(webOrigin).host &&
      ((initial && req.url === "/task/1") || (state === "restored" && req.url === "/task/2"))
    ) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.end(`<!doctype html><script>
        (async () => {
          if (!isSecureContext || !crypto.randomUUID() || location.origin !== '${webOrigin}') return;
          if (${managed} && window.applePiPrivateOrigin !== '${origin}') return;
          const image = new Image();
          image.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
          await image.decode();
          const code = new URLSearchParams(location.hash.slice(1)).get('code');
          history.replaceState(null, '', '/task/2');
          const response = await fetch('/api/session', {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({code})
          });
          if (response.status !== 204) return;
          document.title = '${initial ? "First launch" : "Reconnected"}';
          ApplePiMobile.postMessage('ready');
        })();
      </script>`);
    }
    res.writeHead(404).end();
  }).listen(port, "127.0.0.1");
}

serve(8443, readFileSync(process.argv[2]), readFileSync(process.argv[3]), false);
serve(8444, readFileSync(process.argv[4]), readFileSync(process.argv[5]), true);
