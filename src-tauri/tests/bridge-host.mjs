// Disposable sidecar. Unlike a web-engine mock, this exercises the real launch
// handshake, runtime ACL, CSP fallback, pane and browser actions, then exits.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const hostname = "127.0.0.1";
const code = randomBytes(32).toString("base64url");
const html = { "content-type": "text/html; charset=utf-8" };
const site = Bun.serve({
  hostname,
  port: 0,
  fetch: () =>
    new Response(
      `<title>Loading</title><p>Browser fixture</p><script>
      document.title = window.applePiBrowser || window.__TAURI_INTERNALS__ ? 'Exposed' : 'Isolated';
    </script>`,
      { headers: html },
    ),
});
const workspace = Bun.serve({
  hostname,
  port: 0,
  async fetch(request) {
    if (request.method === "POST" && request.headers.get("authorization") === code) {
      writeFileSync("result.txt", await request.text());
      setTimeout(() => process.exit(0), 100);
      return new Response("done");
    }
    const page = `<!doctype html><script type="module">
      async function run() {
        const send = (action, extra = {}) => window.applePiBrowser.postMessage({ action, id: 'smoke', ...extra });
        await send('reset');
        const frame = document.createElement('iframe');
        frame.src = '/frame';
        frame.sandbox = 'allow-scripts';
        const ready = new Promise(resolve => addEventListener('message', e => resolve(e.data), { once: true }));
        document.body.append(frame);
        if (await ready !== 'denied') throw Error('Workspace bridge exposed to frame');
        const denied = await send('create', {url: location.origin}).then(() => false, () => true);
        if (!denied) throw Error('Opened private workspace');
        const loaded = new Promise(resolve => addEventListener('apple-pi-browser-update', ({detail}) => {
          if (detail.id === 'smoke' && detail.title === 'Isolated') resolve();
        }));
        await send('create', {url: '${site.url}'});
        await send('show', {frame: [0.1, 0.2, 0.8, 0.7]});
        await loaded;
        const execute = action => send('execute', {command: {action, grant: 'test-grant'}});
        const result = await execute('snapshot');
        if (!result.text?.includes('Isolated')) throw Error('Missing site snapshot');
        await send('hide');
        const screenshot = await execute('screenshot');
        if (!screenshot.data?.startsWith('iVBORw0KGgo')) throw Error('Missing hidden-tab PNG');
        await send('close');
        return 'ok';
      }
      fetch('/', {method: 'POST', headers: {authorization: location.hash.slice(6)}, body: await run().catch(String)});
    </script>`;
    if (new URL(request.url).pathname === "/frame")
      return new Response(`<script>parent.postMessage(window.applePiBrowser ? 'exposed' : 'denied', '*')</script>`, {
        headers: html,
      });
    return new Response(page, {
      headers: { ...html, "content-security-policy": "frame-src 'self'; connect-src 'self'" },
    });
  },
});
console.log(`APPLE_PI_DESKTOP_URL=${workspace.url}#code=${code}`);
setTimeout(() => {
  writeFileSync("result.txt", "Timed out waiting for workspace and native browser");
  process.exit(1);
}, 60000);
