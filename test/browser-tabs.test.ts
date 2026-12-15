import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { browserURL } from "../src/browser-navigation.ts";
import { humanToken, scriptedProvider, serve, startHost, tempDir, until } from "./harness.ts";

test("browser address bar defaults to HTTPS except local development, and rejects non-web schemes", () => {
  assert.equal(browserURL("localhost:5173"), "http://localhost:5173/");
  assert.equal(browserURL(":3000/dev"), "http://localhost:3000/dev");
  assert.equal(browserURL("[::1]:9876"), "http://[::1]:9876/");
  assert.equal(browserURL("example.test/path"), "https://example.test/path");
  for (const value of [
    "file:///etc/hosts",
    "javascript:alert(1)",
    "chrome://settings",
    "data:text/html,hi",
    "https://user:pass@example.test",
  ])
    assert.throws(() => browserURL(value));
});

test("a desktop session and an agent share control, then the host restores tabs and profile but not leases", async (t) => {
  let loads = 0;
  const site = createServer((req, res) => {
    if (req.url === "/app") loads++;
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`<body><script>document.body.textContent = [document.cookie,localStorage.name].join('|');
    document.cookie = 'session=yes; Path=/'; document.cookie = 'saved=fruit; Max-Age=3600; Path=/'; localStorage.name='orchard';</script></body>`);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    site.close();
    site.closeAllConnections();
  });
  const addr = site.address();
  assert.ok(addr && typeof addr !== "string");
  const url = `http://127.0.0.1:${addr.port}/app`;
  const state = tempDir("browser-test-");
  const work = tempDir("browser-work-");
  const start = () => startHost(state, work, scriptedProvider({}).faux);
  const host = await start();
  const server = await serve(host, 0, () => {});
  const token = await humanToken({ url: server.url, launch: () => server.launch(work, "solo", true) });
  const headers = { authorization: `Bearer ${token}` };
  const post = (path: string, body: object) =>
    fetch(`${server.url}api/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await post("browser-agent", { action: "list" })).status, 403);
  const { id } = await (await post("browsers", {})).json();
  const tab = `browsers/${id}`;
  const view = "desktop";
  const stream = await fetch(`${server.url}api/${tab}/stream?view=${view}`, { headers });
  assert.equal(stream.status, 200);
  const act = (action: string, params = {}) => host.browsers.agent("Mira", { action, id, ...params });
  await act("take");
  assert.equal((await post(`${tab}/claim`, { view })).status, 400);
  assert.equal((await post(`${tab}/take`, { view })).status, 200);
  await assert.rejects(act("close"), /controls/);
  const agent = host.state().trajectories.find((t) => t.name === "Mira")!.id;
  const handoff = (id: string) => post(`${tab}/handoff`, { view, agent: id, name: "Mira" });
  assert.equal((await handoff("someone-else")).status, 400);
  assert.equal((await handoff(agent)).status, 200);
  assert.equal(host.browsers.list()[0]?.driver, "Mira");
  assert.equal((await handoff(agent)).status, 400, "only the current human driver can grant control");
  await act("take");
  assert.equal((await post(`${tab}/take`, { view })).status, 200);
  await assert.rejects(act("take"), /controls/);
  assert.equal((await post(`${tab}/input`, { view, events: [{ method: "Browser.close", params: {} }] })).status, 400);
  assert.equal((await post(`${tab}/navigate`, { view, url })).status, 200);
  await until(
    async () => ((await act("text")) as { text: string }).text === "|",
    "fixture loaded while a human controls the tab",
  );
  await stream.body!.cancel();
  await until(() => host.browsers.list()[0]?.driver === null, "disconnected human released control");
  await act("take");
  const other = (await host.browsers.agent("Mira", { action: "open" })) as { id: string };
  assert.equal(host.browsers.list().find((t) => t.id === other.id)?.driver, "Mira");
  await assert.rejects(host.browsers.agent("Mira", { action: "text" }), /unique/);
  await host.browsers.agent("Mira", { id: other.id, action: "close" });
  await host.stop();
  const next = await start();
  const tabs = next.browsers.list();
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0]?.id, id);
  assert.equal(tabs[0]?.driver, null);
  assert.equal(tabs[0]?.url, url);
  assert.equal(loads, 1, "no automatic reload on startup");
  await until(async () => {
    const { text } = (await next.browsers.agent("Mira", { action: "text", id: id.slice(0, 8) })) as { text: string };
    return text.includes("session=yes") && text.includes("saved=fruit") && text.includes("|orchard");
  }, "restored session and persistent cookies plus local storage");
});
