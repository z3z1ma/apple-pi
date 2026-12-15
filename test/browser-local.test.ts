import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Chrome } from "../src/browser-chrome.ts";
import { localBrowsers } from "../src/browser-local.ts";
import { call, humanToken, say, scriptedProvider, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

async function fixture() {
  const work = tempDir("native-work-");
  const { faux } = scriptedProvider({
    Mira: [call("bash", { command: "printenv APPLE_PI_TOKEN > token" }), say("Done")],
  });
  const host = await startHost(tempDir("native-host-"), work, faux);
  const server = await serve(host, 0, () => {});
  const login = (desktop = true) => humanToken({ url: server.url, launch: () => server.launch(work, "solo", desktop) });
  await send(host, "Mira", "Start");
  await settled(host);
  const token = readFileSync(join(work, "token"), "utf8").trim();
  const desktop = await login();
  const grant = { id: `native-${randomUUID()}`, agent: host.store.requireTrajectory("Mira").id };
  const api = (token: string, path: string, body?: object) =>
    fetch(`${server.url}api/${path}`, {
      headers: { authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    });
  const local = (route: string, body?: object, who = desktop) => api(who, `local-browser/${route}`, body);
  const act = (action: string, extra = {}) => api(token, "browser-agent", { action, id: grant.id, ...extra });
  const list = async () => (await api(token, "browser-agent", { action: "list" })).json();
  return { login, token, host, grant, local, act, list };
}

test("only the granting desktop session and chosen agent can use a connected Mac tab", async () => {
  const { login, token, host, grant, local, act, list } = await fixture();
  const { id } = grant;
  const commands = `${id}/commands`;
  for (const who of [token, await login(false)]) {
    assert.equal((await local("grant", grant, who)).status, 403);
    assert.equal((await local(commands, undefined, who)).status, 403);
  }
  assert.equal((await local("grant", { ...grant, agent: randomUUID() })).status, 404);
  assert.equal((await local("grant", grant)).status, 200);
  assert.deepEqual(await list(), { tabs: [] });
  const other = await login();
  assert.equal((await local(commands, undefined, other)).status, 404);
  assert.equal((await local(`${id}/revoke`, {}, other)).status, 404);
  const stream = await local(commands);
  assert.equal(stream.status, 200);
  assert.equal((await local(commands)).status, 409);
  assert.deepEqual(
    (await list()).tabs.map((t: { id: string }) => t.id),
    [id],
  );
  assert.deepEqual(host.state().browsers, []);
  assert.equal((await act("close")).status, 400);
  assert.equal((await act("navigate", { url: "javascript:bad" })).status, 400);
  const navigation = act("navigate", { url: "example.test", grant: "bad", script: "bad" });
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  const { key, command } = JSON.parse((await reader.read()).value!);
  assert.deepEqual(command, { id, action: "navigate", url: "https://example.test/" });
  const reply = `${id}/reply`;
  assert.equal((await local(reply, { key, result: {} }, other)).status, 404);
  assert.equal((await local(reply, { key: randomUUID(), result: {} })).status, 409);
  assert.equal((await local(reply, { key, result: {} })).status, 200);
  assert.deepEqual(await (await navigation).json(), {});
  const click = act("click", { x: 5, y: 9 });
  const event = JSON.parse((await reader.read()).value!);
  assert.deepEqual(event.command, { id, action: "click", x: 5, y: 9 });
  assert.equal((await local(reply, { key: event.key, result: { error: "stale" } })).status, 200);
  assert.deepEqual(await (await click).json(), { error: "stale" });
  const screenshot = act("screenshot");
  const shot = JSON.parse((await reader.read()).value!);
  const data = "a".repeat(600_000);
  assert.equal((await local(reply, { key: shot.key, result: { data } })).status, 200);
  assert.deepEqual(await (await screenshot).json(), { data });
  assert.equal((await act("release")).status, 200);
  assert.ok((await reader.read()).done);
  assert.deepEqual(await list(), { tabs: [] });
  assert.equal((await act("text")).status, 400);
});

test("losing the desktop stream rejects an outstanding command and prevents reconnect", async () => {
  const { grant, local, act, list } = await fixture();
  const commands = `${grant.id}/commands`;
  await local("grant", grant);
  const reader = (await local(commands)).body!.getReader();
  const pending = act("screenshot");
  await reader.read();
  await reader.cancel();
  assert.match((await (await pending).json()).error, /sharing ended/);
  await until(async () => !(await list()).tabs.length, "Mac grant revoked");
  assert.equal((await local(commands)).status, 404);
});

test("Mac grants expire without attachment or reply and cannot transfer to another UUID", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const local = localBrowsers();
  const agent = randomUUID();
  const share = () => {
    const id = `native-${randomUUID()}`;
    local.grant("session", { id, agent }, () => true);
    return id;
  };
  const expired = share();
  const connection = { send: () => {}, end: () => {} };
  t.mock.timers.tick(20_000);
  assert.throws(() => local.connect("session", expired, connection));
  const id = share();
  local.connect("session", id, connection);
  const replacement = randomUUID();
  assert.deepEqual(local.list(replacement, "Mira"), []);
  assert.throws(() => local.run(replacement, id, { action: "text" }));
  const pending = Promise.resolve(local.run(agent, id, { action: "text" }));
  t.mock.timers.tick(20_000);
  await assert.rejects(pending, /timed out/);
  assert.deepEqual(local.list(agent, "Mira"), []);
  const last = share();
  local.connect("session", last, connection);
  t.mock.timers.tick(10 * 60_000);
  assert.deepEqual(local.list(agent, "Mira"), []);
});

test("a lost Mac grant cannot redirect commands to the sole remaining Chrome tab", async (t) => {
  t.mock.method(Chrome.prototype, "open", async () => ({
    send: async () => ({}),
    on: () => () => {},
    close: async () => {},
  }));
  const { host, grant, local, act, list } = await fixture();
  const chrome = await host.browsers.open();
  await local("grant", grant);
  const stream = await local(`${grant.id}/commands`);
  assert.equal((await list()).tabs.length, 2);
  await assert.rejects(host.browsers.agent("Mira", { action: "take" }), /unique/);
  assert.equal((await local(`${grant.id}/revoke`, {})).status, 200);
  assert.ok((await stream.body!.getReader().read()).done);
  assert.equal((await act("take")).status, 400);
  assert.equal((await act("close")).status, 400);
  assert.equal(host.browsers.list()[0]?.id, chrome.id);
  assert.equal(host.browsers.list()[0]?.driver, null);
});

test("desktop opens are owned immediately, private to one agent, and never fall back to a different profile", async () => {
  const { login, token, host, grant, local, list } = await fixture();
  for (const who of [token, await login(false)]) assert.equal((await local("desktop", undefined, who)).status, 403);
  const reader = (await local("desktop")).body!.pipeThrough(new TextDecoderStream()).getReader();
  const next = async () => JSON.parse((await reader.read()).value!);
  const open = (url: string) => host.browsers.agent("Mira", { action: "open", url });
  await assert.rejects(open("javascript:bad"));
  const opened = open("example.test");
  const { key, open: request } = await next();
  const { id } = request;
  assert.deepEqual(request, { id, name: "Mira", url: "https://example.test/" });
  assert.deepEqual(await list(), { tabs: [] });
  const reply = { key, result: {} };
  assert.equal((await local(`${id}/reply`, reply, await login())).status, 404);
  assert.equal((await local(`${id}/reply`, reply)).status, 200);
  assert.deepEqual(await opened, { id });
  assert.deepEqual(host.state().browsers, []);
  assert.deepEqual(host.browsers.local.list(randomUUID(), "Mira"), []);
  assert.equal((await local(`${id}/update`, { title: "News", url: "https://example.test/news" })).status, 200);
  assert.deepEqual((await list()).tabs, [
    { id, driver: "Mira", opened_by: "Mira", title: "News", url: "https://example.test/news" },
  ]);
  const pending = host.browsers.agent("Mira", { id, action: "text" });
  assert.deepEqual((await next()).command, { id, action: "text" });
  host.browsers.local.stop(grant.agent);
  await assert.rejects(pending, /sharing ended/);
  assert.deepEqual(await next(), { revoke: id });
  assert.deepEqual(await list(), { tabs: [] });
  const inFlight = open("about:blank");
  await next();
  await reader.cancel();
  await assert.rejects(inFlight, /sharing ended/);
  await assert.rejects(open("about:blank"), /unavailable/);
});
